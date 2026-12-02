import AVFAudio
import UIKit
import WebKit

@MainActor
final class PhoneBridge: NSObject, WKScriptMessageHandlerWithReply {
    weak var web: WKWebView?
    var onMicrophoneDenied: (() -> Void)?
    private let origin: URL
    private var call: PhoneCall?
    private var publishing = false
    private var dirty = false

    init(origin: URL) { self.origin = origin }

    func trusted(_ frame: WKFrameInfo, in view: WKWebView?) -> Bool {
        let site = frame.securityOrigin
        guard view === web, frame.isMainFrame, site.protocol == origin.scheme, site.host == origin.host else { return false }
        let defaultPort = site.protocol == "https" ? 443 : 80
        return (site.port == 0 ? defaultPort : site.port) == (origin.port ?? defaultPort)
    }

    private func target(_ string: String, token: String, callID: String) -> URL? {
        guard !token.isEmpty, token.utf8.count <= 1024, !callID.isEmpty, callID.count <= 128,
              var url = URLComponents(string: string), url.user == nil, url.password == nil, url.fragment == nil,
              url.path == "/ws/call/" + callID, url.query == nil else { return nil }
        var allowed = url.scheme == "wss" && url.host == "siren.charstarearth.online" && (url.port == nil || url.port == 443)
        #if DEBUG && targetEnvironment(simulator)
        if origin.host == "127.0.0.1" && url.scheme == "ws" && url.host == "127.0.0.1" { allowed = true }
        #endif
        guard allowed else { return nil }
        url.queryItems = [URLQueryItem(name: "token", value: token)]
        return url.url
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage,
                               replyHandler: @escaping (Any?, String?) -> Void) {
        guard trusted(message.frameInfo, in: message.webView), let request = message.body as? [String: Any],
              let action = request["action"] as? String else { replyHandler(nil, "无效的通话页面"); return }
        let id = request["id"] as? String
        if action == "snapshot" {
            replyHandler(call?.snapshot, nil)
            return
        }
        if action == "connect" {
            guard let id, let address = request["url"] as? String, let token = request["token"] as? String,
                  let url = target(address, token: token, callID: id) else { replyHandler(nil, "无效的通话连接"); return }
            if let active = call, !active.ended {
                if active.id == id { replyHandler(active.snapshot, nil) }
                else { replyHandler(nil, "已有一通电话在进行中") }
                return
            }
            let next = PhoneCall(id: id, url: url, muted: request["muted"] as? Bool ?? false) { [weak self] in self?.publish() }
            call = next
            Task {
                do { try await next.connect(); replyHandler(next.snapshot, nil) }
                catch {
                    replyHandler(nil, error.localizedDescription)
                    if let failure = error as? CallMediaError, case .permission = failure { onMicrophoneDenied?() }
                }
            }
            return
        }
        guard let active = call, active.id == id else { replyHandler(nil, "通话已结束"); return }
        switch action {
        case "attach": break
        case "mute": active.setMuted(request["muted"] as? Bool == true)
        case "resume": active.resumeOutput()
        case "hangup": active.hangup()
        default: replyHandler(nil, "未知通话操作"); return
        }
        replyHandler(active.snapshot, nil)
    }

    func publish() {
        guard let web, let top = web.url, let call, top.scheme == origin.scheme, top.host == origin.host,
              top.port == origin.port, UIApplication.shared.applicationState == .active else { return }
        if publishing { dirty = true; return }
        publishing = true
        web.callAsyncJavaScript("window.dispatchEvent(new CustomEvent('est-phone', {detail: snapshot}))",
                                arguments: ["snapshot": call.snapshot], in: nil, in: .page) { [weak self] _ in
            guard let self else { return }
            self.publishing = false
            if self.dirty { self.dirty = false; self.publish() }
        }
    }
}
