// Owns: the app's own logic on a simulator with the meeting server and the PC as in-process stand-ins (TestSupport) – the levels
// of the connect flow, the pairing from typing a Company ID (and the four digits the other device shows) to the app's page in the web
// view on the company's link, restarting with a stored pairing, pair links with and without their company's key, a foreign QR code,
// forgetting a company – and the keychain store. A real PC, the real meeting server, the
// camera and a real phone are not involved.
import XCTest
import CoreImage
import SwiftUI
@testable import Autark
@testable import AutarkCore

@MainActor
final class AppModelTests: XCTestCase {
    private func waitFor(_ what: String, seconds: Double = 20, _ condition: () -> Bool) async {
        await waitForDetailed(what, seconds: seconds, detail: nil, condition)
    }

    /// Like waitFor; a timeout says where things stood (the CI log is all there is to go by).
    private func waitForDetailed(_ what: String, seconds: Double, detail: (() -> String)?, _ condition: () -> Bool) async {
        let start = Date()
        let end = start.addingTimeInterval(seconds)
        var looks = 0
        while true {
            let last = Date() >= end // the last look comes after the time is up: a machine that stood still meanwhile says nothing about the app
            looks += 1
            if condition() { NSLog("AUTARKTEST %@ after %.1f s", what, Date().timeIntervalSince(start)); return }
            if last { break }
            try? await Task.sleep(nanoseconds: 50_000_000)
        }
        XCTFail("timed out waiting for \(what) (\(looks) looks in \(Int(Date().timeIntervalSince(start))) s)" + (detail.map { " – " + $0() } ?? ""))
    }

    private let company = FakeCompany()

    private func world() -> (relay: FakeRelay, pc: FakeRelay.Pc) {
        let relay = FakeRelay()
        let pc = FakeRelay.Pc(seed: Bytes(repeating: 0x22, count: 32), company: company)
        relay.addPc(pc)
        relay.attachPcs = [pc.attachRow]
        return (relay, pc)
    }

    func testStartsOnTheConnectLevelAndChecksTheDigits() {
        let model = AppModel(store: MemoryStore(), connector: FakeRelay())
        model.start(arguments: [])
        XCTAssertEqual(model.screen, .start)
        model.showCode()
        XCTAssertEqual(model.screen, .code)
        model.typed = "123"
        model.connectTyped()
        XCTAssertEqual(model.screen, .code)
        XCTAssertEqual(model.message, "A code has 9 digits.")
        model.backFromLevel()
        XCTAssertEqual(model.screen, .start)
        model.showScanner()
        XCTAssertEqual(model.screen, .scan)
        XCTAssertFalse(model.scanned("https://example.com/not-autark"))
        XCTAssertEqual(model.message, "This QR code is not an Autark pairing code.")
        model.backFromLevel()
        XCTAssertEqual(model.screen, .start)
    }

    func testTheAiDataQuestionStandsOnceOverTheFirstLevel() {
        let store = MemoryStore()
        let model = AppModel(store: store, connector: FakeRelay())
        XCTAssertFalse(model.askingAiConsent)
        model.start(arguments: [])
        XCTAssertTrue(model.askingAiConsent)
        XCTAssertEqual(model.screen, .start, "the level below is as before")
        model.answerAiConsent(false)
        XCTAssertFalse(model.askingAiConsent)
        XCTAssertEqual(model.aiConsent.answer, .declined)

        let again = AppModel(store: store, connector: FakeRelay())
        again.start(arguments: [])
        XCTAssertFalse(again.askingAiConsent, "Not now is not asked again at the next start")
        again.bridge.onMessage?("ai.consent", ["t": "ai.consent"]) // Settings › Devices › AI data use
        XCTAssertTrue(again.askingAiConsent)
        again.answerAiConsent(true)
        XCTAssertTrue(again.aiConsent.agreed)
    }

    func testPairLinksFillTheCodeLevel() {
        let model = AppModel(store: MemoryStore(), connector: FakeRelay())
        model.start(arguments: [])
        model.openLink(URL(string: "autark://pair/147902985")!)
        XCTAssertEqual(model.screen, .code)
        XCTAssertEqual(model.typed, "147902985")
        model.backFromLevel()
        model.openLink(URL(string: "https://openautark.com/pair/#341120624")!)
        XCTAssertEqual(model.typed, "341120624")
        XCTAssertNil(model.linkNote, "a link with the digits alone: the other device asks for eight")
        model.backFromLevel()
        model.openLink(URL(string: "https://evil.example/pair/#341120624")!)
        XCTAssertEqual(model.screen, .start, "a foreign link does nothing")
    }

    /// First visit, no other account here. A code is no substitute for a name.
    private func nameNewPerson(_ model: AppModel, _ pc: FakeRelay.Pc) async throws {
        await waitFor("a name before the code") { model.who != nil }
        let question = try XCTUnwrap(model.who)
        XCTAssertTrue(question.naming)
        XCTAssertTrue(question.accounts.isEmpty)
        XCTAssertNil(model.waiting.code)
        XCTAssertFalse(model.waiting.asks)
        model.who?.typed("   ")
        model.joinAs("   ", fresh: true)
        XCTAssertNotNil(model.who)
        model.who?.typed("Ana Berg")
        model.joinAs(try XCTUnwrap(model.who?.name), fresh: true)
        XCTAssertNil(model.who)
        await waitFor("the PC receives a named request") { model.waiting.code != nil || model.waiting.asks }
        XCTAssertEqual(pc.remote.joins, "new Ana Berg")
    }

    func testTheNameStepInEnglishAndGerman() {
        let known = WhoJoins(accounts: ["Ana"])
        XCTAssertEqual(known.title, "Who joins this company?")
        XCTAssertEqual(known.create, "Create new account")
        let reason = "Someone called Ana is already in this company. Use another name – or My ID, if that is you."
        let english = WhoJoins(accounts: [], note: reason)
        XCTAssertEqual(english.note, reason)
        XCTAssertEqual(english.title, "Create new account")
        XCTAssertEqual(english.join, "Join")
        var german = WhoJoins(accounts: ["Ana"], before: Joiner(name: "Ana", fresh: true), note: reason, german: true)
        XCTAssertEqual(german.title, "Neues Konto erstellen")
        XCTAssertEqual(german.name, "Ana")
        XCTAssertTrue(german.note.contains("schon jemanden"))
        XCTAssertEqual(german.join, "Beitreten")
        german.typed("Anna")
        XCTAssertTrue(german.note.isEmpty)
        XCTAssertTrue(german.back())
        XCTAssertEqual(german.title, "Wer tritt dieser Firma bei?")
        XCTAssertTrue(WhoJoins(accounts: [], note: RemotePair.nameOrEarlier, german: true).note.contains("QR-Code"))
    }

    func testAnOfferAndALinkCannotTakeEachOthersName() throws {
        for linkFirst in [true, false] {
            let model = AppModel(store: MemoryStore(), connector: FakeRelay())
            model.start(arguments: [])
            let link = Pairing(), offer = Pairing()
            model.screen = .waiting
            model.running = link
            model.adding = ("other", "Orchard", offer)
            let first = linkFirst ? link : offer
            let second = linkFirst ? offer : link
            model.askWho(first, note: nil)
            model.who?.typed("Ana")
            model.askWho(second, note: nil)
            XCTAssertTrue(second.cancelled)
            XCTAssertFalse(first.cancelled)
            XCTAssertTrue(model.asker?.run === first)
            XCTAssertEqual(model.who?.name, "Ana")
            XCTAssertEqual(model.running == nil, !linkFirst)
            XCTAssertEqual(model.adding == nil, linkFirst)
            model.backFromWho()
            XCTAssertTrue(first.cancelled)
            XCTAssertNil(model.who)
            XCTAssertNil(model.asker)
            XCTAssertNil(model.running)
            XCTAssertNil(model.adding)
        }
    }

    func testTakenNameComesBackToEditThenThePcGetsTheCorrection() async throws {
        let w = world()
        w.pc.remote.takenName = "Ana"
        let model = AppModel(store: MemoryStore(), connector: w.relay)
        model.start(arguments: [])
        XCTAssertTrue(model.scanned("https://openautark.com/pair/#\(company.pub)#\(company.companyId)"))
        await waitFor("the field") { model.who != nil }
        model.who?.typed("Ana")
        model.joinAs("Ana", fresh: true)
        await waitFor("the company did not take that name") { model.who?.note.isEmpty == false }
        let again = try XCTUnwrap(model.who)
        XCTAssertTrue(again.naming)
        XCTAssertEqual(again.name, "Ana")
        XCTAssertNil(model.waiting.code)
        model.who?.typed("Anna")
        XCTAssertEqual(model.who?.note, "")
        model.joinAs("Anna", fresh: true)
        await waitFor("the code after correcting the name") { model.waiting.code != nil }
        XCTAssertEqual(w.pc.remote.joins, "new Anna")
        model.backFromLevel()
        XCTAssertNil(model.asker)
    }

    func testJoiningWithAnAccountFromAnotherCompanyIsAChoice() async throws {
        let w = world()
        let model = AppModel(store: MemoryStore(), connector: w.relay)
        model.start(arguments: [])
        let home = FakeCompany(name: "Orchard")
        let seed = Bytes(repeating: 0x31, count: 32)
        let other = FakeRelay.Pc(seed: Bytes(repeating: 0x24, count: 32), company: home)
        model.companies.add(Paired(relay: "wss://relay.test/autark", seed: Crypto.b64url(seed), deviceId: "dev_phone",
                                   pcs: Paired.pcsOf([other.attachRow] as [Any]), company: home.membership(phoneSeed: seed)))
        model.companies.setCard(name: home.name, avatar: nil, person: "Ana Berg")
        model.showCode()
        model.typed = company.companyId
        model.connectTyped()
        await waitFor("the choice") { model.who != nil }
        let question = try XCTUnwrap(model.who)
        XCTAssertEqual(question.accounts, ["Ana Berg"])
        XCTAssertFalse(question.naming)
        XCTAssertTrue(w.pc.remote.digits.isEmpty)
        model.who?.opensField()
        model.backFromWho()
        XCTAssertEqual(model.who, question)
        model.joinAs(try XCTUnwrap(question.accounts.first), fresh: false)
        await waitFor("the PC hears the account") { model.waiting.asks }
        XCTAssertEqual(w.pc.remote.joins, "Ana Berg")
        model.backFromLevel()
    }

    func testLosingTheCurrentCompanyWhileNamingEndsTheQuestionToo() throws {
        let model = AppModel(store: MemoryStore(), connector: FakeRelay())
        model.start(arguments: [])
        let home = FakeCompany(name: "Orchard")
        let seed = Bytes(repeating: 0x31, count: 32)
        let other = FakeRelay.Pc(seed: Bytes(repeating: 0x24, count: 32), company: home)
        let id = model.companies.add(Paired(relay: "wss://relay.test/autark", seed: Crypto.b64url(seed), deviceId: "dev_phone",
                                            pcs: Paired.pcsOf([other.attachRow] as [Any]), company: home.membership(phoneSeed: seed)))
        let link = Pairing()
        model.screen = .waiting
        model.running = link
        model.askWho(link, note: nil)
        model.who?.opensField()
        model.who?.typed("Ana")
        XCTAssertEqual(model.who?.name, "Ana")
        model.forgetLocally(id, note: nil)
        XCTAssertTrue(link.cancelled)
        XCTAssertNil(model.who)
        XCTAssertNil(model.asker)
        XCTAssertNil(model.running)
        XCTAssertEqual(model.screen, .start)
    }

    func testBackFromTheScannedCompanyNameFieldCancelsBeforeAskingThePC() async throws {
        let w = world()
        let model = AppModel(store: MemoryStore(), connector: w.relay)
        model.start(arguments: [])
        model.showScanner()
        let qr = "https://openautark.com/pair/#\(company.pub)#\(company.companyId)"
        XCTAssertTrue(model.scanned(qr))
        await waitFor("who joins") { model.who != nil }
        model.backFromWho()
        XCTAssertNil(model.who)
        XCTAssertNil(model.running)
        XCTAssertEqual(model.screen, .scan)
        XCTAssertTrue(w.pc.remote.digits.isEmpty)
        XCTAssertTrue(model.scanned(qr))
        try await nameNewPerson(model, w.pc)
        XCTAssertEqual(model.waiting.code?.count, 4)
        model.backFromLevel()
    }

    /// Look up the company twice (before and after naming). Each subsequent direct
    /// introduction must target the chosen PC, never the whole company again.
    private func checkLookups(_ relay: FakeRelay, key: String?, pc: FakeRelay.Pc) {
        let frames = relay.finds
        XCTAssertEqual(frames.prefix(2).map { Json.str($0, "company") }, [key, key])
        XCTAssertTrue(frames.prefix(2).allSatisfy { $0["fp"] == nil })
        XCTAssertGreaterThan(frames.count, 2)
        for frame in frames.dropFirst(2) {
            XCTAssertNil(frame["company"])
            XCTAssertEqual(Json.str(frame, "fp"), pc.fingerprint)
        }
    }

    /// A link with the key asks for a device of that company. After the name: four digits when this app was started
    /// with it, eight when another app opened it. The system hands the second # over as %23.
    func testALinkWithTheCompanysKeyAsksForANameThenShowsTheCode() async throws {
        let part = "\(company.pub)#\(company.companyId)"
        for link in ["https://openautark.com/pair/#\(part)", "autark://pair/#\(part)", "autark://pair/\(company.pub)%23\(company.companyId)"] {
            for opened in [true, false] {
                let w = world()
                w.pc.remote.types = true
                let model = AppModel(store: MemoryStore(), connector: w.relay)
                if opened {
                    model.start(arguments: [])
                    model.openLink(try XCTUnwrap(URL(string: link)))
                    XCTAssertEqual(model.screen, .code)
                    XCTAssertEqual(model.typed, company.companyId)
                    XCTAssertEqual(model.linkNote, "A link filled this in. Go on only if it came from your own company.")
                    XCTAssertEqual(w.relay.connects, 0, "a link alone asks nobody")
                    model.connectTyped()
                } else {
                    model.start(arguments: ["-AutarkConnect", link])
                }
                try await nameNewPerson(model, w.pc)
                await waitForDetailed("the code", seconds: 20, detail: { "\(model.screen), \(model.waiting.line), \(model.message)" }) { model.waiting.code != nil }
                let code = try XCTUnwrap(model.waiting.code)
                XCTAssertEqual(code.count, opened ? 8 : 4)
                XCTAssertEqual(String(code.prefix(4)), w.pc.remote.code)
                XCTAssertTrue(model.waiting.there)
                XCTAssertFalse(model.waiting.asks)
                checkLookups(w.relay, key: company.pub, pc: w.pc)
                model.backFromLevel()
            }
        }
    }

    /// The key belongs to the link's own digits: once the person changed them, they are typed digits like any other.
    func testDigitsChangedAfterALinkAreTypedOnes() async throws {
        let w = world()
        let model = AppModel(store: MemoryStore(), connector: w.relay)
        model.start(arguments: [])
        model.openLink(try XCTUnwrap(URL(string: "https://openautark.com/pair/#\(company.pub)#\(company.companyId)")))
        XCTAssertNotNil(model.linkNote)
        model.typed = ""
        model.typed = company.companyId
        XCTAssertNil(model.linkNote)
        model.connectTyped()
        try await nameNewPerson(model, w.pc)
        await waitForDetailed("the question", seconds: 20, detail: { "\(model.screen), \(model.waiting.line), \(model.message)" }) { model.waiting.asks }
        checkLookups(w.relay, key: nil, pc: w.pc)
        model.backFromLevel()
    }

    func testALinkWithADamagedKeySaysSoAndAsksNobody() throws {
        let link = "https://openautark.com/pair/#\(company.pub.dropLast())#\(company.companyId)"
        let model = AppModel(store: MemoryStore(), connector: FakeRelay())
        model.start(arguments: [])
        model.openLink(try XCTUnwrap(URL(string: link)))
        XCTAssertEqual(model.screen, .code)
        XCTAssertEqual(model.typed, "", "its digits are not taken alone")
        XCTAssertEqual(model.message, "This link is not complete. Scan the QR code again.")
        model.backFromLevel()
        model.showScanner()
        XCTAssertFalse(model.scanned(link))
        XCTAssertEqual(model.screen, .scan)
        XCTAssertEqual(model.message, "This link is not complete. Scan the QR code again.")
    }

    /// A link pasted into the code field counts like an opened one: its digits and its key, the same line, eight digits to type.
    func testAPastedLinkIsReadLikeAnOpenedOne() async throws {
        let link = "https://openautark.com/pair/#\(company.pub)#\(company.companyId)"
        for (field, before) in [(link, ""), ("482 \(link)", "482"), ("Join us: \(link). See you", ""), (link.replacingOccurrences(of: "#", with: "%23"), "")] {
            let w = world()
            w.pc.remote.types = true
            let model = AppModel(store: MemoryStore(), connector: w.relay)
            model.start(arguments: [])
            model.showCode(prefill: before)
            model.entered(field)
            XCTAssertEqual(model.typed, company.companyId)
            XCTAssertNotNil(model.linkNote)
            XCTAssertEqual(w.relay.connects, 0, "a link alone asks nobody")
            model.connectTyped()
            try await nameNewPerson(model, w.pc)
            await waitForDetailed("the code", seconds: 20, detail: { "\(model.screen), \(model.waiting.line), \(model.message)" }) { model.waiting.code != nil }
            XCTAssertEqual(model.waiting.code?.count, 8)
            checkLookups(w.relay, key: company.pub, pc: w.pc)
            model.backFromLevel()
        }
    }

    func testBackDropsTheOldFieldsTenthDigit() {
        let model = AppModel(store: MemoryStore(), connector: FakeRelay())
        model.start(arguments: [])
        model.showCode(prefill: "482913071")
        model.entered("482 913 0713")
        XCTAssertEqual(model.typed, "482913071")
        model.backFromLevel()
        model.showCode()
        model.entered(AppModel.grouped(model.typed) + "341120624")
        XCTAssertEqual(model.typed, "341120624")
    }

    func testOtherTextInTheCodeField() {
        let model = AppModel(store: MemoryStore(), connector: FakeRelay())
        model.start(arguments: [])
        model.showCode(prefill: "")
        model.entered("341 120-624")
        XCTAssertEqual(model.typed, "341120624")
        model.entered("https://openautark.com/pair/#147902985")
        XCTAssertEqual(model.typed, "147902985")
        XCTAssertNil(model.linkNote, "a link with the digits alone")
        model.entered("https://openautark.com/pair/#\(company.pub.dropLast())#\(company.companyId)")
        XCTAssertEqual(model.typed, "", "its digits are not taken alone")
        XCTAssertEqual(model.message, "This link is not complete. Scan the QR code again.")
        for other in ["https://evil.example/pair/#341120624", "openautark.com/pair/#\(company.pub)#\(company.companyId)"] {
            model.entered("3")
            model.entered(other)
            XCTAssertEqual(model.typed, "", other)
            XCTAssertEqual(model.message, "Enter the 9-digit Company ID or My ID.", other)
        }
        let tail = "\(company.pub)#\(company.companyId)"
        for other in [tail, String(tail.dropFirst(9)), "https://openautark.com/my-id/#id1.\(company.pub)1234567890", "My ID: 341 120 624", "+436601234", "341 120-6249", "4111 1111 1111 1111", "341 120 624\n147 902 985", "192.168.1.20", "25.12.2026"] {
            for before in ["", "4829", "482 913 071"] {
                model.entered(before)
                model.entered(AppModel.grouped(before) + other)
                XCTAssertEqual(model.typed, "", "no digits are picked out of \(other) behind \(before)")
                XCTAssertEqual(model.message, "Enter the 9-digit Company ID or My ID.", other)
            }
        }
        for number in ["341120624", "341 120 624", "341-120-624", "341\u{A0}120\u{202F}624", "\n341 120 624\r\n", "\u{200E}341 120 624\u{202C}",
                       "341 120 624.", "(341 120 624)", "**341120624**", "#341120624", "341.120.624"] {
            for before in ["", "3", "482 9", "341 120", "482 913 071"] {
                for pasted in [before + number, number + before, number] { // behind the digits, in front of them, over them
                    model.entered("")
                    model.entered(before)
                    model.entered(pasted)
                    XCTAssertEqual(model.typed, "341120624", "\(number) with \(before): \(pasted)")
                    XCTAssertEqual(model.message, "", number)
                }
            }
        }
        for (before, field, stays) in [("4829", "482 91234", "48291234"), ("4829", "482 912345", "482912345"), ("482 913 071", "482 913 123", "482913123"), ("", "2026-12-25", "20261225"), ("482 913 071", "482 913 071-", "482913071")] {
            model.entered("")
            model.entered(before)
            model.entered(field)
            XCTAssertEqual(model.typed, stays, field)
            XCTAssertEqual(model.message, "", field)
        }
        for (before, field) in [("482 91", "482 91123456"), ("482 913 071", "482 913 1234")] {
            model.entered("")
            model.entered(before)
            model.entered(field)
            XCTAssertEqual(model.typed, "", "a pasted number without room for all of it: \(field)")
            XCTAssertEqual(model.message, "Enter the 9-digit Company ID or My ID.", field)
        }
        model.entered("482 913 071")
        model.entered("+436601234")
        XCTAssertEqual(model.typed, "", "a phone number over nine digits")
        XCTAssertEqual(model.message, "Enter the 9-digit Company ID or My ID.")
        model.entered("")
        for (text, stays) in [("4", "4"), ("4a", "4"), ("48", "48"), ("48.", "48"), ("48.2", "482"), ("482", "482"), ("482 9", "4829"), ("482 9x", "4829"), ("482", "482"), ("", "")] {
            model.entered(text)
            XCTAssertEqual(model.typed, stays, "typed one by one: \(text)")
            XCTAssertEqual(model.message, "", text)
        }
        // More digits typed than fit: the field goes on showing them, or shows the nine again after each one.
        for (texts, pasted) in [(["482 913 0769", "482 913 07695", "482 913 076951"], "482 913 07695112"), (["482 913 0769", "482 913 0765", "482 913 0761"], "482 913 07628")] {
            model.entered("")
            model.entered("482 913 076")
            for text in texts {
                model.entered(text)
                XCTAssertEqual(model.typed, "482913076", "a digit too many changes nothing: \(text)")
                XCTAssertEqual(model.message, "", text)
            }
            model.entered(pasted)
            XCTAssertEqual(model.typed, "", "two digits pasted behind them: \(pasted)")
            XCTAssertEqual(model.message, "Enter the 9-digit Company ID or My ID.", pasted)
        }
        model.entered("3")
        model.entered(tail)
        model.entered("")
        XCTAssertEqual(model.message, "Enter the 9-digit Company ID or My ID.", "the emptied field hands its text back: the line stays")
        model.entered("3411")
        XCTAssertEqual(model.typed, "3411")
        XCTAssertEqual(model.message, "")
        model.message = "This code has a typo. Check the digits."
        model.entered("341 1")
        XCTAssertEqual(model.message, "This code has a typo. Check the digits.", "nothing changed")
        model.entered("341 ")
        XCTAssertEqual(model.typed, "341")
        XCTAssertEqual(model.message, "")
    }

    func testAShotLinkAsksBeforeItSends() {
        let model = AppModel(store: MemoryStore(), connector: FakeRelay())
        model.start(arguments: [])
#if APP_STORE
        XCTAssertFalse(model.storeDraftReview.hasPhotoRequest)
        model.openLink(URL(string: "autark://shot")!)
        XCTAssertTrue(model.storeDraftReview.hasPhotoRequest, "opening a URL may only offer a local screenshot preview")
        XCTAssertTrue(model.storeDraftReview.opened)
        XCTAssertNil(model.storeDraftReview.selected)
        XCTAssertFalse(model.storeDraftReview.approved)
        XCTAssertFalse(model.storeDraftReview.sending)
#else
        XCTAssertFalse(model.confirmShot)
        model.openLink(URL(string: "autark://shot")!)
        XCTAssertTrue(model.confirmShot, "any app or page can open the link: it asks, it never sends a screenshot by itself")
#endif
    }

#if APP_STORE
    func testStoreApprovalBindsToPreviewAndCompany() throws {
        let photo = OutFile(name: "synthetic.png", mime: "image/png", data: [1, 2, 3])
        let changedPhoto = OutFile(name: "synthetic.png", mime: "image/png", data: [1, 2, 4])
        let first = SharedPost(id: "s1-synthetic", chat: ChatRef(id: "one", title: "Work"),
                               text: "Approved", files: [.init(name: photo.name, mime: photo.mime, stored: "0")],
                               at: 1, clientId: "once")
        let otherChat = SharedPost(id: first.id, chat: ChatRef(id: "two", title: "Other"),
                                   text: first.text, files: first.files, at: first.at, clientId: first.clientId)
        let otherText = SharedPost(id: first.id, chat: first.chat, text: "Changed after approval",
                                   files: first.files, at: first.at, clientId: first.clientId)
        let receipt = try StoreDraftApproval(post: first, company: "company-A", files: [photo])
        XCTAssertTrue(receipt.matches(first, company: "company-A"))
        XCTAssertFalse(receipt.matches(first, company: "company-B"))
        XCTAssertFalse(receipt.matches(otherChat, company: "company-A"))
        XCTAssertFalse(receipt.matches(otherText, company: "company-A"))
        let held = SharedPost(id: first.id, chat: first.chat, text: first.text, files: first.files, at: first.at, clientId: first.clientId,
                              hold: HeldLine(why: "“Work” was not found."))
        XCTAssertFalse(receipt.matches(held, company: "company-A"), "a held post is looked at again before it goes")
        XCTAssertNotEqual(receipt, try StoreDraftApproval(post: first, company: "company-A", files: [changedPhoto]))
    }
#endif

    func testLaunchArgumentsOpenAFixedLevelForTheScreenshots() {
        let model = AppModel(store: MemoryStore(), connector: FakeRelay())
        model.start(arguments: ["-AutarkScreen", "code", "-AutarkPrefill", "147902985"])
        XCTAssertEqual(model.screen, .code)
        XCTAssertEqual(model.typed, "147902985")
    }

    /// "Choose from gallery": a picture's QR code counts like a scanned one; a picture without one says so on the level it came from.
    func testAPictureFromTheGalleryPairsLikeAScan() throws {
        let filter = try XCTUnwrap(CIFilter(name: "CIQRCodeGenerator"))
        let link = "https://openautark.com/pair/#\(company.pub)#\(company.companyId)"
        filter.setValue(Data(link.utf8), forKey: "inputMessage")
        let code = try XCTUnwrap(filter.outputImage).transformed(by: CGAffineTransform(scaleX: 8, y: 8))
        let page = CIImage(color: .white).cropped(to: code.extent.insetBy(dx: -64, dy: -64))
        let png = try XCTUnwrap(CIContext().pngRepresentation(of: code.composited(over: page), format: .RGBA8, colorSpace: CGColorSpaceCreateDeviceRGB()))
        let text = try XCTUnwrap(QRPicture.text(in: png))
        XCTAssertEqual(text, link)
        XCTAssertNil(QRPicture.text(in: Data("no picture".utf8)))

        let model = AppModel(store: MemoryStore(), connector: FakeRelay())
        model.start(arguments: [])
        model.picked(nil)
        XCTAssertEqual(model.message, "No QR code found in this picture.")
        model.picked("https://example.com")
        XCTAssertEqual(model.message, "This picture's QR code is not an Autark pairing code.")
        XCTAssertEqual(model.screen, .start)
        model.picked(text)
        XCTAssertEqual(model.screen, .waiting)
    }

    /// An interface of the app's own (a bundle folder with one page) – what the build's `ui` folder is in the app; no look for a newer one.
    private func ownUi() throws -> PhoneUi {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent("autark-test-ui-" + UUID().uuidString, isDirectory: true)
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
        try "<!doctype html><html><head><title>Autark</title></head><body>Autark phone UI from the app</body></html>"
            .write(to: root.appendingPathComponent("index.html"), atomically: true, encoding: .utf8)
        return PhoneUi(shipped: BundleUi(root: root), dir: root.appendingPathComponent("fetched"), keys: [])
    }

    func testTypingTheCompanyIdPairsAndOpensThePageOnTheLinkAndASecondLaunchGoesStraightThere() async throws {
        let w = world()
        let store = MemoryStore()
        let ui = try ownUi()
        let model = AppModel(store: store, connector: w.relay, ui: ui)
        model.start(arguments: [])
        model.showCode()
        model.typed = company.companyId
        model.connectTyped()
        try await nameNewPerson(model, w.pc)
        XCTAssertEqual(model.screen, .waiting)
        await waitFor("the question for the other device's code") { model.waiting.asks }
        XCTAssertEqual(model.waiting, PairRun.Wait(line: PairRun.question, code: nil, asks: true), "the code itself is not given out")
        model.answer = other(than: w.pc.remote.code)
        model.sendAnswer()
        XCTAssertEqual(model.answerNote, PairRun.wrong)
        XCTAssertEqual(model.answer, "")
        XCTAssertTrue(model.waiting.asks)
        model.answer = w.pc.remote.code
        model.sendAnswer()
        await waitFor("the code to show") { model.waiting.code != nil }
        XCTAssertEqual(model.waiting.code, w.pc.remote.code, "the phone shows the code the other device shows")
        XCTAssertTrue(model.waiting.line.hasPrefix("Joining Teydra Lab"), model.waiting.line)
        XCTAssertTrue(model.waiting.line.hasSuffix("Now press Accept on Studio PC."), model.waiting.line)
        XCTAssertNil(store.get("list"), "nothing is kept before the Accept")

        // the person accepts on a device of the company; the app's own page arrives through the entrance and links
        w.pc.remote.decision.complete(true)
        await waitFor("the page level") { model.screen == .page }
        XCTAssertNotNil(store.get("list"))
        XCTAssertFalse((store.get("gate") ?? "").isEmpty)
        await waitForDetailed("the PC's page in the web view", seconds: 30, detail: { "screen \(model.screen), connected \(model.connected), line '\(model.connectionLine)', offline \(model.offline ?? "-"), url \(model.bridge.webView.url?.absoluteString ?? "nil"), loading \(model.bridge.webView.isLoading)" }) { model.connected && model.bridge.webView.url?.absoluteString.hasPrefix("http://127.0.0.1:") == true && !model.bridge.webView.isLoading }
        let body = try await model.bridge.webView.evaluateJavaScript("document.body.innerText") as? String
        XCTAssertTrue(body?.contains("Autark phone UI from the app") == true, "the page is the app's own, not the PC's: " + (body ?? "nil"))
        XCTAssertGreaterThan(ui.files.served, 0)
        XCTAssertEqual(model.connectionLine, "Connected to Studio PC.")
        await waitFor("the page's link up") { model.bridge.lastLinkStateText?.contains("\"up\":true") == true }
        await waitFor("the app attached on the link") { model.useLink?.isLinked == true }
        XCTAssertFalse((store.get("list") ?? "").contains("token"), "identity-sync P8: no token is kept")

        // a second launch with the stored pairing opens the page without asking again (the first app quit: its entrance port is free –
        // the company's port never changes, so a second app beside the first one would wait on the entrance level)
        model.closeConnection()
        model.bridge.unload()
        let again = AppModel(store: store, connector: w.relay, ui: ui)
        again.start(arguments: [])
        XCTAssertEqual(again.screen, .page)

        // forgetting the company ends it: its keys are gone and the connect level is back
        again.forgetCurrent()
        await waitFor("the connect level after Forget") { again.screen == .start }
        let third = AppModel(store: store, connector: w.relay, ui: ui)
        third.start(arguments: [])
        XCTAssertEqual(third.screen, .start)
        model.forgetCurrent()
    }

    func testAfterNineTypedDigitsThePhoneShowsEightToTypeOnTheOtherDevice() async throws {
        let w = world(), store = MemoryStore()
        w.pc.remote.types = true
        let model = AppModel(store: store, connector: w.relay, ui: try ownUi())
        // it opens the page on the company's one port: the next test that opens a page needs that port free
        defer { model.closeConnection(); model.bridge.unload() }
        model.start(arguments: [])
        model.showCode()
        model.typed = company.companyId
        model.connectTyped()
        try await nameNewPerson(model, w.pc)
        await waitFor("the code") { model.waiting.code != nil }
        let shown = try XCTUnwrap(model.waiting.code)
        XCTAssertEqual(shown.count, 8)
        XCTAssertFalse(model.waiting.asks, "nothing is typed here")
        XCTAssertEqual(model.waiting.line, CodeWords.typeThere)
        XCTAssertTrue(w.pc.remote.typedThere(shown))
        await waitFor("the page") { model.screen == .page }
        XCTAssertEqual(model.companies.ids.count, 1)
    }

    func testCancellingTheWaitReturnsToTheLevelItCameFrom() async throws {
        let w = world()
        let model = AppModel(store: MemoryStore(), connector: w.relay)
        model.start(arguments: [])
        model.showCode()
        model.typed = company.companyId
        model.connectTyped()
        try await nameNewPerson(model, w.pc)
        await waitForDetailed("the question", seconds: 20, detail: { "\(model.screen), \(model.waiting.line), \(model.message)" }) { model.waiting.asks }
        model.backFromLevel()
        XCTAssertEqual(model.screen, .code)
        await waitFor("the other device told") { w.pc.remote.wasCancelled }
    }

    /// A pairing that ends after the person cancelled it and began another one: the screen stays with the new one; a company it still brought is kept.
    func testAnEarlierPairingLeavesTheNewOneAlone() async throws {
        let w = world(), store = MemoryStore()
        w.pc.remote.types = true
        let model = AppModel(store: store, connector: w.relay)
        model.start(arguments: [])
        model.showCode()
        model.typed = company.companyId
        model.connectTyped() // run 1
        try await nameNewPerson(model, w.pc)
        await waitFor("the first code") { model.waiting.code != nil }
        let first = model.waiting.code
        model.backFromLevel()
        await waitFor("the other device told") { w.pc.remote.wasCancelled }
        model.connectTyped()
        try await nameNewPerson(model, w.pc)
        await waitFor("the second code") { model.waiting.code != nil && model.waiting.code != first }
        let code = model.waiting.code
        model.pairingDone(1, nil, "Too late.")
        XCTAssertEqual(model.screen, .waiting)
        XCTAssertEqual(model.message, "")
        XCTAssertEqual(model.waiting.code, code)
        let seed = Bytes(repeating: 0x31, count: 32)
        model.pairingDone(1, Paired(relay: "wss://relay.test/autark", seed: Crypto.b64url(seed), deviceId: "dev_phone", pcs: Paired.pcsOf([w.pc.attachRow] as [Any]),
                                    company: company.membership(phoneSeed: seed)), nil)
        XCTAssertEqual(model.screen, .waiting)
        XCTAssertEqual(model.companies.ids.count, 1)
        model.backFromLevel()
        XCTAssertEqual(model.screen, .code, "the new one is still there to cancel")
    }

    /// Three codes that are not this request's: it ends on both sides, also when somebody over there had accepted already.
    func testTheThirdWrongCodeLeavesTheReasonOnTheLevel() async throws {
        let w = world(), store = MemoryStore()
        w.pc.remote.decision.complete(true)
        let model = AppModel(store: store, connector: w.relay)
        model.start(arguments: [])
        model.showCode()
        model.typed = company.companyId
        model.connectTyped()
        try await nameNewPerson(model, w.pc)
        await waitForDetailed("the question", seconds: 20, detail: { "\(model.screen), \(model.waiting.line), \(model.message)" }) { model.waiting.asks }
        for _ in 1...3 {
            XCTAssertEqual(model.screen, .waiting)
            model.answer = other(than: w.pc.remote.code)
            model.sendAnswer()
        }
        XCTAssertEqual(model.screen, .code)
        XCTAssertEqual(model.message, PairRun.notSame)
        await waitFor("the other device told") { w.pc.remote.wasCancelled }
        XCTAssertEqual(model.screen, .code)
        XCTAssertNil(store.get("list"))
        XCTAssertEqual(w.pc.remote.waits, 0, "its Accept was never fetched")
    }

    private func other(than code: String) -> String { code == "0000" ? "0001" : "0000" }

    func testADeviceThatDeclinesLeavesTheReasonOnTheLevel() async throws {
        let w = world()
        let model = AppModel(store: MemoryStore(), connector: w.relay)
        model.start(arguments: [])
        model.showCode()
        model.typed = company.companyId
        model.connectTyped()
        try await nameNewPerson(model, w.pc)
        await waitForDetailed("the question", seconds: 20, detail: { "\(model.screen), \(model.waiting.line), \(model.message)" }) { model.waiting.asks }
        model.answer = w.pc.remote.code
        model.sendAnswer()
        w.pc.remote.decision.complete(false)
        await waitFor("back on the code level") { model.screen == .code }
        XCTAssertEqual(model.message, RemotePair.notAccepted)
    }
}

final class KeychainStoreTests: XCTestCase {
    func testPutGetAndRemove() {
        let store = KeychainStore(service: "com.teydralab.autark.tests.\(UUID().uuidString)")
        XCTAssertNil(store.get("k"))
        store.put("k", "one")
        XCTAssertEqual(store.get("k"), "one")
        store.put("k", "two ü 😀")
        XCTAssertEqual(store.get("k"), "two ü 😀")
        store.put("k", nil)
        XCTAssertNil(store.get("k"))
    }

    func testBigValuesLikeACompanyListWithPictures() {
        let store = KeychainStore(service: "com.teydralab.autark.tests.\(UUID().uuidString)")
        let big = String(repeating: "x", count: 60_000)
        store.put("list", big)
        XCTAssertEqual(store.get("list")?.count, 60_000)
        store.put("list", nil)
    }
}
