import AVFAudio
import Foundation

/// Siren playback receipts use rendered source samples, including after a pause or a route change.
final class PhonePlayback: @unchecked Sendable {
    typealias Frame = [String: Any]
    private final class Segment {
        let response: String, id: String, attempt: String
        let rate: Int
        var samples = [Float]()
        var position = 0.0
        var nextPacket = 0
        var end = false
        var failure: String?
        var done = false
        init(_ response: String, _ id: String, _ attempt: String, _ rate: Int) {
            self.response = response; self.id = id; self.attempt = attempt; self.rate = rate
        }
        func receipt(_ type: String) -> Frame {
            ["t": type, "response_id": response, "segment_id": id, "attempt_id": attempt,
             "played_samples": min(samples.count, Int(position))]
        }
    }
    static let rate = 24_000.0
    private let lock = NSLock()
    private var queue = [Segment]()
    private var dropped = [String]()
    private var paused = false
    private var gain: Float = 1, target: Float = 1
    private var buffered = false

    func push(_ data: Data, header: Frame) -> Bool {
        guard let id = header["segment_id"] as? String, let response = header["response_id"] as? String,
              let attempt = header["attempt_id"] as? String, let rate = header["rate"] as? Int,
              (8000...96000).contains(rate), let sequence = header["sequence"] as? Int,
              header["bytes"] as? Int == data.count, !data.isEmpty, data.count.isMultiple(of: 2) else { return false }
        let floats = data.withUnsafeBytes { raw in
            (0..<(raw.count / 2)).map { Float(Int16(littleEndian: raw.loadUnaligned(fromByteOffset: $0 * 2, as: Int16.self))) / 32768 }
        }
        lock.lock(); defer { lock.unlock() }
        if dropped.contains(response) { return true }
        let segment: Segment
        if let existing = queue.first(where: { $0.id == id }) { segment = existing }
        else { segment = Segment(response, id, attempt, rate); queue.append(segment) }
        guard segment.attempt == attempt, segment.rate == rate, !segment.end,
              sequence == segment.nextPacket else { return false }
        segment.nextPacket += 1
        segment.samples.append(contentsOf: floats)
        return true
    }

    func end(_ f: Frame, failed: Bool) -> Frame? {
        guard let id = f["segment_id"] as? String, let response = f["response_id"] as? String else { return nil }
        lock.lock(); defer { lock.unlock() }
        if dropped.contains(response) { return nil }
        guard let segment = queue.first(where: { $0.id == id }) else {
            return ["t": "playback_failed", "segment_id": id, "response_id": response, "attempt_id": f["attempt_id"] ?? NSNull(),
                    "played_samples": 0, "code": f["code"] ?? "missing_audio"]
        }
        guard f["attempt_id"] as? String == segment.attempt else { return nil }
        segment.end = true
        if failed { segment.failure = f["code"] as? String ?? "tts_failed" }
        else if (f["total_samples"] as? Int) != segment.samples.count { segment.failure = "incomplete_segment" }
        else if let completeness = f["completeness"] as? String, completeness != "complete" { segment.failure = completeness }
        return nil
    }

    func drop(_ response: String) {
        lock.lock(); defer { lock.unlock() }
        dropped.append(response)
        if dropped.count > 64 { dropped.removeFirst() }
        queue.removeAll { $0.response == response }
    }

    func floor(pause: Bool, gain: Float) {
        lock.lock(); defer { lock.unlock() }
        paused = pause; target = min(1, max(0.05, gain))
    }

    func render(_ count: Int, _ output: UnsafeMutablePointer<AudioBufferList>) {
        let buffers = UnsafeMutableAudioBufferListPointer(output)
        for b in buffers { if let data = b.mData { memset(data, 0, Int(b.mDataByteSize)) } }
        guard let out = buffers.first?.mData?.assumingMemoryBound(to: Float.self), lock.try() else { return }
        defer { lock.unlock() }
        guard !paused else { return }
        var written = 0
        for segment in queue where !segment.done && written < count {
            let step = Double(segment.rate) / Self.rate
            if !buffered {
                guard segment.end || Double(segment.samples.count) - segment.position >= Double(segment.rate) * 0.10 else { break }
                buffered = true
            }
            while written < count, segment.position < Double(segment.samples.count) {
                let i = Int(segment.position), fraction = Float(segment.position - Double(i))
                if fraction != 0 && i + 1 >= segment.samples.count && !segment.end { break }
                let first = segment.samples[i]
                let next = i + 1 < segment.samples.count ? segment.samples[i+1] : first
                gain += (target - gain) * 0.002
                out[written] = (first + (next - first) * fraction) * gain
                written += 1; segment.position += step
            }
            if segment.end && segment.position >= Double(segment.samples.count) { segment.done = true; continue }
            if written < count { buffered = false }
            break
        }
        if !queue.contains(where: { !$0.done }) { buffered = false }
    }

    func snapshot() -> (receipts: [Frame], state: String, reason: String?) {
        lock.lock(); defer { lock.unlock() }
        var receipts: [Frame] = []
        for segment in queue where segment.done {
            var row = segment.receipt(segment.failure == nil ? "playback_drained" : "playback_failed")
            if let failure = segment.failure { row["code"] = failure }
            receipts.append(row)
        }
        queue.removeAll(where: { $0.done })
        guard let head = queue.first else { return (receipts, "idle", nil) }
        var progress = head.receipt("playback_progress")
        progress["unplayed_ms"] = Int(queue.reduce(0.0) {
            $0 + max(0, Double($1.samples.count) - $1.position) * 1000 / Double($1.rate)
        })
        receipts.append(progress)
        return (receipts, paused || !buffered ? "paused" : "playing", paused ? "user_speaking" : buffered ? nil : "buffer_underrun")
    }
}
