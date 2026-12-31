// Owns: the Swift core against the REAL meeting server and a REAL headless desktop runtime (apps/desktop: app/runtime-cli.mjs with the
// fake engine), on Linux (WebSocket: RawWebSocket.swift, data channel: BridgeLink.swift): Tools/e2e-pc.mjs starts services/remote-relay and the runtime, prints the
// person's My ID and the Company ID and accepts the phone's request the way a person does (remote.decide with the code the phone shows,
// which this test puts into `typed-code` beside the harness's log). This test pairs by nine digits (identity-sync P5: the certificate,
// the 8 digits typed on the desktop, the grant), links over a real introduced data channel and the real PhoneBridge (identity-sync P8: link protocol 3,
// the one frame set), attaches (phoneUse.attach: its answer lists the company's PCs)
// and makes RPC calls over the link (chats.list, a message into a chat the harness made). Skipped unless AUTARK_REAL_RELAY,
// AUTARK_REAL_RTC, AUTARK_REAL_CODE and AUTARK_REAL_LOG are set (.github/workflows/ios-e2e.yml sets them).
// A Company ID tests a new person: check the real PC's request and the name in the granted membership, not another person's chats.
// With AUTARK_REAL_RESTART (e2e-pc.mjs's restart file; AUTARK_E2E_HOME=phone, a company that lives only on an Android phone) the runtime
// ends and starts again at the end: the open connection must link again by itself, and the agent answers a second message.
// With AUTARK_REAL_SERVER_OFF (e2e-pc.mjs's server-off file) the meeting server goes away for good at the end: the open connection and a
// fresh start each reach the PC in the same network, and the agent answers over the direct way.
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
        guard let relay = env["AUTARK_REAL_RELAY"], let code = env["AUTARK_REAL_CODE"], let log = env["AUTARK_REAL_LOG"],
              let rtc = env["AUTARK_REAL_RTC"].flatMap(Int.init) else {
            throw XCTSkip("no real desktop: .github/workflows/ios-e2e.yml starts one and sets AUTARK_REAL_…")
        }
        let connector = RawWebSocketConnector(rtc: rtc) // plain TCP WebSocket: Linux URLSession has none (RawWebSocket.swift)
        let ready = harnessEvents(log).first { Json.str($0, "event") == "ready" } ?? [:]

        // A second test phone can join the same PC. Its request must be new, not the earlier phone's.
        let priorRequests = harnessEvents(log).filter { Json.str($0, "event") == "request" }.count
        func thisRequest() -> JSONObject? {
            harnessEvents(log).filter { Json.str($0, "event") == "request" }.dropFirst(priorRequests).first
        }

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
        eventually(30, "the real desktop shows the request") { done.isDone || thisRequest() != nil }
        if newPerson {
            guard thisRequest()?["named"] as? Bool == true else {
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

        // linking: a real data channel, the real PhoneBridge (link protocol 3), the phone's row admitted by its certificate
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
        // The server-off round follows a different phone's Company ID test; that first listing alone says nothing about this phone.
        let secondPhone = env["AUTARK_REAL_SERVER_OFF"] != nil && ready["companyId"] != nil
            && harnessEvents(log).contains { Json.str($0, "event") == "request" && $0["named"] as? Bool == true }
        eventually(10, "the desktop lists the phone among its devices") {
            self.harnessEvents(log).contains { Json.str($0, "event") == "phone-listed" && (!secondPhone || Json.num($0, "count", 0) >= 2) }
        }
        print("AUTARK-INTEROP reached linked-and-written")

        if let off = env["AUTARK_REAL_SERVER_OFF"], let chat = Json.str(ready, "chatId") {
            // The PC's log tells us when the agent has finished, not whether the phone can read the reply.
            func checkAnswer(_ word: String, on phone: UseLink) throws {
                func answerId() -> String? {
                    let answer = harnessEvents(log).first {
                        Json.str($0, "event") == "message" && Json.str($0, "author") == "agent"
                            && Json.str($0, "state") == "final" && Json.str($0, "body")?.hasSuffix(word) == true
                    }
                    return answer.flatMap { Json.str($0, "id") }
                }
                eventually(30, "the agent finished the reply") { answerId() != nil }
                let id = try XCTUnwrap(answerId())
                let lines = try XCTUnwrap(try phone.request("messages.list", ["conversationId": chat], timeoutMs: 20_000) as? [JSONObject])
                _ = try XCTUnwrap(lines.first {
                    Json.str($0, "id") == id && Json.str($0, "state") == "final" && Json.str($0, "body")?.hasSuffix(word) == true
                }, "the phone read the matching reply through its own link")
            }
            // the first answer is out before the next message: one that comes while the agent writes is answered in the same line
            try checkAnswer("Hallo vom Linux-Telefon", on: use)
            // the app keeps what attach listed, with the PC's addresses (AppModel)
            let kept = connection.updatePcs(pcs.value) ?? paired
            XCTAssertTrue(kept.pcs.contains { !$0.addresses.isEmpty }, "the PC said where it is in its own network")
            XCTAssertTrue(FileManager.default.createFile(atPath: off, contents: nil))
            eventually(20, "the meeting server went away") { self.harnessEvents(log).contains { Json.str($0, "event") == "server-off" } }
            // the open connection keeps its PC, or finds it again by itself, with nobody to introduce them
            XCTAssertTrue(use.waitLinked(timeoutMs: 20_000), "the open connection has its PC without the meeting server")
            _ = try use.request("messages.send", ["conversationId": chat, "body": "Ohne Server vom Linux-Telefon", "clientId": "interop-3"], timeoutMs: 20_000)
            try checkAnswer("Ohne Server vom Linux-Telefon", on: use)
            print("AUTARK-INTEROP reached server-off-open")
            // a fresh start knows the PC only from what the phone kept
            use.stop()
            connection.stop()
            let fresh = PhoneConnection(paired: kept, connector: connector, status: { _, _ in })
            _ = try fresh.start(port: 0, gate: "gate-secret", ui: UiFiles(source: MemoryUi(["index.html": Crypto.utf8("<html>own</html>")])))
            defer { fresh.stop() }
            let again = UseLink(link: fresh.pageLink, model: "Linux", screen: (1170, 2532))
            again.start()
            defer { again.stop() }
            XCTAssertTrue(again.waitLinked(timeoutMs: 20_000), "a fresh start finds its PC without the meeting server")
            _ = try again.request("messages.send", ["conversationId": chat, "body": "Kaltstart vom Linux-Telefon", "clientId": "interop-4"], timeoutMs: 20_000)
            try checkAnswer("Kaltstart vom Linux-Telefon", on: again)
            print("AUTARK-INTEROP reached server-off-fresh-start")
            return
        }
        guard let restart = env["AUTARK_REAL_RESTART"], let chat = Json.str(ready, "chatId") else { return }
        eventually(20, "the phone is linked straight before the restart") {
            self.harnessEvents(log).contains { Json.str($0, "event") == "phone-way" && $0["direct"] as? Bool == true }
        }
        let before = statuses.value.count
        XCTAssertTrue(FileManager.default.createFile(atPath: restart, contents: nil))
        eventually(60, "the runtime ended and started again") { self.harnessEvents(log).contains { Json.str($0, "event") == "home-back" } }
        eventually(60, "linked again by itself") { statuses.value.dropFirst(before).drop { $0.hasPrefix("+") }.contains { $0.hasPrefix("+Connected to") } } // gone, then back
        XCTAssertTrue(use.waitLinked(timeoutMs: 20_000), "attached again after the restart")
        try checkPhoneTerms()
        _ = try use.request("messages.send", ["conversationId": chat, "body": "Nochmal vom Linux-Telefon", "clientId": "interop-2"], timeoutMs: 20_000)
        eventually(30, "the agent answered the second message") { self.harnessEvents(log).contains { Json.str($0, "event") == "message" && Json.str($0, "author") == "agent" && (Json.str($0, "body") ?? "").contains("Nochmal vom Linux-Telefon") } }
        eventually(20, "the phone is linked straight after the restart") {
            self.harnessEvents(log).contains { Json.str($0, "event") == "phone-way" && $0["afterRestart"] as? Bool == true && $0["direct"] as? Bool == true }
        }
        XCTAssertFalse(harnessEvents(log).contains { Json.str($0, "event") == "phone-way" && $0["relay"] as? Bool == true }, "the meeting server carries nothing")
        print("AUTARK-INTEROP reached linked-again-after-restart")
    }
}
