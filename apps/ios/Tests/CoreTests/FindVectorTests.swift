// Owns: the proof that the iPhone finds and reads other devices over public relays byte for byte as the PC and Android do (Core/Find), as
// Android's FindClassesTest: every value of the desktop's find-v1.json and row-v1.json (embedded, FindVectors.swift and RowVectors.swift)
// worked out by the app's own code, then single bits changed, and nothing changed may pass. The signature of an event is checked against
// the two first vectors BIP-340 itself publishes. Never: the network, relays or WebRTC.
import Foundation
import XCTest
@testable import AutarkCore

private typealias Fields = Find.Fields
private typealias Value = Find.Value

private extension Find.Fields {
    func at(_ name: String) -> Find.Fields { self[name]?.object ?? Find.Fields() }
    func list(_ name: String) -> [Find.Value] { self[name]?.list ?? [] }
    func all(_ name: String) -> [Find.Fields] { list(name).compactMap { $0.object } }
    func texts(_ name: String) -> [String] { list(name).compactMap { $0.text } }
    func text(_ name: String) -> String { self[name]?.text ?? "" }
    func whole(_ name: String) -> Int { self[name]?.whole ?? -1 }
    func bytes(_ name: String) -> Bytes { hexBytes(text(name)) }
    var why: String { text("why") }
}

final class FindVectorTests: XCTestCase {
    private static let find = Find.Strict.object(FindVectors.json) ?? Fields()
    private static let row = Find.Strict.object(RowVectors.json) ?? Fields()
    private var find: Fields { FindVectorTests.find }
    private var row: Fields { FindVectorTests.row }

    /// Equal byte by byte, and no empty list that would prove nothing.
    private func same(_ a: String?, _ b: String?, _ what: String) { XCTAssertEqual(a.map { Crypto.utf8($0) }, b.map { Crypto.utf8($0) }, what) }
    private func some<T>(_ list: [T], _ what: String) -> [T] { XCTAssertFalse(list.isEmpty, "no vectors: \(what)"); return list }

    /// The same fields the other way round, so that the order in a written text comes from us.
    private func mixed(_ message: Fields) -> Fields {
        var out = Fields()
        for field in message.all.reversed() { out[field.name] = field.value.object.map { .object(mixed($0)) } ?? field.value }
        return out
    }

    // MARK: keys, roots, topics, order

    func testKeysOfDevices() {
        let devices = find.at("devices"), each = some(devices.all("each"), "devices")
        for one in each {
            let key = one.bytes("key")
            same(one.text("findPublic"), (try? Find.Roots.findPublic(key)).map { Crypto.hex($0) }, "find public")
            same(one.text("fingerprint"), Crypto.hex(Find.Roots.place(key)), "place")
            same(one.text("keyB64url"), Crypto.b64url(key), "key in letters")
        }
        for one in some(devices.all("odd"), "odd keys") { same(one.text("findPublic"), (try? Find.Roots.findPublic(one.bytes("key"))).map { Crypto.hex($0) }, "odd key: \(one.why)") }
        for key in some(devices.texts("noRoot"), "keys without a root") { XCTAssertThrowsError(try Find.Roots.pair(each[0].bytes("seed"), hexBytes(key)), "no root for \(key)") }
    }

    func testRoots() throws {
        let each = find.at("devices").all("each")
        var kinds = Set<String>()
        for one in find.all("roots") {
            let from = one.at("from"), kind = one.text("kind"), root = one.bytes("root"), place = one.bytes("place")
            kinds.insert(kind)
            var meeting: Find.Roots.Meeting?
            switch kind {
            case "pair":
                let pair = from.list("devices").compactMap { $0.whole }.map { each[$0] }
                same(one.text("root"), Crypto.hex(try Find.Roots.pair(pair[1].bytes("seed"), pair[0].bytes("key"))), "pair from the other side")
                meeting = .init(try Find.Roots.pair(pair[0].bytes("seed"), pair[1].bytes("key")), Find.Roots.place(pair[from.whole("listener")].bytes("key")))
            case "door":
                let key = each[from.whole("listener")].bytes("key")
                meeting = .init(Find.Roots.door(key), Find.Roots.place(key))
            case "number": meeting = try Find.Roots.number(from.text("digits"), company: from.text("whose") == "company")
            case "qr": meeting = try Find.Roots.qr(from.bytes("value"))
            case "code": meeting = try Find.Roots.code(from.text("last43"))
            case "talk":
                meeting = try Find.Roots.talk(from.bytes("replySeed"), from.bytes("answerKey"), from.bytes("q"), .init(root, place))
                XCTAssertEqual(try Find.Roots.talk(from.bytes("answerSeed"), from.bytes("replyKey"), from.bytes("q"), .init(root, place)).root, root, "talk from the other side")
            case "link": break // the root of a friend's link is made by nobody here yet
            default: XCTFail("a root of an unknown kind: \(kind)")
            }
            if let meeting = meeting { XCTAssertEqual(meeting, .init(root, place), kind) }
            for name in ["topic", "seal"] { same(one.at("keys").text(name), Crypto.hex(Find.Roots.derive(root, name)), "\(kind): \(name) key") }
            same(one.text("topic"), Find.Roots.topic(Find.Roots.derive(root, "topic"), 499_583), "\(kind): topic")
            XCTAssertEqual(Find.Roots.order(place, some(one.texts("order"), "order").sorted()), one.texts("order"), "\(kind): order")
        }
        XCTAssertEqual(kinds, ["pair", "door", "number", "qr", "code", "link", "talk"])
    }

    func testTopicsOfTheHourAndOrderOfTheRelays() {
        let topics = find.at("topics"), key = Find.Roots.derive(topics.bytes("root"), "topic")
        for one in some(topics.all("at"), "topics") {
            let hour = Find.Roots.hour(one.whole("ts"))
            XCTAssertEqual(hour, one.whole("hour"))
            same(one.text("topic"), Find.Roots.topic(key, hour), "topic")
            XCTAssertEqual((-1...1).map { Find.Roots.topic(key, hour + $0) }, one.texts("listener"), "listener's topics")
        }
        let order = find.at("order")
        XCTAssertEqual(Find.Roots.order(order.bytes("place"), order.texts("order").sorted()), some(order.texts("order"), "order"))
    }

    func testTheRelayList() {
        let hosts = Find.RelayList.hosts, host = Find.Pattern("[a-z0-9][a-z0-9.-]{2,252}(:[0-9]{1,5})?")
        XCTAssertGreaterThanOrEqual(hosts.count, 20)
        XCTAssertEqual(Set(hosts).count, hosts.count, "each once")
        XCTAssertTrue(hosts.allSatisfy(host.fits))
    }

    // MARK: the seal

    func testSealedMessages() throws {
        let seal = find.at("seal"), iv = seal.bytes("iv")
        let key = Find.Roots.derive(try Find.Roots.pair(Bytes(repeating: 1, count: 32), Crypto.ed25519Public(seed: Bytes(repeating: 2, count: 32))), "seal")
        same(seal.text("key"), Crypto.hex(key), "seal key")
        XCTAssertEqual(seal.whole("mostJson"), Find.Roots.maxJson)
        XCTAssertEqual(seal.all("sizes").map { $0.whole("size") }, Find.Roots.sizes)
        XCTAssertEqual(seal.all("sizes").map { $0.whole("characters") }, Find.Roots.chars)
        for one in some(seal.all("lengths"), "lengths") {
            let json = Bytes(repeating: seal.text("fill").utf8.first ?? 0, count: one.whole("length"))
            let content = try Find.Roots.seal(key, json, iv)
            XCTAssertEqual(content.utf8.count, one.whole("characters"), "letters of \(json.count)")
            same(one.text("sha256"), Crypto.hex(Crypto.sha256(Crypto.utf8(content))), "hash of \(json.count)")
            XCTAssertEqual(Find.Roots.open(key, content), json, "opened \(json.count)")
        }
        XCTAssertThrowsError(try Find.Roots.seal(key, Bytes(repeating: 97, count: Find.Roots.maxJson + 1), iv), "one byte too many")
        let whole = seal.at("whole"), content = whole.text("content")
        same(content, try Find.Roots.seal(key, Crypto.utf8(whole.text("json")), iv), "sealed")
        XCTAssertEqual(Find.Roots.open(key, content), Crypto.utf8(whole.text("json")), "opened")
        for one in some(seal.all("closed"), "closed ones") { XCTAssertNil(Find.Roots.open(key, one.text("content")), "closed: \(one.why)") }
        let raw = try XCTUnwrap(Find.Strict.b64(content))
        for i in raw.indices {
            var changed = raw
            changed[i] ^= 1
            XCTAssertNil(Find.Roots.open(key, Crypto.b64Std(changed)), "sealed, byte \(i) changed")
        }
    }

    // MARK: messages and words

    func testMessages() throws {
        let messages = find.at("messages"), now = find.whole("now"), key = Find.Roots.derive(find.at("topics").bytes("root"), "seal")
        for one in some(messages.all("largest"), "largest messages") {
            let name = one.text("name"), json = Crypto.utf8(one.text("json"))
            XCTAssertEqual(json.count, one.whole("bytes"), name)
            XCTAssertNil(Find.Messages.read(json, now: now).refused, "read: \(name)")
            same(one.text("json"), Crypto.string(try Find.Messages.write(mixed(try XCTUnwrap(Find.Strict.object(json), name)))), "written: \(name)")
            same(one.text("content"), try Find.Roots.seal(key, json, one.bytes("iv")), "sealed: \(name)")
            XCTAssertEqual(one.text("content").utf8.count, one.whole("characters"), name)
        }
        for one in some(messages.all("ways"), "ways") {
            let read = Find.Messages.read(Crypto.utf8(one.text("json")), now: one["now"]?.whole) // null: no clock, as on the same Wi-Fi
            XCTAssertNil(read.refused, "read: \(one.why)")
            if let written = one["written"]?.text { same(written, Crypto.string(try Find.Messages.write(try XCTUnwrap(read.message, one.why))), "written: \(one.why)") }
        }
        for one in some(messages.all("refused"), "refused ones") {
            same(one.text("refused"), Find.Messages.read(Crypto.utf8(one.text("json")), now: one.whole("now")).refused, "refused: \(one.why)")
        }
    }

    func testWords() throws {
        let words = find.at("words")
        for one in some(words.all("good"), "words") {
            let json = Crypto.utf8(one.text("json"))
            XCTAssertEqual(json.count, one.whole("bytes"))
            XCTAssertNotNil(Find.Messages.readWord(json), "word: \(one.text("json").prefix(200))")
        }
        for one in some(words.all("bad"), "bad words") { XCTAssertNil(Find.Messages.readWord(Crypto.utf8(one.text("json"))), "bad word: \(one.why)") }
        for one in some(words.all("ways"), "ways of a word") {
            let word = try XCTUnwrap(Find.Messages.readWord(Crypto.utf8(one.text("json"))), one.why)
            same(one.text("written"), Crypto.string(try Find.Messages.writeWord(word)), "word, written: \(one.why)")
        }
        let cut = words.at("cut")
        let pieces = try Find.Messages.cut(Crypto.utf8(cut.text("json")), cut.text("doc"))
        same(try Find.Strict.write(.list(some(cut.list("pieces"), "pieces"))), try Find.Strict.write(.list(pieces.map { .object($0) })), "pieces")
    }

    // MARK: addresses, SDP, QR

    func testPlaces() {
        let places = find.at("places"), turn = places.at("turn")
        for place in some(places.list("good"), "places") { XCTAssertNotEqual(Find.Places.place(place.text ?? ""), 0, "place \(place)") }
        for place in some(places.list("bad"), "bad places") { XCTAssertEqual(place.text.map(Find.Places.place) ?? 0, 0, "bad place \(place)") }
        for url in some(turn.list("good"), "turn") { XCTAssertNotEqual(Find.Places.turn(url.text ?? ""), 0, "turn \(url)") }
        for url in some(turn.list("bad"), "bad turn") { XCTAssertEqual(url.text.map(Find.Places.turn) ?? 0, 0, "bad turn \(url)") }
    }

    func testSDP() {
        for one in some(find.all("sdp"), "SDPs") {
            same(one["out"]?.text, Find.SdpCheck.check(one.text("in"), offer: one.text("op") == "offer", attempt: one.whole("try")), "sdp: \(one.why)")
        }
    }

    func testQR() {
        let qr = find.at("qr")
        for one in some(qr.all("good"), "QR codes") {
            let made = Find.Want(rawValue: one.text("want")).flatMap { Find.Qr(want: $0, fingerprint: one.bytes("fingerprint"), value: one.bytes("value"), at: one.texts("at")) }
            XCTAssertNotNil(made)
            same(one.text("text"), made?.text, "QR written")
            XCTAssertEqual(Find.Qr.read(one.text("text")), made, "QR read")
        }
        for one in some(qr.all("also"), "QR codes read as well") { same(one.text("as"), Find.Qr.read(one.text("text"))?.text, "QR: \(one.why)") }
        for one in some(qr.all("bad"), "bad QR codes") { XCTAssertNil(Find.Qr.read(one.text("text")), "no QR: \(one.why)") }
    }

    // MARK: rows

    private func no(_ verdict: Find.Rows.Verdict) -> String? { if case .no(let why) = verdict { return why } else { return nil } }

    /// These rows with one bit changed in one key or signature, each once.
    private func changed(_ rows: [Value]) -> [[Value]] {
        rows.indices.flatMap { i in
            changed(in: rows[i]).map { value -> [Value] in
                var copy = rows
                copy[i] = value
                return copy
            }
        }
    }

    private func changed(in value: Value) -> [Value] {
        if var raw = Find.Strict.b64url(value, 32, 64), raw.count == 32 || raw.count == 64 {
            raw[raw.count / 2] ^= 1
            return [.text(Crypto.b64url(raw))]
        }
        guard let fields = value.object else { return [] }
        return fields.all.flatMap { field in
            changed(in: field.value).map { other -> Value in
                var copy = fields
                copy[field.name] = other
                return .object(copy)
            }
        }
    }

    /// Runs every case; returns what `taken` says of those that are taken, after checking that nothing changed passes.
    private func cases(_ all: Fields, _ what: String, _ ask: (String, [Value]) -> Find.Rows.Verdict, _ taken: (Fields, Find.Rows.Verdict) -> Void) {
        for one in some(all.all("cases"), what) {
            let key = one.text("key"), rows = one.list("rows"), verdict = ask(key, rows)
            same(one["no"]?.text, no(verdict), "\(what): \(one.why)")
            if one["no"] != nil { continue }
            taken(one, verdict)
            for other in changed(rows) { XCTAssertNotNil(no(ask(key, other)), "\(what), one bit changed: \(one.why)") }
        }
    }

    func testRowsOfACompany() {
        let all = row.at("company"), list = all.at("list")
        var held = Find.Rows.Company(me: list.whole("me"))
        held.users = list.all("users").map { .init(n: $0.whole("n"), ref: $0["ref"]?.text, kind: $0.text("kind"), role: $0.text("role"), status: $0.text("status")) }
        held.devices = list.all("devices").map { .init(key: $0.text("key"), ref: $0["ref"]?.text, user: $0.whole("user"), removed: $0["removed"] == true) }
        held.out = Set(list.texts("out"))
        cases(all, "row", { Find.Rows.company(held, $0, $1) }) { one, verdict in
            guard case .rows(let rows) = verdict else { return XCTFail("no rows: \(one.why)") }
            XCTAssertEqual(rows.map { $0.at("device").text("key") }, one.texts("takes"), "row takes: \(one.why)")
        }
    }

    private func list(_ held: [Value]) throws -> PersonList { try XCTUnwrap(PersonList.restored(held.compactMap { PersonEntry($0.any) })) }

    func testRowsOfMyID() throws {
        let all = row.at("own"), held = try list(all.list("held"))
        cases(all, "own", { Find.Rows.own(held, $0, $1) }) { one, verdict in
            guard case .list(let after) = verdict else { return XCTFail("no list: \(one.why)") }
            XCTAssertEqual(Set(after.standing.now.map(\.text)), Set(one.texts("in")), "own takes: \(one.why)")
        }
    }

    func testAFriendsNote() throws {
        let all = row.at("friend"), held = try list(all.list("held"))
        cases(all, "friend", { Find.Rows.friend(held, $0, $1) }) { one, verdict in
            guard case .friend(let friend) = verdict else { return XCTFail("no friend: \(one.why)") }
            same(one.text("friend"), friend.text, "friend is: \(one.why)")
        }
    }

    // MARK: the envelope

    func testSignatureAgainstBIP340sOwnVectors() {
        let vectors = [ // secret, public key, random bytes, message, signature: number 0 and 1
            ["0000000000000000000000000000000000000000000000000000000000000003", "f9308a019258c31049344f85f89d5229b531c845836f99b08601f113bce036f9",
             "0000000000000000000000000000000000000000000000000000000000000000", "0000000000000000000000000000000000000000000000000000000000000000",
             "e907831f80848d1069a5371b402410364bdf1c5f8307b0084c55f1ce2dca821525f66a4a85ea8b71e482a74f382d2ce5ebeee8fdb2172f477df4900d310536c0"],
            ["b7e151628aed2a6abf7158809cf4f3c762e7160f38b4da56a784d9045190cfef", "dff1d77f2a671c5f36183726db2341be58feae1da2deced843240f7b502ba659",
             "0000000000000000000000000000000000000000000000000000000000000001", "243f6a8885a308d313198a2e03707344a4093822299f31d0082efa98ec4e6c89",
             "6896bd60eeae296db48a229ff71dfe071bde413e6d43f917dc8dcf8c78de33418906d11ac976abccb20b091292bff4ea897efcb639ea871cfa95f6de339e4b0a"],
        ]
        for one in vectors {
            same(one[1], Crypto.hex(Find.Event.publicKey(hexBytes(one[0]))), "public key")
            same(one[4], Crypto.hex(Find.Event.sign(hexBytes(one[3]), hexBytes(one[0]), hexBytes(one[2]))), "signature")
        }
    }

    /// Each word is five events on the thread the finding runs on. At 60 ms and more for one (2.1.2027, a build for tests) a pairing by
    /// number ran out of time on a slow Mac. The quickest of ten, so a busy runner does not count.
    func testAnEventIsSignedQuickly() {
        let took = (0..<10).map { _ -> UInt64 in
            let from = DispatchTime.now().uptimeNanoseconds
            _ = Find.Event(topic: String(repeating: "a", count: 64), content: "AAAA", at: 1_767_000_000)
            return (DispatchTime.now().uptimeNanoseconds - from) / 1000
        }
        print("one event takes \(took.min() ?? 0) microseconds, at most \(took.max() ?? 0)")
        XCTAssertLessThan(took.min() ?? .max, 20_000, "microseconds for one event")
    }

    func testAnEventAsARelayReadsIt() throws {
        let topic = String(repeating: "a", count: 64)
        let event = Find.Event(topic: topic, content: "AAAA", at: 1_767_000_000)
        let line = try XCTUnwrap(try Find.Strict.read(event.text).list)
        XCTAssertEqual(line.first, "EVENT")
        let read = try XCTUnwrap(line.last?.object)
        let signed = try ["pubkey", "created_at", "kind", "tags", "content"].map { try XCTUnwrap(read[$0], $0) }
        same(event.id, Crypto.hex(Crypto.sha256(Crypto.utf8(try Find.Strict.write(.list([0] + signed))))), "event id")
        same(event.id, read.text("id"), "the id in the line")
        same("[[\"p\",\"\(topic)\"]]", try Find.Strict.write(try XCTUnwrap(read["tags"])), "event tag")
        XCTAssertEqual(read.whole("kind"), 21059)
        XCTAssertEqual(read.bytes("sig").count, 64)
        XCTAssertNotEqual(Find.Event(topic: topic, content: "AAAA", at: 1_767_000_000).text, event.text, "each event has a key of its own")
    }
}
