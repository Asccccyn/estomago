import SwiftUI
import WebKit

/// Only the access provider's interactive login uses WebKit. Product screens use the Host API.
enum HostFailure: LocalizedError {
    case access, login, response(Int, String), malformed
    var errorDescription: String? {
        switch self {
        case .access: "请先通过站点访问验证。"
        case .login: "请登录 estómago。"
        case let .response(code, message): message.isEmpty ? "服务器返回了 \(code)。" : message
        case .malformed: "服务返回的数据格式有误。"
        }
    }
}

private final class NoRedirect: NSObject, URLSessionTaskDelegate {
    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
        completionHandler(nil)
    }
}

@MainActor
final class Host: ObservableObject {
    enum Phase { case checking, access, login, ready, failed }
    @Published var phase: Phase = .checking
    @Published var error = ""
    let origin = URL(string: "https://charstarearth.online")!
    private let session: URLSession
    init() {
        let configuration = URLSessionConfiguration.default
        configuration.urlCache = nil
        configuration.timeoutIntervalForRequest = 25
        configuration.requestCachePolicy = .reloadIgnoringLocalCacheData
        session = URLSession(configuration: configuration, delegate: NoRedirect(), delegateQueue: nil)
    }
    func url(_ path: String, _ query: [String: String] = [:]) -> URL {
        var components = URLComponents(url: origin.appending(path: "api/v1").appending(path: path), resolvingAgainstBaseURL: false)!
        if !query.isEmpty { components.queryItems = query.sorted { $0.key < $1.key }.map(URLQueryItem.init) }
        return components.url!
    }
    func request(_ path: String, query: [String: String] = [:], method: String = "GET",
                 body: [String: Any]? = nil, key: String? = nil, revision: Int? = nil) async throws -> Data {
        var request = URLRequest(url: url(path, query))
        request.httpMethod = method
        if let body {
            request.httpBody = try JSONSerialization.data(withJSONObject: body)
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        }
        if method != "GET" { request.setValue(origin.absoluteString, forHTTPHeaderField: "Origin") }
        request.setValue(key, forHTTPHeaderField: "Idempotency-Key")
        if let revision { request.setValue("\"\(revision)\"", forHTTPHeaderField: "If-Match") }
        let (data, raw) = try await session.data(for: request)
        guard let response = raw as? HTTPURLResponse else { throw HostFailure.malformed }
        if (300..<400).contains(response.statusCode), let location = response.value(forHTTPHeaderField: "Location"),
           let dest = URL(string: location, relativeTo: origin),
           dest.host?.hasSuffix(".cloudflareaccess.com") == true || dest.path.hasPrefix("/cdn-cgi/access/") {
            phase = .access
            throw HostFailure.access
        }
        if response.statusCode == 401 { phase = .login; throw HostFailure.login }
        guard (200..<300).contains(response.statusCode) else {
            let payload = try? JSONSerialization.jsonObject(with: data) as? [String: Any]
            let detail = payload?["error"] as? [String: Any]
            throw HostFailure.response(response.statusCode, detail?["message"] as? String ?? "")
        }
        return data
    }
    func get<T: Decodable>(_ type: T.Type, _ path: String, _ query: [String: String] = [:]) async throws -> T {
        try JSONDecoder().decode(type, from: await request(path, query: query))
    }
    func check() async {
        phase = .checking
        error = ""
        do {
            struct Session: Decodable { let authenticated: Bool }
            let reply = try await get(Session.self, "auth/session")
            phase = reply.authenticated ? .ready : .login
        } catch {
            if phase == .checking { self.error = error.localizedDescription; phase = .failed }
        }
    }
    func login(_ account: String, _ password: String) async throws {
        struct Receipt: Decodable { let ok: Bool }
        let data = try await request("auth/login", method: "POST", body: ["username": account, "password": password])
        guard try JSONDecoder().decode(Receipt.self, from: data).ok else { throw HostFailure.malformed }
        await check()
    }
}

struct AccessLogin: UIViewRepresentable {
    let origin: URL
    let completed: () -> Void
    let failed: (String) -> Void
    func makeCoordinator() -> Coordinator { Coordinator(self) }
    func makeUIView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        let web = WKWebView(frame: .zero, configuration: config)
        web.navigationDelegate = context.coordinator
        web.load(URLRequest(url: origin.appending(path: "health/live")))
        return web
    }
    func updateUIView(_ view: WKWebView, context: Context) {}
    final class Coordinator: NSObject, WKNavigationDelegate {
        let owner: AccessLogin
        init(_ owner: AccessLogin) { self.owner = owner }
        func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
            guard let page = webView.url, page.scheme == owner.origin.scheme,
                  page.host == owner.origin.host, page.path == "/health/live" else { return }
            webView.configuration.websiteDataStore.httpCookieStore.getAllCookies { cookies in
                guard let host = page.host else { return }
                let scoped = cookies.filter { cookie in
                    let domain = cookie.domain.trimmingCharacters(in: CharacterSet(charactersIn: "."))
                    return cookie.name == "CF_Authorization" && cookie.isSecure && (domain == host || host.hasSuffix("." + domain))
                }
                guard !scoped.isEmpty else { self.owner.failed("未取得站点访问授权。请重新验证。"); return }
                scoped.forEach(HTTPCookieStorage.shared.setCookie)
                self.owner.completed()
            }
        }
        func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
            if (error as NSError).code != NSURLErrorCancelled { owner.failed(error.localizedDescription) }
        }
    }
}
