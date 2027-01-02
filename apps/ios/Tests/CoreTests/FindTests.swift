// Owns: the proof that two devices find each other over public relays with no server of ours (Core/Find), as Android's FindTest: the app's
// own Finder twice, over small relays in memory that do what a Nostr relay does and lose, refuse or end what the test says.
// Never: real relays, WebRTC (the offers and answers are the vectors' SDPs), or the form of a message (FindVectorTests).
import Foundation
import XCTest
@testable import AutarkCore

private typealias Fields = Find.Fields

/// Public relays as far as the app uses them: a subscription by topic, and events passed on to whoever subscribed. Nothing is kept.
private final class SmallRelays: WebSocketConnector {
    struct Away: Error {}

    final class Socket: WebSocketLink {
        let host: String
        private weak var relays: SmallRelays?
        private weak var listener: WebSocketListener?
        private let lock = NSLock()
        private var open = true, started = false, count = 0, last = Date().timeIntervalSince1970
        private var early: [String] = []
        /// Only on the relays' queue.
        var topics: Set<String> = []

        init(_ relays: SmallRelays, _ host: String, _ listener: WebSocketListener) { self.relays = relays; self.host = host; self.listener = listener }

        func start() {
            lock.lock()
            started = true
            let before = early
            early = []
            lock.unlock()
            for text in before { deliver(text) }
        }
        func sendText(_ text: String) throws {
            if isClosed { throw Away() }
            relays?.queue.async { [weak self] in if let self = self { self.relays?.said(self, text) } }
        }
        func sendBinary(_ data: Bytes) throws { throw Away() }
        func ping() throws {
            if isClosed { throw Away() }
            lock.lock()
            count += 1
            lock.unlock()
        }
        func close() { kill() }
        func kill() {
            lock.lock()
            let was = open
            open = false
            lock.unlock()
            if !was { return }
            let listener = self.listener
            relays?.queue.async { [weak self] in
                self?.topics = []
                listener?.closed("ended")
            }
        }
        var isClosed: Bool { lock.lock(); defer { lock.unlock() }; return !open }
        var lastFrameAt: TimeInterval { lock.lock(); defer { lock.unlock() }; return last }
        var frames: Int { lock.lock(); defer { lock.unlock() }; return count }

        fileprivate func deliver(_ text: String) {
            lock.lock()
            if !open { lock.unlock(); return }
            if !started { early.append(text); lock.unlock(); return }
            count += 1
            last = Date().timeIntervalSince1970
            lock.unlock()
            listener?.text(text)
        }
    }

    fileprivate let queue = DispatchQueue(label: "small-relays")
    private let lock = NSLock()
    private var sockets: [Socket] = []
    private var away: Set<String> = []
    private var passed: [String] = []
    private var bad: [String] = []

    /// What was sent through, as the relays saw it, and what no relay would have taken.
    var seen: [String] { lock.lock(); defer { lock.unlock() }; return passed }
    var refused: [String] { lock.lock(); defer { lock.unlock() }; return bad }

    /// These cannot be reached from now on, and what stood there ends.
    func lose(_ hosts: [String]) {
        lock.lock()
        away = Set(hosts)
        let gone = sockets.filter { away.contains($0.host) }
        lock.unlock()
        for socket in gone { socket.kill() }
    }

    func connect(url: String, listener: WebSocketListener) throws -> WebSocketLink {
        let host = String(url.dropFirst("wss://".count))
        lock.lock()
        defer { lock.unlock() }
        if away.contains(host) { throw Away() }
        let socket = Socket(self, host, listener)
        sockets.append(socket)
        return socket
    }

    private func said(_ socket: Socket, _ text: String) {
        guard let said = (try? Find.Strict.read(text))?.list, let what = said.first?.text else { refuse(text); return }
        switch what {
        case "REQ":
            socket.topics = Set(said.dropFirst(2).flatMap { $0.object?["#p"]?.list ?? [] }.compactMap { $0.text })
            socket.deliver("[\"EOSE\",\"f\"]")
        case "CLOSE": socket.topics = []
        case "EVENT":
            guard said.count == 2, let event = said[1].object, let id = event["id"]?.text, event["kind"]?.whole == Find.Event.kind, event["sig"]?.text?.utf8.count == 128,
                  let tag = event["tags"]?.list?.first?.list, tag.count == 2, tag[0].text == "p", let topic = tag[1].text else { refuse(text); return }
            socket.deliver("[\"OK\",\"\(id)\",true,\"\"]")
            lock.lock()
            passed.append(text)
            let all = sockets
            lock.unlock()
            let out = "[\"EVENT\",\"f\"," + text.dropFirst("[\"EVENT\",".count)
            for other in all where other.host == socket.host && other.topics.contains(topic) { other.deliver(out) }
        default: refuse(text)
        }
    }

    private func refuse(_ text: String) { lock.lock(); bad.append(text); lock.unlock() }
}

/// The app behind a finder, which writes down what it is asked and answers with an SDP of the vectors.
private final class Device: FindApp {
    let seed = Crypto.newSeed()
    let pub: Bytes
    var key: String { Crypto.b64url(pub) }
    private(set) var finder: Find.Finder!
    private let due: Find.Due
    private let lines: Find.Lines
    private let lock = NSLock()
    private var log: [String] = []
    private var known: Set<String> = []
    private static let samples = Find.Strict.object(FindVectors.json) ?? Fields()

    static func sdp(_ op: String) -> String {
        let all = (samples["sdp"]?.list ?? []).compactMap { $0.object }
        return all.first { $0["op"]?.text == op && $0["try"]?.whole == 1 && $0["out"]?.text != nil }?["out"]?.text ?? ""
    }

    /// `slow`: how far this device's own clock is off, in ms. `speed`: how many times faster than the real one its time runs.
    init(_ relays: SmallRelays, _ hosts: [String], slow: Int = 0, speed: Int = 1) {
        pub = Crypto.ed25519Public(seed: seed)
        let real = Find.Due.Time.device, start = real.elapsed(), wall = real.wall()
        let elapsed = { (real.elapsed() - start) * speed }
        due = Find.Due(.init(elapsed: elapsed, wall: { wall + elapsed() + slow }, real: { $0 / speed }))
        let clock = Find.Clock(due, hosts) { _, answer in answer(wall + elapsed()) }
        lines = Find.Lines(due, clock, hosts, relays)
        let seed = self.seed
        finder = Find.Finder(due, clock, lines, devicePub: pub, root: { try? Find.Roots.pair(seed, $0) }, app: self)
    }

    func stop() {
        finder.close()
        due.post { [lines, due] in lines.close(); due.stop() }
    }

    private func note(_ what: String) { lock.lock(); log.append(what); lock.unlock() }
    func count(_ what: String) -> Int { lock.lock(); defer { lock.unlock() }; return log.filter { $0 == what }.count }
    func has(_ what: String) -> Bool { count(what) > 0 }
    var all: [String] { lock.lock(); defer { lock.unlock() }; return log }
    func know(_ key: String) { lock.lock(); known.insert(key); lock.unlock() }

    func offer(_ key: String, _ pass: Find.Pass?, _ exchange: @escaping (String, @escaping (String?) -> Void) -> Void) {
        note("offers")
        exchange(Device.sdp("offer")) { [weak self] sdp in self?.note(sdp == Device.sdp("answer") ? "answer" : "no answer") }
    }
    func answer(_ key: String, _ offer: String, _ pass: Find.Pass?, _ send: @escaping (String) -> Void) {
        note(offer == Device.sdp("offer") ? "offer" : "another offer")
        send(Device.sdp("answer"))
    }
    func addresses(_ key: String, _ at: [String]) {}
    func heard(_ key: String) { note("heard " + key) }
    func old(_ key: String, thisOne: Bool) { note("old") }
    func word(_ key: String, _ word: Fields, _ stored: @escaping () -> Void) {
        note("word \(word["w"]?.text ?? "") \(word["msg"]?.object?["x"]?.text ?? "")")
        stored()
    }
    func told(_ key: String) { note("told " + key) }
    func knows(_ key: String) -> Bool { lock.lock(); defer { lock.unlock() }; return known.contains(key) }
    func row(_ key: String, _ rows: [Find.Value], _ stored: @escaping () -> Void) {
        note("row \(key) \(rows.first?.object?["x"]?.text ?? "")")
        stored()
    }
}

final class FindTests: XCTestCase {
    private let hosts = (1...8).map { "relay\($0).example" }

    private func text(_ x: String) -> Fields { Fields(("w", "text"), ("msg", .object(Fields(("x", .text(x)))))) }

    private func phone(_ of: Device, row: [Fields]? = nil) -> Find.Finder.Other { .listed(of.key, phone: true, known: row == nil, row: row) }

    /// One of the two offers and hears the answer, the other hears the offer: an introduction from end to end.
    private func introduced(_ a: Device, _ b: Device) -> Bool { a.has("answer") && b.has("offer") || b.has("answer") && a.has("offer") }

    func testTwoPhonesAreIntroducedAndSayWordsOnce() throws {
        XCTAssertFalse(Device.sdp("offer").isEmpty || Device.sdp("answer").isEmpty, "the vectors hold no SDP to use")
        let relays = SmallRelays(), a = Device(relays, hosts), b = Device(relays, hosts)
        defer { a.stop(); b.stop() }
        a.finder.others([phone(b)])
        b.finder.others([phone(a)])
        eventually(30, "the introduction") { self.introduced(a, b) }
        XCTAssertFalse(a.has("another offer") || b.has("another offer"), "an SDP changed on its way")
        eventually(10, "both heard") { a.has("heard " + b.key) && b.has("heard " + a.key) }

        let got = expectation(description: "got")
        try a.finder.say(b.key, Find.Words.doc(), text("hello"), got: { got.fulfill() })
        wait(for: [got], timeout: 30)
        let long = String(repeating: "x", count: 3 * Find.Messages.piece), whole = expectation(description: "got the long one")
        try b.finder.say(a.key, Find.Words.doc(), text(long), got: { whole.fulfill() })
        wait(for: [whole], timeout: 30)
        XCTAssertEqual(b.count("word text hello"), 1, "a word comes from several relays and counts once")
        XCTAssertEqual(a.count("word text " + long), 1, "a word in pieces")

        // What the relays see: no key of a device, no word, and nothing malformed.
        XCTAssertEqual(relays.refused, [])
        for event in relays.seen {
            for secret in [a.key, b.key, Crypto.hex(a.pub), Crypto.hex(b.pub), "hello", "offer", "candidate"] { XCTAssertFalse(event.contains(secret), "a relay reads \(secret)") }
        }
    }

    func testRelaysThatAreAwayAndThatEnd() throws {
        let relays = SmallRelays()
        let b = Device(relays, hosts, speed: 5), a = Device(relays, hosts, speed: 5)
        defer { a.stop(); b.stop() }
        let order = Find.Roots.order(Find.Roots.place(b.pub), hosts)
        relays.lose(Array(order.prefix(2)))
        a.finder.others([phone(b)])
        b.finder.others([phone(a)])
        eventually(40, "the introduction past two that are away") { self.introduced(a, b) }
        relays.lose(Array(order.dropFirst(2).prefix(3))) // where b stood until now
        let got = expectation(description: "got")
        try a.finder.say(b.key, Find.Words.doc(), text("again"), got: { got.fulfill() })
        wait(for: [got], timeout: 60)
        XCTAssertEqual(b.count("word text again"), 1)
    }

    func testAClockAnHourOff() {
        let relays = SmallRelays(), a = Device(relays, hosts, slow: -3_600_000 * 3, speed: 5), b = Device(relays, hosts, speed: 5)
        defer { a.stop(); b.stop() }
        a.finder.others([phone(b)])
        b.finder.others([phone(a)])
        eventually(40, "the introduction with a wrong clock") { self.introduced(a, b) }
    }

    /// b has a in no list: a shows its rows at b's door, and b lets them in.
    func testAnUnknownDeviceShowsItsRows() {
        let relays = SmallRelays(), a = Device(relays, hosts), b = Device(relays, hosts)
        defer { a.stop(); b.stop() }
        a.finder.others([phone(b, row: [Fields(("x", "mine"))])])
        eventually(30, "the rows at the door") { b.has("row \(a.key) mine") }
        XCTAssertFalse(b.has("offers") || b.has("offer"), "nothing but rows is heard from a stranger")
        b.know(a.key)
        b.finder.others([phone(a)])
        eventually(40, "the introduction afterwards") { self.introduced(a, b) }
    }

    func testARemovedDeviceHearsItAndNothingElse() {
        let relays = SmallRelays(), a = Device(relays, hosts), b = Device(relays, hosts)
        defer { a.stop(); b.stop() }
        b.finder.others([.removed(a.key, gone: Fields(("w", "gone"), ("entry", .object(Fields(("x", "out"))))))])
        a.finder.others([phone(b)])
        eventually(30, "the word that it is out") { a.has("word gone ") && b.has("told " + a.key) }
        XCTAssertFalse(a.has("offers") || a.has("offer") || b.has("offers") || b.has("offer"), "a removed device is not introduced")
    }

    // MARK: the thread and its timers

    func testTimersRunInOrderAndCanBeTakenBack() {
        let due = Find.Due(), done = expectation(description: "done"), lock = NSLock()
        var said: [Int] = []
        func say(_ n: Int) { lock.lock(); said.append(n); lock.unlock() }
        due.after(60) { say(3); done.fulfill() }
        let off = due.after(30) { say(9) }
        due.after(20) { say(2) }
        due.post { say(1) }
        due.off(off)
        wait(for: [done], timeout: 5)
        lock.lock()
        XCTAssertEqual(said, [1, 2, 3])
        lock.unlock()
        due.stop()
    }
}
