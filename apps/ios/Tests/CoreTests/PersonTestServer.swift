// Owns: a meeting server in this process on test time, for the person's own connection (My ID): it registers whoever signs its challenge, shows two
// devices to each other when both want to meet, carries their tunnels without reading them and says yes to every number, as services/remote-relay
// does it. And a phone with the whole service on it. Never: what a company's connection needs (FakeRelay), a word taken from the product's code.
import Foundation
import XCTest
@testable import AutarkCore

final class TestServer: WebSocketConnector {
    let time: TestTime
    /// Nobody gets through to it.
    var down = false
    /// It takes the connection and says nothing at all.
    var silent = false
    /// It gives out numbers.
    var numbers = true
    /// Roots whose number belongs to somebody else; a server that has no time.
    var taken = Set<String>()
    var busy = false
    /// Tunnels stand, and nothing said on them arrives.
    var drops = false
    /// So long the opener waits for its tunnel.
    var opensAfter: Int64 = 0
    /// It shows every device to every other one, whatever they want.
    var showsAll = false
    /// Every try to connect, the frames by the key they came from, and each word in clear or sealed that went over a tunnel.
    private(set) var tries = [Int64]()
    private(set) var said = [String: [JSONObject]]()
    private(set) var carried = [String: Int]()
    /// The words by which tunnels were offered.
    private(set) var offered = [JSONObject]()
    private var sockets = [TestSocket]()
    private var tunnels = [Int: (a: TestSocket, b: TestSocket)]()
    private var tid = 0

    init(_ time: TestTime) { self.time = time }

    func connect(url: String, listener: WebSocketListener) throws -> WebSocketLink {
        tries.append(time.at)
        if down { throw AutarkError("Nobody answers.") }
        let socket = TestSocket(self, listener)
        sockets.append(socket)
        return socket
    }

    /// The devices that are registered now.
    var online: Set<String> { Set(sockets.compactMap { $0.fp }) }
    var open: Int { sockets.count }
    var tunnelsOpen: Int { tunnels.count }
    /// Says this to that device, as a server might that means no good.
    func says(_ key: Bytes, _ frame: JSONObject) { for one in sockets where one.fp == Crypto.fingerprint(key) { one.gets(frame) } }
    func words(_ key: PersonKey) -> [String] { (said[key.text] ?? []).compactMap { $0["t"] as? String } }
    func breaks(_ key: PersonKey, _ reason: String = "The connection broke.") { for one in sockets where one.key == key.text { one.ends(reason) } }
    func breaks() { for one in sockets { one.ends("The connection broke.") } }

    fileprivate func starts(_ socket: TestSocket) {
        if silent { return }
        var frame: JSONObject = ["t": "challenge", "v": 1, "n": socket.nonce, "max": 2]
        if numbers { frame["numbers"] = 1 }
        socket.gets(frame)
    }

    fileprivate func hears(_ socket: TestSocket, _ frame: JSONObject) {
        let type = frame["t"] as? String ?? ""
        guard let key = socket.key else {
            guard type == "hello", let pub = frame["pub"] as? String, let bytes = Crypto.fromB64url(pub), let box = frame["box"] as? String,
                  holds(bytes, "wf-relay-v1|hello|" + socket.nonce, frame["sig"]), holds(bytes, "wf-relay-v1|box|" + box, frame["boxSig"]) else {
                socket.ends("bad hello (4001)")
                return
            }
            said[pub, default: []].append(frame)
            for old in sockets where old.key == pub { old.ends("another connection of this device (4009)") }
            socket.key = pub
            socket.fp = Crypto.fingerprint(bytes)
            socket.entry = ["fp": Crypto.fingerprint(bytes), "box": box, "boxSig": frame["boxSig"] ?? ""]
            socket.peers = Set(frame["peers"] as? [String] ?? [])
            let there = sockets.filter { sees($0, socket) }
            socket.shows = Set(there.compactMap(\.fp))
            socket.gets(["t": "ready", "fp": socket.fp ?? "", "online": there.map(\.entry)])
            for other in there { shown(other, socket) }
            return
        }
        said[key, default: []].append(frame)
        let ref = frame["ref"] ?? 0
        switch type {
        case "update":
            socket.peers = Set(frame["peers"] as? [String] ?? [])
            for other in sockets where other !== socket && other.fp != nil {
                shown(socket, other)
                shown(other, socket)
            }
        case "take", "have":
            let root = (frame["person"] as? JSONObject)?["root"] as? String ?? ""
            socket.gets(busy ? ["t": "error", "ref": ref, "code": "busy", "wait": 60] : ["t": "number", "ref": ref, "yes": !taken.contains(root)])
        case "open":
            guard let to = sockets.first(where: { $0.fp == frame["to"] as? String }), showsAll || sees(to, socket) else {
                socket.gets(["t": "error", "ref": ref, "code": "offline"])
                return
            }
            tid += 1
            tunnels[tid] = (socket, to)
            let opened: JSONObject = ["t": "opened", "ref": ref, "tid": tid]
            _ = time.set(opensAfter) { socket.gets(opened) }
            let offer: JSONObject = ["t": "incoming", "tid": tid, "from": socket.fp ?? "", "e": frame["e"] ?? "", "es": frame["es"] ?? ""]
            offered.append(offer)
            to.gets(offer)
        case "close":
            let id = Json.num(frame, "tid", -1)
            if let ends = tunnels.removeValue(forKey: id) { (ends.a === socket ? ends.b : ends.a).gets(["t": "closed", "tid": id]) }
        default: break
        }
    }

    fileprivate func carries(_ socket: TestSocket, _ data: Bytes) {
        let id = data.prefix(4).reduce(0) { $0 << 8 | Int($1) }
        guard let ends = tunnels[id] else { return }
        carried[socket.key ?? "?", default: 0] += 1
        if drops { return }
        (ends.a === socket ? ends.b : ends.a).gets(data)
    }

    fileprivate func gone(_ socket: TestSocket) {
        sockets.removeAll { $0 === socket }
        for (id, ends) in tunnels where ends.a === socket || ends.b === socket {
            tunnels[id] = nil
            (ends.a === socket ? ends.b : ends.a).gets(["t": "closed", "tid": id])
        }
        for other in sockets { shown(other, socket) }
    }

    private func holds(_ key: Bytes, _ text: String, _ signature: Any?) -> Bool {
        Crypto.verify(publicKey: key, message: Crypto.utf8(text), signature: Crypto.fromB64url(signature as? String ?? ""))
    }

    private func sees(_ a: TestSocket, _ b: TestSocket) -> Bool {
        guard a !== b, let one = a.fp, let other = b.fp, sockets.contains(where: { $0 === a }), sockets.contains(where: { $0 === b }) else { return false }
        return showsAll || a.peers.contains(other) && b.peers.contains(one)
    }

    /// `to` hears of `about` when something changed for it.
    private func shown(_ to: TestSocket, _ about: TestSocket) {
        guard let fp = about.fp else { return }
        let there = sees(to, about)
        if there == to.shows.contains(fp) { return }
        if there { to.shows.insert(fp) } else { to.shows.remove(fp) }
        to.gets((there ? about.entry : ["fp": fp]).merging(["t": "presence", "online": there]) { $1 })
    }
}

/// One connection to it. What the server says arrives in the next moment, in order.
final class TestSocket: WebSocketLink {
    private let server: TestServer
    private weak var listener: WebSocketListener?
    let nonce = Crypto.b64url(Crypto.random(16))
    fileprivate(set) var key: String?
    fileprivate(set) var fp: String?
    fileprivate var entry = JSONObject()
    fileprivate var peers = Set<String>()
    fileprivate var shows = Set<String>()
    private(set) var isClosed = false
    private(set) var frames = 0
    var lastFrameAt: TimeInterval { Date().timeIntervalSince1970 }

    fileprivate init(_ server: TestServer, _ listener: WebSocketListener) {
        self.server = server
        self.listener = listener
    }

    fileprivate func gets(_ frame: JSONObject) {
        let text = Json.write(frame)
        later { $0.text(text) }
    }

    fileprivate func gets(_ data: Bytes) { later { $0.binary(data) } }

    private func later(_ work: @escaping (WebSocketListener) -> Void) {
        _ = server.time.set(0) { [self] in
            guard !isClosed, let listener = listener else { return }
            frames += 1
            work(listener)
        }
    }

    /// The connection is over, whoever ended it.
    fileprivate func ends(_ reason: String) {
        if isClosed { return }
        isClosed = true
        server.gone(self)
        _ = server.time.set(0) { [self] in listener?.closed(reason) }
    }

    func start() { server.starts(self) }
    func sendText(_ text: String) throws {
        if isClosed { throw AutarkError("closed") }
        let frame = try Json.object(text)
        _ = server.time.set(0) { [self] in if !isClosed { server.hears(self, frame) } }
    }
    func sendBinary(_ data: Bytes) throws {
        if isClosed { throw AutarkError("closed") }
        _ = server.time.set(0) { [self] in if !isClosed { server.carries(self, data) } }
    }
    func ping() throws { frames += 1 }
    func close() { ends("closed") }
    func close(code: Int) { ends("closed (\(code))") }
    func kill() { ends("killed") }
}

/// The app on one phone, as far as My ID is concerned: the service as PersonRuntime puts it together, on test time and without an own network unless a test gives it one.
final class ServicePhone {
    let phone: TestPhone
    let notes: PersonNotes
    let time: TestTime
    private(set) var service: PersonService!
    var name: String
    var companies = 1
    /// How often the page was told to ask again; how often its own network was asked for.
    private(set) var changed = 0
    private(set) var nears = 0
    /// Its own network, where a test gives it one.
    var near: ((PersonNear.Hear) -> PersonNear)?

    init(_ server: TestServer, _ phone: TestPhone = try! TestPhone(), name: String = "Phone") {
        self.phone = phone
        self.name = name
        let time = server.time
        self.time = time
        phone.time = time
        notes = PersonNotes(phone.place)
        let soon: (@escaping () -> Void) -> Void = { _ = time.set(0, $0) }
        service = PersonService(PersonService.Deps(
            store: phone.store, notes: notes, clock: { phone.now }, timers: { time.set($0, $1) },
            card: { [unowned self] in PersonNotes.Card(name: self.name, kind: .phone) }, companies: { [unowned self] in self.companies },
            road: PersonRelay.Road(url: "ws://test", connector: PersonSockets(inner: server, hears: soon), beside: soon, back: soon, random: { 0.5 }),
            near: { [unowned self] hear in self.nears += 1; return self.near?(hear) },
            changed: { [unowned self] in self.changed += 1 }))
    }

    /// The word of the answer to myId.get.
    var word: String { service.get()["is"] as? String ?? "?" }
    var devices: [JSONObject] { service.get()["devices"] as? [JSONObject] ?? [] }
    func shows(_ other: ServicePhone) throws -> JSONObject { try found(devices.first { $0["key"] as? String == (try? other.phone.me.text) }) }
    func online(_ other: ServicePhone) throws -> Bool { try shows(other)["online"] as? Bool == true }

    /// "Yes, this is my first device"; what came of it stands there once it is done.
    func presses(instead: Bool = false) -> Pressed<JSONObject> {
        let pressed = Pressed<JSONObject>()
        service.first(instead: instead) { pressed.results.append($0) }
        return pressed
    }

    func removes(_ key: PersonKey, mine: [PersonKey] = [], asked: [PersonKey] = []) -> Pressed<PersonActs.NotRemoved?> {
        let pressed = Pressed<PersonActs.NotRemoved?>()
        service.remove(key, mine: mine, asked: asked) { pressed.results.append($0) }
        return pressed
    }
}

final class Pressed<Value> {
    var results = [Result<Value, Error>]()
    var done: Bool { results.count == 1 }
    var worked: Bool { if done, case .success = results[0] { return true } else { return false } }
    var code: String? { if done, case .failure(let error) = results[0] { return (error as? LinkRefusal)?.code ?? "\(error)" } else { return nil } }
}
