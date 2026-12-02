import AVFoundation
import UIKit

/// A silent local copy of the original hand-drawn animation. Native playback
/// is independent of WebKit scheduling, Cloudflare redirects and page load time.
final class Welcome: UIView {
    private let artwork = UIImageView(image: UIImage(named: "WelcomeStill.jpg"))
    private let video = AVPlayerLayer()
    private var ready: NSKeyValueObservation?
    private var progress: Any?
    private var finished = false
    var onEvent: ((String) -> Void)?

    override init(frame: CGRect) {
        super.init(frame: frame)
        isUserInteractionEnabled = false
        backgroundColor = UIColor(red: 0.973, green: 0.957, blue: 0.929, alpha: 1)
        artwork.contentMode = .scaleAspectFill
        artwork.clipsToBounds = true
        addSubview(artwork)
        layer.addSublayer(video)
        video.videoGravity = .resizeAspectFill
        video.isHidden = true
        guard let url = Bundle.main.url(forResource: "Welcome", withExtension: "mp4") else { return }
        let item = AVPlayerItem(url: url)
        let player = AVPlayer(playerItem: item)
        player.isMuted = true
        player.actionAtItemEnd = .pause
        video.player = player
        ready = video.observe(\.isReadyForDisplay, options: [.new]) { [weak self] _, _ in
            Task { @MainActor in self?.updateFrameVisibility() }
        }
        progress = player.addBoundaryTimeObserver(forTimes: [NSValue(time: CMTime(seconds: 3.8, preferredTimescale: 600))],
                                                   queue: .main) { [weak self] in
            Task { @MainActor in self?.updateFrameVisibility(report: true) }
        }
        NotificationCenter.default.addObserver(self, selector: #selector(end), name: AVPlayerItem.didPlayToEndTimeNotification, object: item)
        NotificationCenter.default.addObserver(self, selector: #selector(end), name: AVPlayerItem.failedToPlayToEndTimeNotification, object: item)
        NotificationCenter.default.addObserver(self, selector: #selector(playIfVisible), name: UIApplication.didBecomeActiveNotification, object: nil)
    }
    required init?(coder: NSCoder) { fatalError("Use init(frame:)") }

    override func layoutSubviews() {
        super.layoutSubviews()
        artwork.frame = bounds
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        video.frame = bounds
        CATransaction.commit()
    }
    override func didMoveToWindow() {
        super.didMoveToWindow()
        if window == nil { video.player?.pause() } else { playIfVisible() }
    }
    @objc private func playIfVisible() {
        guard !finished, window != nil, UIApplication.shared.applicationState == .active else { return }
        if UIAccessibility.isReduceMotionEnabled || video.player == nil { end(); return }
        video.player?.play()
    }
    private func updateFrameVisibility(report: Bool = false) {
        guard video.isReadyForDisplay else { return }
        video.isHidden = false
        if report && window != nil { onEvent?("playing") }
    }
    @objc private func end() {
        guard !finished else { return }
        finished = true
        onEvent?("finished")
    }
    deinit { if let progress { video.player?.removeTimeObserver(progress) } }
}
