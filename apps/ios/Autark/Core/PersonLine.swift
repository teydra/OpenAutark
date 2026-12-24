// What two of a person's own devices say to each other (My ID), as JSON on the encrypted channel that has already proved both person keys;
// as the desktop's runtime/person/line.ts. Both sides are equal; the order of messages means nothing.
// - {t:'list', v:1, list, card, cards, agents}  the whole signed list, on opening and at each change. `card` is the sender's own name and
//   kind, `cards` what it heard of the others by key, `agents` the agent behind an entry by the entry's mark.
// - {t:'have', v:1, h}  after every list: the digest of what the sender holds now. Equal ones: both know the same.
// - {t:'notice', v:1, notice}  to a device that is out: its one removal and nothing else, then the line closes.
// - {t:'heard', v:1}  the answer to it, so that nobody has to say it again. It is the last word of the device that is out: whoever gets it
//   closes the line, and until then the line stands (`last`; PersonLinks.end). Closed at once it could be lost on the way.
// Anything else is passed over, so that later versions can say more.
// Every message costs its sender something when it comes in, the unknown ones too (PersonPatience), and is then dealt with when it is that
// device's turn (PersonTurns). No more than `maxWaiting` of them wait: the line ends with the next one, and what waited goes with it. A list
// with too many wrong signatures ends the line: what was right in it is kept, everything beside it counts for nothing. One notice for each
// line is looked at.
// What was new is always passed on, also when something after it fails: nobody else would tell the other devices.
// Owns: these messages. Never: who is in (PersonList decides, through the Speaker), who dials whom, a thread.
import Foundation

/// What carries the messages. Its other end has proved the key `peer`.
protocol PersonWire: AnyObject {
    var peer: PersonKey { get }
    func send(_ message: JSONObject) throws
    func close()
}

/// What a line needs of the Speaker.
protocol PersonTalk: AnyObject {
    func give(to: PersonKey) throws -> PersonList.Given?
    func take(from: PersonKey, _ given: Any?) throws -> PersonSpeaker.Took?
    func hear(from: PersonKey, _ notice: Any?) throws -> PersonSpeaker.Heard
}
extension PersonSpeaker: PersonTalk {}

extension PersonEntry {
    /// The short name of an entry, for what stands beside the list.
    var mark: String { PersonEntry.hash(id) }
    /// Entries in any order give the same digest: what both sides hold is a set.
    static func digest(_ entries: [PersonEntry]) -> String { hash(entries.map(\.mark).sorted().joined(separator: "\n")) }
    private static func hash(_ text: String) -> String { Crypto.b64url(Crypto.sha256(Crypto.utf8(text))) }

    /// The device this entry brings in.
    var key: PersonKey? {
        switch self {
        case .open(let open): return open.key
        case .add(let add): return add.key
        case .remove, .leave: return nil
        }
    }
    /// The device that made it: the first one began the list itself.
    var signer: PersonKey? { by ?? key }
}

final class PersonLine {
    struct Deps {
        let look: () throws -> PersonLook
        let speaker: PersonTalk
        let notes: PersonNotes
        let clock: () -> Int64
        /// This device's own name and kind.
        let card: () -> PersonNotes.Card
        /// The list is another one now: every other line has to tell it.
        let changed: () -> Void
        /// Only names, times or who has heard what: the screen may ask again.
        let noted: () -> Void
    }

    private static let maxTold = 256
    /// Messages of one line that wait for their turn. An honest device has one or two there, however long its list is: a list is one message,
    /// and it tells the next one only when it is its own turn. A new line begins with the whole list, so nothing gets lost.
    static let maxWaiting = 8

    let peer: PersonKey
    private let wire: PersonWire
    private let deps: Deps
    private let purse: PersonPurse
    private let turn: (@escaping () -> Void) -> Void
    /// This device ended it: what still waits for its turn counts for nothing. A line the other side closed is heard to its end.
    private var over = false
    /// What waits for its turn, the next one first.
    private var waiting = [Any?]()
    /// The digest of what this device told last, and how often it told again since both held the same.
    private var told = ""
    private var again = 0
    private var noticed = false
    /// This device has said its last word here: it is out, and the other side has to hear that it knows. Whoever closes right after a word can
    /// lose it, so the other side closes this line (PersonLinks.end).
    private(set) var last = false

    /// `turn` does a thing when it is this device's turn.
    init(_ wire: PersonWire, _ deps: Deps, _ purse: PersonPurse, turn: @escaping (@escaping () -> Void) -> Void) {
        self.wire = wire
        self.deps = deps
        self.purse = purse
        self.turn = turn
        peer = wire.peer
    }

    func close() {
        over = true
        waiting = []
        wire.close()
    }

    /// A message came in.
    func hears(_ message: Any?) {
        if over { return }
        waiting.append(message)
        if !purse.spend(PersonCost()) || waiting.count > PersonLine.maxWaiting { return close() }
        turn { [self] in
            if over { return }
            let message = waiting.removeFirst()
            var cost: PersonCost
            do { cost = try hear(message) } catch { cost = PersonCost(how: .failed) } // the record cannot be read or written now: the next line tries again
            cost.messages = 0
            if !purse.spend(cost) { close() }
        }
    }

    /// Says what this device knows: the list to one that is in, its own removal to one that is out, nothing to anybody else.
    func tell() throws {
        guard let given = try deps.speaker.give(to: peer) else { return close() }
        switch given {
        case .notice(let notice): say(["t": "notice", "v": 1, "notice": notice.json])
        case .list(let list):
            let kept = deps.notes.read()
            var cards = JSONObject(), agents = JSONObject()
            for key in list.compactMap(\.key).prefix(PersonLine.maxTold) { cards[key.text] = kept.cards[key]?.json }
            for mark in list.map(\.mark).filter({ kept.agents[$0] != nil }).suffix(PersonLine.maxTold) { agents[mark] = kept.agents[mark] }
            told = PersonEntry.digest(list)
            say(["t": "list", "v": 1, "list": list.map(\.json), "card": deps.card().json, "cards": cards, "agents": agents])
        }
    }

    private func say(_ message: JSONObject) { do { try wire.send(message) } catch { close() } }

    // MARK: what comes in

    /// What it cost beside the message itself.
    private func hear(_ message: Any?) throws -> PersonCost {
        guard let message = message as? JSONObject, let t = message["t"] as? String else { return PersonCost() }
        switch t {
        case "list", "notice":
            if !purse.may() { close(); return PersonCost() }
            return t == "list" ? try list(message) : try notice(message["notice"])
        case "have": if let h = message["h"] as? String { try have(h) }
        case "heard": try heard()
        default: break
        }
        return PersonCost()
    }

    private func list(_ message: JSONObject) throws -> PersonCost {
        guard let taken = try deps.speaker.take(from: peer, message["list"]) else {
            try tell() // it is out here: it hears that and nothing else
            return PersonCost()
        }
        var how: PersonCost.How? = taken.stopped ? .stopped : taken.useless > 0 ? nil : .fine // a newer version's entries are no fault
        var noted = false
        if !taken.stopped { do { noted = try beside(message, whole: taken.refused == 0) } catch { how = .failed } }
        if taken.news > 0 { deps.changed() } else if noted { deps.noted() }
        return PersonCost(useless: taken.useless, how: how)
    }

    /// What stands beside a list, and the answer to it. `whole`: nothing of it was refused. True: something is different now.
    private func beside(_ message: JSONObject, whole: Bool) throws -> Bool {
        let look = try deps.look()
        let list = look.list?.entries ?? []
        let ever = look.list?.standing.ever ?? []
        let agents = PersonLine.rows(message["agents"])
        let noted = deps.notes.change { kept in
            kept.heard[peer] = deps.clock()
            if let card = PersonNotes.Card(message["card"]) { kept.cards[peer] = PersonNotes.Card(name: card.name, kind: card.kind, own: true) }
            for (name, value) in PersonLine.rows(message["cards"]) {
                guard let key = PersonKey(name), key != look.me, key != peer, ever.contains(key), kept.cards[key]?.own != true,
                      let card = PersonNotes.Card(value) else { continue }
                kept.cards[key] = card
            }
            if !agents.isEmpty {
                var signers = [String: PersonKey]()
                for entry in list { signers[entry.mark] = entry.signer }
                for (mark, value) in agents {
                    guard let signer = signers[mark], signer != look.me, signer == peer || kept.agents[mark] == nil,
                          let agent = PersonNotes.plain(value) else { continue }
                    kept.agents[mark] = agent
                }
            }
            if whole, kept.knows.values.contains(where: { !$0.contains(peer) }) {
                let held = Set((message["list"] as? [Any] ?? []).compactMap { PersonEntry(shape: $0)?.mark })
                PersonLine.knows(&kept, peer) { held.contains($0) }
            }
        }
        say(["t": "have", "v": 1, "h": PersonEntry.digest(list)])
        return noted
    }

    /// The other side holds exactly what this one does, so it knows every removal made here. Otherwise it hears the list once more.
    private func have(_ h: String) throws {
        let mine = PersonEntry.digest(try deps.look().list?.entries ?? [])
        if h == mine {
            again = 0
            let noted = deps.notes.change { kept in
                kept.heard[peer] = deps.clock()
                PersonLine.knows(&kept, peer) { _ in true }
            }
            if noted { deps.noted() }
        } else if told != mine, again < 3 {
            again += 1
            try tell()
        }
    }

    private func notice(_ notice: Any?) throws -> PersonCost {
        if noticed { return PersonCost() }
        noticed = true
        let heard = try deps.speaker.hear(from: peer, notice)
        if heard.holds {
            say(["t": "heard", "v": 1])
            last = true
        }
        if heard.holds || heard.news > 0 { deps.changed() }
        return PersonCost(useless: heard.useless, how: heard.stopped ? .stopped : nil)
    }

    /// Counts only from one that is out here; a device that is in cannot make this one forget to tell it.
    private func heard() throws {
        guard let given = try deps.speaker.give(to: peer), case .notice = given else { return }
        let noted = deps.notes.change { kept in kept.told[peer] = deps.clock() }
        if noted { deps.noted() }
        close()
    }

    /// The first rows of an object another device wrote; it never has more than that itself.
    private static func rows(_ value: Any?) -> [(String, Any)] {
        guard let value = value as? JSONObject else { return [] }
        return Json.sortedKeys(Array(value.keys)).prefix(maxTold).compactMap { key in value[key].map { (key, $0) } }
    }

    private static func knows(_ kept: inout PersonNotes.Kept, _ peer: PersonKey, _ does: (String) -> Bool) {
        for (removal, keys) in kept.knows where !keys.contains(peer) && does(removal) { kept.knows[removal] = keys + [peer] }
    }
}
