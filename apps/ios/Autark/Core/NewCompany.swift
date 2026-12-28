// What it is: "New company" on the iPhone, which hosts none itself: the PC on the open link makes it, for its own user and only for a phone
// that is that user's own (the desktop's runtime/remote/asked-company.ts); then the tap for an offered company brings it here (CompanyOffers).
// Owns: the one wish and the asking ({t:'create', id, name}, answered {t:'created', id, key | making | no}). The wish is kept before the PC
// hears of it and its id is the company's: the same ask again, also after a killed app or a broken link, finds the company that was made
// and makes no second one. So only the PC that was asked is asked again, also while the link stands to another one.
// Never: adds the company to this phone, or decides whose phone this is.
import Foundation

public final class NewCompany {
    public enum Word: Equatable {
        case making(String)
        case made(key: String, name: String)
        case over(String)
    }

    private struct Wish {
        var id: String
        let name: String
        /// The company whose link it was asked on, and the PC there.
        let at: String
        let pc: String
        let pcName: String
        var since: Int64
        /// It is being asked for.
        var open = true
        var key: String?

        var json: JSONObject {
            var out: JSONObject = ["id": id, "name": name, "at": at, "pc": pc, "pcName": pcName, "since": String(since), "open": open]
            if let key = key { out["key"] = key }
            return out
        }

        init(name: String, at: String, pc: String, pcName: String) {
            id = NewCompany.fresh(); self.name = name; self.at = at; self.pc = pc; self.pcName = pcName; since = Clock.nowMs()
        }

        init?(_ text: String?) {
            guard let row = text.flatMap({ try? Json.parse($0) }) as? JSONObject, let id = Json.str(row, "id"), let name = Json.str(row, "name"),
                  let at = Json.str(row, "at"), let pc = Json.str(row, "pc"), let since = Json.str(row, "since").flatMap({ Int64($0) }) else { return nil }
            self.id = id; self.name = name; self.at = at; self.pc = pc; self.since = since
            pcName = Json.str(row, "pcName") ?? "your PC"
            open = row["open"] as? Bool == true
            key = Json.str(row, "key")
        }
    }

    public static let noName = "Enter a company name."
    public static let noPc = "Your PC is not connected. Turn it on, open Autark there and try again."
    static let nameMax = 80
    static let storeKey = "newCompany"

    private let link: PageLink
    private let store: StringStore
    /// The key of the company on whose link this one asks.
    public let at: String
    private let pc: () -> (id: String, name: String)?
    private let mark: String?
    private let everyMs: Int
    private let silentMs: Int
    private let awayMs: Int
    private let makeMs: Int
    private let on: (Word) -> Void
    private let lock = NSLock()
    private var wish: Wish?
    private var turn = 0
    /// A company of this wish that was removed on the PC may be replaced: only after a press, and once.
    private var pressed = false
    private var lastStep: Int64 = 0
    private var unanswered: Int64?
    private var away: Int64?

    /// `at`: the key of the company of `link`; `pc`: the PC the link stands to now; `silentMs`: how long that PC may say nothing (one from
    /// before knows no such question), `awayMs`: how long another or no PC is waited out, `makeMs`: how long one press runs. `on` runs on
    /// the link's threads.
    public init(link: PageLink, store: StringStore, at: String, pc: @escaping () -> (id: String, name: String)?, mark: String?, everyMs: Int = 2_000, silentMs: Int = 15_000,
                awayMs: Int = 60_000, makeMs: Int = 7 * 60_000, on: @escaping (Word) -> Void) {
        self.link = link; self.store = store; self.at = at; self.pc = pc; self.mark = mark
        self.everyMs = everyMs; self.silentMs = silentMs; self.awayMs = awayMs; self.makeMs = makeMs; self.on = on
        wish = Wish(store.get(NewCompany.storeKey))
        link.onTold { [weak self] in self?.heard($0) }
    }

    /// The name of the company that is being made.
    public var going: String? { lock.guarded { wish.flatMap { $0.open && $0.at == at ? $0.name : nil } } }
    public var pcName: String? { pc()?.name }

    /// The person pressed Create. The same name again goes on with what did not come to its end.
    public func create(_ called: String) {
        let name = called.trimmingCharacters(in: .whitespacesAndNewlines), there = link.linked ? pc() : nil
        guard !name.isEmpty, name.utf16.count <= NewCompany.nameMax, !name.unicodeScalars.contains(where: { $0.value < 0x20 || $0.value == 0x7f }) else { on(.over(NewCompany.noName)); return }
        lock.lock()
        if let now = wish, now.open, now.at == at { lock.unlock(); on(.making(now.name)); return }
        if var again = wish, again.name == name, again.at == at {
            again.open = true
            again.since = Clock.nowMs()
            keep(again)
        } else if let there = there {
            keep(Wish(name: name, at: at, pc: there.id, pcName: there.name))
        } else { lock.unlock(); on(.over(NewCompany.noPc)); return }
        pressed = true
        let mine = starts()
        lock.unlock()
        on(.making(name))
        step(mine)
    }

    /// After a killed app or on a new link: a press goes on while its time runs.
    public func resume() {
        lock.lock()
        guard let now = wish, now.open, now.at == at else { lock.unlock(); return }
        if abs(Clock.nowMs() - now.since) >= Int64(makeMs) { close(); lock.unlock(); return }
        let mine = starts()
        lock.unlock()
        step(mine)
    }

    /// The company `key` is on this phone: if it was the wished one, the wish is met.
    public func finish(_ key: String) { lock.guarded { if wish?.key == key { keep(nil) } } }

    private func step(_ mine: Int) {
        let there = link.linked ? pc()?.id : nil, now = Clock.nowMs()
        lock.lock()
        guard mine == turn, let wish = wish, wish.open else { lock.unlock(); return }
        if now - lastStep > Int64(everyMs) * 5 { unanswered = nil; away = nil } // the phone slept: nobody kept silent
        lastStep = now
        var end: String?
        if there == wish.pc {
            away = nil
            if let since = unanswered, now - since >= Int64(silentMs) { end = "\(wish.pcName) did not answer. Update Autark there and try again." }
            unanswered = unanswered ?? now
        } else {
            unanswered = nil
            if let since = away, now - since >= Int64(awayMs) { end = "\(wish.pcName) is not connected. Turn it on and try again, or use another name." }
            away = away ?? now
        }
        if end != nil { close() }
        lock.unlock()
        if let end = end { on(.over(end)); return }
        if there == wish.pc {
            var frame: JSONObject = ["t": "create", "id": wish.id, "name": wish.name]
            if let mark = mark { frame["mark"] = mark }
            link.tell(frame)
        }
        later(milliseconds: everyMs) { [weak self] in self?.step(mine) }
    }

    private func heard(_ message: JSONObject) {
        guard Json.str(message, "t") == "created" else { return }
        lock.lock()
        guard var now = wish, now.open, now.at == at, Json.str(message, "id") == now.id else { lock.unlock(); return }
        unanswered = nil
        var word: Word?, again: Int?
        if message["making"] as? Bool == true {
            if Clock.nowMs() - now.since >= Int64(makeMs) { close(); word = .over("\(now.pcName) has not finished it yet. Try again in a moment.") }
        } else if let key = Json.str(message, "key"), Crypto.fromB64url(key)?.count == 32 {
            now.key = key
            now.open = false
            keep(now)
            word = .made(key: key, name: now.name)
        } else {
            switch Json.str(message, "no") ?? "" {
            case "gone" where pressed: // it was made and removed there since: this press is for a new one
                pressed = false
                now.id = NewCompany.fresh()
                now.key = nil
                keep(now)
                again = starts()
            case "gone": keep(nil); word = .over("\(now.name) was removed on \(now.pcName).")
            case "refused": keep(nil); word = .over("\(now.pcName) belongs to somebody else, so nothing was created. Connect your own PC with My ID first.")
            default: close(); word = .over("\(now.pcName) could not create it. Try again.")
            }
        }
        lock.unlock()
        if let word = word { on(word) }
        if let again = again { step(again) }
    }

    // MARK: under the lock

    private func starts() -> Int { turn += 1; unanswered = nil; away = nil; lastStep = Clock.nowMs(); return turn }
    private func close() { if var now = wish { now.open = false; keep(now) } }
    private func keep(_ next: Wish?) { wish = next; store.put(NewCompany.storeKey, next.map { Json.write($0.json) }) }

    private static func fresh() -> String { Crypto.b64url(Crypto.random(16)) }
}
