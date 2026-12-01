import SwiftUI

struct DiaryRecord: Decodable, Identifiable {
    struct Word: Decodable { let speaker:String; let text:String }
    let memory_id:String
    let original_title:String
    let author:String
    let written_date:String?
    let excerpt:String?
    let text:String?
    let mood:String?
    let pinned:Bool?
    let our_words:[Word]?
    var id:String { memory_id }
    var byline:String { [author == "jiaming" ? "char" : author == "qiaosheng" ? "宿主用户" : author,written_date].compactMap{$0}.joined(separator:" · ") }
}
struct DiaryView: View {
    struct Cursor: Decodable { let created_at:String?; let memory_date:String?; let memory_id:String }
    struct Page: Decodable { let items:[DiaryRecord]; let next_cursor:Cursor? }
    @EnvironmentObject var host:Host
    @State private var items:[DiaryRecord] = []
    @State private var cursor:Cursor?
    @State private var busy = false
    @State private var error = ""
    @State private var compose = false
    var body: some View {
        List {
            ForEach(items) { row in
                NavigationLink {
                    DiaryDetail(record:row)
                } label: {
                    VStack(alignment:.leading,spacing:6) {
                        Text(row.original_title).font(.headline)
                        Text(row.byline).font(.caption).foregroundStyle(.secondary)
                        if let excerpt = row.excerpt { Text(excerpt).lineLimit(3) }
                    }.padding(.vertical,4)
                }
            }
            if cursor != nil { Button("更早的日记") { Task { await load(more:true) } }.disabled(busy) }
            if busy { ProgressView() }
            if !busy && items.isEmpty && error.isEmpty { Text("还没有日记") }
            if !error.isEmpty { Text(error) }
        }.navigationTitle("日记本")
        .toolbar { Button { compose = true } label: { Label("写日记",systemImage:"square.and.pencil") } }
        .sheet(isPresented:$compose) { DiaryComposer { compose = false; Task { await load() } } }
        .task { await load() }.refreshable { await load() }
    }
    func load(more:Bool = false) async {
        guard !busy else { return }; busy = true; defer { busy = false }
        var query = ["limit":"50"]
        if more, let cursor {
            query["cursor_id"] = cursor.memory_id; query["cursor_date"] = cursor.memory_date; query["cursor_created_at"] = cursor.created_at
        }
        do {
            let page = try await host.get(Page.self,"calendar/diary",query)
            items = more ? items + page.items.filter { item in !items.contains { $0.id == item.id } } : page.items
            cursor = page.next_cursor; error = ""
        } catch { self.error = error.localizedDescription }
    }
}
private struct DiaryDetail: View {
    @EnvironmentObject var host:Host
    let record:DiaryRecord
    @State private var full:DiaryRecord?
    @State private var error = ""
    var body: some View {
        ScrollView {
            VStack(alignment:.leading,spacing:18) {
                Text(record.byline).foregroundStyle(.secondary)
                if let full {
                    if let mood = full.mood { Text(mood).font(.caption) }
                    Text(full.text ?? "").textSelection(.enabled)
                    ForEach(Array((full.our_words ?? []).enumerated()),id:\.offset) { _, word in
                        Text((word.speaker == "jiaming" ? "char" : "宿主用户") + " · " + word.text)
                    }
                } else if error.isEmpty { ProgressView() } else { Text(error) }
            }.frame(maxWidth:.infinity,alignment:.leading).padding()
        }.navigationTitle(record.original_title).task {
            do { full = try await host.get(DiaryRecord.self,"calendar/diary/\(record.id)") }
            catch { self.error = error.localizedDescription }
        }
    }
}
private struct DiaryComposer: View {
    @EnvironmentObject var host:Host
    @Environment(\.dismiss) var dismiss
    let saved:()->Void
    @State private var title = ""
    @State private var bodyText = ""
    @State private var mood = ""
    @State private var error = ""
    @State private var key = UUID().uuidString
    @State private var busy = false
    @State private var uncertain = false
    var body: some View {
        NavigationStack {
            Form {
                Group {
                    TextField("标题",text:$title)
                    TextField("心情",text:$mood)
                    TextEditor(text:$bodyText).frame(minHeight:220)
                }.disabled(busy || uncertain)
                if !error.isEmpty { Text(error) }
            }.navigationTitle("写日记").toolbar {
                ToolbarItem(placement:.cancellationAction) { Button("返回") { dismiss() }.disabled(busy || uncertain) }
                ToolbarItem(placement:.confirmationAction) {
                    Button(uncertain ? "核对并重试" : "保存") { Task { await save() } }
                        .disabled(busy || title.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty || bodyText.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty)
                }
            }.interactiveDismissDisabled(busy || uncertain)
        }
    }
    func save() async {
        guard !busy else { return }; busy = true; defer { busy = false }
        var body:[String:Any] = ["original_title": title, "text":bodyText,"our_words":[]]
        if !mood.isEmpty { body["mood"] = mood }
        do {
            struct Receipt:Decodable { let memory_id:String; let version:Int }
            let data = try await host.request("calendar/diary",method:"POST",body:body,key:key)
            _ = try JSONDecoder().decode(Receipt.self,from:data)
            saved()
        } catch HostFailure.response(let code,let message) where (400..<500).contains(code) && code != 429 {
            self.error = message; key = UUID().uuidString; uncertain = false
        } catch { self.error = error.localizedDescription; uncertain = true }
    }
}
