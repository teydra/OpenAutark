// Owns: that the companies on this phone feel nothing of My ID. Every test of a company's connection, of leaving one and of the offered ones
// runs once more while My ID is on and nothing of it comes through; and with one socket maker for both, as in the app, each has a connection
// of its own, neither ends with the other's, and no key of one is in a word of the other. Never: what those tests check (their own files).
import XCTest
@testable import AutarkCore

final class PersonBesideTests: XCTestCase {
    private typealias Again<T> = [(name: String, run: (T) -> () throws -> Void)]

    private static let relays: Again<RelayLinkTests> = [
        ("testRegistersAndSeesAPinnedPcOnline", RelayLinkTests.testRegistersAndSeesAPinnedPcOnline),
        ("testWithItsCertificateThePhoneRegistersWithProtocol2AndSeesTheCompanysDevices", RelayLinkTests.testWithItsCertificateThePhoneRegistersWithProtocol2AndSeesTheCompanysDevices),
        ("testAPresenceFromAPcThatIsNotPinnedOrWithAForgedBoxIsIgnored", RelayLinkTests.testAPresenceFromAPcThatIsNotPinnedOrWithAForgedBoxIsIgnored),
        ("testFindByCodeTakesOnlyCertificatesThatProveItThatPersonsOwnDevicesFirst", RelayLinkTests.testFindByCodeTakesOnlyCertificatesThatProveItThatPersonsOwnDevicesFirst),
        ("testTheServerNotAnsweringFailsConnect", RelayLinkTests.testTheServerNotAnsweringFailsConnect),
        ("testProbeKillsAConnectionThatDoesNotAnswerAndSparesOneThatDoes", RelayLinkTests.testProbeKillsAConnectionThatDoesNotAnswerAndSparesOneThatDoes),
        ("testTheDailyLimitIsWordedWithItsEnd", RelayLinkTests.testTheDailyLimitIsWordedWithItsEnd)
    ]
    private static let connections: Again<PairingAndConnectionTests> = [
        ("testPairingByTheCompanyIdGivesTheKeyTheCompanyAndItsPcs", PairingAndConnectionTests.testPairingByTheCompanyIdGivesTheKeyTheCompanyAndItsPcs),
        ("testDeclinedOnTheOtherDevice", PairingAndConnectionTests.testDeclinedOnTheOtherDevice),
        ("testNoDeviceOnlineUnderThatCodeAndATypo", PairingAndConnectionTests.testNoDeviceOnlineUnderThatCodeAndATypo),
        ("testCancellingTheWaitTellsTheOtherDevice", PairingAndConnectionTests.testCancellingTheWaitTellsTheOtherDevice),
        ("testTheWaitForAcceptSurvivesALostSocket", PairingAndConnectionTests.testTheWaitForAcceptSurvivesALostSocket),
        ("testBackWhileTheWaitRegistersAgainStillTellsTheOtherDevice", PairingAndConnectionTests.testBackWhileTheWaitRegistersAgainStillTellsTheOtherDevice),
        ("testAPairingIsFreedOnceItEnded", PairingAndConnectionTests.testAPairingIsFreedOnceItEnded),
        ("testAMyIdOnACeosDeviceJoinsAsThatPerson", PairingAndConnectionTests.testAMyIdOnACeosDeviceJoinsAsThatPerson),
        ("testAfterPairingTheAppLinksAndThePagesFramesReachTheDevice", PairingAndConnectionTests.testAfterPairingTheAppLinksAndThePagesFramesReachTheDevice),
        ("testTheLinkComingBackAfterTheServerDroppedIt", PairingAndConnectionTests.testTheLinkComingBackAfterTheServerDroppedIt),
        ("testTheDeviceGoingOfflineAndComingBack", PairingAndConnectionTests.testTheDeviceGoingOfflineAndComingBack),
        ("testCheckAfterReturningToTheAppProbesAndReconnectsAtOnce", PairingAndConnectionTests.testCheckAfterReturningToTheAppProbesAndReconnectsAtOnce),
        ("testStopFreesTheEntrance", PairingAndConnectionTests.testStopFreesTheEntrance),
        ("testWhenTheDeviceRefusesThePageAnotherDeviceOfTheCompanyServes", PairingAndConnectionTests.testWhenTheDeviceRefusesThePageAnotherDeviceOfTheCompanyServes),
        ("testADeviceBelowLinkProtocol3IsToldToUpdate", PairingAndConnectionTests.testADeviceBelowLinkProtocol3IsToldToUpdate),
        ("testTheCompanysUnpinnedDeviceServesWhileNoPinnedPcIsOnline", PairingAndConnectionTests.testTheCompanysUnpinnedDeviceServesWhileNoPinnedPcIsOnline),
        ("testAttachsAnswerPinsTheCompanysPcs", PairingAndConnectionTests.testAttachsAnswerPinsTheCompanysPcs),
        ("testAPhonePairedBeforeEnrolsOnceAndKeepsItsCertificate", PairingAndConnectionTests.testAPhonePairedBeforeEnrolsOnceAndKeepsItsCertificate)
    ]
    private static let leavings: Again<LeavingTests> = [
        ("testAPinnedPcsWordCountsOnceAndIsAnsweredAfterItWasKept", LeavingTests.testAPinnedPcsWordCountsOnceAndIsAnsweredAfterItWasKept),
        ("testAPinnedPcsWordIsHeardAlthoughItClosesAtOnce", LeavingTests.testAPinnedPcsWordIsHeardAlthoughItClosesAtOnce),
        ("testAClosedLinkAloneNeverMeansIt", LeavingTests.testAClosedLinkAloneNeverMeansIt),
        ("testABareWordFromAnUnpinnedDeviceIsWorthless", LeavingTests.testABareWordFromAnUnpinnedDeviceIsWorthless),
        ("testACourierWithAPinnedPcsLeaveCounts", LeavingTests.testACourierWithAPinnedPcsLeaveCounts),
        ("testACouriersLeaveWithAWrongSignatureIsIgnored", LeavingTests.testACouriersLeaveWithAWrongSignatureIsIgnored),
        ("testACouriersLeaveSignedByAnUnpinnedDeviceIsIgnored", LeavingTests.testACouriersLeaveSignedByAnUnpinnedDeviceIsIgnored),
        ("testACouriersLeaveThatDoesNotNameThisPhoneIsIgnored", LeavingTests.testACouriersLeaveThatDoesNotNameThisPhoneIsIgnored),
        ("testTheDesktopsOwnLeaveIsRead", LeavingTests.testTheDesktopsOwnLeaveIsRead),
        ("testNoPcAnswersTheCompanyIsGoneAndTheWishStays", LeavingTests.testNoPcAnswersTheCompanyIsGoneAndTheWishStays),
        ("testAPcThatComesOnlineLaterIsToldOnceWithTheTimeOfTheWish", LeavingTests.testAPcThatComesOnlineLaterIsToldOnceWithTheTimeOfTheWish),
        ("testAKilledAppFinishesAtItsNextStart", LeavingTests.testAKilledAppFinishesAtItsNextStart),
        ("testTheTellingDoesNotWaitForThePagesDataAndItsMarkOutlivesTheWish", LeavingTests.testTheTellingDoesNotWaitForThePagesDataAndItsMarkOutlivesTheWish),
        ("testJoiningAgainMakesANewKeyWithdrawsTheWishAndNoOldLeaveTouchesIt", LeavingTests.testJoiningAgainMakesANewKeyWithdrawsTheWishAndNoOldLeaveTouchesIt),
        ("testAnotherCompanyWithdrawsNothing", LeavingTests.testAnotherCompanyWithdrawsNothing),
        ("testAnOlderPcRefusesTheTimeAndTheWishStaysUntilItIsUpdated", LeavingTests.testAnOlderPcRefusesTheTimeAndTheWishStaysUntilItIsUpdated),
        ("testAPcThatSaysItEndsTheWish", LeavingTests.testAPcThatSaysItEndsTheWish),
        ("testAPcThatRemovedThisPhoneEndsTheWishAfterThreeRefusalsHoursApart", LeavingTests.testAPcThatRemovedThisPhoneEndsTheWishAfterThreeRefusalsHoursApart),
        ("testOnePcsRefusalsNeverEndAWishWhileAnotherPcIsKnown", LeavingTests.testOnePcsRefusalsNeverEndAWishWhileAnotherPcIsKnown),
        ("testAWishNoPcTookInAYearEnds", LeavingTests.testAWishNoPcTookInAYearEnds),
        ("testAGoodbyeOfThisPhoneAloneIsKeptAndToldLater", LeavingTests.testAGoodbyeOfThisPhoneAloneIsKeptAndToldLater),
        ("testAnOlderPcIsAskedToForgetThisPhoneWithoutTheGoodbye", LeavingTests.testAnOlderPcIsAskedToForgetThisPhoneWithoutTheGoodbye),
        ("testACompanyAddedAgainIsNotTakenAwayByALateGoodbye", LeavingTests.testACompanyAddedAgainIsNotTakenAwayByALateGoodbye),
        ("testAPairingWithoutACompanyKeyHasNoGoodbyeAndAnOldWishStillReads", LeavingTests.testAPairingWithoutACompanyKeyHasNoGoodbyeAndAnOldWishStillReads),
        ("testAPhoneThatMayNotAskTheAiMayStillLeave", LeavingTests.testAPhoneThatMayNotAskTheAiMayStillLeave)
    ]
    private static let offers: Again<CompanyOffersTests> = [
        ("testTheListIsAskedForOnceAndAddsNothingByItself", CompanyOffersTests.testTheListIsAskedForOnceAndAddsNothingByItself),
        ("testAnOlderPcOffersNothing", CompanyOffersTests.testAnOlderPcOffersNothing),
        ("testATapAddsOnceWithAFreshKeySignedByThisLink", CompanyOffersTests.testATapAddsOnceWithAFreshKeySignedByThisLink),
        ("testAGrantForAnotherCompanyOrAnotherKeyIsRefused", CompanyOffersTests.testAGrantForAnotherCompanyOrAnotherKeyIsRefused),
        ("testTheOtherAnswers", CompanyOffersTests.testTheOtherAnswers),
        ("testALateCompanyIsAddedAndASecondTapSaysTheSameKey", CompanyOffersTests.testALateCompanyIsAddedAndASecondTapSaysTheSameKey),
        ("testALinkThatEndsTellsThePersonAtOnceAndTheKeyIsSaidAgain", CompanyOffersTests.testALinkThatEndsTellsThePersonAtOnceAndTheKeyIsSaidAgain),
        ("testADeletedCompanyIsOfferedAgainUntilItIsBackOrAYearWentBy", CompanyOffersTests.testADeletedCompanyIsOfferedAgainUntilItIsBackOrAYearWentBy),
        ("testComingBackCarriesTheGoodbyeAndTheOldKeysWord", CompanyOffersTests.testComingBackCarriesTheGoodbyeAndTheOldKeysWord),
        ("testACompanyOfTheSamePcIsOneMoreAndTheOneInFrontStays", CompanyOffersTests.testACompanyOfTheSamePcIsOneMoreAndTheOneInFrontStays)
    ]

    /// Nothing comes through, each time in another way: refused at once, refused after a while, gone right after it opened, open without a word.
    private final class Broken: WebSocketConnector {
        let tries = Locked(0)

        func connect(url: String, listener: WebSocketListener) throws -> WebSocketLink {
            let turn = tries.with { count -> Int in count += 1; return count }
            if turn % 4 == 2 { Thread.sleep(forTimeInterval: 0.5) }
            if turn % 4 == 1 || turn % 4 == 2 { throw AutarkError("Nobody answers.") }
            return Mute(listener, ends: turn % 4 == 3)
        }
    }

    private final class Mute: WebSocketLink {
        private let listener: Locked<WebSocketListener?>
        private let ends: Bool
        let lastFrameAt = Date().timeIntervalSince1970
        let frames = 0

        init(_ listener: WebSocketListener, ends: Bool) {
            self.listener = Locked(listener)
            self.ends = ends
        }

        var isClosed: Bool { listener.value == nil }
        func start() { if ends { kill() } }
        func sendText(_ text: String) throws {}
        func sendBinary(_ data: Bytes) throws {}
        func ping() throws {}
        func close() { kill() }
        func kill() {
            let last = listener.with { one -> WebSocketListener? in defer { one = nil }; return one }
            DispatchQueue.global().async { last?.closed("gone") }
        }
    }

    /// My ID as the app holds it, on a phone that knows one more device; the keys of both.
    private func beside(_ connector: WebSocketConnector, _ url: String) throws -> (runtime: PersonRuntime, keys: [PersonKey]) {
        let phone = try TestPhone(), office = try TestPhone()
        try office.speaker.begin()
        guard try phone.joins(office) == "in" else { throw AutarkError("The phone did not come in.") }
        let runtime = PersonRuntime.opens(on: true) { () -> PersonRuntime.Parts in
            var parts = PersonRuntime.Parts(files: phone.place, vault: phone.place, connector: connector, name: "Phone", companies: 1, changed: {})
            parts.url = url
            parts.tells = DispatchQueue(label: "test.tells")
            parts.around = { ["192.0.2.1"] } // an address nobody has
            return parts
        }
        return (try found(runtime), [try phone.me, try office.me])
    }

    /// Each of `tests` again, My ID going to the back and coming to the front before each one, so that it never stops trying.
    private func runs<T>(_ tests: Again<T>, _ made: () -> T) throws {
        let broken = Broken(), mine = try beside(broken, "wss://my-id.test/autark").runtime
        defer { mine.stop() }
        for test in tests {
            mine.front(false)
            mine.front(true)
            do { try test.run(made())() } catch { XCTFail("\(test.name): \(error)") }
        }
        eventually(5, "My ID tried all the time") { broken.tries.value >= tests.count / 2 }
        let answer = Locked<String?>(nil)
        mine.get { result in answer.value = (try? result.get())?["is"] as? String }
        eventually(5, "My ID stands as before") { answer.value == "in" }
    }

    #if canImport(ObjectiveC)
    func testTheMeetingServersConnectionBesideMyId() throws { try runs(Self.relays) { RelayLinkTests() } }
    func testACompanysConnectionBesideMyId() throws { try runs(Self.connections) { PairingAndConnectionTests() } }
    func testLeavingACompanyBesideMyId() throws { try runs(Self.leavings) { LeavingTests() } }
    func testTheOfferedCompaniesBesideMyId() throws { try runs(Self.offers) { CompanyOffersTests() } }
    #else
    func testTheMeetingServersConnectionBesideMyId() throws { try runs(Self.relays) { RelayLinkTests(name: "beside", testClosure: { _ in }) } }
    func testACompanysConnectionBesideMyId() throws { try runs(Self.connections) { PairingAndConnectionTests(name: "beside", testClosure: { _ in }) } }
    func testLeavingACompanyBesideMyId() throws { try runs(Self.leavings) { LeavingTests(name: "beside", testClosure: { _ in }) } }
    func testTheOfferedCompaniesBesideMyId() throws { try runs(Self.offers) { CompanyOffersTests(name: "beside", testClosure: { _ in }) } }
    #endif

    /// A test that one of those files gets later belongs here too.
    func testNoneOfThoseTestsIsLeftOut() throws {
        func names(_ file: String) throws -> [String] {
            let text = try String(contentsOf: URL(fileURLWithPath: #filePath).deletingLastPathComponent().appendingPathComponent(file), encoding: .utf8)
            return try NSRegularExpression(pattern: #"\bfunc (test\w+)\("#).matches(in: text, range: NSRange(text.startIndex..., in: text))
                .compactMap { Range($0.range(at: 1), in: text).map { String(text[$0]) } }
        }
        XCTAssertEqual(Self.relays.map(\.name) + Self.connections.map(\.name), try names("ConnectionTests.swift"))
        XCTAssertEqual(Self.leavings.map(\.name), try names("LeavingTests.swift"))
        XCTAssertEqual(Self.offers.map(\.name), try names("CompanyOffersTests.swift"))
    }

    // MARK: one socket maker for both

    /// My ID's address leads to a server of its own, every other one to the company's; every word that goes out is kept.
    private final class Wire: WebSocketConnector {
        let company = FakeRelay(), person = FakeRelay()
        let mine = "wss://my-id.test/autark"
        let said = Locked([(mine: Bool, data: Bytes)]())

        func connect(url: String, listener: WebSocketListener) throws -> WebSocketLink {
            let his = url == mine, ear = Ear(listener, numbers: his)
            return Line(try (his ? person : company).connect(url: url, listener: ear), ear) { [said] data in said.with { $0.append((his, data)) } }
        }
        func words(mine: Bool) -> [Bytes] { said.value.filter { $0.mine == mine }.map(\.data) }
    }

    /// What the server says, with the one word more by which My ID knows that it gives out numbers.
    private final class Ear: WebSocketListener {
        private weak var inner: WebSocketListener?
        private let numbers: Bool

        init(_ inner: WebSocketListener, numbers: Bool) {
            self.inner = inner
            self.numbers = numbers
        }

        func text(_ text: String) {
            guard numbers, var frame = try? Json.object(text), frame["t"] as? String == "challenge" else { inner?.text(text); return }
            frame["numbers"] = 1
            inner?.text(Json.write(frame))
        }
        func binary(_ data: Bytes) { inner?.binary(data) }
        func closed(_ reason: String) { inner?.closed(reason) }
    }

    private final class Line: WebSocketLink {
        private let inner: WebSocketLink
        private let ear: Ear // the socket below holds it weakly
        private let keeps: (Bytes) -> Void

        init(_ inner: WebSocketLink, _ ear: Ear, _ keeps: @escaping (Bytes) -> Void) {
            self.inner = inner
            self.ear = ear
            self.keeps = keeps
        }

        var isClosed: Bool { inner.isClosed }
        var lastFrameAt: TimeInterval { inner.lastFrameAt }
        var frames: Int { inner.frames }
        func start() { inner.start() }
        func sendText(_ text: String) throws { keeps(Crypto.utf8(text)); try inner.sendText(text) }
        func sendBinary(_ data: Bytes) throws { keeps(data); try inner.sendBinary(data) }
        func ping() throws { try inner.ping() }
        func close() { inner.close() }
        func kill() { inner.kill() }
    }

    /// Every way a key is written anywhere: its bytes, its text, in hex, its fingerprint.
    private func spelled(_ key: Bytes) -> [Bytes] { [key] + [Crypto.b64url(key), Crypto.hex(key), Crypto.fingerprint(key)].map { Crypto.utf8($0) } }

    private func isIn(_ words: [Bytes], _ part: Bytes) -> Bool { words.contains { Data($0).range(of: Data(part)) != nil } }

    func testNoKeyOfOneIsInAWordOfTheOtherAndNeitherEndsWithIt() throws {
        let wire = Wire(), company = FakeCompany(), seed = Bytes(repeating: 0x09, count: 32)
        let pc = FakeRelay.Pc(seed: Bytes(repeating: 0x07, count: 32), company: company)
        wire.company.addPc(pc)
        wire.company.attachPcs = [pc.attachRow]
        let opened = Locked([Bytes]()) // what the company's device reads once its channel stands
        pc.onPeer = { peer, _ in
            let calls = peer.onMessage
            peer.onMessage = { message in
                opened.with { $0.append(Crypto.utf8(Json.write(message))) }
                calls?(message)
            }
        }
        let (mine, keys) = try beside(wire, wire.mine)
        defer { mine.stop() }
        mine.front(true)
        let paired = Paired(relay: "wss://relay.test/autark", seed: Crypto.b64url(seed), deviceId: "dev_phone", pcs: Paired.pcsOf([pc.attachRow] as [Any]),
                            company: company.membership(phoneSeed: seed))
        let connection = PhoneConnection(paired: paired, connector: wire, status: { _, _ in })
        connection.startQuiet()
        defer { connection.stop() }
        func answers() -> Bool {
            let done = Future<Bool>()
            connection.pageLink.appCall("ping", [:]) { result in
                if case .success = result { done.complete(true) } else { done.complete(false) }
            }
            return (try? done.get(timeout: 5)) == true
        }
        eventually(10, "both are up") { wire.person.helloCount == 1 && connection.linkedCount == 1 }
        XCTAssertTrue(answers())

        wire.person.killAllSockets()
        eventually(10, "My ID is back") { wire.person.helloCount == 2 }
        XCTAssertEqual([wire.company.helloCount, connection.linkedCount], [1, 1], "the company's connection did not end with it")
        XCTAssertTrue(answers())
        wire.company.killAllSockets()
        eventually(15, "the company is back") { wire.company.helloCount == 2 && connection.linkedCount == 1 }
        XCTAssertEqual(wire.person.helloCount, 2, "nor My ID's with the company's")
        mine.front(false)
        XCTAssertTrue(answers())

        let hellos = wire.company.peers.compactMap { $0.hello }.map { Crypto.utf8(Json.write($0)) }
        let his = wire.words(mine: true), companys = wire.words(mine: false) + opened.value + hellos
        let phone = Crypto.ed25519Public(seed: seed), other = try found(Crypto.fromB64url(company.pub))
        XCTAssertTrue(isIn(his, Crypto.utf8(keys[0].text)), "My ID's words were not kept")
        XCTAssertTrue(isIn(companys, Crypto.utf8(Crypto.b64url(phone))) && !opened.value.isEmpty, "the company's words were not kept")
        for part in keys.flatMap({ spelled($0.bytes) }) { XCTAssertFalse(isIn(companys, part), "a key of My ID on a company's connection") }
        for part in [phone, other, pc.publicKey].flatMap({ spelled($0) }) + [Crypto.utf8(company.name), Crypto.utf8(company.companyId)] {
            XCTAssertFalse(isIn(his, part), "something of a company on My ID's connection")
        }
    }
}
