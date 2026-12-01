import SwiftUI

@main
struct EstomagoApp: App {
    @StateObject private var host = Host()
    var body: some Scene {
        WindowGroup {
            Group {
                switch host.phase {
                case .ready: HomeView()
                case .checking: ProgressView("正在连接 estómago")
                case .access: AccessLogin(origin: host.origin, completed: { Task { await host.check() } }, failed: { host.error = $0; host.phase = .failed })
                case .login: LoginView()
                case .failed:
                    ContentUnavailableView {
                        Label("暂时连不上 estómago", systemImage: "wifi.exclamationmark")
                    } description: { Text(host.error) } actions: { Button("重新连接") { Task { await host.check() } } }
                }
            }
            .environmentObject(host)
            .task { if host.phase == .checking { await host.check() } }
        }
    }
}

struct LoginView: View {
    @EnvironmentObject var host: Host
    @State private var account = ""
    @State private var password = ""
    @State private var message = ""
    @State private var busy = false
    var body: some View {
        NavigationStack {
            Form {
                Section("登录 estómago") {
                    TextField("账户", text: $account).textInputAutocapitalization(.never).autocorrectionDisabled().textContentType(.username)
                    SecureField("密码", text: $password).textContentType(.password)
                    Button("登录") {
                        busy = true
                        Task {
                            defer { busy = false }
                            do { try await host.login(account.trimmingCharacters(in: .whitespacesAndNewlines), password) }
                            catch HostFailure.login { message = "账户或密码不正确。" }
                            catch { message = error.localizedDescription }
                        }
                    }.disabled(busy || password.isEmpty || account.isEmpty)
                    if !message.isEmpty { Text(message).foregroundStyle(.red) }
                }
            }.navigationTitle("estómago")
        }
    }
}
