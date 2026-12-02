import AVFAudio
import Foundation
import OSLog

enum CallMediaError: LocalizedError {
    case device, permission, protocolMismatch
    var errorDescription: String? {
        switch self {
        case .device: return "手机的通话音频设备暂时不可用。"
        case .permission: return "请在 iPhone 设置中为 estómago 打开麦克风。"
        case .protocolMismatch: return "语音服务与 App 的通话协议不兼容。"
        }
    }
}

@MainActor
enum CallMicrophone {
    private static var pending: Task<Bool, Never>?
    static func allowed() async -> Bool {
        switch AVAudioApplication.shared.recordPermission {
        case .granted: return true
        case .denied: return false
        case .undetermined:
            if let pending { return await pending.value }
            let task = Task { await AVAudioApplication.requestRecordPermission() }
            pending = task
            let result = await task.value
            pending = nil
            return result
        @unknown default: return false
        }
    }
}

/// VPIO can negotiate its final hardware format only after the graph has started.
private final class CaptureResampler: @unchecked Sendable {
    private let format: AVAudioFormat
    private var converter: AVAudioConverter?

    init(_ format: AVAudioFormat) { self.format = format }

    func convert(_ captured: AVAudioPCMBuffer) -> (Data, Double)? {
        let input = captured.format
        guard input.sampleRate > 0, input.channelCount > 0 else { return nil }
        if converter?.inputFormat != input { converter = AVAudioConverter(from: input, to: format) }
        guard let converter else { return nil }
        let capacity = AVAudioFrameCount(ceil(Double(captured.frameLength) * 16000 / input.sampleRate) + 32)
        guard let output = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: capacity) else { return nil }
        var supplied = false, error: NSError?
        let status = converter.convert(to: output, error: &error) { _, flag in
            if supplied { flag.pointee = .noDataNow; return nil }
            supplied = true; flag.pointee = .haveData; return captured
        }
        guard status != .error, output.frameLength > 0, let samples = output.int16ChannelData?[0] else { return nil }
        let length = Int(output.frameLength)
        var energy = 0.0
        for i in 0..<length {
            let value = Double(samples[i]) / 32768
            energy += value * value
        }
        return (Data(bytes: samples, count: length * 2), sqrt(energy / Double(length)))
    }
}

@MainActor
final class PhoneAudio {
    private let log = Logger(subsystem: "net.owner.estomago", category: "CallAudio")
    private var engine: AVAudioEngine?
    private var generation = 0
    private var hasTap = false
    private var ownsSession = false
    let playback = PhonePlayback()

    func start(_ uplink: @escaping (Data, Double) -> Void) throws {
        stop(deactivate: false)
        let session = AVAudioSession.sharedInstance()
        try session.setCategory(.playAndRecord, mode: .voiceChat, options: [.allowBluetoothHFP, .defaultToSpeaker])
        try session.setPreferredIOBufferDuration(0.02)
        try session.setActive(true)
        ownsSession = true
        let engine = AVAudioEngine()
        self.engine = engine
        let mic = engine.inputNode
        // Both directions traverse the voice-processing I/O unit so its echo canceller hears the actual far-end reference.
        do {
            try mic.setVoiceProcessingEnabled(true)
        } catch {
            let failure = error as NSError
            log.error("Voice processing unavailable: \(failure.domain, privacy: .public) \(failure.code)")
            throw error
        }
        guard mic.isVoiceProcessingEnabled else { throw CallMediaError.device }
        let input = mic.outputFormat(forBus: 0)
        let inputPorts = session.currentRoute.inputs.map { $0.portType.rawValue }.joined(separator: ",")
        let outputPorts = session.currentRoute.outputs.map { $0.portType.rawValue }.joined(separator: ",")
        log.info("Voice processing active. Input \(inputPorts, privacy: .public) output \(outputPorts, privacy: .public) rate \(input.sampleRate) channels \(input.channelCount)")
        guard let pcm = AVAudioFormat(commonFormat: .pcmFormatInt16, sampleRate: 16000, channels: 1, interleaved: false),
              let speaker = AVAudioFormat(standardFormatWithSampleRate: PhonePlayback.rate, channels: 1) else { throw CallMediaError.device }
        let playback = self.playback
        let source = AVAudioSourceNode(format: speaker) { _, _, frameCount, buffers in
            playback.render(Int(frameCount), buffers)
            return noErr
        }
        engine.attach(source)
        engine.connect(source, to: engine.mainMixerNode, format: speaker)
        let epoch = generation
        let converter = CaptureResampler(pcm)
        mic.installTap(onBus: 0, bufferSize: 960, format: nil) { [weak self] captured, _ in
            guard let (bytes, level) = converter.convert(captured) else { return }
            DispatchQueue.main.async { [weak self] in
                guard self?.generation == epoch else { return }
                uplink(bytes, level)
            }
        }
        hasTap = true
        engine.prepare()
        try engine.start()
    }

    var running: Bool { engine?.isRunning == true }
    func stop(deactivate: Bool) {
        generation += 1
        if let engine {
            engine.stop()
            if hasTap { engine.inputNode.removeTap(onBus: 0); hasTap = false }
            self.engine = nil
        }
        if deactivate && ownsSession {
            try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
            ownsSession = false
        }
    }
}
