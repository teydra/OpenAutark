// Owns: the Swift core against the REAL meeting server and a REAL headless desktop runtime (apps/desktop: app/runtime-cli.mjs with the
// fake engine), on Linux (WebSocket: RawWebSocket.swift): Tools/link-pc.mjs starts services/remote-relay and the runtime, prints the
// person's My ID and the Company ID and accepts the phone's request the way a person does (remote.decide with the code the phone shows,
// which this test puts into `typed-code` beside the harness's log). This test pairs by nine digits (identity-sync P5: the certificate,
// the 8 digits typed on the desktop, the grant), links through a real tunnel and the real PhoneBridge (identity-sync P8: link protocol 3,
// the one frame set), attaches (phoneUse.attach: its answer lists the company's PCs)
// and makes RPC calls over the link (chats.list, a message into a chat the harness made). Skipped unless AUTARK_REAL_RELAY,
// AUTARK_REAL_CODE and AUTARK_REAL_LOG are set (Tools/interop-linux.sh sets them).
// A Company ID tests a new person: check the real PC's request and the name in the granted membership, not another person's chats.
// With AUTARK_REAL_RESTART (e2e-pc.mjs's restart file; AUTARK_E2E_HOME=phone, a company that lives only on an Android phone) the runtime
// ends and starts again at the end: the open connection must link again by itself, and the agent answers a second message.
// Not an iPhone test (no CryptoKit, no iOS URLSession) and not the production meeting server.
import XCTest
import Foundation
@testable import AutarkCore

final class RealPcInteropTests: XCTestCase {
    private func harnessEvents(_ path: String) -> [JSONObject] {
        guard let text = try? String(contentsOfFile: path, encoding: .utf8) else { return [] }
        return text.split(separator: "\n").compactMap { try? Json.object(String($0)) }
    }

    func testPairByCodeLinkAndCallTheRealDesktop() throws {
        let env = ProcessInfo.processInfo.environment
        guard let relay = env["AUTARK_REAL_RELAY"], let code = env["AUTARK_REAL_CODE"], let log = env["AUTARK_REAL_LOG"] else {
            throw XCTSkip("no real desktop: run Tools/interop-linux.sh (it sets AUTARK_REAL_RELAY, AUTARK_REAL_CODE, AUTARK_REAL_LOG)")
        }
        let connector = RawWebSocketConnector() // plain TCP WebSocket: Linux URLSession has none (RawWebSocket.swift)
        let ready = harnessEvents(log).first { Json.str($0, "event") == "ready" } ?? [:]

        // pairing by nine digits: the phone shows eight, and (the harness, as a person) types them on the real desktop
        let shown = Locked<String?>(nil)
        let joining = Locked<String?>(nil)
        let pairing = Pairing()
        let newPerson = code == Json.str(ready, "companyId")
        pairing.whoJoins = { [weak pairing] note in
            guard newPerson, note == nil else { pairing?.cancel(); return }
            pairing?.joins(Joiner(name: "Ana Berg", fresh: true))
        }
        let done = Future<Paired>()
        spawn("interop-pair") {
            do {
                done.complete(try PhonePairing.pair(relay: relay, code: code, name: "Linux test phone", pairing: pairing, connector: connector,
                                                    codes: { digits, _, text, there in shown.value = there ? digits : nil; joining.value = text }))
            } catch { done.fail(error) }
        }
        eventually(30, "a device answered") { done.isDone || joining.value != nil }
        let digits = try XCTUnwrap(shown.value, "this phone shows the code: the real desktop says that it is typed there")
        XCTAssertEqual(digits.count, 8, "four of the exchange, four of this phone")
        eventually(30, "the real desktop shows the request") { done.isDone || self.harnessEvents(log).contains { Json.str($0, "event") == "request" } }
        if newPerson {
            guard harnessEvents(log).contains(where: { Json.str($0, "event") == "request" && $0["named"] as? Bool == true }) else {
                pairing.cancel()
                return XCTFail("The desktop received an unnamed request.")
            }
            print("AUTARK-INTEROP reached named-request")
        }
        try Data(digits.utf8).write(to: URL(fileURLWithPath: log).deletingLastPathComponent().appendingPathComponent("typed-code"), options: .atomic)
        let paired = try done.get(timeout: 60)
        XCTAssertFalse((try? String(contentsOfFile: log, encoding: .utf8))?.contains(digits) ?? true, "the code stands in no log")
        XCTAssertTrue(joining.value?.hasPrefix("Joining ") == true, joining.value ?? "nil")
        let company = try XCTUnwrap(paired.company, "the grant gave the certificate, row and company")
        XCTAssertEqual(company.companyId, Json.str(ready, "companyId"), "the Company ID the desktop shows")
        XCTAssertFalse(paired.pcs.isEmpty, "the company's PCs are the pins")
        XCTAssertTrue(paired.deviceId.hasPrefix("dev_"))

        if newPerson {
            let member = try XCTUnwrap(company.row["user"] as? JSONObject)
            XCTAssertEqual(Json.str(member, "name"), "Ana Berg")
            XCTAssertEqual(Proofs.n(member["n"]), company.user)
            print("AUTARK-INTEROP reached named-member")
            return
        }

        // linking: a real tunnel, the real PhoneBridge (link protocol 3), the phone's row admitted by its certificate
        let statuses = Locked([String]())
        let connection = PhoneConnection(paired: paired, connector: connector, status: { text, connected in statuses.with { $0.append((connected ? "+" : "-") + text) } })
        _ = try connection.start(port: 0, gate: "gate-secret", ui: UiFiles(source: MemoryUi(["index.html": Crypto.utf8("<html>own</html>")])))
        defer { connection.stop() }
        eventually(45, "linked to the real desktop") { statuses.value.contains { $0.hasPrefix("+Connected to") } }

        // the app's own calls over the link: attach (its answer lists the PCs), then RPC calls with this phone's scope
        let use = UseLink(link: connection.pageLink, model: "Linux", screen: (1170, 2532))
        let pcs = Locked<[Pc]>([])
        use.onPcs = { pcs.value = $0 }
        use.start()
        defer { use.stop() }
        XCTAssertTrue(use.waitLinked(timeoutMs: 20_000), "the real desktop answered phoneUse.attach over the link")
        // attach's answer lists "my PCs" (runtime/rpc/handlers/phone-use.ts myPcs): a fresh runtime lists itself, the PC the grant pinned;
        // UseLink stores them before it says linked
        print("AUTARK-INTEROP attach listed \(pcs.value.count) PC(s); the grant pinned \(paired.pcs.count)")
        XCTAssertFalse(pcs.value.isEmpty, "attach listed the desktop's own PC")
        XCTAssertTrue(paired.pcs.allSatisfy { pin in pcs.value.contains { $0.fingerprint == pin.fingerprint } }, "the listed PCs include the grant's pins")
        // Linux has no WebView: check the answer that decides whether the phone shows the chat or the terms card instead.
        func checkPhoneTerms() throws {
            let terms = try XCTUnwrap(try use.request("terms.state", [:], timeoutMs: 20_000) as? JSONObject)
            XCTAssertTrue(terms["accepted"] as? Bool == true && terms["version"] != nil, "the iPhone must see the Android phone's terms answer")
        }
        if env["AUTARK_REAL_RESTART"] != nil { try checkPhoneTerms() }
        let chats = try use.request("chats.list", [:], timeoutMs: 20_000)
        XCTAssertNotNil(chats as? [Any], "chats.list answered over the link: \(String(describing: chats))")
        if let chat = Json.str(ready, "chatId") {
            let sent = try use.request("messages.send", ["conversationId": chat, "body": "Hallo vom Linux-Telefon", "clientId": "interop-1"], timeoutMs: 20_000)
            XCTAssertNotNil((sent as? JSONObject).flatMap { Json.str($0, "id") }, "messages.send answered with the message: \(String(describing: sent))")
            eventually(20, "the desktop has the message") { self.harnessEvents(log).contains { Json.str($0, "event") == "message" && (Json.str($0, "body") ?? "").contains("Linux-Telefon") } }
        }
        // the page's frames take the same channel
        final class Page: PageSink {
            let frames = Locked([JSONObject]())
            func frame(_ frame: JSONObject) { frames.with { $0.append(frame) } }
            func state(up: Bool, pc: String?) {}
        }
        let page = Page()
        connection.pageLink.attach(page)
        connection.pageLink.fromPage(["id": 1.0, "method": "chats.list", "params": [:] as JSONObject])
        eventually(20, "the page's call answered") { page.frames.value.contains { PageLink.id($0["id"]) == 1 && $0["result"] != nil } }
        XCTAssertTrue(harnessEvents(log).contains { Json.str($0, "event") == "phone-listed" }, "the desktop lists the phone among its devices")
        print("AUTARK-INTEROP reached linked-and-written")

        guard let restart = env["AUTARK_REAL_RESTART"], let chat = Json.str(ready, "chatId") else { return }
        eventually(20, "the phone reached the meeting server before restart") {
            self.harnessEvents(log).contains { Json.str($0, "event") == "phone-way" && $0["relay"] as? Bool == true }
        }
        let before = statuses.value.count
        XCTAssertTrue(FileManager.default.createFile(atPath: restart, contents: nil))
        eventually(60, "the runtime ended and started again") { self.harnessEvents(log).contains { Json.str($0, "event") == "home-back" } }
        eventually(60, "linked again by itself") { statuses.value.dropFirst(before).drop { $0.hasPrefix("+") }.contains { $0.hasPrefix("+Connected to") } } // gone, then back
        XCTAssertTrue(use.waitLinked(timeoutMs: 20_000), "attached again after the restart")
        try checkPhoneTerms()
        _ = try use.request("messages.send", ["conversationId": chat, "body": "Nochmal vom Linux-Telefon", "clientId": "interop-2"], timeoutMs: 20_000)
        eventually(30, "the agent answered the second message") { self.harnessEvents(log).contains { Json.str($0, "event") == "message" && Json.str($0, "author") == "agent" && (Json.str($0, "body") ?? "").contains("Nochmal vom Linux-Telefon") } }
        let ways = harnessEvents(log).filter { Json.str($0, "event") == "phone-way" }
        guard ways.contains(where: { $0["afterRestart"] as? Bool == true && $0["relay"] as? Bool == true }),
              !ways.contains(where: { $0["direct"] as? Bool == true }) else {
            XCTFail("the phone did not use only the meeting server after restart")
            return
        }
        print("AUTARK-INTEROP reached relay-only-after-restart")
        print("AUTARK-INTEROP reached linked-again-after-restart")
    }
}
