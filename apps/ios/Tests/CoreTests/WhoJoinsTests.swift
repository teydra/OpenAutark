// Owns: what reaches a PC before it can accept a Company ID join, using a meeting server and a PC in this process.
// Never: a real company, a network connection or the app's sheet.
import XCTest
@testable import AutarkCore

final class WhoJoinsTests: XCTestCase {
    private let company = SameNumber.first()
    private let relay = FakeRelay()
    private let pairing = Pairing(limitMs: 15_000)
    private lazy var pc = FakeRelay.Pc(seed: Bytes(repeating: 0x22, count: 32), company: company)

    override func setUp() {
        super.setUp()
        pc.remote.types = true
        relay.addPc(pc)
    }

    override func tearDown() {
        pairing.whoJoins = nil
        super.tearDown()
    }

    /// The person at the PC types what the phone shows. No digits may show before the name has arrived.
    private func pair(key: String? = nil, opened: Bool = false, personal: Bool = false, person: String? = nil, expecting: String?) throws -> Paired {
        return try PhonePairing.pair(relay: "wss://relay.test/autark", code: personal ? company.personalId(1) : company.companyId,
                                     company: key, opened: opened, name: "iPhone", pairing: pairing, connector: relay, person: person) { [self] code, _, _, there in
            XCTAssertTrue(there)
            XCTAssertEqual(pc.remote.joins, expecting)
            XCTAssertTrue(pc.remote.typedThere(code ?? ""))
        }
    }

    func testNameNeedsALetterAndStopsBeforeASplitCharacter() {
        var field = WhoJoins(accounts: [])
        XCTAssertTrue(field.naming)
        field.typed(" 42 — ")
        XCTAssertFalse(field.ready)
        field.typed("李")
        XCTAssertTrue(field.ready)
        let prefix = String(repeating: "A", count: 79)
        field.typed(prefix + "🌿")
        XCTAssertEqual(field.name, prefix)
        field.typed(prefix + "B")
        XCTAssertEqual(field.name, prefix + "B")
    }

    func testNewAccountIsOnTheFirstRequestWithTypedDigits() throws {
        var questions = 0
        pairing.whoJoins = { [self] note in
            questions += 1
            guard questions == 1 else { pairing.cancel(); return }
            XCTAssertNil(note)
            XCTAssertNil(pc.remote.phoneDeviceIdSeen.value)
            pairing.joins(Joiner(name: "Mira", fresh: true))
        }
        let result = try pair(expecting: "new Mira")
        XCTAssertEqual(result.by, pc.fingerprint)
        XCTAssertEqual(questions, 1)
        XCTAssertEqual(pc.remote.digits, [8])
    }

    func testChoosingAnExistingAccountFromAnOpenedLinkDoesNotAskForANewPerson() throws {
        pc.remote.takenName = "Ana"
        pairing.whoJoins = { [self] note in
            guard note == nil else { XCTFail("An existing name is not a clash"); pairing.cancel(); return }
            pairing.joins(Joiner(name: "Ana", fresh: false))
        }
        let result = try pair(key: company.pub, opened: true, expecting: "Ana")
        XCTAssertEqual(result.by, pc.fingerprint)
        XCTAssertEqual(pc.remote.digits, [8])
    }

    func testTakenNameFromScannedCompanyAsksAgainOnAFreshRequest() throws {
        try correctName(key: company.pub, reason: "Someone called Ana is already in this company. Use another name – or My ID, if that is you.")
        XCTAssertEqual(pc.remote.digits, [4, 4])
    }

    func testWithDigitsAloneTheNoteIsLocalUntilTheCompanyIsProven() throws {
        try correctName(key: nil, reason: RemotePair.nameOrEarlier)
        XCTAssertEqual(pc.remote.digits, [8, 8])
    }

    private func correctName(key: String?, reason: String) throws {
        pc.remote.takenName = "Ana"
        var notes = [String?]()
        var firstDevice: String?
        pairing.whoJoins = { [self] note in
            notes.append(note)
            switch notes.count {
            case 1:
                pairing.joins(Joiner(name: "Ana", fresh: true))
            case 2:
                XCTAssertEqual(pc.remote.joins, "new Ana")
                XCTAssertEqual(pc.remote.waits, 0)
                firstDevice = pc.remote.phoneDeviceIdSeen.value
                pairing.joins(Joiner(name: "Mira", fresh: true))
            default:
                XCTFail("The correction should stand")
                pairing.cancel()
            }
        }
        let result = try pair(key: key, expecting: "new Mira")
        XCTAssertEqual(result.by, pc.fingerprint)
        XCTAssertEqual(notes, [nil, reason])
        XCTAssertNotNil(firstDevice)
        XCTAssertNotEqual(firstDevice, pc.remote.phoneDeviceIdSeen.value)
    }

    func testMyIdNeedsNoNameEvenWithTheQuestionAvailable() throws {
        pairing.whoJoins = { [self] _ in XCTFail("My ID already names a person"); pairing.cancel() }
        let result = try pair(personal: true, expecting: nil)
        XCTAssertEqual(result.by, pc.fingerprint)
        XCTAssertNil(pc.remote.joins)
        XCTAssertEqual(pc.remote.digits, [8])
    }

    func testCancellingTheQuestionLeavesNoRequest() {
        pairing.whoJoins = { [self] _ in pairing.cancel() }
        XCTAssertThrowsError(try pair(expecting: nil)) { error in
            XCTAssertEqual((error as? AutarkError)?.message, "Cancelled.")
        }
        XCTAssertNil(pc.remote.phoneDeviceIdSeen.value)
    }

    func testSameDigitsButAnotherCompanyWhileTheFieldWasOpenGetsNothing() {
        let other = FakeRelay.Pc(seed: Bytes(repeating: 0x23, count: 32), company: SameNumber.second())
        pairing.whoJoins = { [self] _ in
            relay.addPc(pc, findable: false)
            relay.addPc(other)
            pairing.joins(Joiner(name: "Mira", fresh: true))
        }
        XCTAssertThrowsError(try pair(expecting: nil)) { error in
            XCTAssertEqual((error as? AutarkError)?.message, PhonePairing.notFound)
        }
        XCTAssertEqual(relay.finds.count, 2)
        XCTAssertNil(pc.remote.phoneDeviceIdSeen.value)
        XCTAssertNil(other.remote.phoneDeviceIdSeen.value)
    }

    func testOldPcThatDidNotTakeTheNameGetsNoAcceptance() {
        pc.remote.acknowledgesNames = false
        pairing.whoJoins = { [self] _ in pairing.joins(Joiner(name: "Mira", fresh: true)) }
        XCTAssertThrowsError(try pair(key: company.pub, expecting: "new Mira")) { error in
            XCTAssertEqual((error as? AutarkError)?.message, RemotePair.takesNoName)
        }
        XCTAssertTrue(pc.remote.wasCancelled)
        XCTAssertEqual(pc.remote.waits, 0)
    }

    func testKnownNameOnAnOfferAlsoNeedsAPcThatTakesTheName() {
        pc.remote.acknowledgesNames = false
        pairing.whoJoins = { [self] _ in XCTFail("The offer already knows the name"); pairing.cancel() }
        XCTAssertThrowsError(try pair(key: company.pub, person: "Ana", expecting: "Ana")) { error in
            XCTAssertEqual((error as? AutarkError)?.message, RemotePair.takesNoName)
        }
        XCTAssertTrue(pc.remote.wasCancelled)
        XCTAssertEqual(pc.remote.waits, 0)
    }

    func testCallerWithoutAQuestionCanStillSendItsKnownName() throws {
        let result = try pair(key: company.pub, person: "Ana", expecting: "Ana")
        XCTAssertEqual(result.by, pc.fingerprint)
        XCTAssertEqual(relay.finds.filter { $0["fp"] == nil }.count, 1)
        XCTAssertEqual(Set(relay.finds.dropFirst().compactMap { Json.str($0, "fp") }), [pc.fingerprint])
    }
}
