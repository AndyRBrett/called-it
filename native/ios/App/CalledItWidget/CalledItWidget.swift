// The Home Screen and Lock Screen widget: the next fight card, its main event
// and a countdown to its first bell. It reads next-card.json from the web app
// (scripts/site_files.py builds it from data.js on every deploy), needs no
// sign-in and shares nothing with the app, so it has no app group. It names no
// promotion: only the main event's surnames, the date and the clock.
import SwiftUI
import WidgetKit

struct NextCard: Decodable, Hashable {
    let date: String
    let main: String
    let title: Bool
    let bouts: Int
    let first: Date
    let mainCard: Date

    static var sample: NextCard {
        let bell = Date().addingTimeInterval(3 * 86_400)
        return NextCard(date: "", main: "Rodriguez vs. Garcia", title: false, bouts: 13,
                        first: bell, mainCard: bell.addingTimeInterval(3 * 3_600))
    }
}

private struct Feed: Decodable {
    let v: Int
    let cards: [NextCard]
}

enum FeedLoader {
    static let url = URL(string: "https://andyrbrett.github.io/called-it/next-card.json")!

    /// nil when the feed can't be read; an empty list when there's no card ahead.
    static func load() async -> [NextCard]? {
        let req = URLRequest(url: url, cachePolicy: .reloadRevalidatingCacheData, timeoutInterval: 15)
        do {
            let (data, resp) = try await URLSession.shared.data(for: req)
            guard (resp as? HTTPURLResponse)?.statusCode == 200 else { return nil }
            let dec = JSONDecoder()
            dec.dateDecodingStrategy = .iso8601
            return try dec.decode(Feed.self, from: data).cards
        } catch {
            return nil
        }
    }

    /// The card to show at `t`: the first one whose night isn't over (eight hours after its main card).
    static func pick(_ cards: [NextCard]?, at t: Date) -> NextCard? {
        (cards ?? []).first { $0.mainCard.addingTimeInterval(8 * 3_600) > t }
    }
}

struct CardEntry: TimelineEntry {
    let date: Date
    let card: NextCard?
    let unread: Bool
}

struct Provider: TimelineProvider {
    func placeholder(in context: Context) -> CardEntry {
        CardEntry(date: Date(), card: .sample, unread: false)
    }

    func getSnapshot(in context: Context, completion: @escaping (CardEntry) -> Void) {
        if context.isPreview {
            completion(placeholder(in: context))
            return
        }
        Task {
            let cards = await FeedLoader.load()
            completion(CardEntry(date: Date(), card: FeedLoader.pick(cards, at: Date()), unread: cards == nil))
        }
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<CardEntry>) -> Void) {
        Task {
            let cards = await FeedLoader.load()
            let now = Date()
            // An entry now and one at each scheduled bell in the next two days,
            // so the countdown moves on at each scheduled time.
            var times = [now]
            for c in cards ?? [] {
                for t in [c.first, c.mainCard, c.mainCard.addingTimeInterval(8 * 3_600)]
                where t > now && t < now.addingTimeInterval(2 * 86_400) {
                    times.append(t)
                }
            }
            let entries = Set(times).sorted().map {
                CardEntry(date: $0, card: FeedLoader.pick(cards, at: $0), unread: cards == nil)
            }
            // Read again within the hour (sooner after a failed read).
            let next = now.addingTimeInterval(cards == nil ? 15 * 60 : 60 * 60)
            completion(Timeline(entries: entries, policy: .after(next)))
        }
    }
}

private enum Brand {
    static let bg = Color(red: 0.055, green: 0.059, blue: 0.071)
    static let gold = Color(red: 0.831, green: 0.686, blue: 0.216)
    static let muted = Color.white.opacity(0.65)
}

// Where the clock stands against the card's SCHEDULE. The widget has no live
// feed, so it never says a card is on, running or over: cards start late and
// run long. Past a scheduled time it shows that time as scheduled.
private enum Phase {
    case beforeFirstBell, beforeMainCard, pastMainCard

    init(_ c: NextCard, at t: Date) {
        if t < c.first { self = .beforeFirstBell } else if t < c.mainCard { self = .beforeMainCard } else { self = .pastMainCard }
    }
}

struct CalledItWidgetView: View {
    @Environment(\.widgetFamily) private var family
    let entry: CardEntry

    var body: some View {
        Group {
            if let c = entry.card {
                switch family {
                case .accessoryInline: inline(c)
                case .accessoryRectangular: rectangular(c)
                default: tile(c)
                }
            } else {
                empty
            }
        }
        .containerBackground(for: .widget) { Brand.bg }
    }

    private func clock(_ c: NextCard) -> some View {
        switch Phase(c, at: entry.date) {
        case .beforeFirstBell:
            return AnyView(HStack(spacing: 4) { Text("First bell in"); Text(c.first, style: .relative) })
        case .beforeMainCard:
            return AnyView(HStack(spacing: 4) { Text("Main card in"); Text(c.mainCard, style: .timer) })
        case .pastMainCard:
            return AnyView(HStack(spacing: 4) { Text("Scheduled main card:"); Text(c.mainCard, style: .time) })
        }
    }

    private func when(_ c: NextCard) -> String {
        c.mainCard.formatted(.dateTime.weekday(.abbreviated).month(.abbreviated).day().hour().minute())
    }

    private func tile(_ c: NextCard) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(c.title ? "TITLE FIGHT" : "NEXT CARD")
                .font(.caption2.weight(.bold))
                .foregroundStyle(Brand.gold)
            Text(c.main)
                .font(family == .systemSmall ? .headline : .title3.weight(.semibold))
                .foregroundStyle(.white)
                .lineLimit(2)
                .minimumScaleFactor(0.7)
            if family != .systemSmall {
                Text("\(when(c)) · \(c.bouts) bouts")
                    .font(.caption)
                    .foregroundStyle(Brand.muted)
            }
            Spacer(minLength: 0)
            clock(c)
                .font(.caption.weight(.semibold))
                .foregroundStyle(Brand.gold)
                .lineLimit(1)
                .minimumScaleFactor(0.7)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func rectangular(_ c: NextCard) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(c.main).font(.headline).lineLimit(1).minimumScaleFactor(0.7)
            clock(c).font(.caption).lineLimit(1)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func inline(_ c: NextCard) -> some View {
        switch Phase(c, at: entry.date) {
        case .beforeFirstBell: return Text("\(c.main) · \(c.first, style: .relative)")
        case .beforeMainCard: return Text("\(c.main) · main card \(c.mainCard, style: .time)")
        case .pastMainCard: return Text("\(c.main) · scheduled \(c.mainCard, style: .time)")
        }
    }

    private var empty: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text("CALLED IT!").font(.caption2.weight(.bold)).foregroundStyle(Brand.gold)
            Text(entry.unread ? "Can't reach the card right now" : "No card announced yet")
                .font(.footnote)
                .foregroundStyle(.white)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

@main
struct CalledItWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "CalledItNextCard", provider: Provider()) { entry in
            CalledItWidgetView(entry: entry)
        }
        .configurationDisplayName("Next card")
        .description("The next fight card's main event and the countdown to its first bell.")
        .supportedFamilies([.systemSmall, .systemMedium, .accessoryRectangular, .accessoryInline])
    }
}
