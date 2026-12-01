import SwiftUI

struct Message: Decodable, Identifiable {
    struct Revision: Decodable { let content: String; let attachments: [Attachment]? }
    struct Attachment: Decodable { let asset_id: String; let presentation: String; let derived_text: String? }
    struct HeartbeatCard: Decodable { let run_id: String? }
    let id: String
    let sequence: Int
    let speaker: String
    let revision: Revision
    let display_content: String?
    let heartbeat: String?
    let heartbeat_card: HeartbeatCard?
    var text: String { display_content ?? revision.content }
    var visible: Bool {
        ["owner","assistant","system"].contains(speaker)
        && !(speaker == "system" && (heartbeat == "progress" || heartbeat_card?.run_id != nil))
        && (!text.isEmpty || !(revision.attachments ?? []).isEmpty)
    }
}

struct ChatView: View {
    @EnvironmentObject var host: Host
    @Environment(\.scenePhase) var scenePhase
    let reading: Bool
    @State private var messages: [Message] = []
    @State private var error = ""
    @State private var draft = ""
    @State private var sending = false
    @State private var pending: (text: String, key: String)?
    @State private var earlier = false
    @State private var loadingEarlier = false
    @State private var loaded = false
    private let path = "conversations/primary/messages"
    struct Page: Decodable { let messages: [Message]; let has_earlier: Bool? }
    struct Receipt: Decodable { let message: Message }

    var body: some View {
        VStack(spacing: 0) {
            ScrollViewReader { reader in
                ScrollView {
                    LazyVStack(alignment:.leading,spacing:14) {
                        if earlier {
                            Button("更早的消息") { Task { await loadEarlier() } }.disabled(loadingEarlier)
                        }
                        ForEach(messages.filter(\.visible)) { row in
                            HStack {
                                if row.speaker == "owner" { Spacer(minLength: 35) }
                                VStack(alignment: .leading) {
                                    if !row.text.isEmpty { Text(row.text).textSelection(.enabled) }
                                    ForEach(row.revision.attachments ?? [], id: \.asset_id) { item in
                                        if item.presentation == "image" { HostImage(asset: item.asset_id) }
                                        else { Text(item.derived_text ?? (item.presentation == "voice" ? "语音" : "作品")).font(.caption) }
                                    }
                                }.padding(11).background(row.speaker == "owner" ? Color.green.opacity(0.15) : Color.secondary.opacity(0.1), in: RoundedRectangle(cornerRadius:16))
                                if row.speaker != "owner" { Spacer(minLength: 35) }
                            }.id(row.id)
                        }
                    }.padding()
                }
                .defaultScrollAnchor(.bottom)
                .onChange(of: messages.last?.id) { old, new in
                    if let new, old == nil || messages.last?.speaker == "owner" { reader.scrollTo(new, anchor:.bottom) }
                }
            }
            if !error.isEmpty { Text(error).font(.footnote).foregroundStyle(.secondary).padding(.horizontal) }
            HStack(alignment:.bottom) {
                TextField(reading ? "想和char一起读哪本书？" : "回复…", text:$draft, axis:.vertical)
                    .lineLimit(1...7).padding(10).background(.thinMaterial, in: RoundedRectangle(cornerRadius:14))
                    .disabled(sending)
                Button { Task { await send() } } label: { Image(systemName:"arrow.up.circle.fill").font(.title) }
                    .accessibilityLabel("发送").keyboardShortcut(.return,modifiers:.command)
                    .disabled(!loaded || sending || draft.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty)
            }.padding()
        }.navigationTitle(reading ? "共读" : "聊天").navigationBarTitleDisplayMode(.inline)
        .task(id: scenePhase) {
            guard scenePhase == .active else { return }
            while !Task.isCancelled {
                await refresh()
                do { try await Task.sleep(for:.seconds(4)) } catch { return }
            }
        }
    }
    func merge(_ rows: [Message]) {
        var items = Dictionary(uniqueKeysWithValues: messages.map { ($0.id,$0) })
        for row in rows { items[row.id] = row }
        messages = items.values.sorted { $0.sequence < $1.sequence }
    }
    func refresh() async {
        do {
            let page = try await host.get(Page.self,path,["order":"latest","limit":"50","snapshot":"1"])
            try Task.checkCancellation()
            if !loaded { earlier = page.has_earlier ?? (page.messages.count == 50) }
            merge(page.messages); loaded = true
        } catch { if !Task.isCancelled { self.error = error.localizedDescription } }
    }
    func loadEarlier() async {
        guard !loadingEarlier, let boundary = messages.first?.sequence else { return }
        loadingEarlier = true
        defer { loadingEarlier = false }
        do {
            let page = try await host.get(Page.self,path,["before":String(boundary),"limit":"50"])
            merge(page.messages); earlier = page.has_earlier ?? (page.messages.count == 50)
        } catch { self.error = error.localizedDescription }
    }
    func send() async {
        guard !sending else { return }
        let text = draft.replacingOccurrences(of:"\r\n",with:"\n").replacingOccurrences(of:"\r",with:"\n")
        let key = pending?.text == text ? pending!.key : UUID().uuidString
        pending = (text,key); sending = true; error = ""
        defer { sending = false }
        do {
            let data = try await host.request(path, method:"POST",body:["content":text,"kind":"text","client_message_id":key],key:key)
            let receipt = try JSONDecoder().decode(Receipt.self,from:data)
            merge([receipt.message]); draft = ""; pending = nil
        } catch { self.error = error.localizedDescription + " 草稿已保留。" }
    }
}

struct HostImage: View {
    @EnvironmentObject var host: Host
    let asset: String
    @State private var image: UIImage?
    @State private var error: String?
    var body: some View {
        Group {
            if let image { Image(uiImage:image).resizable().scaledToFit().frame(maxHeight:300) }
            else if let error { Text(error).font(.caption) }
            else { ProgressView() }
        }.task(id:asset) {
            do {
                let data = try await host.request("assets/\(asset)/content",query:["view":"image"])
                guard let decoded = UIImage(data:data) else { throw HostFailure.malformed }
                image = decoded
            } catch { if !Task.isCancelled { self.error = error.localizedDescription } }
        }
    }
}
