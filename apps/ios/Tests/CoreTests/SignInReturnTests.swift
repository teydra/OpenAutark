// Owns: the end of a plan's sign-in in the phone's browser (Core/SignInReturn, task 2.1.110; the twin of SignInReturnTest.java): over
// real sockets the one answer with this sign-in's path and state is handed on and gets the page "Confirmed", everything else
// gets nothing and a 404 without a word of what it asked, a denial is handed on too, and the port is free again after close().
import XCTest
@testable import AutarkCore

final class SignInReturnTests: XCTestCase {
    private let state = "st4te-of-this-sign-in"

    private final class Heard {
        private let lock = NSLock()
        private var list = [String]()
        func add(_ query: String) { lock.lock(); list.append(query); lock.unlock() }
        var all: [String] { lock.lock(); defer { lock.unlock() }; return list }
    }

    /// Sends `raw` in the given pieces and reads the answer to its end.
    private func exchange(_ port: Int, _ raw: [String]) -> String {
        guard let conn = TcpConnection.connect(port: port) else { return "no connection" }
        for part in raw { conn.write(Crypto.utf8(part)); usleep(20_000) }
        var all = Bytes()
        while let part = conn.read(max: 4096, timeoutSeconds: 5) { all.append(contentsOf: part) }
        return String(decoding: all, as: UTF8.self)
    }

    private func get(_ target: String, method: String = "GET") -> String { "\(method) \(target) HTTP/1.1\r\nHost: localhost\r\n\r\n" }

    private func settle(_ condition: () -> Bool) { for _ in 0..<100 where !condition() { usleep(20_000) } }

    func testOnlyThisSignInsAnswerIsHandedOn() throws {
        let heard = Heard()
        let phone = try SignInReturn(port: 0, path: "/callback", state: state) { heard.add($0) }
        defer { phone.close() }
        for target in ["/callback", "/callback?code=c0de", "/callback?code=c0de&state=another-sign-ins-state", "/other?code=c0de&state=\(state)", "/callback?state=\(state)", "/favicon.ico"] {
            let reply = exchange(phone.port, [get(target)])
            XCTAssertTrue(reply.hasPrefix("HTTP/1.1 404 "), target)
            XCTAssertFalse(reply.contains("c0de"), target)
        }
        XCTAssertTrue(exchange(phone.port, [get("/callback?code=c0de&state=\(state)", method: "POST")]).hasPrefix("HTTP/1.1 404 "))
        XCTAssertEqual(heard.all, [])
        // the head arrives in pieces, and the provider appended to the state
        let reply = exchange(phone.port, ["G", "ET /callback?code=c0de&state=\(state)%23more HTTP/1.1\r\nHost: loc", "alhost\r\n\r", "\n"])
        XCTAssertTrue(reply.hasPrefix("HTTP/1.1 200 OK\r\n"))
        XCTAssertTrue(reply.contains("<h1>Confirmed</h1>"))
        XCTAssertTrue(reply.contains("Cache-Control: no-store\r\n") && reply.contains("Referrer-Policy: no-referrer\r\n"))
        XCTAssertFalse(reply.contains("c0de") || reply.contains(state))
        settle { !heard.all.isEmpty }
        XCTAssertEqual(heard.all, ["code=c0de&state=\(state)%23more"])
    }

    func testADenialIsHandedOnAndSaysSo() throws {
        let heard = Heard()
        let phone = try SignInReturn(port: 0, path: "/auth/callback", state: state) { heard.add($0) }
        defer { phone.close() }
        XCTAssertTrue(exchange(phone.port, [get("/auth/callback?error=access_denied&state=\(state)")]).contains("<h1>Not signed in</h1>"))
        settle { !heard.all.isEmpty }
        XCTAssertEqual(heard.all, ["error=access_denied&state=\(state)"])
    }

    func testABrowserThatTriesHttpsFirstHearsNoAtOnceAndASilentConnectionHoldsNobodyUp() throws {
        let heard = Heard()
        let phone = try SignInReturn(port: 0, path: "/callback", state: state) { heard.add($0) }
        defer { phone.close() }
        let silent = TcpConnection.connect(port: phone.port)
        let started = Date()
        guard let tls = TcpConnection.connect(port: phone.port) else { return XCTFail("no connection") }
        tls.write([0x16, 0x03, 0x01, 0x02, 0x00, 0x01])
        while tls.read(max: 4096, timeoutSeconds: 5) != nil {}
        XCTAssertTrue(exchange(phone.port, [get("/callback?code=c0de&state=\(state)")]).hasPrefix("HTTP/1.1 200 "))
        XCTAssertLessThan(Date().timeIntervalSince(started), 4)
        silent?.shutdown()
    }

    func testThePortIsFreeAgainAfterCloseAndATakenOneThrows() throws {
        let first = try SignInReturn(port: 0, path: "/callback", state: state) { _ in }
        let port = first.port
        first.close()
        let second = try SignInReturn(port: port, path: "/callback", state: state) { _ in }
        XCTAssertEqual(second.port, port)
        XCTAssertThrowsError(try SignInReturn(port: port, path: "/callback", state: state) { _ in })
        second.close()
    }

    func testWhatIsNoSignInToTakeBackThrows() {
        XCTAssertThrowsError(try SignInReturn(port: 0, path: "callback", state: state) { _ in })
        XCTAssertThrowsError(try SignInReturn(port: 0, path: "/callback", state: "short") { _ in })
        XCTAssertThrowsError(try SignInReturn(port: 70_000, path: "/callback", state: state) { _ in })
    }
}
