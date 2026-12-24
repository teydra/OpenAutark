// Owns: the talk about My ID between this phone's own code and the REAL code of the PC and of the meeting server, on Linux (WebSocket:
// RawWebSocket.swift). Tools/person-pc.mjs runs both and does what a test asks for by a file. The phone is the app's own runtime
// (PersonRuntime) with real sockets and the real clock; only its keychain and its folder are made up, and what joining will do later is done
// by hand while the services rest. Skipped unless AUTARK_PERSON_PC names person-pc.mjs's folder (.github/workflows/ios-linux.yml sets it).
// Never: an iPhone's own sockets or keychain, the meeting server on the internet, a device or a number of a person.
import Foundation
import XCTest
@testable import AutarkCore

/// The PCs of the talk, and the meeting server.
private final class RealPCs {
    /// The questions go on over all tests: one script answers them all.
    private static let asked = Locked(0)
    private let out: URL
    private(set) var url: String

    init() throws {
        guard let path = ProcessInfo.processInfo.environment["AUTARK_PERSON_PC"], !path.isEmpty else { throw XCTSkip("no PC to talk to: start Tools/person-pc.mjs and set AUTARK_PERSON_PC") }
        out = URL(fileURLWithPath: path)
        url = ""
        guard let server = try ask("server")["url"] as? String else { throw AutarkError("The meeting server has no address.") }
        self.url = server
    }

    @discardableResult
    func ask(_ what: String, _ name: String? = nil, _ more: JSONObject = [:]) throws -> JSONObject {
        let number = RealPCs.asked.with { (count: inout Int) -> Int in count += 1; return count }
        var question = more
        question["do"] = what
        if let name = name { question["name"] = name }
        let early = out.appendingPathComponent("ask-\(number).new"), answer = out.appendingPathComponent("answer-\(number).json")
        try Data(Crypto.utf8(Json.write(question))).write(to: early)
        try FileManager.default.moveItem(at: early, to: out.appendingPathComponent("ask-\(number).json"))
        let end = Date().addingTimeInterval(40)
        while !FileManager.default.fileExists(atPath: answer.path) {
            if Date() > end { throw AutarkError("The PC did not answer: \(what)") }
            Thread.sleep(forTimeInterval: 0.01)
        }
        let got = try Json.object(String(decoding: try Data(contentsOf: answer), as: UTF8.self))
        if let error = got["error"] as? String { throw AutarkError("The PC could not do it: \(what): \(error)") }
        return got["ok"] as? JSONObject ?? [:]
    }

    /// What the page of this PC shows, without what only its store knows.
    func page(_ name: String) throws -> JSONObject { try found(try ask("tells", name)["page"] as? JSONObject) }
    func key(_ name: String) throws -> PersonKey { try found(PersonKey(try ask("tells", name)["me"])) }
    func root(_ name: String) throws -> PersonKey { try found(PersonKey(try ask("tells", name)["root"])) }
    /// Whether one of `words` stands in the log of this PC or of the server.
    func logged(_ name: String, _ words: [String]) throws -> Bool {
        let (pc, server) = (try ask("tells", name, ["words": words])["said"] as? Bool, try ask("holds", nil, ["words": words])["said"] as? Bool)
        return try found(pc) || found(server)
    }
}

/// The phone of the talk.
private final class RealPhone {
    private let hand: TestPhone
    private let url: String
    private let around: [String]?
    private let name: String
    private var runtime: PersonRuntime?
    private(set) var me: PersonKey?
    let changes = Locked(0)

    /// `around`: whom it asks in the own network.
    init(_ name: String, url: String, around: [String]? = nil) throws {
        self.name = name
        self.url = url
        self.around = around
        hand = try TestPhone()
        hand.time = TestTime(Clock.nowMs())
    }

    /// The app starts and is in front.
    func starts() throws {
        let made = try PersonRuntime.opens(on: true) { () -> PersonRuntime.Parts in
            var parts = PersonRuntime.Parts(files: hand.place, vault: hand.place, connector: RawWebSocketConnector(), name: name, companies: 1,
                                            changed: { [changes] in changes.with { $0 += 1 } })
            parts.url = url
            parts.tells = DispatchQueue(label: "the page of \(name)")
            parts.around = around.map { all in { all } }
            return parts
        }
        runtime = try found(made)
        runtime?.front(true)
    }

    /// The app ends; afterwards nobody but the test touches its place.
    func rests() {
        runtime?.stop()
        _ = try? page()
        runtime = nil
    }

    func does(_ ask: (PersonRuntime, @escaping PersonRuntime.Answer) -> Void) throws -> JSONObject {
        let got = Locked<Result<JSONObject, Error>?>(nil), came = DispatchSemaphore(value: 0)
        ask(try found(runtime)) { got.value = $0; came.signal() }
        guard came.wait(timeout: .now() + 20) == .success else { throw AutarkError("The phone did not answer.") }
        return try found(got.value).get()
    }
    func page() throws -> JSONObject { try does { $0.get($1) } }
    func isNow(called name: String) { runtime?.about(name: name, companies: 1) }

    /// As the page does it: it asks who falls, and the person says yes to that.
    func removes(_ key: PersonKey) throws -> JSONObject {
        let falls = try found(try does { $0.falls(key: key.text, $1) }["falls"] as? [String])
        return try does { $0.remove(key: key.text, asked: falls, mine: [], $1) }
    }

    // MARK: by hand, until joining is there

    func comesIn(through pc: String, _ pcs: RealPCs) throws {
        rests()
        try hand.restart(anew: true)
        let key = try hand.speaker.newKey(), join = Crypto.b64url(Crypto.random(16))
        let word = try hand.speaker.joinBy(root: try pcs.root(pc), by: try pcs.key(pc), join: join).get()
        let list = try pcs.ask("letsIn", pc, ["key": key.text, "join": join, "sig": word.text])["list"]
        XCTAssertEqual(try hand.speaker.joined(list, told: []), .in)
        me = key
        try starts()
    }

    func letsIn(_ pc: String, _ pcs: RealPCs) throws {
        rests()
        try hand.restart()
        me = try hand.me
        let word = try pcs.ask("asksIn", pc, ["root": try hand.root.text, "by": try hand.me.text])
        let key = try found(PersonKey(word["key"])), join = try found(word["join"] as? String)
        XCTAssertTrue(done(try hand.speaker.letIn(key, join: join, sig: try found(PersonSignature(word["sig"])))))
        let list = try found(try hand.lists(for: key))
        try starts()
        XCTAssertEqual(try pcs.ask("joined", pc, ["list": list])["is"] as? String, "in")
    }
}

/// Knocks at the PC itself, as whoever is in the same network can, and hears all that comes back.
private final class Hears: WebSocketListener {
    let inner: WebSocketListener
    let messages = Locked(0)
    let end = Locked<String?>(nil)

    init(_ inner: WebSocketListener) { self.inner = inner }
    func text(_ text: String) { messages.with { $0 += 1 }; inner.text(text) }
    func binary(_ data: Bytes) { messages.with { $0 += 1 }; inner.binary(data) }
    func closed(_ reason: String) { end.with { if $0 == nil { $0 = reason } }; inner.closed(reason) }
}

final class RealPersonInteropTests: XCTestCase {
    private func rows(_ page: JSONObject) -> [JSONObject] { page["devices"] as? [JSONObject] ?? [] }
    private func online(_ page: JSONObject) -> Set<String> { Set(rows(page).filter { $0["online"] as? Bool == true }.compactMap { $0["name"] as? String }) }
    private func isBehind(_ page: JSONObject) -> Bool { rows(page).contains { $0["behind"] as? Bool == true } }
    private func text(_ page: JSONObject, _ key: String) -> String? { page[key] as? String }

    /// Until `condition` holds; one that cannot be looked at yet does not hold yet.
    private func until(_ what: String, line: UInt = #line, _ condition: () throws -> Bool) { eventually(40, what, line: line) { (try? condition()) == true } }

    func testAPhoneAndPCsTalkThroughTheMeetingServer() throws {
        let pcs = try RealPCs(), phone = try RealPhone("Pocket", url: pcs.url)
        defer { phone.rests(); for name in ["Office", "Laptop"] { _ = try? pcs.ask("rests", name) } }
        try pcs.ask("starts", "Office")
        until("the PC took a number") { text(try pcs.page("Office"), "number") != nil }
        let number = try found(text(try pcs.page("Office"), "number"))

        try phone.comesIn(through: "Office", pcs)
        until("they meet") { try online(phone.page()) == ["Office"] && online(pcs.page("Office")) == ["Pocket"] }
        XCTAssertEqual(text(try phone.page(), "is"), "in")
        XCTAssertEqual(text(try phone.page(), "number"), number, "one number for both")
        XCTAssertEqual(rows(try phone.page()).first { $0["name"] as? String == "Office" }?["kind"] as? String, "pc")
        XCTAssertEqual(rows(try pcs.page("Office")).first { $0["name"] as? String == "Pocket" }?["kind"] as? String, "phone")
        phone.isNow(called: "Big Pocket")
        until("the PC hears the new name") { online(try pcs.page("Office")) == ["Big Pocket"] }

        try pcs.ask("starts", "Laptop")
        try phone.letsIn("Laptop", pcs)
        phone.isNow(called: "Big Pocket") // its app started again with the first one
        until("a PC that came in through the phone meets both") {
            try online(phone.page()) == ["Office", "Laptop"] && online(pcs.page("Office")) == ["Big Pocket", "Laptop"] && online(pcs.page("Laptop")) == ["Big Pocket", "Office"]
        }
        XCTAssertEqual(text(try pcs.page("Laptop"), "number"), number)

        // whoever knows the number learns no name and reaches nobody
        let me = try found(phone.me), stranger = try pcs.ask("stranger", nil, ["number": number, "to": me.text])
        let seen = try found(stranger["found"] as? JSONObject)
        XCTAssertFalse((seen["entries"] as? [Any] ?? []).isEmpty)
        for name in ["Pocket", "Office", "Laptop"] { XCTAssertFalse(Json.write(seen).contains(name)) }
        XCTAssertEqual((stranger["opened"] as? JSONObject)?["t"] as? String, "error")
        XCTAssertEqual(online(try phone.page()), ["Office", "Laptop"])

        // the phone removes one of the PCs
        let laptop = try pcs.key("Laptop")
        XCTAssertEqual(try phone.removes(laptop)["ok"] as? Bool, true)
        until("the removed PC hears it") { text(try pcs.page("Laptop"), "is") == "out" }
        let gone = try pcs.page("Laptop")
        XCTAssertEqual(text(gone, "outBy"), "Big Pocket")
        XCTAssertNil(gone["number"])
        XCTAssertTrue(rows(gone).isEmpty)
        until("the other PC knows it, and the phone knows that") {
            try online(pcs.page("Office")) == ["Big Pocket"] && online(phone.page()) == ["Office"] && !isBehind(phone.page())
        }

        // a PC removes the phone
        XCTAssertEqual((try pcs.ask("removes", "Office", ["key": me.text])["removed"] as? JSONObject)?["ok"] as? Bool, true)
        until("the phone hears it") { text(try phone.page(), "is") == "out" }
        let out = try phone.page()
        XCTAssertEqual(text(out, "outBy"), "Office")
        XCTAssertNil(out["number"])
        XCTAssertTrue(rows(out).isEmpty)
        until("the PC knows that it heard it") { !isBehind(try pcs.page("Office")) }
        XCTAssertGreaterThan(phone.changes.value, 0)

        let words = [number, me.text, laptop.text, try pcs.root("Office").text]
        for name in ["Office", "Laptop"] { XCTAssertFalse(try pcs.logged(name, words), "a number or a key in a log") }
    }

    func testAPhoneAndAPCTalkInTheirOwnNetworkWithoutAServer() throws {
        let pcs = try RealPCs(), phone = try RealPhone("Home phone", url: "ws://127.0.0.1:9", around: ["127.0.0.1"])
        defer { phone.rests(); _ = try? pcs.ask("rests", "Study") }
        try pcs.ask("starts", "Study", ["server": false, "near": true])
        until("the PC is in") { text(try pcs.page("Study"), "is") == "in" }
        try phone.comesIn(through: "Study", pcs)
        until("they meet") { try online(phone.page()) == ["Study"] && online(pcs.page("Study")) == ["Home phone"] }
        XCTAssertNil(try phone.page()["number"], "no server said yes to it")

        // a key that is not in the list, straight at the PC's door: 4003, and not one message
        let pc = try pcs.key("Study"), door = try found(try pcs.ask("tells", "Study")["door"] as? String), seed = Crypto.random(32)
        var hears: Hears?
        let pipe = try DirectPipe.over { inner in
            let ears = Hears(inner)
            hears = ears
            return try RawWebSocketConnector().connect(url: "ws://\(door)/", listener: ears)
        }
        let opened = Locked<Bool?>(nil)
        PeerChannel.dial(pipe, as: PeerSelf(deviceId: "my-id", pub: Crypto.ed25519Public(seed: seed), sign: { Crypto.sign(seed: seed, message: $0) }), to: pc.bytes) { answer in
            if case .success = answer { opened.value = true } else { opened.value = false }
        }
        until("the PC answers the stranger") { hears?.end.value != nil && opened.value != nil }
        XCTAssertEqual(opened.value, false)
        XCTAssertEqual(hears?.messages.value, 0)
        XCTAssertTrue(hears?.end.value?.contains("4003") == true, hears?.end.value ?? "")
        XCTAssertEqual(online(try phone.page()), ["Study"])

        // the phone is away while the PC removes it, and hears it when it is back
        let me = try found(phone.me)
        phone.rests()
        until("the PC sees that it is away") { online(try pcs.page("Study")).isEmpty }
        XCTAssertEqual((try pcs.ask("removes", "Study", ["key": me.text])["removed"] as? JSONObject)?["ok"] as? Bool, true)
        try phone.starts()
        until("the phone hears it") { text(try phone.page(), "is") == "out" }
        XCTAssertEqual(text(try phone.page(), "outBy"), "Study")
        until("the PC knows that it heard it") { !isBehind(try pcs.page("Study")) }
    }

    func testAPhoneTakesTheNumberAndLetsAPCIn() throws {
        let pcs = try RealPCs(), phone = try RealPhone("First phone", url: pcs.url)
        defer { phone.rests(); _ = try? pcs.ask("rests", "Kitchen") }
        func setUp() throws -> Int { (try pcs.ask("holds")["states"] as? [String] ?? []).filter { $0 == "set up" }.count }
        let before = try setUp()
        try phone.starts()
        XCTAssertEqual(text(try phone.page(), "is"), "ask")
        _ = try phone.does { $0.first(instead: false, $1) }
        until("the phone took a number") { text(try phone.page(), "number") != nil }
        XCTAssertEqual(try setUp(), before + 1, "the server heard the second yes too")
        let number = try found(text(try phone.page(), "number"))

        try pcs.ask("starts", "Kitchen")
        try phone.letsIn("Kitchen", pcs)
        until("they meet") { try online(phone.page()) == ["Kitchen"] && online(pcs.page("Kitchen")) == ["First phone"] }
        until("the PC has the number of the phone") { text(try pcs.page("Kitchen"), "number") == number }
        XCTAssertFalse(try pcs.logged("Kitchen", [number, try found(phone.me).text]), "a number or a key in a log")
    }
}
