// The app's own interface (owner 27.11.2026): UiFiles answers it from the app's copy, the entrance serves only it and the page's app
// frames (identity-sync P8: nothing goes to a device), UiUpdate takes a newer interface file by file – signature, n, shell, paths, sizes, .part, ready.
// Written from docs/ARCHITECTURE.md §8 and relay/UiFiles.java, relay/UiUpdate.java, not from the Swift code under test.
import Foundation
import XCTest
@testable import AutarkCore
#if canImport(CryptoKit)
import CryptoKit
#else
import Crypto
#endif

/// The interface of a test: files by path, a count of the pages that started.
final class MemoryUi: UiSource {
    var files: [String: Bytes]
    private(set) var pages = 0
    init(_ files: [String: Bytes]) { self.files = files }
    func read(_ path: String) -> Bytes? { files[path] }
    func pageStarts() { pages += 1 }
}

func sha(_ data: Bytes) -> String { Crypto.hex(Crypto.sha256(data)) }

/// A ui.json for `files` (path → bytes), written the way scripts/ui-list.mjs writes it: compact, paths sorted.
func uiList(n: Int, shell: Int = 1, files: [String: Bytes]) -> Bytes {
    let entries = files.keys.sorted().map { "\"\($0)\":{\"sha256\":\"\(sha(files[$0]!))\",\"bytes\":\(files[$0]!.count)}" }
    return Crypto.utf8("{\"n\":\(n),\"shell\":\(shell),\"needs\":\"0.3.22\",\"files\":{\(entries.joined(separator: ","))}}")
}

/// The published place: ui.json, ui.json.sig and files by sha256; `failing` names that end in an error, `cut` names whose bytes stop short.
final class FakeUiNet: UiNet {
    var published = [String: Bytes]()
    var failing = Set<String>()
    var cut = Set<String>()
    private let lock = NSLock()
    private var opened = [String]()
    var opens: [String] { lock.lock(); defer { lock.unlock() }; return opened }

    final class Stream: UiStream {
        var rest: Bytes
        let fail: Bool
        init(_ bytes: Bytes, fail: Bool) { rest = bytes; self.fail = fail }
        func read(max: Int) throws -> Bytes {
            if rest.isEmpty { if fail { throw AutarkError("network lost") }; return [] }
            let part = Bytes(rest.prefix(max))
            rest.removeFirst(part.count)
            return part
        }
        func close() {}
    }

    func open(_ name: String) throws -> UiStream {
        lock.lock(); opened.append(name); lock.unlock()
        guard !failing.contains(name), let bytes = published[name] else { throw AutarkError("HTTP 404 for \(name)") }
        return Stream(cut.contains(name) ? Bytes(bytes.prefix(bytes.count / 2)) : bytes, fail: cut.contains(name))
    }

    /// Publishes a signed list and its files.
    func publish(n: Int, shell: Int = 1, files: [String: Bytes], seed: Bytes) {
        let list = uiList(n: n, shell: shell, files: files)
        published["ui.json"] = list
        published["ui.json.sig"] = Crypto.sign(seed: seed, message: list)
        for data in files.values { published[sha(data)] = data }
    }
}

/// A connection that never leaves the test.
private struct NoRelay: WebSocketConnector {
    func connect(url: String, listener: WebSocketListener) throws -> WebSocketLink { throw AutarkError("no network in this test") }
}

func tempDir(_ name: String) -> URL {
    let url = FileManager.default.temporaryDirectory.appendingPathComponent("autark-ui-\(name)-\(UUID().uuidString)", isDirectory: true)
    try? FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
    return url
}

private func request(_ target: String, method: String = "GET", extra: String = "") -> String {
    "\(method) \(target) HTTP/1.1\r\nHost: 127.0.0.1:47920\r\nCookie: autark_gate=g\r\n\(extra)\r\n"
}

private func text(_ reply: Bytes) -> String { String(decoding: reply, as: UTF8.self) }

final class UiFilesTests: XCTestCase {
    func ui() -> (UiFiles, MemoryUi) {
        let source = MemoryUi([
            "index.html": Crypto.utf8("<html>own shell</html>"),
            "chunks/app-ABCDEFGH.js": Crypto.utf8("console.log(1)"),
            "style.css": Crypto.utf8("body{}"),
            "font-ABCD1234.woff2": [1, 2, 3],
            "icons/a b.png": [9],
        ])
        return (UiFiles(source: source), source)
    }

    func testTheShellAnswersWithTypeCspAndNoCache() {
        let (files, _) = ui()
        let reply = text(files.answer(request("/")))
        XCTAssertTrue(reply.hasPrefix("HTTP/1.1 200 OK\r\n"))
        XCTAssertTrue(reply.contains("Content-Type: text/html; charset=utf-8"))
        XCTAssertTrue(reply.contains("Cache-Control: no-cache"))
        XCTAssertTrue(reply.contains("Content-Security-Policy: default-src 'self'; script-src 'self' 'wasm-unsafe-eval'"))
        XCTAssertTrue(reply.contains("Connection: close"))
        XCTAssertTrue(reply.hasSuffix("<html>own shell</html>"))
        XCTAssertTrue(reply.contains("Content-Length: 22"))
    }

    func testHashedFilesAreImmutableAndTypedByExtension() {
        let (files, _) = ui()
        let script = text(files.answer(request("/chunks/app-ABCDEFGH.js")))
        XCTAssertTrue(script.contains("Content-Type: text/javascript; charset=utf-8"))
        XCTAssertTrue(script.contains("Cache-Control: public, max-age=31536000, immutable"))
        XCTAssertFalse(script.contains("Content-Security-Policy"), "only HTML carries the policy")
        let font = text(files.answer(request("/font-ABCD1234.woff2")))
        XCTAssertTrue(font.contains("Content-Type: font/woff2") && font.contains("immutable"))
        XCTAssertTrue(text(files.answer(request("/style.css"))).contains("Cache-Control: no-cache"))
        XCTAssertTrue(text(files.answer(request("/icons/a%20b.png?x=1#y"))).hasPrefix("HTTP/1.1 200 OK"), "the target is decoded, the query is not part of the path")
    }

    func testANavigationPathWithoutAnExtensionGivesTheShellAndAMissingFileIs404() {
        let (files, _) = ui()
        XCTAssertTrue(text(files.answer(request("/chat/abc"))).hasSuffix("<html>own shell</html>"))
        let missing = text(files.answer(request("/chunks/gone-ABCDEFGH.js")))
        XCTAssertTrue(missing.hasPrefix("HTTP/1.1 404 Not Found"))
        XCTAssertTrue(missing.contains("Cache-Control: no-store"))
    }

    func testNothingOutsideTheInterfaceIsRead() {
        let (files, source) = ui()
        source.files[".secret"] = [1]
        for target in ["/.secret", "/%2e%2e/etc/passwd", "/a/../index.html", "/chunks//app-ABCDEFGH.js", "/a%5Cb.js", "/%00.js"] {
            XCTAssertTrue(text(files.answer(request(target))).hasPrefix("HTTP/1.1 404"), target)
        }
    }

    func testHeadHasTheHeadersAndNoBody() {
        let (files, _) = ui()
        let reply = text(files.answer(request("/", method: "HEAD")))
        XCTAssertTrue(reply.hasPrefix("HTTP/1.1 200 OK"))
        XCTAssertTrue(reply.contains("Content-Length: 22"))
        XCTAssertTrue(reply.hasSuffix("\r\n\r\n"), "no body after the head")
    }

    func testTheAppsOwnRequestsAreTheInterfaceAndTheDataPathsAreNot() {
        for target in ["/", "/index.html", "/chunks/x-ABCDEFGH.js", "/chat/1", "/rpcx", "/websocket", "/sw.js", "/manifest.webmanifest"] {
            XCTAssertTrue(UiFiles.ours(request(target)), target)
        }
        for target in ["/ws", "/rpc", "/rpc/x", "/events", "/events?x=1", "/mcp", "/files/a.png", "/sandbox/app/x", "/turn/", "/peer", "/.well-known/x", "/files%2Fx"] {
            // "/files%2Fx" decodes to /files/x
            XCTAssertFalse(UiFiles.ours(request(target)), target)
        }
        XCTAssertFalse(UiFiles.ours(request("/rpc", method: "POST")), "a POST is the PC's")
        XCTAssertFalse(UiFiles.ours(request("/x", method: "PUT")))
        XCTAssertFalse(UiFiles.ours(request("/", extra: "Upgrade: websocket\r\nConnection: Upgrade\r\n")), "a socket is the PC's")
        XCTAssertFalse(UiFiles.ours("garbage"))
    }

    func testAPageStartsWithItsDocumentRequest() {
        let (files, source) = ui()
        _ = files.answer(request("/chunks/app-ABCDEFGH.js", extra: "Sec-Fetch-Dest: script\r\n"))
        _ = files.answer(request("/style.css"))
        XCTAssertEqual(source.pages, 0, "a script, a style and a request without the header for another file are no page")
        _ = files.answer(request("/", extra: "Sec-Fetch-Dest: document\r\n"))
        XCTAssertEqual(source.pages, 1)
        _ = files.answer(request("/chat/1", extra: "Sec-Fetch-Dest: document\r\n"))
        XCTAssertEqual(source.pages, 2)
        _ = files.answer(request("/")) // no header: a request for the shell
        XCTAssertEqual(source.pages, 3)
        _ = files.answer(request("/chat/2")) // no header, a navigation path: the shell
        XCTAssertEqual(source.pages, 4)
        XCTAssertEqual(files.served, 6)
    }

    func testTheOldServiceWorkerEndsItself() {
        let (files, _) = ui()
        let reply = text(files.answer(request("/sw.js")))
        XCTAssertTrue(reply.hasPrefix("HTTP/1.1 200 OK"))
        XCTAssertTrue(reply.contains("caches.delete") && reply.contains("registration.unregister()") && reply.contains("Cache-Control: no-cache"))
    }

}

/// The local entrance (identity-sync P8, Android's OwnUiTest and Entrance): only the app's own interface and the ```app frames the page
/// fetched over the link are served – with the gate cookie only, on loopback only, on the company's fixed port; nothing goes to a device.
final class EntranceTests: XCTestCase {
    static func fetch(_ port: Int, _ head: String, body: Bytes = []) -> String {
        guard let client = TcpConnection.connect(port: port) else { XCTFail("could not connect"); return "" }
        client.write(Crypto.utf8(head) + body)
        var all = Bytes()
        while let part = client.read(max: 64 * 1024, timeoutSeconds: 10) { all.append(contentsOf: part) }
        client.shutdown()
        return String(decoding: all, as: UTF8.self)
    }

    private func entrance() throws -> (Entrance, MemoryUi) {
        let source = MemoryUi(["index.html": Crypto.utf8("<html>own shell</html>"), "chunks/app-ABCDEFGH.js": Crypto.utf8("x")])
        return (try Entrance(port: 0, gate: "gate-secret", ui: UiFiles(source: source)), source)
    }

    func testTheInterfaceComesFromTheApp() throws {
        let (door, source) = try entrance()
        defer { door.close() }
        let page = EntranceTests.fetch(door.port, "GET / HTTP/1.1\r\nHost: 127.0.0.1\r\nCookie: autark_gate=gate-secret\r\nSec-Fetch-Dest: document\r\n\r\n")
        XCTAssertTrue(page.hasPrefix("HTTP/1.1 200 OK") && page.hasSuffix("<html>own shell</html>"), page)
        XCTAssertTrue(EntranceTests.fetch(door.port, "GET /chunks/app-ABCDEFGH.js HTTP/1.1\r\nHost: x\r\nCookie: autark_gate=gate-secret\r\n\r\n").contains("immutable"))
        XCTAssertEqual(source.pages, 1)
        XCTAssertEqual(door.origin, "http://127.0.0.1:\(door.port)")
        XCTAssertEqual(Entrance.originOf(47921), "http://127.0.0.1:47921")
    }

    /// 24.12.2026: the page learns from its own document under which pairing it runs (ui/pwa/pairing.ts reads the same name and form).
    func testTheDocumentNamesThePairingItIsServedForAndNoOtherFileDoes() throws {
        let mark = PhoneConnection.mark(Bytes(repeating: 7, count: 32))
        XCTAssertEqual(mark, "e0d27de6b5f8d4612ded3237985e9999", "the same key gives the mark the Android app gives (test/relay/OwnUiTest.java)")
        XCTAssertNotEqual(mark, PhoneConnection.mark(Bytes(repeating: 8, count: 32)))
        XCTAssertFalse(Crypto.fingerprint(Bytes(repeating: 7, count: 32)).contains(mark), "it is no part of the fingerprint")
        let source = MemoryUi(["index.html": Crypto.utf8("<!doctype html><head><title>Ä</title></head>"), "main.js": Crypto.utf8("const text = '<head>'")])
        let door = try Entrance(port: 0, gate: "gate-secret", ui: UiFiles(source: source), pairing: mark)
        defer { door.close() }
        let page = "<!doctype html><head><meta name=\"autark-pairing\" content=\"\(mark)\"><title>Ä</title></head>"
        for target in ["/", "/index.html", "/chat/1"] {
            let reply = EntranceTests.fetch(door.port, "GET \(target) HTTP/1.1\r\nCookie: autark_gate=gate-secret\r\n\r\n")
            XCTAssertTrue(reply.hasSuffix("\r\n\r\n" + page) && reply.contains("Content-Length: \(page.utf8.count)\r\n"), reply)
        }
        XCTAssertTrue(EntranceTests.fetch(door.port, "GET /main.js HTTP/1.1\r\nCookie: autark_gate=gate-secret\r\n\r\n").hasSuffix("const text = '<head>'"))
        let html = Crypto.utf8("<head></head>")
        for odd in [nil, "", "\"><script>", mark + "\n"] as [String?] {
            XCTAssertEqual(UiFiles.marked(html, odd), html, "no mark, or one of another form: the document as it is")
        }
    }

    /// The connection the app opens for a pairing: its page gets the mark of that pairing's own key.
    func testTheConnectionsPageNamesTheConnectionsOwnPairing() throws {
        let seed = Bytes(repeating: 7, count: 32), pub = Crypto.ed25519Public(seed: Bytes(repeating: 8, count: 32))
        let pc = Pc(fingerprint: Crypto.fingerprint(pub), publicKey: Crypto.b64url(pub), name: "PC A", deviceId: "dev_a")
        let paired = Paired(relay: ConnectionAddress.defaultRelay, seed: Crypto.b64url(seed), deviceId: "dev_phone", pcs: [pc])
        let connection = PhoneConnection(paired: paired, connector: NoRelay(), status: { _, _ in })
        defer { connection.stop() }
        let origin = try connection.start(port: 0, gate: "gate-secret", ui: UiFiles(source: MemoryUi(["index.html": Crypto.utf8("<head></head>")])))
        let port = try XCTUnwrap(Int(origin.split(separator: ":").last ?? ""))
        let page = EntranceTests.fetch(port, "GET / HTTP/1.1\r\nCookie: autark_gate=gate-secret\r\n\r\n")
        XCTAssertTrue(page.hasSuffix("<head><meta name=\"autark-pairing\" content=\"\(PhoneConnection.mark(Crypto.ed25519Public(seed: seed)))\"></head>"), page)
    }

    func testWithoutOrWithAWrongGateCookieNothingPasses() throws {
        let (door, _) = try entrance()
        defer { door.close() }
        for head in ["GET / HTTP/1.1\r\nHost: x\r\n\r\n", "GET / HTTP/1.1\r\nHost: x\r\nCookie: autark_gate=wrong\r\n\r\n", "GET / HTTP/1.1\r\nCookie: other=gate-secret\r\n\r\n"] {
            XCTAssertTrue(EntranceTests.fetch(door.port, head).hasPrefix("HTTP/1.1 403 Forbidden"), head)
        }
        XCTAssertTrue(EntranceTests.fetch(door.port, "GET / HTTP/1.1\r\nCookie: a=b; autark_gate=gate-secret\r\n\r\n").hasPrefix("HTTP/1.1 200"), "the gate among other cookies")
    }

    /// WebKit opens connections ahead and uses one for a later request: after the close that is the next entrance's on the same port.
    func testAClosedEntranceAnswersNothingOnAConnectionOpenedBefore() throws {
        let (door, source) = try entrance()
        let ahead = try XCTUnwrap(TcpConnection.connect(port: door.port))
        Thread.sleep(forTimeInterval: 0.5) // accepted, and waiting for a request
        door.close()
        ahead.write(Crypto.utf8("GET / HTTP/1.1\r\nCookie: autark_gate=gate-secret\r\n\r\n"))
        XCTAssertNil(ahead.read(max: 1024, timeoutSeconds: 5))
        XCTAssertEqual(source.pages, 0)
    }

    func testNoDataPathIsServedAndNothingIsProxied() throws {
        let (door, _) = try entrance()
        defer { door.close() }
        for head in ["GET /files/a.png HTTP/1.1\r\nCookie: autark_gate=gate-secret\r\n\r\n", "POST /rpc HTTP/1.1\r\nCookie: autark_gate=gate-secret\r\nContent-Length: 2\r\n\r\n{}",
                     "GET /ws HTTP/1.1\r\nCookie: autark_gate=gate-secret\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n", "GET /sandbox/frame/unknown HTTP/1.1\r\nCookie: autark_gate=gate-secret\r\n\r\n"] {
            XCTAssertTrue(EntranceTests.fetch(door.port, head).hasPrefix("HTTP/1.1 404 Not Found"), head)
        }
    }

    func testAnAppFrameThePageFetchedIsServedWithItsPolicyAndTheNewestSixteenStay() throws {
        let (door, _) = try entrance()
        defer { door.close() }
        XCTAssertEqual(door.frame(key: "f-1", html: "<p>app</p>", policy: "default-src 'none';\r\nscript-src 'unsafe-inline'"), "/sandbox/frame/f-1")
        let reply = EntranceTests.fetch(door.port, "GET /sandbox/frame/f-1?x=1 HTTP/1.1\r\nCookie: autark_gate=gate-secret\r\n\r\n")
        XCTAssertTrue(reply.hasPrefix("HTTP/1.1 200 OK") && reply.hasSuffix("<p>app</p>"), reply)
        XCTAssertTrue(reply.contains("Content-Security-Policy: default-src 'none';  script-src 'unsafe-inline'\r\n"), "the policy on one line")
        XCTAssertTrue(reply.contains("Cache-Control: no-store"))
        XCTAssertNil(door.frame(key: "../x", html: "a", policy: "b"), "a key of other characters is refused")
        XCTAssertNil(door.frame(key: "", html: "a", policy: "b"))
        XCTAssertNil(door.frame(key: "k", html: nil, policy: "b"))
        for n in 0..<Entrance.frames { _ = door.frame(key: "k\(n)", html: "<p>\(n)</p>", policy: "p") }
        XCTAssertTrue(EntranceTests.fetch(door.port, "GET /sandbox/frame/f-1 HTTP/1.1\r\nCookie: autark_gate=gate-secret\r\n\r\n").hasPrefix("HTTP/1.1 404"), "the oldest went")
        XCTAssertTrue(EntranceTests.fetch(door.port, "GET /sandbox/frame/k0 HTTP/1.1\r\nCookie: autark_gate=gate-secret\r\n\r\n").hasSuffix("<p>0</p>"))
    }

    func testTheCompanysPortNeverChangesAndOnlyLoopbackListens() throws {
        let (first, _) = try entrance()
        defer { first.close() }
        XCTAssertThrowsError(try Entrance(port: first.port, gate: "g", ui: UiFiles(source: MemoryUi([:])))) { error in
            XCTAssertEqual((error as? AutarkError)?.message, "Port \(first.port) on this phone is taken by another app.")
        }
        XCTAssertGreaterThan(first.port, 0)
        XCTAssertNotNil(TcpConnection.connect(port: first.port), "127.0.0.1 answers (the listener binds loopback only: Loopback.swift)")
    }
}
final class UiUpdateTests: XCTestCase {
    let seed = Bytes(repeating: 0x42, count: 32)
    let spare = Bytes(repeating: 0x43, count: 32)
    let stranger = Bytes(repeating: 0x44, count: 32)
    var keys: [Bytes] { [Crypto.ed25519Public(seed: seed), Crypto.ed25519Public(seed: spare)] }

    let own: [String: Bytes] = ["index.html": Crypto.utf8("<html>v1</html>"), "chunks/a-AAAAAAAA.js": Crypto.utf8("a1"), "chunks/b-BBBBBBBB.js": Crypto.utf8("b1")]

    /// The app's interface and its own list (n 100), as the build puts them in the bundle (ui.json among the files).
    func shipped(n: Int = 100, shell: Int = 1) -> MemoryUi {
        var files = own
        files["ui.json"] = uiList(n: n, shell: shell, files: own)
        return MemoryUi(files)
    }

    func store(_ dir: URL, shipped: MemoryUi? = nil, keys: [Bytes]? = nil) -> UiUpdate {
        UiUpdate(dir: dir, shipped: shipped ?? self.shipped(), keys: keys ?? self.keys, updates: true) // explicit: the suite also runs with -DAPP_STORE
    }

    var newer: [String: Bytes] { ["index.html": Crypto.utf8("<html>v2</html>"), "chunks/a-AAAAAAAA.js": Crypto.utf8("a1"), "chunks/c-CCCCCCCC.js": Crypto.utf8("c2")] }

    // MARK: the two public keys

    #if !APP_STORE
    func testBothPublicKeysAreValid32ByteEd25519Keys() throws {
        XCTAssertEqual(UiUpdate.publicKeys.count, 2, "the active key and the spare")
        XCTAssertEqual(UiUpdate.decodedKeys().count, 2, "both decode to 32 bytes")
        for text in UiUpdate.publicKeys {
            let raw = try XCTUnwrap(Crypto.fromB64url(text), text)
            XCTAssertEqual(raw.count, 32)
            XCTAssertNotNil(try? Curve25519.Signing.PublicKey(rawRepresentation: raw), "\(text) is an Ed25519 public key")
            XCTAssertEqual(Crypto.b64url(raw), text, "base64url without padding, as the Android constant")
        }
        XCTAssertNotEqual(UiUpdate.publicKeys[0], UiUpdate.publicKeys[1])
        XCTAssertEqual(UiUpdate.decodedKeys(["short", "", "!!!!"]).count, 0, "a key that does not decode to 32 bytes counts for nothing")
        XCTAssertEqual(UiUpdate.base, "https://github.com/teydra/OpenAutark/releases/latest/download/", "the latest versioned release's assets, as Android's UiUpdate.BASE")
        XCTAssertEqual(UiUpdate.shell, 2, "identity-sync P8: the page's RPC over the app's link")
        XCTAssertTrue(UiUpdate.updatesEnabled)
    }
    #endif

    // MARK: the App Store build does not update (Konrad 28.11.2026, App Review Guideline 2.5.2)

    /// Only the non-Store build permits the historical external feedback transport.
    func testBuildConnectPolicy() {
        #if APP_STORE
        XCTAssertTrue(UiFiles.appCsp.contains("connect-src 'self' blob:"))
        XCTAssertFalse(UiFiles.appCsp.contains("firestore.googleapis.com"))
        XCTAssertFalse(UiFiles.appCsp.contains("ws:"))
        XCTAssertFalse(UiFiles.appCsp.contains("wss:"))
        #else
        XCTAssertTrue(UiFiles.appCsp.contains("https://firestore.googleapis.com"))
        XCTAssertTrue(UiFiles.appCsp.contains("ws: wss:"))
        #endif
    }

    /// The flag itself: `swift test -Xswiftc -DAPP_STORE` (ios-linux runs both) – no key, a default store never asks for anything.
    func testTheBuildFlagDecidesWhetherTheAppUpdatesAtAll() {
        let net = FakeUiNet()
        net.publish(n: 200, files: newer, seed: seed)
        let ui = UiUpdate(dir: tempDir("flag"), shipped: shipped(), keys: keys) // the default of `updates`, as the app builds it
        #if APP_STORE
        XCTAssertFalse(UiUpdate.updatesEnabled)
        XCTAssertEqual(UiUpdate.publicKeys, [], "no key is in the App Store build")
        XCTAssertEqual(UiUpdate.decodedKeys().count, 0)
        XCTAssertFalse(ui.due(now: 5_000))
        XCTAssertFalse(ui.check(net: net, now: 5_000))
        XCTAssertEqual(net.opens, [], "not even ui.json is asked for")
        XCTAssertEqual(ui.read("index.html"), own["index.html"])
        #else
        XCTAssertTrue(UiUpdate.updatesEnabled)
        XCTAssertTrue(ui.due(now: 5_000))
        #endif
    }

    /// With updates off the store asks for nothing, serves only the bundle even over a download an older build left, and removes it.
    func testWithUpdatesOffNothingIsAskedAndOnlyTheBundleIsServed() throws {
        let dir = tempDir("store-mode")
        // an older build fetched list 200 into this folder, and a file of the bundle was replaced there
        let net = FakeUiNet()
        net.publish(n: 200, files: newer, seed: seed)
        XCTAssertTrue(store(dir).check(net: net, now: 5_000))
        try Data("POISON".utf8).write(to: dir.appendingPathComponent("blobs/\(sha(own["index.html"]!))"))
        XCTAssertTrue(FileManager.default.fileExists(atPath: dir.appendingPathComponent("lists/200.json").path))

        let off = UiUpdate(dir: dir, shipped: shipped(), keys: keys, updates: false)
        let again = FakeUiNet()
        again.publish(n: 400, files: newer, seed: seed)
        XCTAssertFalse(off.due(now: 99_000_000))
        XCTAssertFalse(off.check(net: again, now: 99_000_000))
        XCTAssertEqual(again.opens, [], "no request for ui.json, ui.json.sig or any file")
        XCTAssertEqual(off.ns().current, 100)
        XCTAssertEqual(off.ns().newest, 100, "the app is on its own list")
        for (path, bytes) in own { XCTAssertEqual(off.read(path), bytes, path) }
        XCTAssertNil(off.read("chunks/c-CCCCCCCC.js"), "a file only the old download had is not served")
        off.pageStarts()
        XCTAssertFalse(off.reloadDue)
        XCTAssertEqual(try FileManager.default.contentsOfDirectory(atPath: dir.appendingPathComponent("lists").path), [], "the old download is removed")
        XCTAssertEqual(try FileManager.default.contentsOfDirectory(atPath: dir.appendingPathComponent("blobs").path), [])
    }

    // MARK: the list

    func testAListIsTakenOnlyWhenItIsWellFormed() throws {
        func parse(_ text: String) -> UiUpdate.Listing? { UiUpdate.parse(Crypto.utf8(text)) }
        let sha1 = String(repeating: "a", count: 64)
        let good = "{\"n\":5,\"shell\":1,\"files\":{\"index.html\":{\"sha256\":\"\(sha1)\",\"bytes\":3},\"chunks/x.js\":{\"sha256\":\"\(sha1)\",\"bytes\":0}}}"
        XCTAssertEqual(parse(good)?.files.count, 2)
        XCTAssertNil(parse(good.replacingOccurrences(of: "\"index.html\"", with: "\"main.html\"")), "index.html must be among the files")
        for bad in ["../x.js", "/x.js", "a//b.js", ".hidden", "a/.b", "a\\\\b.js", ""] {
            XCTAssertNil(parse(good.replacingOccurrences(of: "chunks/x.js", with: bad)), "path '\(bad)'")
        }
        XCTAssertNil(parse(good.replacingOccurrences(of: String(repeating: "a", count: 64), with: String(repeating: "A", count: 64))), "lower-case hex only")
        XCTAssertNil(parse(good.replacingOccurrences(of: "\"sha256\":\"\(sha1)\",\"bytes\":3", with: "\"sha256\":\"abc\",\"bytes\":3")), "64 hex digits")
        XCTAssertNil(parse(good.replacingOccurrences(of: "\"bytes\":3", with: "\"bytes\":-1")))
        XCTAssertNil(parse(good.replacingOccurrences(of: "\"bytes\":3", with: "\"bytes\":\(33 << 20)")), "a file is at most 32 MB")
        XCTAssertNil(parse(good.replacingOccurrences(of: "\"n\":5", with: "\"n\":0")))
        XCTAssertNil(parse(good.replacingOccurrences(of: "\"shell\":1", with: "\"shell\":0")))
        XCTAssertNil(parse("{\"n\":5,\"shell\":1}"))
        XCTAssertNil(parse("[]"))
        XCTAssertNil(parse("not json"))
        // all together at most 128 MB: five files of 30 MB are too many
        var many = [String]()
        for i in 0..<5 { many.append("\"f\(i).js\":{\"sha256\":\"\(sha1)\",\"bytes\":\(30 << 20)}") }
        XCTAssertNil(parse("{\"n\":5,\"shell\":1,\"files\":{\"index.html\":{\"sha256\":\"\(sha1)\",\"bytes\":1},\(many.joined(separator: ","))}}"))
    }

    // MARK: with no key, nothing is looked for

    func testWithNoKeyTheAppNeverLooksAndRunsItsOwnInterface() {
        let dir = tempDir("nokey")
        let net = FakeUiNet()
        net.publish(n: 200, files: newer, seed: seed)
        let ui = store(dir, keys: [])
        XCTAssertFalse(ui.due(now: 1_000))
        XCTAssertFalse(ui.check(net: net, now: 1_000))
        XCTAssertEqual(net.opens, [])
        XCTAssertEqual(ui.read("index.html"), own["index.html"])
        XCTAssertEqual(ui.ns().newest, 100)
    }

    func testABuildWithoutItsListFetchesNothingAndAnswersByPath() {
        let ui = UiUpdate(dir: tempDir("nolist"), shipped: MemoryUi(own), keys: keys, updates: true)
        XCTAssertFalse(ui.due(now: 1_000))
        XCTAssertEqual(ui.read("index.html"), own["index.html"])
    }

    // MARK: a newer list

    func testANewerSignedListFetchesOnlyTheFilesTheAppLacksAndIsReady() throws {
        let dir = tempDir("fetch")
        let net = FakeUiNet()
        net.publish(n: 200, files: newer, seed: seed)
        let ui = store(dir)
        XCTAssertTrue(ui.due(now: 5_000))
        XCTAssertTrue(ui.check(net: net, now: 5_000))
        // the page's own file a1 and the shell's new file: only index.html (v2) and c are new
        XCTAssertEqual(Set(net.opens), ["ui.json", "ui.json.sig", sha(newer["index.html"]!), sha(newer["chunks/c-CCCCCCCC.js"]!)])
        XCTAssertFalse(net.opens.contains(sha(own["chunks/a-AAAAAAAA.js"]!)), "a file the app already has is not fetched again")
        let ready = dir.appendingPathComponent("lists/200.json")
        XCTAssertTrue(FileManager.default.fileExists(atPath: ready.path), "ready: the list is written last")
        XCTAssertEqual(try Data(contentsOf: ready), Data(uiList(n: 200, files: newer)))
        XCTAssertEqual(ui.ns().newest, 200)
        XCTAssertEqual(ui.ns().current, 100, "the running page keeps its list")
        XCTAssertTrue(ui.reloadDue)
        let blobs = try FileManager.default.contentsOfDirectory(atPath: dir.appendingPathComponent("blobs").path)
        XCTAssertEqual(Set(blobs), [sha(newer["index.html"]!), sha(newer["chunks/c-CCCCCCCC.js"]!)], "no .part is left")
    }

    func testAPageStartsWithTheNewestReadyListAndARunningPageNeverMixesTwoBuilds() {
        let dir = tempDir("pages")
        let net = FakeUiNet()
        net.publish(n: 200, files: newer, seed: seed)
        let ui = store(dir)
        XCTAssertTrue(ui.check(net: net, now: 5_000))
        XCTAssertEqual(ui.read("index.html"), own["index.html"], "the running page still reads its own list")
        XCTAssertNil(ui.read("chunks/c-CCCCCCCC.js"))
        XCTAssertEqual(ui.read("chunks/b-BBBBBBBB.js"), own["chunks/b-BBBBBBBB.js"])
        ui.pageStarts()
        XCTAssertEqual(ui.read("index.html"), newer["index.html"])
        XCTAssertEqual(ui.read("chunks/c-CCCCCCCC.js"), newer["chunks/c-CCCCCCCC.js"])
        XCTAssertEqual(ui.read("chunks/a-AAAAAAAA.js"), own["chunks/a-AAAAAAAA.js"], "a file the new list shares with the app's own comes from the app")
        XCTAssertNil(ui.read("chunks/b-BBBBBBBB.js"), "the new list does not name it")
        XCTAssertFalse(ui.reloadDue)
        XCTAssertEqual(ui.ns().current, 200)
    }

    func testTheSpareKeyVerifiesToo() {
        let net = FakeUiNet()
        net.publish(n: 200, files: newer, seed: spare)
        XCTAssertTrue(store(tempDir("spare")).check(net: net, now: 5_000))
    }

    func testAWrongSignatureChangesNothing() throws {
        let dir = tempDir("sig")
        let net = FakeUiNet()
        net.publish(n: 200, files: newer, seed: stranger)
        let ui = store(dir)
        XCTAssertFalse(ui.check(net: net, now: 5_000))
        XCTAssertFalse(net.opens.contains(sha(newer["chunks/c-CCCCCCCC.js"]!)), "no file of an unsigned list is fetched")
        XCTAssertEqual(ui.ns().newest, 100)
        // a signature over other bytes, a short one, a missing one
        net.publish(n: 200, files: newer, seed: seed)
        net.published["ui.json"] = uiList(n: 201, files: newer)
        XCTAssertFalse(store(tempDir("sig2")).check(net: net, now: 5_000), "the signature is over the exact bytes")
        net.publish(n: 200, files: newer, seed: seed)
        net.published["ui.json.sig"] = Bytes(net.published["ui.json.sig"]!.prefix(63))
        XCTAssertFalse(store(tempDir("sig3")).check(net: net, now: 5_000))
        net.published["ui.json.sig"] = nil
        XCTAssertFalse(store(tempDir("sig4")).check(net: net, now: 5_000))
    }

    func testAListThatIsNotNewerOrNeedsANewerAppIsNotTaken() {
        let net = FakeUiNet()
        net.publish(n: 100, files: newer, seed: seed)
        XCTAssertFalse(store(tempDir("same")).check(net: net, now: 5_000), "n must be above the app's own")
        net.publish(n: 99, files: newer, seed: seed)
        XCTAssertFalse(store(tempDir("older")).check(net: net, now: 5_000))
        net.publish(n: 300, shell: 3, files: newer, seed: seed)
        XCTAssertFalse(store(tempDir("shell")).check(net: net, now: 5_000), "shell above the app's number needs a newer app")
        XCTAssertFalse(net.opens.contains(sha(newer["chunks/c-CCCCCCCC.js"]!)))
        net.publish(n: 300, shell: 2, files: newer, seed: seed)
        XCTAssertTrue(store(tempDir("shellok")).check(net: net, now: 5_000), "shell equal to the app's number is fine")
    }

    func testAnUnsafePathOrAMissingIndexInASignedListIsRefused() {
        let net = FakeUiNet()
        var bad = newer
        bad["../evil.js"] = [1]
        net.publish(n: 200, files: bad, seed: seed)
        XCTAssertFalse(store(tempDir("path")).check(net: net, now: 5_000))
        var noIndex = newer
        noIndex["index.html"] = nil
        net.publish(n: 200, files: noIndex, seed: seed)
        XCTAssertFalse(store(tempDir("index")).check(net: net, now: 5_000))
    }

    func testAFileWithTheWrongSizeOrHashIsNeverKept() throws {
        let net = FakeUiNet()
        net.publish(n: 200, files: newer, seed: seed)
        let c = sha(newer["chunks/c-CCCCCCCC.js"]!)
        net.published[c] = Crypto.utf8("c3") // the same size, other bytes
        let dir = tempDir("hash")
        XCTAssertFalse(store(dir).check(net: net, now: 5_000))
        XCTAssertFalse(FileManager.default.fileExists(atPath: dir.appendingPathComponent("blobs/\(c)").path))
        XCTAssertFalse(FileManager.default.fileExists(atPath: dir.appendingPathComponent("blobs/\(c).part").path), "the .part goes")
        XCTAssertFalse(FileManager.default.fileExists(atPath: dir.appendingPathComponent("lists/200.json").path), "no list without every file")
        net.published[c] = Crypto.utf8("c22") // longer than announced
        XCTAssertFalse(store(tempDir("long")).check(net: net, now: 5_000))
        net.published[c] = Crypto.utf8("c") // shorter
        XCTAssertFalse(store(tempDir("short")).check(net: net, now: 5_000))
    }

    func testACutFetchKeepsTheFilesAlreadyCheckedAndTheNextLookCompletes() throws {
        let dir = tempDir("cut")
        let net = FakeUiNet()
        net.publish(n: 200, files: newer, seed: seed)
        let index = sha(newer["index.html"]!), c = sha(newer["chunks/c-CCCCCCCC.js"]!)
        net.cut = [c]
        let ui = store(dir)
        XCTAssertFalse(ui.check(net: net, now: 5_000))
        XCTAssertFalse(FileManager.default.fileExists(atPath: dir.appendingPathComponent("lists/200.json").path), "no ready list")
        XCTAssertFalse(FileManager.default.fileExists(atPath: dir.appendingPathComponent("blobs/\(c).part").path))
        XCTAssertEqual(ui.ns().newest, 100)
        net.cut = []
        XCTAssertFalse(ui.check(net: net, now: 5_000 + 30_000), "at most one look a minute")
        XCTAssertTrue(ui.check(net: net, now: 5_000 + 60_000))
        XCTAssertEqual(net.opens.filter { $0 == index }.count, 1, "a file already checked is fetched once, in the cut round or the next, never twice")
        XCTAssertTrue(FileManager.default.fileExists(atPath: dir.appendingPathComponent("lists/200.json").path))
    }

    func testNoNetworkChangesNothingAndAnotherLookFollowsAMinuteLater() {
        let dir = tempDir("offline")
        let net = FakeUiNet()
        let ui = store(dir)
        XCTAssertFalse(ui.check(net: net, now: 10_000)) // nothing published: a 404
        XCTAssertFalse(ui.due(now: 10_000 + 59_999))
        XCTAssertTrue(ui.due(now: 10_000 + 60_000))
        XCTAssertTrue(ui.due(now: 9_000), "the clock went back")
        net.publish(n: 200, files: newer, seed: seed)
        XCTAssertTrue(ui.check(net: net, now: 10_000 + 60_000))
    }

    func testAnOversizedListIsNotRead() {
        let net = FakeUiNet()
        net.publish(n: 200, files: newer, seed: seed)
        net.published["ui.json"] = Bytes(repeating: 32, count: (1 << 20) + 1)
        XCTAssertFalse(store(tempDir("big")).check(net: net, now: 5_000))
        net.publish(n: 200, files: newer, seed: seed)
        net.published["ui.json.sig"] = Bytes(repeating: 1, count: 65)
        XCTAssertFalse(store(tempDir("bigsig")).check(net: net, now: 5_000))
    }

    // MARK: what stays on the disk

    func testAReadyListSurvivesARestartAndAPartNeverCountsAsReady() throws {
        let dir = tempDir("restart")
        let net = FakeUiNet()
        net.publish(n: 200, files: newer, seed: seed)
        XCTAssertTrue(store(dir).check(net: net, now: 5_000))
        // a list the app was killed on: written as .part only
        let part = dir.appendingPathComponent("lists/250.json.part")
        try Data(uiList(n: 250, files: newer)).write(to: part)
        let again = store(dir)
        XCTAssertEqual(again.ns().newest, 200, "a .part is no ready list")
        XCTAssertEqual(again.ns().current, 200, "a new run's first page gets the newest")
        XCTAssertEqual(again.read("index.html"), newer["index.html"])
        XCTAssertFalse(FileManager.default.fileExists(atPath: part.path), "it goes")
    }

    func testAListWhoseFileWentMissingIsNotReady() throws {
        let dir = tempDir("missing")
        let net = FakeUiNet()
        net.publish(n: 200, files: newer, seed: seed)
        XCTAssertTrue(store(dir).check(net: net, now: 5_000))
        try FileManager.default.removeItem(at: dir.appendingPathComponent("blobs/\(sha(newer["chunks/c-CCCCCCCC.js"]!))"))
        let again = store(dir)
        XCTAssertEqual(again.ns().newest, 100, "back on the app's own interface")
        XCTAssertEqual(again.read("index.html"), own["index.html"])
    }

    func testAnAppWithANewerOwnListDropsEveryFetchedListAndFile() throws {
        let dir = tempDir("update")
        let net = FakeUiNet()
        net.publish(n: 200, files: newer, seed: seed)
        XCTAssertTrue(store(dir).check(net: net, now: 5_000))
        let updated = store(dir, shipped: shipped(n: 300))
        XCTAssertEqual(updated.ns().newest, 300)
        XCTAssertEqual(try FileManager.default.contentsOfDirectory(atPath: dir.appendingPathComponent("lists").path), [])
        XCTAssertEqual(try FileManager.default.contentsOfDirectory(atPath: dir.appendingPathComponent("blobs").path), [])
    }

    func testOnlyTheRunningAndTheNewestListAndTheirFilesStay() throws {
        let dir = tempDir("prune")
        let net = FakeUiNet()
        let ui = store(dir)
        net.publish(n: 200, files: newer, seed: seed)
        XCTAssertTrue(ui.check(net: net, now: 5_000))
        ui.pageStarts() // the page runs list 200
        var third = newer
        third["chunks/c-CCCCCCCC.js"] = Crypto.utf8("c3")
        net.publish(n: 300, files: third, seed: seed)
        XCTAssertTrue(ui.check(net: net, now: 5_000 + 60_000))
        XCTAssertEqual(Set(try FileManager.default.contentsOfDirectory(atPath: dir.appendingPathComponent("lists").path)), ["200.json", "300.json"])
        XCTAssertTrue(FileManager.default.fileExists(atPath: dir.appendingPathComponent("blobs/\(sha(newer["chunks/c-CCCCCCCC.js"]!))").path), "the running page's file stays")
        ui.pageStarts() // the page moved to 300: 200 and the files only it named go
        XCTAssertEqual(Set(try FileManager.default.contentsOfDirectory(atPath: dir.appendingPathComponent("lists").path)), ["300.json"])
        XCTAssertFalse(FileManager.default.fileExists(atPath: dir.appendingPathComponent("blobs/\(sha(newer["chunks/c-CCCCCCCC.js"]!))").path))
    }

    func testAReloadIsNotDueWhenTheNewListHasTheSameFiles() {
        let net = FakeUiNet()
        net.publish(n: 200, files: own, seed: seed) // a newer build with the very same files
        let ui = store(tempDir("same-files"))
        XCTAssertTrue(ui.check(net: net, now: 5_000))
        XCTAssertFalse(ui.reloadDue)
    }

    func testTheEntranceServesTheNewListToTheNextPageOnly() throws {
        let dir = tempDir("entrance")
        let net = FakeUiNet()
        net.publish(n: 200, files: newer, seed: seed)
        let ui = store(dir)
        let files = UiFiles(source: ui)
        XCTAssertTrue(text(files.answer(request("/", extra: "Sec-Fetch-Dest: document\r\n"))).hasSuffix("<html>v1</html>"))
        XCTAssertTrue(ui.check(net: net, now: 5_000))
        XCTAssertTrue(text(files.answer(request("/", extra: "Sec-Fetch-Dest: empty\r\n"))).hasSuffix("<html>v1</html>"), "not a page start")
        XCTAssertTrue(text(files.answer(request("/", extra: "Sec-Fetch-Dest: document\r\n"))).hasSuffix("<html>v2</html>"))
    }
}
