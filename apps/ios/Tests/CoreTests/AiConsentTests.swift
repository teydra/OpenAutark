// Owns: the AI data consent – its stored answer (once per phone, kept over a restart, asked again for a new text), which calls pass
// without it, and the gate in PageLink: the page's and the app's calls with content never reach the device before Agree or after a
// withdrawal. The device is the stand-in of TestSupport.
// Never: a network test.
import Foundation
import XCTest
@testable import AutarkCore

final class AiConsentTests: XCTestCase {
    func testTheAnswerIsStoredOnceAndCanBeWithdrawn() {
        let store = MemoryStore()
        let consent = AiConsent(store: store)
        XCTAssertNil(consent.answer, "a phone from before this question is asked too")
        XCTAssertFalse(consent.agreed)
        consent.set(.agreed)
        XCTAssertTrue(consent.agreed)
        XCTAssertEqual(AiConsent(store: store).answer, .agreed)
        consent.set(.declined)
        XCTAssertFalse(consent.agreed)
        XCTAssertEqual(AiConsent(store: store).answer, .declined, "Not now is an answer: the next start does not ask again")
    }

    func testAnAnswerToAnotherTextOrABrokenOneCountsAsNone() {
        for kept in ["1:agreed", "2:agreed", "agreed", "3:", "3:yes", ""] {
            let store = MemoryStore()
            store.put("ai.consent", kept)
            XCTAssertNil(AiConsent(store: store).answer, kept)
        }
    }

    func testOnlyReadingTheLinkAndStoppingPassWithoutConsent() {
        let consent = AiConsent(store: MemoryStore())
        for answer in [nil, AiConsent.Answer.declined] {
            if let answer { consent.set(answer) }
            for method in ["chats.list", "messages.list", "events.subscribe", "phoneUse.attach", "phone.forget", "devices.list", "files.piece", "files.piecePath", "messages.stop", "calls.end", "calls.live", "calls.decline", "phone.ringToken"] {
                XCTAssertTrue(consent.allows(method), method)
            }
            for method in ["messages.send", "messages.edit", "messages.retry", "tasks.addLine", "tasks.create", "files.upload", "files.uploadChunk",
                           "blocks.answer", "voice.transcribe", "calls.start", "notes.save", "browser.input", "ui.saveDraft", "a.methodOfANewerInterface"] {
                XCTAssertFalse(consent.allows(method), method)
            }
        }
        consent.set(.agreed)
        XCTAssertTrue(consent.allows("messages.send"))
        XCTAssertTrue(consent.allows("a.methodOfANewerInterface"))
    }

    func testASendAsksAgainAndABackgroundSaveDoesNot() {
        XCTAssertTrue(AiConsent.asksAgain("messages.send"))
        XCTAssertFalse(AiConsent.asksAgain("ui.saveDraft"))
        XCTAssertTrue(AiConsent.asks.isDisjoint(with: AiConsent.free), "what passes never asks")
    }

    func testTheLinkSendsNoContentBeforeAgreeOrAfterAWithdrawal() throws {
        let rig = try makeLinkRig()
        let consent = AiConsent(store: MemoryStore())
        let blocked = Locked([String]())
        rig.link.allows = { consent.allows($0) }
        rig.link.onBlocked = { method in blocked.with { $0.append(method) } }
        let page = FakePage()
        rig.link.attach(page)
        let heard = Locked([String]())
        rig.pc.onMessage = { frame in if let method = frame["method"] as? String { heard.with { $0.append(method) } } }

        rig.link.fromPage(["id": 1, "method": "messages.send", "params": ["body": "secret"] as JSONObject])
        let refusal = try XCTUnwrap(page.frames.last)
        XCTAssertEqual(PageLink.id(refusal["id"]), 1)
        XCTAssertEqual((refusal["error"] as? JSONObject)?["code"] as? String, "conflict")
        XCTAssertEqual((refusal["error"] as? JSONObject)?["message"] as? String, AiConsent.refused)
        XCTAssertEqual(blocked.value, ["messages.send"])

        let quick = Locked<LinkRefusal?>(nil)
        rig.link.appCall("tasks.addLine", ["text": "secret"]) { result in if case .failure(let refusal) = result { quick.with { $0 = refusal } } }
        XCTAssertEqual(quick.value, LinkRefusal(AiConsent.refused, code: "conflict"))
        XCTAssertEqual(blocked.value, ["messages.send"], "a quick way in says it itself")

        // The output queue is serial: once the read arrived, an earlier send that slipped through would be here too.
        rig.link.fromPage(["id": 2, "method": "chats.list"])
        eventually(1, "reading passes") { heard.value.contains("chats.list") }
        XCTAssertEqual(heard.value, ["chats.list"])

        consent.set(.agreed)
        rig.link.fromPage(["id": 3, "method": "messages.send"])
        eventually(1, "agreed: it goes") { heard.value.contains("messages.send") }
        consent.set(.declined)
        rig.link.fromPage(["id": 4, "method": "messages.send"])
        rig.link.fromPage(["id": 5, "method": "tasks.list"])
        eventually(1, "reading still passes") { heard.value.contains("tasks.list") }
        XCTAssertEqual(heard.value, ["chats.list", "messages.send", "tasks.list"])
    }
}
