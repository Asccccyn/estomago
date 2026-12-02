import UIKit
import WebKit

final class SiteController: UIViewController, WKNavigationDelegate, WKUIDelegate, WKDownloadDelegate {
    let web: WKWebView
    private let phone: PhoneBridge?
    private var downloads: [ObjectIdentifier: URL] = [:]

    private let entry: URL?
    private var curtain: Welcome?
    private var movieEnded = false
    private var siteReady = false
    private var loadingWatchdog: Task<Void, Never>?
    private let retry = UIButton(type: .system)
    private var evidence: [String: String] = [:]

    init(configuration: WKWebViewConfiguration, entry: URL? = nil) {
        self.entry = entry
        phone = entry.map(PhoneBridge.init(origin:))
        web = WKWebView(frame: .zero, configuration: configuration)
        super.init(nibName: nil, bundle: nil)
        if let phone {
            phone.web = web
            phone.onMicrophoneDenied = { [weak self] in self?.showMicrophoneSettings() }
            configuration.userContentController.addScriptMessageHandler(phone, contentWorld: .page, name: "estPhone")
        }
        web.navigationDelegate = self
        web.uiDelegate = self
        web.allowsBackForwardNavigationGestures = entry == nil
        web.scrollView.contentInsetAdjustmentBehavior = .never
        web.scrollView.automaticallyAdjustsScrollIndicatorInsets = false
        web.underPageBackgroundColor = UIColor(red: 0.97, green: 0.96, blue: 0.93, alpha: 1)
    }
    required init?(coder: NSCoder) { fatalError("Use init(configuration:)") }
    override func loadView() {
        view = UIView()
        view.backgroundColor = UIColor(red: 0.97, green: 0.96, blue: 0.93, alpha: 1)
        addFullScreen(web)
        guard entry != nil else { return }
        let intro = Welcome(frame: view.bounds)
        intro.onEvent = { [weak self] event in
            guard let self else { return }
            self.note(event == "playing" ? "introPlayed" : "intro", event)
            if event == "finished" {
                self.movieEnded = true
                self.revealIfReady()
                if !self.siteReady { self.retry.isHidden = false }
            }
        }
        curtain = intro
        addFullScreen(intro)
        retry.configuration = .tinted()
        retry.setTitle("正在连接 · 重新加载", for: .normal)
        retry.addAction(UIAction { [weak self] _ in self?.startSite() }, for: .touchUpInside)
        retry.isHidden = true
        retry.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(retry)
        NSLayoutConstraint.activate([
            retry.centerXAnchor.constraint(equalTo: view.centerXAnchor),
            retry.bottomAnchor.constraint(equalTo: view.safeAreaLayoutGuide.bottomAnchor, constant: -28)
        ])
    }
    private func addFullScreen(_ child: UIView) {
        child.frame = view.bounds
        child.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        view.addSubview(child)
    }
    private func note(_ key: String, _ value: String) {
        guard entry != nil else { return }
        evidence[key] = value
        // Fixed stage names and aggregate layout facts only; no URL, cookie, input or page content.
        let file = URL.cachesDirectory.appending(path: "estomago-startup.json")
        if let data = try? JSONEncoder().encode(evidence) { try? data.write(to: file, options: .atomic) }
    }
    func startSite() {
        guard let entry else { return }
        loadViewIfNeeded()
        note("site", "request")
        web.load(URLRequest(url: entry, cachePolicy: .reloadRevalidatingCacheData, timeoutInterval: 30))
        loadingWatchdog?.cancel()
        loadingWatchdog = Task { [weak self] in
            do { try await Task.sleep(for: .seconds(20)) } catch { return }
            guard let self, self.curtain != nil else { return }
            // Never consume the intro's play time while the phone is locked or another app is active.
            if !self.siteReady { self.retry.isHidden = false }
        }
    }
    private func revealIfReady() {
        guard movieEnded, siteReady else { return }
        loadingWatchdog?.cancel()
        curtain?.removeFromSuperview()
        curtain = nil
        retry.isHidden = true
    }
    func webView(_ webView: WKWebView, didCommit navigation: WKNavigation!) {
        note("site", "committed")
    }
    override func viewSafeAreaInsetsDidChange() {
        super.viewSafeAreaInsetsDidChange()
        syncCalendarInsets()
    }

    private func syncCalendarInsets() {
        guard let url = web.url, let entry, url.scheme == entry.scheme,
              url.host == entry.host, url.port == entry.port,
              url.path == "/home/calendar.html" || (url.path == "/home/feature.html" &&
                URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems?.contains(URLQueryItem(name: "feature", value: "calendar")) == true)
        else { return }
        let inset = web.safeAreaInsets
        let values = [inset.top, inset.right, inset.bottom, inset.left].map { Int(ceil($0)) }
        web.evaluateJavaScript("""
            if (document.getElementById('journal')) {
              document.documentElement.classList.add('native-shell');
              ['top','right','bottom','left'].forEach((side,i) =>
                document.documentElement.style.setProperty('--window-'+side, (\(values))[i]+'px'));
            }
            """, completionHandler: nil)
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        syncCalendarInsets()
        guard let entry else { return }
        let sameSite = web.url?.host == entry.host
        let path = web.url?.path
        note("site", sameSite ? (path == "/" || path == "/home/index.html" ? "home" : path == "/chat" ? "chat" : path == "/login" ? "login" : "other") : "access")
        siteReady = true
        revealIfReady()
        guard sameSite, path == "/" || path == "/home/index.html" else { return }
        web.evaluateJavaScript("""
            (() => {
              const home = document.querySelector('#seasons'), rect = home?.getBoundingClientRect();
              return [rect?.width === innerWidth && rect?.height === innerHeight,
                document.querySelectorAll('.cat-nav-button').length,
                document.querySelectorAll('[data-animal=raccoon]').length,
                document.querySelector('#panorama')?.naturalWidth || 0].join(',');
            })()
        """) { [weak self] value, _ in
            if let facts = value as? String, facts.range(of: #"^(true|false),\d+,\d+,\d+$"#, options: .regularExpression) != nil {
                self?.note("homeLayout", facts)
            }
        }
    }
    override var prefersStatusBarHidden: Bool { true }
    override var prefersHomeIndicatorAutoHidden: Bool { true }

    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
                 for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        guard action.targetFrame == nil, presentedViewController == nil else { return nil }
        let child = SiteController(configuration: configuration)
        let nav = UINavigationController(rootViewController: child)
        child.navigationItem.rightBarButtonItem = UIBarButtonItem(systemItem: .close, primaryAction: UIAction { [weak nav] _ in nav?.dismiss(animated: true) })
        present(nav, animated: true)
        return child.web
    }
    func webView(_ view: WKWebView, requestMediaCapturePermissionFor origin: WKSecurityOrigin,
                 initiatedByFrame frame: WKFrameInfo, type: WKMediaCaptureType,
                 decisionHandler: @escaping (WKPermissionDecision) -> Void) {
        guard type == .microphone, phone?.trusted(frame, in: view) == true,
              origin.host == frame.securityOrigin.host, origin.protocol == frame.securityOrigin.protocol,
              origin.port == frame.securityOrigin.port else { decisionHandler(.prompt); return }
        Task {
            let allowed = await CallMicrophone.allowed()
            decisionHandler(allowed ? .grant : .deny)
            if !allowed { showMicrophoneSettings() }
        }
    }

    private func showMicrophoneSettings() {
        guard presentedViewController == nil, UIApplication.shared.applicationState == .active else { return }
        let alert = UIAlertController(title: "麦克风权限已关闭", message: "在 iPhone 设置中允许 estómago 使用麦克风后即可接通。", preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "打开设置", style: .default) { _ in
            if let url = URL(string: UIApplication.openSettingsURLString) { UIApplication.shared.open(url) }
        })
        alert.addAction(UIAlertAction(title: "取消", style: .cancel))
        present(alert, animated: true)
    }

    func webViewDidClose(_ webView: WKWebView) { navigationController?.dismiss(animated: true) }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        decisionHandler(action.shouldPerformDownload ? .download : .allow)
    }
    func webView(_ webView: WKWebView, decidePolicyFor response: WKNavigationResponse,
                 decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void) {
        let disposition = (response.response as? HTTPURLResponse)?.value(forHTTPHeaderField: "Content-Disposition")
        decisionHandler(response.canShowMIMEType && disposition?.lowercased().hasPrefix("attachment") != true ? .allow : .download)
    }
    func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) { download.delegate = self }
    func webView(_ webView: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload) { download.delegate = self }

    func download(_ download: WKDownload, decideDestinationUsing response: URLResponse, suggestedFilename: String,
                  completionHandler: @escaping (URL?) -> Void) {
        let directory = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
        do {
            try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
            let name = (suggestedFilename as NSString).lastPathComponent
            let url = directory.appending(path: ["",".","..","/"].contains(name) ? "附件" : name)
            downloads[ObjectIdentifier(download)] = url
            completionHandler(url)
        } catch { completionHandler(nil) }
    }
    func downloadDidFinish(_ download: WKDownload) {
        guard let url = downloads.removeValue(forKey: ObjectIdentifier(download)) else { return }
        let share = UIActivityViewController(activityItems: [url], applicationActivities: nil)
        share.completionWithItemsHandler = { _, _, _, _ in try? FileManager.default.removeItem(at: url.deletingLastPathComponent()) }
        share.popoverPresentationController?.sourceView = view
        present(share, animated: true)
    }
    func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) {
        if let url = downloads.removeValue(forKey: ObjectIdentifier(download)) {
            try? FileManager.default.removeItem(at: url.deletingLastPathComponent())
        }
        showMessage(error.localizedDescription)
    }

    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
        showMessage(message, done: completionHandler)
    }
    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        guard presentedViewController == nil else { completionHandler(false); return }
        let dialog = UIAlertController(title: frame.securityOrigin.host, message: message, preferredStyle: .alert)
        dialog.addAction(UIAlertAction(title: "取消", style: .cancel) { _ in completionHandler(false) })
        dialog.addAction(UIAlertAction(title: "确定", style: .default) { _ in completionHandler(true) })
        present(dialog, animated: true)
    }
    func webView(_ webView: WKWebView, runJavaScriptTextInputPanelWithPrompt prompt: String, defaultText: String?,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (String?) -> Void) {
        guard presentedViewController == nil else { completionHandler(nil); return }
        let dialog = UIAlertController(title: frame.securityOrigin.host, message: prompt, preferredStyle: .alert)
        dialog.addTextField { $0.text = defaultText }
        dialog.addAction(UIAlertAction(title: "取消", style: .cancel) { _ in completionHandler(nil) })
        dialog.addAction(UIAlertAction(title: "确定", style: .default) { [weak dialog] _ in completionHandler(dialog?.textFields?.first?.text) })
        present(dialog, animated: true)
    }
    private func showMessage(_ message: String, done: @escaping () -> Void = {}) {
        guard presentedViewController == nil else { done(); return }
        let dialog = UIAlertController(title: web.url?.host, message: message, preferredStyle: .alert)
        dialog.addAction(UIAlertAction(title: "好", style: .default) { _ in done() })
        present(dialog, animated: true)
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        guard (error as NSError).domain == NSURLErrorDomain, (error as NSError).code != NSURLErrorCancelled,
              presentedViewController == nil else { return }
        note("site", "networkError-\((error as NSError).code)")
        let target = (error as NSError).userInfo[NSURLErrorFailingURLErrorKey] as? URL
        let dialog = UIAlertController(title: "暂时无法打开网页", message: error.localizedDescription, preferredStyle: .alert)
        dialog.addAction(UIAlertAction(title: "重试", style: .default) { [weak web] _ in
            if let target, target.scheme == "https" { web?.load(URLRequest(url: target)) } else { web?.reload() }
        })
        present(dialog, animated: true)
    }
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { webView.reload() }
}
