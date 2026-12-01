import SwiftUI

enum Destination: String, CaseIterable {
    case chat = "聊天", calendar = "日历与记忆", heartbeat = "心跳保温", moments = "朋友圈", album = "相册", reading = "共读"
    case wishes = "许愿星", diary = "日记", radio = "电台", cinema = "观影", other = "其他", admin = "后台"
}

struct HomeView: View {
    private struct Cat {
        let image: String
        let route: Destination
        let x: CGFloat
        let y: CGFloat
    }
    private let pages: [[Cat]] = [
        [.init(image:"chat",route:.chat,x:0.8513,y:0.0817), .init(image:"calendar",route:.calendar,x:0.8054,y:0.1782), .init(image:"operation",route:.heartbeat,x:0.5338,y:0.1090)],
        [.init(image:"universe",route:.moments,x:0.6155,y:0.5422), .init(image:"constellation",route:.album,x:0.9523,y:0.6237), .init(image:"antinomy",route:.reading,x:0.0434,y:0.6412)],
        [.init(image:"wishing",route:.wishes,x:0.9238,y:0.4265), .init(image:"daily",route:.diary,x:0.3159,y:0.5059), .init(image:"oido",route:.radio,x:0.2081,y:0.3597)],
        [.init(image:"cinema",route:.cinema,x:0.1942,y:0.5566), .init(image:"else",route:.other,x:0.9909,y:0.9856), .init(image:"engine",route:.admin,x:0.1089,y:0.4706)]
    ]
    @State private var season = 0
    var body: some View {
        NavigationStack {
            TabView(selection: $season) {
                ForEach(pages.indices, id: \.self) { page in
                    GeometryReader { geo in
                        let size = geo.size
                        let panel = max(size.width, size.height * 426.5 / 922)
                        let height = panel * 922 / 426.5
                        ZStack(alignment: .topLeading) {
                            NativeArtwork("desktop-panorama-autumn-room")
                                .frame(width: panel * 4, height: height)
                                .offset(x: -panel * CGFloat(page) - (panel - size.width)/2, y: -(height - size.height)/2)
                                .accessibilityHidden(true)
                            ForEach(pages[page], id: \.image) { cat in
                                let w = panel * 94 / 390 * (cat.image == "universe" ? 0.87 : 0.85)
                                let h = w * 158 / 200
                                let x = (panel-size.width) / -2 + panel*4/390 + cat.x*(panel*382/390-w) + w/2
                                let y = (height-size.height) / -2 + height*5.5/845 + cat.y*(height*835/845-h) + h/2
                                NavigationLink(value: cat.route) { NativeArtwork(cat.image).frame(width: w, height: h) }
                                    .accessibilityLabel(cat.route.rawValue)
                                    .position(x: max(w/2,min(size.width-w/2,x)), y: max(h/2,min(size.height-h/2,y)))
                            }
                        }.frame(width:size.width,height:size.height,alignment:.topLeading).clipped()
                    }.tag(page)
                }
            }.tabViewStyle(.page(indexDisplayMode:.always))
            .navigationTitle("estómago").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                Menu {
                    ForEach(Destination.allCases, id: \.self) { destination in
                        NavigationLink(destination.rawValue, value: destination)
                    }
                } label: { Label("所有入口", systemImage:"list.bullet") }
            }
            .navigationDestination(for: Destination.self) { route in
                switch route {
                case .chat,.reading: ChatView(reading:route == .reading)
                case .calendar: CalendarView()
                case .diary: DiaryView()
                case .moments,.album,.heartbeat: CollectionsView(destination: route)
                case .wishes: Text("可以在聊天里让char写一颗星。").navigationTitle(route.rawValue)
                case .radio,.cinema,.other,.admin: Text("这个入口在 estómago 中仍在筹备。").navigationTitle(route.rawValue)
                }
            }
        }
    }
}

struct NativeArtwork: View {
    let image: UIImage?
    init(_ name: String) {
        image = UIImage(named: name + ".webp")
    }
    var body: some View {
        if let image { Image(uiImage: image).resizable() }
    }
}
