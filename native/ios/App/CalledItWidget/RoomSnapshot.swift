// What the app leaves for the widget: your room on the next card. Compiled into
// both the app and the widget, so the two can't disagree about its shape.
//
// The app writes it (RoomWidgetPlugin) into the app group's folder on this
// phone, and the widget reads it there. Nothing in it is a sign-in, an id or a
// pick: only the room's name, how many fights you've picked, who you face and
// your record. The widget has no way to refresh it, so it holds only what
// changes when you open the app, never how far your friends have got.
import Foundation

struct RoomSnapshot: Codable, Hashable {
    let v: Int
    /// The card it's about (YYYY-MM-DD, as next-card.json has it).
    let date: String
    let room: String
    let picked: Int
    let total: Int
    /// Who you face on this card: a friend's name, "the room", or empty.
    let foe: String
    /// Your season record, "2-1" or "2-1-1", or empty.
    let record: String

    static let group = "group.com.andyrbrett.calledit"
    static let widgetKind = "CalledItNextCard"

    static var sample: RoomSnapshot {
        RoomSnapshot(v: 1, date: "", room: "Garage Crew", picked: 7, total: 13, foe: "Riley", record: "2-1")
    }

    /// Only a whole, sane snapshot is ever shown or saved.
    var valid: Bool {
        v == 1 && date.count == 10 && !room.isEmpty && total > 0 && total < 100 && picked >= 0 && picked <= total
    }

    private static var file: URL? {
        FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: group)?
            .appendingPathComponent("room.json")
    }

    static func decode(_ data: Data) -> RoomSnapshot? {
        guard data.count < 4_096, let s = try? JSONDecoder().decode(RoomSnapshot.self, from: data), s.valid else { return nil }
        return s
    }

    static func load() -> RoomSnapshot? {
        guard let file, let data = try? Data(contentsOf: file) else { return nil }
        return decode(data)
    }

    /// Saves it, or removes what's there for nil. False when the phone has no
    /// app group folder (a build signed without the App Groups capability).
    @discardableResult
    static func save(_ snapshot: RoomSnapshot?) -> Bool {
        guard let file else { return false }
        guard let snapshot, let data = try? JSONEncoder().encode(snapshot) else {
            try? FileManager.default.removeItem(at: file)
            return true
        }
        return (try? data.write(to: file, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])) != nil
    }
}
