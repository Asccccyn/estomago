import AVFAudio
import UIKit
import OSLog

@MainActor
final class PhoneCall {
    typealias Frame = [String: Any]
    let id: String
    private let url: URL
    private let changed: () -> Void
    private let io = PhoneAudio()
    private var session: URLSession?
    private var socket: URLSessionWebSocketTask?
    private var reader: Task<Void, Never>?
    private var writeQueue = [URLSessionWebSocketTask.Message]()
    private var queuedAudioBytes = 0
    private var writing = false
    private var timer: Timer?
    private var observations = [NSObjectProtocol]()
    private var header: Frame?
    private var capture = "", input: String?
    private var pos = 0, loud = 0, quiet = 0, voiced = false
    private var burstStart = 0, confirm = 3200, short = 1280, silence = 4800
    private var recentOnset: Int?, recentEnd: Int?
    private var floorMode = "pause", playbackState = "idle", floor = "unduck"
    private var ready = false, interrupted = false, opening = true, terminated = false
    private var waitingForCapture = false
    private var revision = -1, serial = 0
    private var inputState: String?, draft = "", notice = "", error: String?
    private var events = [Frame]()
    private var muted: Bool, degraded = false, preparing = false
    private var rms = 0.0
    var ended: Bool { terminated }

    init(id: String, url: URL, muted: Bool, changed: @escaping () -> Void) {
        self.id = id; self.url = url; self.muted = muted; self.changed = changed
    }

    var snapshot: Frame {
        let state = error != nil ? "error" : terminated ? "ended" : !ready ? "connecting" : playbackState == "playing" ? "speaking" : "listening"
        return ["id": id, "state": state, "muted": muted, "handoffDegraded": degraded, "outputBlocked": interrupted,
                "inputState": inputState as Any? ?? NSNull(), "preparing": preparing, "draft": draft, "notice": notice,
                "events": events, "rms": rms, "error": error as Any? ?? NSNull()]
    }

    func connect() async throws {
        guard await CallMicrophone.allowed() else { finish(CallMediaError.permission.localizedDescription); throw CallMediaError.permission }
        guard !terminated else { throw CancellationError() }
        let config = URLSessionConfiguration.ephemeral
        config.httpShouldSetCookies = false
        let network = URLSession(configuration: config)
        session = network
        let ws = network.webSocketTask(with: url)
        socket = ws; ws.resume()
        send(["t": "ready", "protocol": 3, "capabilities": ["continuous_capture": true, "playback_cursor": true]])
        reader = Task { [weak self, ws] in
            do {
                while !Task.isCancelled {
                    let message = try await ws.receive()
                    guard let self, !self.terminated else { return }
                    try self.receive(message)
                }
            } catch {
                guard let self, !self.terminated else { return }
                self.finish(ws.closeCode == .normalClosure ? nil : "通话连接已中断。")
            }
        }
        let center = NotificationCenter.default
        observations.append(center.addObserver(forName: AVAudioSession.interruptionNotification, object: nil, queue: .main) { [weak self] note in
            let kind = note.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt
            let options = AVAudioSession.InterruptionOptions(rawValue: note.userInfo?[AVAudioSessionInterruptionOptionKey] as? UInt ?? 0)
            Task { @MainActor in
                if kind == AVAudioSession.InterruptionType.began.rawValue { self?.interruption(true) }
                else if options.contains(.shouldResume) { self?.interruption(false) }
            }
        })
        observations.append(center.addObserver(forName: AVAudioSession.routeChangeNotification, object: nil, queue: .main) { [weak self] note in
            let reason = note.userInfo?[AVAudioSessionRouteChangeReasonKey] as? UInt
            if reason == AVAudioSession.RouteChangeReason.newDeviceAvailable.rawValue || reason == AVAudioSession.RouteChangeReason.oldDeviceUnavailable.rawValue {
                Task { @MainActor in self?.restoreRoute() }
            }
        })
        observations.append(center.addObserver(forName: .AVAudioEngineConfigurationChange, object: nil, queue: .main) { [weak self] _ in
            Task { @MainActor in
                guard let self, self.ready, !self.interrupted, !self.io.running else { return }
                self.restoreRoute()
            }
        })
        let timer = Timer(timeInterval: 0.15, repeats: true) { [weak self] _ in
            Task { @MainActor in self?.tick() }
        }
        self.timer = timer; RunLoop.main.add(timer, forMode: .common)
    }

    private func startIO() throws {
        capture = UUID().uuidString
        pos = 0; resetInput()
        waitingForCapture = true
        try io.start { [weak self] data, level in
            guard let self, !self.terminated else { return }
            if self.waitingForCapture {
                self.waitingForCapture = false
                self.send(["t": "capture", "event": "started", "capture_id": self.capture])
                if self.muted { self.send(["t": "mute", "muted": true, "pos": self.pos]) }
                self.send(["t": "media_ready", "capture_id": self.capture, "output": "ready"])
                self.ready = true; self.interrupted = false; self.opening = false; self.changed()
            }
            self.mic(data, level)
        }
    }

    private func interruption(_ began: Bool) {
        guard !terminated, !opening else { return }
        if began {
            guard !interrupted else { return }
            interrupted = true; rms = 0
            send(["t": "capture", "event": "lost", "capture_id": capture, "pos": pos, "detail": "system_interruption"])
            send(["t": "playback", "state": "paused", "reason": "output_blocked", "pos": pos])
            io.stop(deactivate: false); resetInput(); changed()
        } else if interrupted {
            do { try startIO() } catch { finish("系统中断后未能恢复通话音频。") }
        }
    }

    private func restoreRoute() {
        guard ready, !terminated, !interrupted else { return }
        interruption(true); interruption(false)
    }

    func resumeOutput() { if interrupted { interruption(false) } }

    func setMuted(_ value: Bool) {
        guard !terminated, value != muted else { return }
        muted = value
        if value { rms = 0 }
        if ready { send(["t": "mute", "muted": value, "pos": pos]) }
        loud = 0; quiet = 0; changed()
    }

    private func receive(_ message: URLSessionWebSocketTask.Message) throws {
        if case .data(let data) = message {
            guard let h = header, io.playback.push(data, header: h) else { throw CallMediaError.protocolMismatch }
            header = nil; return
        }
        guard case .string(let text) = message, header == nil,
              let f = try JSONSerialization.jsonObject(with: Data(text.utf8)) as? Frame,
              let t = f["t"] as? String else { throw CallMediaError.protocolMismatch }
        let incoming = f["input_id"] as? String
        switch t {
        case "ready":
            guard !ready, let proto = f["protocol"] as? Int, proto == 3, let vad = f["vad"] as? [String: Int] else { throw CallMediaError.protocolMismatch }
            confirm = (vad["confirm_ms"] ?? 200) * 16; short = (vad["short_burst_ms"] ?? 80) * 16; silence = (vad["unvoiced_after_ms"] ?? 300) * 16
            floorMode = f["floor_mode"] as? String ?? "pause"; degraded = f["handoff_degraded"] as? Bool ?? false
            do { try startIO() } catch {
                let failure = error as NSError
                Logger(subsystem: "net.owner.estomago", category: "CallAudio")
                    .error("Could not open call audio: \(failure.domain, privacy: .public) \(failure.code)")
                finish("无法启动手机的麦克风或播放设备。")
            }
        case "state": if f["state"] as? String == "ended" { finish(nil) }
        case "pcm": header = f
        case "segment_end", "segment_failed": if let r = io.playback.end(f, failed: t == "segment_failed") { send(r) }
        case "output_discarded": if let id = f["response_id"] as? String { io.playback.drop(id) }
        case "input_state":
            guard incoming == input else { return }
            inputState = f["state"] as? String
            if ["cancelled","failed"].contains(inputState) { resetInput() }
        case "input_committed":
            if let text = f["text"] as? String { remember("final", text) }
            if incoming == input {
                let onset = recentOnset, end = recentEnd, cutoff = f["end_pos"] as? Int
                let pending = loud
                resetInput()
                if let onset, let cutoff, (end ?? pos) > cutoff, (end ?? pos) - max(onset, cutoff) >= short {
                    openInput(max(onset, cutoff)); loud = pending
                    if let end { send(["t":"voice", "input_id":input!, "voiced":false, "pos":end]); voiced = false }
                }
            }
        case "draft":
            if incoming == input, let rev = f["revision"] as? Int, rev > revision { revision = rev; draft = f["text"] as? String ?? "" }
        case "reply": if let text = f["text"] as? String { remember("reply", text) }
        case "handoff_status": degraded = f["degraded"] as? Bool ?? true
        case "model_state": preparing = ["thinking","generating","finalizing"].contains(f["state"] as? String)
        case "output_end": preparing = false
        case "floor":
            if incoming == input, let action = f["action"] as? String { setFloor(action, f["gain"] as? Double) }
        case "error": notice = f["message"] as? String ?? "语音服务暂时不可用。"
        case "notice": notice = f["message"] as? String ?? ""
        default: break
        }
    }

    private func remember(_ kind: String, _ text: String) {
        if text.isEmpty { return }
        serial += 1; events.append(["n": serial, "kind": kind, "text": text])
        if events.count > 12 { events.removeFirst() }
    }

    private func mic(_ data: Data, _ level: Double) {
        guard ready, !interrupted, !terminated else { return }
        let start = pos, count = data.count / 2
        pos += count
        guard !muted else { return }
        enqueue(.data(data)); rms = level
        if level > 0.012 {
            if loud == 0 { burstStart = start }
            loud += count; quiet = 0
            if input == nil, loud >= confirm { openInput(burstStart) }
            else if let input, !voiced {
                voiced = true; recentOnset = burstStart; recentEnd = nil
                send(["t":"voice", "input_id":input, "voiced":true, "pos":burstStart])
            }
        } else {
            if input == nil, loud >= short { openInput(burstStart) }
            if loud > 0, recentOnset != nil { recentEnd = start }
            loud = 0; quiet += count
            if let input, voiced, quiet >= silence {
                voiced = false
                send(["t":"voice", "input_id":input, "voiced":false, "pos":pos-quiet])
            }
        }
    }

    private func openInput(_ at: Int) {
        let id = UUID().uuidString; input = id; inputState = "speech"; voiced = true; revision = -1
        send(["t":"input_start","input_id":id,"onset_pos":at])
        if floorMode == "duck" { setFloor("duck", 0.55) }
    }

    private func resetInput() {
        input = nil; inputState = nil; draft = ""; revision = -1; loud = 0; quiet = 0; voiced = false
        recentOnset = nil; recentEnd = nil
        setFloor("unduck", nil)
    }

    private func setFloor(_ command: String, _ gain: Double?) {
        floor = command
        io.playback.floor(pause: command == "pause", gain: command == "duck" ? Float(gain ?? 0.55) : 1)
    }

    private func tick() {
        guard !terminated else { return }
        if ready && !interrupted {
            let s = io.playback.snapshot()
            for receipt in s.receipts { send(receipt) }
            if s.state != playbackState || s.state != "idle" {
                var f: Frame = ["t":"playback", "state":s.state, "pos":pos, "ducked":floor == "duck"]
                if let reason = s.reason { f["reason"] = reason }
                send(f)
            }
            playbackState = s.state
        }
        changed()
    }

    private func send(_ frame: Frame) {
        guard let bytes = try? JSONSerialization.data(withJSONObject: frame),
              let text = String(data: bytes, encoding: .utf8) else { return }
        enqueue(.string(text))
    }

    private func enqueue(_ message: URLSessionWebSocketTask.Message) {
        guard !terminated, socket != nil else { return }
        // An audio callback can be only a few milliseconds. Batch adjacent unsent PCM,
        // keeping sample order on either side of mute, onset and capture boundaries.
        if case .data(let chunk) = message {
            queuedAudioBytes += chunk.count
            if case .data(let tail)? = writeQueue.last, tail.count + chunk.count <= 3200 {
                writeQueue[writeQueue.count - 1] = .data(tail + chunk)
            } else {
                writeQueue.append(message)
            }
        } else {
            writeQueue.append(message)
        }
        guard queuedAudioBytes <= 480_000, writeQueue.count <= 2048 else {
            finish("电话网络积压过久，连接已结束。")
            return
        }
        guard !writing else { return }
        writing = true
        Task { [weak self] in
            guard let self, let ws = self.socket else { return }
            do {
                while !self.terminated, !self.writeQueue.isEmpty {
                    let next = self.writeQueue.removeFirst()
                    if case .data(let bytes) = next { self.queuedAudioBytes -= bytes.count }
                    try await ws.send(next)
                }
            } catch { if !self.terminated { self.finish("语音网络已断开。") } }
            self.writing = false
        }
    }

    func hangup() {
        guard !terminated else { return }
        let ws = socket
        finish(nil, closeSocket: false)
        let network = session
        session = nil
        Task {
            if let ws { try? await ws.send(.string("{\"t\":\"hangup\"}")); ws.cancel(with: .normalClosure, reason: nil) }
            network?.invalidateAndCancel()
        }
    }

    private func finish(_ message: String?, closeSocket: Bool = true) {
        guard !terminated else { return }
        terminated = true; error = message; rms = 0; inputState = nil; preparing = false
        timer?.invalidate(); timer = nil
        for observer in observations { NotificationCenter.default.removeObserver(observer) }
        observations.removeAll()
        io.stop(deactivate: true); reader?.cancel(); reader = nil
        if closeSocket { socket?.cancel(with: .normalClosure, reason: nil); session?.invalidateAndCancel(); session = nil }
        socket = nil; writeQueue.removeAll(); queuedAudioBytes = 0; changed()
    }
}
