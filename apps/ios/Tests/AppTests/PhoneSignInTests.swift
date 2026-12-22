// Owns: a plan's sign-in confirmed in the phone's browser as the app runs it (PhoneSignIn, task 2.1.110): listen first, then open; the
// answer closes the browser and goes to the page again until it says 'signin.done'; never to another company's page; a taken port
// and a browser that does not open are said once; after the app was behind it listens anew. The browser is a stand-in that notes
// what it was told, the way back runs over the real port of this simulator. The provider's page and the system's own sheet
// (SystemSignInBrowser: only that iOS opens it) are not involved.
import XCTest
@testable import Autark
@testable import AutarkCore

@MainActor
private final class NotingBrowser: SignInBrowser {
    var opened = [String]()
    var closed = 0
    var opens = true
    func open(_ url: URL) -> Bool { opened.append(url.absoluteString); return opens }
    func close() { closed += 1 }
}

@MainActor
final class PhoneSignInTests: XCTestCase {
    private let state = "st4te-of-this-sign-in"
    private var origin: String? = "http://127.0.0.1:47920"
    private var said = [[String: Any]]()
    private var browser = NotingBrowser()

    private func phone() -> PhoneSignIn { PhoneSignIn(origin: { [weak self] in self?.origin }, send: { [weak self] in self?.said.append($0) }, browser: browser) }

    /// A port nothing listens on.
    private func freePort() throws -> Int {
        let probe = try LoopbackListener(port: 0)
        let port = probe.port
        probe.close()
        _ = probe.accept() // gives the port back
        return port
    }

    private func message(_ port: Int, id: String = "acc_1", open: Bool = true) -> [String: Any] {
        ["t": "signin", "id": id, "url": "https://claude.ai/oauth/authorize?state=" + state, "port": port, "path": "/callback", "state": state, "open": open]
    }

    private func waitFor(_ what: String, _ condition: () -> Bool) async {
        let end = Date().addingTimeInterval(10)
        while Date() < end { if condition() { return }; try? await Task.sleep(nanoseconds: 20_000_000) }
        XCTFail("timed out waiting for \(what)")
    }

    /// The browser arrives at the phone's port; whether the phone took it.
    private func arrive(_ port: Int) async -> Bool {
        let state = self.state
        return await withCheckedContinuation { done in
            spawn("test-browser") {
                guard let conn = TcpConnection.connect(port: port) else { done.resume(returning: false); return }
                conn.write(Crypto.utf8("GET /callback?code=c0de&state=\(state) HTTP/1.1\r\nHost: localhost\r\n\r\n"))
                var all = Bytes()
                while let part = conn.read(max: 4096, timeoutSeconds: 5) { all.append(contentsOf: part) }
                done.resume(returning: String(decoding: all, as: UTF8.self).hasPrefix("HTTP/1.1 200 "))
            }
        }
    }

    func testTheConfirmedSignInComesBackByItselfAndAgainUntilThePageTookIt() async throws {
        let port = try freePort()
        let phone = phone()
        phone.ask(message(port))
        await waitFor("the browser") { self.browser.opened.count == 1 }
        XCTAssertEqual(browser.opened, ["https://claude.ai/oauth/authorize?state=" + state])
        let took = await arrive(port)
        XCTAssertTrue(took)
        await waitFor("the answer") { !self.said.isEmpty }
        XCTAssertEqual(browser.closed, 1)
        XCTAssertEqual(said[0]["t"] as? String, "signin.back")
        XCTAssertEqual(said[0]["id"] as? String, "acc_1")
        XCTAssertEqual(said[0]["query"] as? String, "code=c0de&state=" + state)
        phone.tell() // a new document
        XCTAssertEqual(said.count, 2)
        origin = "http://127.0.0.1:47921" // another company's page
        phone.tell()
        XCTAssertEqual(said.count, 2)
        origin = "http://127.0.0.1:47920"
        phone.done("acc_2")
        phone.tell()
        XCTAssertEqual(said.count, 3)
        phone.done("acc_1")
        phone.tell()
        XCTAssertEqual(said.count, 3)
        await waitFor("the port to come free") { (try? LoopbackListener(port: port, fallback: false)) != nil }
    }

    func testAPageThatCameBackOnlyHasItListenAndTheNextTapOpensTheBrowser() async throws {
        let port = try freePort()
        let phone = phone()
        phone.ask(message(port, open: false))
        await waitFor("the port") { TcpConnection.connect(port: port) != nil }
        XCTAssertEqual(browser.opened.count, 0)
        phone.ask(message(port))
        await waitFor("the browser") { self.browser.opened.count == 1 }
        phone.behind()
        phone.front() // iOS may have taken the socket meanwhile
        try? await Task.sleep(nanoseconds: 300_000_000)
        await waitFor("the port again") { TcpConnection.connect(port: port) != nil }
        let took = await arrive(port)
        XCTAssertTrue(took)
        await waitFor("the answer") { self.said.count == 1 }
        XCTAssertEqual(browser.opened.count, 1)
        phone.done("acc_1")
    }

    func testATakenPortAndABrowserThatDoesNotOpenAreSaidOnce() async throws {
        let taken = try LoopbackListener(port: 0)
        let phone = phone()
        phone.ask(message(taken.port))
        await waitFor("the refusal") { self.said.count == 1 }
        XCTAssertEqual(said[0]["error"] as? String, "listen")
        XCTAssertEqual(browser.opened.count, 0)
        taken.close()
        browser.opens = false
        phone.ask(message(try freePort(), id: "acc_2"))
        await waitFor("the second refusal") { self.said.count == 2 }
        XCTAssertEqual(said[1]["id"] as? String, "acc_2")
        XCTAssertEqual(said[1]["error"] as? String, "open")
        phone.tell()
        XCTAssertEqual(said.count, 2)
    }

    func testAPageWithoutAPortOnlyOpensAndClosesOnceTheAccountWorks() {
        let page = "https://www.kimi.ai/code/authorize_device?user_code=K1M2-N3P4"
        let phone = phone()
        phone.ask(["t": "signin", "id": "acc_1", "url": page, "open": true])
        XCTAssertEqual(browser.opened, [page])
        phone.behind()
        phone.front() // nothing listens, so nothing starts anew
        phone.ask(["t": "signin", "id": "acc_1", "url": page, "open": true]) // the person closed the page and opens it again
        XCTAssertEqual(browser.opened, [page, page])
        XCTAssertEqual(browser.closed, 0)
        phone.done("acc_2")
        XCTAssertEqual(browser.closed, 0)
        phone.done("acc_1")
        XCTAssertEqual(browser.closed, 1)
        XCTAssertEqual(said.count, 0)
        browser.opens = false
        phone.ask(["t": "signin", "id": "acc_1", "url": page, "open": true])
        XCTAssertEqual(said.map { $0["error"] as? String }, ["open"])
    }

    func testAnAddressThatIsNoHttpsPageStartsNothing() async throws {
        let port = try freePort()
        var bad = message(port)
        bad["url"] = "http://claude.ai/oauth/authorize"
        let phone = phone()
        phone.ask(bad)
        try? await Task.sleep(nanoseconds: 200_000_000)
        XCTAssertNil(TcpConnection.connect(port: port))
        XCTAssertEqual(browser.opened.count + said.count, 0)
    }
}
