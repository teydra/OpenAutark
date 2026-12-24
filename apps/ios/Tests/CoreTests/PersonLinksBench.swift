// Owns: the network in the tests of the lines between a person's own devices (My ID), as the desktop's links.test.ts has it: pipes in memory
// that deliver on the test's clock, phones that hold their lines over them, and a device whose key somebody else has, so that the test says
// what it says. Never: a test, a socket, a thread.
import Foundation
import XCTest
@testable import AutarkCore

/// One end of a pipe. What one end says the other hears in the next turn of the clock, in order; so does each end that it closed.
final class TestPipe: LinkPipe {
    private let time: TestTime
    private var other: TestPipe?
    private weak var listener: PipeListener?
    private(set) var isClosed = false
    /// The code the other end closed with.
    private(set) var code: Int?
    /// Everything that came in here.
    private(set) var heard = 0
    let direct = false

    private init(_ time: TestTime) { self.time = time }

    static func pair(_ time: TestTime) -> (TestPipe, TestPipe) {
        let (one, two) = (TestPipe(time), TestPipe(time))
        one.other = two
        two.other = one
        return (one, two)
    }

    func listen(_ listener: PipeListener) { self.listener = listener }
    func sendText(_ text: String) { goes(Crypto.utf8(text), text: true) }
    func sendBinary(_ data: Bytes) { goes(data, text: false) }
    func close() { ends(nil) }
    func close(code: Int) { ends(code) }

    private func goes(_ data: Bytes, text: Bool) {
        guard !isClosed, let other = other else { return }
        _ = time.set(0) {
            if other.isClosed { return }
            other.heard += 1
            other.listener?.message(data, text: text)
        }
    }

    private func ends(_ code: Int?) {
        if isClosed { return }
        isClosed = true
        let (other, listener) = (self.other, self.listener)
        self.other = nil
        _ = time.set(0) {
            listener?.closed()
            guard let other = other, !other.isClosed else { return }
            other.isClosed = true
            other.code = code
            other.other = nil
            other.listener?.closed()
        }
    }
}

/// Who can be dialled, by fingerprint.
final class TestNet {
    let time = TestTime(TestPhone.begin)
    var at = [String: (LinkPipe, PersonFrom) -> Void]()
    /// Keeps the phones' lines alive as long as the net.
    var sites = [AnyObject]()

    func pass(_ milliseconds: Int64) { time.run(milliseconds) }
    func settle() { time.run(0) }

    /// Phones of one person: the first began, each other one was let in by the one it is named for.
    func people(_ how: (name: String, by: String?)...) throws -> [String: TestPhone] {
        var all = [String: TestPhone]()
        for (name, by) in how {
            let one = try TestPhone()
            one.time = time
            all[name] = one
            if let by = by { XCTAssertEqual(try one.joins(try found(all[by])), "in") } else { try one.speaker.begin() }
        }
        return all
    }
}

func fingerprint(_ key: PersonKey) -> String { PersonWhom.Pin(key).fp }

/// The app on that phone, as far as its lines are concerned.
final class LineSite {
    let phone: TestPhone
    let notes: PersonNotes
    private(set) var links: PersonLinks!
    /// How often the list was read, told and one was to be written down, a handshake was signed, something changed, and the last line was gone.
    var looks = 0, gives = 0, takes = 0, signs = 0, changed = 0, ends = 0
    /// What fails here at the moment.
    var failsToTell: PersonKey?
    var failsToTake = false

    private final class Talk: PersonTalk {
        weak var site: LineSite?
        func give(to: PersonKey) throws -> PersonList.Given? {
            let site = try found(self.site)
            site.gives += 1
            if site.failsToTell == to { throw AutarkError("It cannot be read.") }
            return try site.phone.speaker.give(to: to)
        }
        func take(from: PersonKey, _ given: Any?) throws -> PersonSpeaker.Took? {
            let site = try found(self.site)
            site.takes += 1
            if site.failsToTake { throw AutarkError("The disk is full.") }
            return try site.phone.speaker.take(from: from, given)
        }
        func hear(from: PersonKey, _ notice: Any?) throws -> PersonSpeaker.Heard { try found(site).phone.speaker.hear(from: from, notice) }
    }

    /// `ways`: other ways than this net's.
    init(_ net: TestNet, _ phone: TestPhone, ways: [PersonLinks.Way]? = nil) throws {
        self.phone = phone
        notes = PersonNotes(phone.place)
        let time = net.time, talk = Talk()
        let line = PersonLine.Deps(
            look: { [unowned self] in self.looks += 1; return try phone.look }, speaker: talk, notes: notes, clock: { time.at },
            card: { PersonNotes.Card(name: "Phone", kind: .phone) }, changed: { [unowned self] in self.changes() }, noted: {})
        let there: PersonLinks.Way = { [weak net] fp in
            guard let answers = net?.at[fp] else { return nil }
            return { then in
                let (mine, other) = TestPipe.pair(time)
                answers(other, .meeting)
                then(mine)
            }
        }
        links = PersonLinks(PersonLinks.Deps(line: line, ways: ways ?? [there], timers: { time.set($0, $1) }, sign: { [unowned self] data in
            self.signs += 1
            return try found(Crypto.fromB64url(try phone.speaker.sign(data)))
        }, others: {}))
        talk.site = self
        net.sites.append(self)
        net.at[fingerprint(try phone.me)] = { [weak self] pipe, from in self?.links.answer(pipe, from: from) }
    }

    /// As the service does it.
    private func changes() {
        changed += 1
        if (try? phone.look.is) == .out { links.end { [unowned self] in self.ends += 1 } } else { links.tell() }
    }

    func has(_ other: TestPhone) throws -> Bool { try phone.speaker.trusts(other.me) }
    func online(_ other: TestPhone) throws -> Bool { links.online(try other.me) }
}

/// A device whose key somebody else has: what it says is the test's.
final class StolenPhone {
    final class Line: PeerListener {
        let channel: PeerChannel
        private(set) var heard = [JSONObject]()
        private(set) var isClosed = false
        init(_ channel: PeerChannel) { self.channel = channel; channel.listen(self) }
        var kinds: [String] { heard.map { $0["t"] as? String ?? "?" } }
        func message(_ message: JSONObject) { heard.append(message) }
        func closed() { isClosed = true }
    }

    let phone: TestPhone
    private let net: TestNet
    /// Whose they were when they were taken. Reading them from the record each time takes long, and some tests open a thousand lines.
    private lazy var mine = Result { (root: try phone.root, me: try phone.me) }
    /// Handshakes that came through.
    private(set) var lines = 0
    /// How the last one that did not was refused.
    private(set) var code: Int?

    init(_ net: TestNet, _ phone: TestPhone) { self.net = net; self.phone = phone }

    /// Opens a line to `to` now; nil: it was refused.
    func opens(_ to: TestPhone, over from: PersonFrom = .meeting) throws -> Line? {
        let (mine, other) = TestPipe.pair(net.time)
        let key = try to.me, me = try self.mine.get().me, phone = self.phone
        try found(net.at[fingerprint(key)])(other, from)
        var line: Line?
        PeerChannel.dial(mine, as: PeerSelf(deviceId: "my-id", pub: me.bytes) { try found(Crypto.fromB64url(try phone.speaker.sign($0))) }, to: key.bytes) { result in
            if case .success(let channel) = result { line = Line(channel) }
        }
        net.settle()
        code = mine.code
        guard let opened = line, !opened.isClosed else { return nil }
        lines += 1
        return opened
    }

    /// Keys of nobody. Making one takes long, and a test needs thousands of entries.
    private static let nobody = (0..<40).map { _ in Crypto.b64url(Crypto.ed25519Public(seed: Crypto.random(32))) }

    /// So many entries that look right and whose signatures do not hold, never the same twice.
    func wrong(_ many: Int = 40) throws -> [JSONObject] {
        let root = try mine.get().root.text, by = try mine.get().me.text
        func any(_ count: Int) -> String { Crypto.b64url(Crypto.random(count)) }
        return (0..<many).map { ["t": "add", "root": root, "by": by, "key": StolenPhone.nobody[$0 % StolenPhone.nobody.count], "join": any(16), "yes": any(64), "sig": any(64)] }
    }
    func list() throws -> [JSONObject] { try phone.entries.map(\.json) }
    func says(_ entries: [JSONObject]) -> JSONObject {
        ["t": "list", "v": 1, "list": entries, "card": ["name": "Mine", "kind": "phone"] as JSONObject, "cards": JSONObject(), "agents": JSONObject()]
    }
}
