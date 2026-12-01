import SwiftUI

private let shanghai = TimeZone(identifier:"Asia/Shanghai")!
private let gregorian: Calendar = {
    var value = Calendar(identifier:.gregorian)
    value.timeZone = shanghai
    return value
}()
private func dateKey(_ date: Date) -> String {
    let value = gregorian.dateComponents([.year,.month,.day], from:date)
    return String(format:"%04d-%02d-%02d",value.year!,value.month!,value.day!)
}
struct CalendarView: View {
    struct Month: Decodable {
        struct Day: Decodable { let date: String; let counts: [String:Int] }
        struct Source: Decodable { let source_key: String; let display_name: String }
        let days: [Day]; let sources: [Source]; let source_status: [String:String]
    }
    @EnvironmentObject var host: Host
    @State private var date = Date.now
    @State private var page: Month?
    @State private var error = ""
    var key: String { String(dateKey(date).prefix(7)) }
    var body: some View {
        List {
            HStack {
                Button { step(-1) } label: { Image(systemName:"chevron.left") }.accessibilityLabel("上个月")
                Spacer(); Text(key).font(.headline); Spacer()
                Button { step(1) } label: { Image(systemName:"chevron.right") }.accessibilityLabel("下个月")
            }.buttonStyle(.borderless)
            if let page {
                LazyVGrid(columns: Array(repeating:GridItem(.flexible()),count:7), spacing:10) {
                    ForEach(["日","一","二","三","四","五","六"],id:\.self) { Text($0).font(.caption).foregroundStyle(.secondary) }
                    let start = gregorian.date(from:gregorian.dateComponents([.year,.month],from:date))!
                    ForEach(0..<(gregorian.component(.weekday,from:start)-1),id:\.self) { _ in Color.clear.frame(height:1) }
                    ForEach(page.days,id:\.date) { day in
                        NavigationLink { DayView(date:day.date) } label: {
                            VStack(spacing:4) {
                                Text(String(Int(day.date.suffix(2)) ?? 0))
                                Circle().fill(day.counts.values.contains(where:{$0 > 0}) ? Color.green : .clear).frame(width:5,height:5)
                            }.frame(maxWidth:.infinity,minHeight:35)
                        }.buttonStyle(.plain).accessibilityLabel(day.date)
                    }
                }.padding(.vertical)
                ForEach(page.sources.filter { page.source_status[$0.source_key] != "ready" },id:\.source_key) { source in
                    Text("\(source.display_name) · \(page.source_status[source.source_key] == "not_configured" ? "尚未配置" : "暂不可用")").foregroundStyle(.secondary)
                }
            } else if error.isEmpty { ProgressView() }
            if !error.isEmpty { Text(error) }
            NavigationLink("日记本") { DiaryView() }
        }.navigationTitle("日历与记忆").task(id:key) { await load() }.refreshable { await load() }
    }
    func step(_ months:Int) { if let next = gregorian.date(byAdding:.month,value:months,to:date) { date = next } }
    func load() async {
        let month = key
        page = nil; error = ""
        do {
            let result = try await host.get(Month.self,"calendar/month",["month":month])
            if !Task.isCancelled && key == month { page = result }
        } catch { if !Task.isCancelled && key == month { self.error = error.localizedDescription } }
    }
}

private struct DayView: View {
    struct Day: Decodable {
        struct Source: Decodable { let display_name:String; let status:String; let has_items:Bool }
        let order:[String]; let sources:[String:Source]
    }
    @EnvironmentObject var host:Host
    let date:String
    @State private var day:Day?
    @State private var error = ""
    var body: some View {
        List {
            if let day {
                ForEach(day.order,id:\.self) { key in
                    if let source = day.sources[key] {
                        if source.status == "ready" && source.has_items {
                            NavigationLink(source.display_name) { DayItems(date:date, source:key, title:source.display_name) }
                        } else { LabeledContent(source.display_name,value:source.status == "ready" ? "无条目" : "暂不可用") }
                    }
                }
            } else if error.isEmpty { ProgressView() }
            if !error.isEmpty { Text(error) }
        }.navigationTitle(date).task { do { day = try await host.get(Day.self,"calendar/day",["date":date]) } catch { self.error = error.localizedDescription } }
    }
}

private struct DayItems: View {
    struct Entry: Decodable { let title:String; let detail:String? }
    struct Page: Decodable { let items:[Entry]; let next_cursor:String?; let status:String }
    @EnvironmentObject var host:Host
    let date:String, source:String, title:String
    @State private var rows:[Entry] = []
    @State private var cursor:String?
    @State private var error = ""
    @State private var busy = false
    var body: some View {
        List {
            ForEach(rows.indices,id:\.self) { i in
                VStack(alignment:.leading) { Text(rows[i].title); if let detail = rows[i].detail { Text(detail).font(.body).foregroundStyle(.secondary) } }
            }
            if busy { ProgressView() }
            if cursor != nil { Button("加载更多") { Task { await load() } }.disabled(busy) }
            if !error.isEmpty { Text(error) }
        }.navigationTitle(title).task { if rows.isEmpty { await load() } }
    }
    func load() async {
        guard !busy else { return }; busy = true; defer { busy = false }
        var query = ["date":date,"source":source,"limit":"30"]
        query["cursor"] = cursor
        do {
            let page = try await host.get(Page.self,"calendar/day/items",query)
            if page.status != "ready" { error = "来源暂不可用。"; return }
            rows += page.items; cursor = page.next_cursor
        } catch { self.error = error.localizedDescription }
    }
}
