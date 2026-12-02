import SwiftUI
import WebKit

@main
struct EstomagoApp: App {
    var body: some Scene {
        WindowGroup {
            SiteView()
                .ignoresSafeArea(.container)
                .statusBarHidden(true)
                .persistentSystemOverlays(.hidden)
        }
    }
}

private struct SiteView: UIViewControllerRepresentable {
    func makeUIViewController(context: Context) -> SiteController {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .default()
        config.allowsInlineMediaPlayback = true
        config.mediaTypesRequiringUserActionForPlayback = []
        let origin = Self.siteOrigin
        let controller = SiteController(configuration: config, entry: origin)
        Task {
            if origin.scheme == "https" {
                await Self.migrateLogin(to: config.websiteDataStore.httpCookieStore, for: origin)
            }
            controller.startSite()
        }
        return controller
    }

    private static var siteOrigin: URL {
        #if DEBUG && targetEnvironment(simulator)
        if let value = ProcessInfo.processInfo.environment["ESTOMAGO_SIMULATOR_ORIGIN"],
           let url = URL(string: value), url.scheme == "http",
           url.host == "127.0.0.1", url.user == nil, url.password == nil {
            return url
        }
        #endif
        return URL(string: "https://charstarearth.online")!
    }

    func updateUIViewController(_ controller: SiteController, context: Context) {}

    // The first native build authenticated with URLSession. Preserve that session
    // during the in-place update. After this one transfer WebKit owns its cookies.
    @MainActor
    private static func migrateLogin(to store: WKHTTPCookieStore, for origin: URL) async {
        let key = "didMigrateHostSessionToWebKit"
        guard !UserDefaults.standard.bool(forKey: key) else { return }
        let existing = await store.allCookies()
        for cookie in HTTPCookieStorage.shared.cookies(for: origin) ?? [] {
            guard ["estomago_session", "CF_Authorization"].contains(cookie.name),
                  !existing.contains(where: { $0.name == cookie.name && $0.path == cookie.path && $0.domain == cookie.domain }) else { continue }
            await store.setCookie(cookie)
        }
        UserDefaults.standard.set(true, forKey: key)
    }
}
