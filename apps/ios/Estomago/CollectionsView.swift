import SwiftUI

private enum CollectionTab: String, CaseIterable {
    case photos = "重要照片", screens = "聊天截图", stickers = "表情包", creations = "作品", archives = "对话存档"
    case moments = "朋友圈", livingRoom = "客厅", future = "待投递", used = "已使用"
    var path:String {
        switch self {
        case .photos: "content/albums/important_photos/entries"
        case .screens: "content/albums/chat_screenshots/entries"
        case .stickers: "content/albums/stickers/entries"
        case .creations: "content/creations"
        case .archives: "archives"
        case .moments: "content/posts"
        case .livingRoom: "content/moments-external"
        case .future,.used: "content/future-notes"
        }
    }
}
private struct CollectionRecord: Decodable, Identifiable {
    struct Block:Decodable, Identifiable { let id:String; let source_label:String; let text:String?; let status:String; let asset_ids:[String]? }
    let id:String
    let title:String?, body:String?, note:String?, caption:String?, meaning:String?, created_at:String?
    let kind:String?, asset_id:String?, work_asset_id:String?, work_kind:String?, asset_ids:[String]?, blocks:[Block]?
}
struct CollectionsView:View {
    let destination:Destination
    @State private var tab:CollectionTab
    init(destination:Destination) {
        self.destination = destination
        _tab = State(initialValue:destination == .album ? .photos : destination == .moments ? .moments : .future)
    }
    var body:some View {
        VStack {
            Picker(destination.rawValue,selection:$tab) {
                let options:[CollectionTab] = destination == .album ? [.photos,.screens,.stickers,.creations,.archives] : destination == .moments ? [.moments,.livingRoom] : [.future,.used]
                ForEach(options,id:\.self) { Text($0.rawValue).tag($0) }
            }.pickerStyle(.menu)
            CollectionList(tab:tab,heartbeat:destination == .heartbeat).id(tab)
        }.navigationTitle(destination.rawValue)
    }
}
private struct CollectionList:View {
    struct Page:Decodable { let items:[CollectionRecord]; let next_cursor:String? }
    struct Heartbeat:Decodable { let date:String; let mode:String; let available_numbers:[Int]; let delivered_numbers:[Int] }
    @EnvironmentObject var host:Host
    let tab:CollectionTab
    let heartbeat:Bool
    @State private var state:Heartbeat?
    @State private var heartbeatError = ""
    @State private var rows:[CollectionRecord] = []
    @State private var next:String?
    @State private var busy = false
    @State private var loaded = false
    @State private var error = ""
    var body:some View {
        List {
            if let state {
                Section(state.date) {
                    LabeledContent("可抽卡牌",value:"\(state.available_numbers.count)")
                    LabeledContent("已送达",value:"\(state.delivered_numbers.count)")
                }
            }
            if !heartbeatError.isEmpty { Text(heartbeatError) }
            ForEach(rows) { row in
                VStack(alignment:.leading,spacing:8) {
                    if let title = row.title ?? row.caption ?? row.note { Text(title).font(.headline) }
                    if let text = row.body ?? row.meaning { Text(text).textSelection(.enabled) }
                    if let id = row.asset_id ?? (row.work_kind == "image" ? row.work_asset_id : nil) { HostImage(asset:id) }
                    ForEach(row.asset_ids ?? [],id:\.self) { HostImage(asset:$0) }
                    ForEach(row.blocks ?? []) { block in
                        DisclosureGroup(block.source_label) {
                            if block.status == "available" {
                                if let text = block.text { Text(text).textSelection(.enabled) }
                                ForEach(block.asset_ids ?? [],id:\.self) { HostImage(asset:$0) }
                            } else { Text("来源暂不可用") }
                        }
                    }
                    if let date = row.created_at { Text(date.prefix(10)).font(.caption).foregroundStyle(.secondary) }
                }.padding(.vertical,4)
            }
            if let next { Button("加载更多") { Task { await load(cursor:next) } }.disabled(busy) }
            if busy { ProgressView() }
            if loaded && rows.isEmpty && error.isEmpty { Text("暂无内容").foregroundStyle(.secondary) }
            if !error.isEmpty { Text(error) }
        }.task { await reload() }.refreshable { await reload() }
    }
    func reload() async {
        if heartbeat {
            do { state = try await host.get(Heartbeat.self,"background/heartbeat"); heartbeatError = "" }
            catch { heartbeatError = error.localizedDescription }
        }
        await load(cursor:nil)
    }
    func load(cursor:String?) async {
        guard !busy else { return }; busy = true; defer { busy = false }
        var query = ["limit":"30"]
        query["cursor"] = cursor
        if tab == .moments { query["include_references"] = "1" }
        if tab == .future || tab == .used { query["view"] = tab == .used ? "used" : "pending" }
        do {
            let page = try await host.get(Page.self,tab.path,query)
            rows = cursor == nil ? page.items : rows + page.items.filter { item in !rows.contains { $0.id == item.id } }
            next = page.next_cursor; loaded = true; error = ""
        } catch { if !Task.isCancelled { self.error = error.localizedDescription } }
    }
}
