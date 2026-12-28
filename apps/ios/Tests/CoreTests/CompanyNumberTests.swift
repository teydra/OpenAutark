import XCTest
@testable import AutarkCore

final class CompanyNumberTests: XCTestCase {
    private let company = FakeCompany(seed: Bytes(repeating: 31, count: 32), shifted: true)
    private let phone = Bytes(repeating: 12, count: 32)
    private let pcSeed = Bytes(repeating: 17, count: 32)
    private let url = "wss://relay.test/autark"

    func testTypedAndScannedVectors() throws {
        let pub = "11qYAYKxCrfVS_7TyWQHOg7hcvPapiMlrwIaaPcHURo"
        XCTAssertEqual(Crypto.companyId(pub, shifted: true), "566803161")
        XCTAssertFalse(Crypto.codeOk("566803161"))
        XCTAssertEqual(try ConnectionAddress.code("566 803 161"), PairCode(digits: "566803161"))
        XCTAssertThrowsError(try ConnectionAddress.code("566803164"), "My ID (+5) is not a Company ID")
        let qr = ConnectionAddress.pairLink + pub + "#566803161"
        XCTAssertEqual(try ConnectionAddress.scanned(qr), PairCode(digits: "566803161", company: pub))
        XCTAssertEqual(try ConnectionAddress.fromLink(qr)?.opened, true)
        XCTAssertThrowsError(try ConnectionAddress.scanned(ConnectionAddress.pairLink + company.pub + "#566803161"))
    }

    func testLookupSendsNumberAndOptionalFingerprintAndChecksPinsAndKindLocally() throws {
        let server = FakeRelay()
        server.companyNumbers = true
        let pc = FakeRelay.Pc(seed: pcSeed, company: company)
        server.addPc(pc)
        let link = RelayLink(seed: phone, pins: [], connector: server, events: nil)
        try link.connect(url: url)
        defer { link.close() }
        let number = company.companyId
        let match = try XCTUnwrap(link.find(code: number, company: company.pub, device: pc.fingerprint).first)
        XCTAssertEqual(match.cert?.company, company.pub)
        XCTAssertTrue(try link.find(code: number, company: pc.pubText).isEmpty)
        XCTAssertTrue(try link.find(code: number, device: link.fingerprint).isEmpty)
        for key in ["as", "chain", "root"] {
            var entry: JSONObject = ["cert": pc.remote.cert]
            entry[key] = 1
            XCTAssertNil(Proofs.proves(entry, pub: pc.pubText, code: number))
        }
        server.omitKind = true
        XCTAssertThrowsError(try link.find(code: number))
        XCTAssertEqual(server.finds.compactMap { Json.str($0, "fp") }, [pc.fingerprint, link.fingerprint])
        for frame in server.finds {
            XCTAssertEqual(Set(frame.keys).subtracting(["fp"]), ["t", "ref", "kind", "id"])
            XCTAssertEqual(Json.str(frame, "kind"), "company")
            XCTAssertEqual(Json.str(frame, "id"), number)
        }
    }

    func testLongGrantAndReconnectShareTheFindLimit() throws {
        let server = FakeRelay(), pairing = Pairing(), now = Locked<Int64>(0)
        let times = Locked<[Int64]>([])
        pairing.discoveryClock = { now.value }
        pairing.discoverySleep = { ms in now.with { $0 += ms } }
        server.companyNumbers = true
        server.onFind = { times.with { $0.append(now.value) } }
        server.failIntroduction = 8 // after the initial burst, during collection
        let pc = FakeRelay.Pc(seed: pcSeed, company: company)
        pc.remote.otherDevices = [["kind": "phone", "name": String(repeating: "a", count: 296_600)]]
        pc.remote.partSize = 11_000
        pc.remote.decision.complete(true)
        server.addPc(pc)
        let paired = try PhonePairing.pair(relay: url, code: company.companyId, company: company.pub, name: "Test",
                                           pairing: pairing, connector: server, codes: { _, _, _, _ in })
        XCTAssertEqual(paired.by, pc.fingerprint)
        XCTAssertEqual(server.helloCount, 2)
        let sent = times.value
        XCTAssertEqual(sent.count, 3 + 37 + 1) // remote1/2/3, parts, retry
        XCTAssertEqual(server.openAttempts(to: pc.fingerprint), sent.count)
        XCTAssertNil(server.finds.first?["fp"])
        for frame in server.finds.dropFirst() {
            XCTAssertEqual(Set(frame.keys), ["t", "ref", "kind", "id", "fp"])
            XCTAssertEqual(Json.str(frame, "fp"), pc.fingerprint)
        }
        for i in sent.indices {
            if i >= 9 { XCTAssertGreaterThan(sent[i] - sent[i - 9], 60_000) } // tenth slot reserved for cancel
            if i > 0 { XCTAssertLessThan(sent[i] - sent[i - 1], 30_000) }
        }
        XCTAssertLessThan(now.value, 600_000)
    }

    func testBackInterruptsPacingAndUsesLastSlotEvenAfterLostReplies() throws {
        let pairing = Pairing(), now = Locked<Int64>(0)
        pairing.discoveryClock = { now.value }
        pairing.discoverySleep = { ms in now.with { $0 += ms } }
        for _ in 0..<9 {
            XCTAssertThrowsError(try pairing.discovery(cancelling: false) { throw AutarkError("lost") })
        }
        XCTAssertEqual(now.value, 40_200)
        pairing.discoverySleep = { [weak pairing] ms in
            XCTAssertLessThanOrEqual(ms, 50)
            pairing?.cancel()
        }
        XCTAssertThrowsError(try pairing.discovery(cancelling: false) { XCTFail("sent after cancellation"); return [:] })
        _ = try pairing.discovery(cancelling: true) { [:] }
        XCTAssertThrowsError(try pairing.discovery(cancelling: true) { XCTFail("exceeded quota"); return [:] })
    }

    func testSealedGrantMustKeepTheNumberEvenForTheSameKey() throws {
        for downgrade in [true, false] {
            let other = FakePcRemote(seed: pcSeed, company: company)
            if downgrade { other.grantCompany = FakeCompany(seed: company.seed) }
            let found = RelayLink.Found(fingerprint: Crypto.fingerprint(other.publicKey), publicKey: other.publicKey,
                                        box: "", cert: Proofs.cert(other.cert, key: other.pubText))
            let pair = RemotePair(transport: { body, _ in other.handle(body) }, seed: phone,
                                  deviceId: "dev_phone00000000000001", name: "Test", digitsAlone: false)
            let asked = try pair.ask(code: company.companyId, found: found)
            XCTAssertEqual(asked.code, other.code)
            other.decision.complete(true)
            if downgrade {
                XCTAssertThrowsError(try pair.awaitAccept(asked, cancelled: { false }))
            } else {
                let member = try pair.awaitAccept(asked, cancelled: { false }).company
                XCTAssertEqual(member.companyId, company.companyId)
                let stored = try Json.object(Json.write(member.json))
                XCTAssertEqual(Membership.read(stored, privateKey: nil)?.companyId, company.companyId)
                var damaged = stored
                damaged["shifted"] = nil
                XCTAssertNil(Membership.read(damaged, privateKey: nil))
            }
        }
    }

    func testDeletedCompanyKeepsItsReservedNumberForRejoining() throws {
        let member = try XCTUnwrap(company.membership(phoneSeed: phone))
        let paired = Paired(relay: url, seed: Crypto.b64url(phone), deviceId: "dev_phone", pcs: [], company: member)
        let store = MemoryStore()
        let at = Clock.nowMs()
        DeletedCompanies(store: store).keep(paired, name: "Test", icon: nil, person: nil,
                                            gone: try XCTUnwrap(Leaving.gone(paired, at: at)))
        let row = try XCTUnwrap(DeletedCompanies(store: store).rows(now: at).first)
        XCTAssertEqual(row.code, company.companyId)
        XCTAssertEqual(Offer(again: row).json["shifted"] as? Bool, true)
    }

    func testReconnectRequiresConfirmationAndStaysHidden() throws {
        let server = FakeRelay()
        server.companyNumbers = true
        let member = try XCTUnwrap(company.membership(phoneSeed: phone))
        for allowed in [true, false] {
            server.confirmsNumber = allowed
            let link = RelayLink(seed: phone, pins: [], company: member, connector: server, events: nil)
            defer { link.close() }
            if allowed { try link.connect(url: url) } else { XCTAssertThrowsError(try link.connect(url: url)) }
            XCTAssertEqual(link.isUp, allowed)
        }
        XCTAssertEqual(server.controls.value.compactMap { Json.str($0, "t") }, ["hello", "company", "hello", "company"])
        for hello in server.hellos {
            XCTAssertEqual(Json.num(hello, "v", 0), 2)
            XCTAssertEqual(hello["findable"] as? Bool, false)
        }
    }

    func testNoLegacySearchOrRegistrationOnDowngrade() throws {
        let member = try XCTUnwrap(company.membership(phoneSeed: phone))
        for missing in ["companyNumbers", "directOnly", "v2"] {
            let server = FakeRelay()
            server.companyNumbers = missing != "companyNumbers"
            server.directOnly = missing != "directOnly"
            server.max = missing == "v2" ? 1 : 2
            let lookup = RelayLink(seed: phone, pins: [], connector: server, events: nil)
            if missing == "directOnly" {
                XCTAssertThrowsError(try lookup.connect(url: url)) { XCTAssertEqual($0 as? AutarkError, RelayLink.updateServer) }
            } else {
                try lookup.connect(url: url)
                XCTAssertThrowsError(try lookup.find(code: company.companyId))
            }
            XCTAssertTrue(server.finds.isEmpty)
            lookup.close()
            let link = RelayLink(seed: phone, pins: [], company: member, connector: server, events: nil)
            XCTAssertThrowsError(try link.connect(url: url))
            XCTAssertFalse(link.isUp)
        }
    }
}
