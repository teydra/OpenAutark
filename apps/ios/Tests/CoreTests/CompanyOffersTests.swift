// Owns: the companies offered to this phone (CompanyOffers) over a real channel to TestSupport's PC: the question and the list, one tap
// with a fresh key, every answer to it, an answer that comes late or for another key or company; the companies deleted here and coming
// back to one (DeletedCompanies); and a phone that holds two companies of one PC (Companies.add).
import XCTest
@testable import AutarkCore

final class CompanyOffersTests: XCTestCase {
    private let phoneSeed = Bytes(repeating: 0x11, count: 32) // the rig's
    private let other = FakeCompany(name: "Orchard")

    private func pub(_ seed: Bytes) -> String { Crypto.b64url(Crypto.ed25519Public(seed: seed)) }

    /// A phone on an open link whose PC keeps the {t} frames it hears.
    private struct Rig {
        let link: LinkRig
        let offers: CompanyOffers
        let heard: Locked<[JSONObject]>
        let lists: Locked<Int>
        let added: Locked<[(key: String, added: CompanyOffers.Added)]>
        func said(_ type: String) -> [JSONObject] { heard.value.filter { $0["t"] as? String == type } }
        func says(_ frame: JSONObject) { link.pc.send(frame) }
    }

    private func rig(waitMs: Int = 10_000) throws -> Rig {
        let link = try makeLinkRig(), heard = Locked([JSONObject]()), lists = Locked(0), added = Locked([(key: String, added: CompanyOffers.Added)]())
        let calls = link.pc.onMessage
        link.pc.onMessage = { message in heard.with { $0.append(message) }; calls?(message) }
        let home = FakeCompany()
        let paired = Paired(relay: "wss://relay.test/autark", seed: Crypto.b64url(phoneSeed), deviceId: "dev_x", pcs: Paired.pcsOf([pcRow] as [Any]), company: home.membership(phoneSeed: phoneSeed))
        let offers = CompanyOffers(link: link.link, paired: paired, name: "My iPhone", mark: "mark-1", waitMs: waitMs, onList: { lists.with { $0 += 1 } },
                                   onAdded: { key, what in added.with { $0.append((key, what)) } })
        return Rig(link: link, offers: offers, heard: heard, lists: lists, added: added)
    }

    private var pcRow: JSONObject { FakeRelay.Pc(seed: Bytes(repeating: 0x22, count: 32), company: other).attachRow }

    private func offer(_ company: FakeCompany, _ more: JSONObject = [:]) -> JSONObject { more.merging(["key": company.pub, "name": company.name]) { $1 } }

    /// The grant of `company` for the key `pub`.
    private func grant(_ company: FakeCompany, pub: String) -> JSONObject {
        let pc = FakeRelay.Pc(seed: Bytes(repeating: 0x22, count: 32), company: company)
        return company.grant(phonePub: pub, phoneId: "dev_new", device: 9, user: 2, by: pc.pubText,
                             devices: [["n": 1, "user": 1, "kind": "pc", "name": "Studio PC", "key": pc.pubText, "ref": "dev_pc"] as JSONObject])
    }

    private func freshKey(_ add: JSONObject?) -> String { (add?["device"] as? JSONObject).flatMap { Json.str($0, "pub") } ?? "" }

    func testTheListIsAskedForOnceAndAddsNothingByItself() throws {
        let r = try rig()
        r.offers.ask()
        r.offers.ask()
        eventually(5, "asked") { !r.said("companies").isEmpty }
        r.says(["t": "companies", "companies": [grant(other, pub: "x")] as [Any], "offers": [offer(other, ["on": "Laptop", "off": true, "icon": "data:image/png;base64,AA", "code": other.companyId]), ["name": "no key"] as JSONObject] as [Any]])
        eventually(5, "listed") { r.lists.value == 1 }
        XCTAssertEqual(r.said("companies").count, 1, "one question at a time")
        XCTAssertNil(r.said("companies").first?["have"], "nothing comes by itself any more")
        XCTAssertEqual((r.said("companies").first?["offers"] as? JSONObject).flatMap { Json.str($0, "mark") }, "mark-1")
        XCTAssertEqual(r.offers.list.map { Json.write($0.json) }, [Json.write(["key": other.pub, "name": "Orchard", "on": "Laptop", "off": true, "icon": "data:image/png;base64,AA"] as JSONObject)], "never the code")
        XCTAssertEqual(r.said("add").count, 0)
        XCTAssertEqual(r.added.value.count, 0)
    }

    func testAnOlderPcOffersNothing() throws {
        let r = try rig()
        r.offers.ask()
        r.says(["t": "companies", "companies": [grant(other, pub: "x")] as [Any]])
        eventually(5, "heard") { r.lists.value == 1 }
        XCTAssertEqual(r.offers.list, [])
        XCTAssertEqual(r.added.value.count, 0)
    }

    func testATapAddsOnceWithAFreshKeySignedByThisLink() throws {
        let r = try rig()
        XCTAssertTrue(r.offers.add(other.pub))
        XCTAssertFalse(r.offers.add(other.pub), "a second tap while the first waits")
        eventually(5, "asked") { !r.said("add").isEmpty }
        let add = r.said("add")[0], fresh = freshKey(add)
        XCTAssertNotEqual(fresh, pub(phoneSeed))
        XCTAssertEqual(Json.str(add, "company"), other.pub)
        XCTAssertEqual(Json.str(add, "mark"), "mark-1")
        XCTAssertTrue(Crypto.verify(publicKey: Crypto.ed25519Public(seed: phoneSeed), message: Crypto.utf8("wf-add-v1|\(other.pub)|\(fresh)"), signature: Crypto.fromB64url(Json.str(add, "sig")!)))
        for _ in 0..<2 { r.says(["t": "added", "company": other.pub, "grant": grant(other, pub: fresh)]) }
        eventually(5, "added") { !r.added.value.isEmpty }
        Thread.sleep(forTimeInterval: 0.3)
        XCTAssertEqual(r.added.value.count, 1)
        XCTAssertEqual(r.said("add").count, 1)
        guard case .joined(let paired)? = r.added.value.first?.added else { return XCTFail("not joined") }
        XCTAssertEqual(paired.company?.companyPub, other.pub)
        XCTAssertEqual(Leaving.key(paired), fresh)
        XCTAssertEqual(paired.deviceId, "dev_new")
        XCTAssertEqual(paired.relay, "wss://relay.test/autark")
        XCTAssertEqual(paired.pcs.count, 1)
    }

    private func answer(_ what: (_ fresh: String) -> JSONObject) throws -> CompanyOffers.Added? {
        let r = try rig()
        r.offers.add(other.pub)
        eventually(5, "asked") { !r.said("add").isEmpty }
        r.says(what(freshKey(r.said("add").first)).merging(["t": "added", "company": other.pub]) { $1 })
        eventually(5, "answered") { !r.added.value.isEmpty }
        return r.added.value.first?.added
    }

    func testAGrantForAnotherCompanyOrAnotherKeyIsRefused() throws {
        XCTAssertEqual(try answer { ["grant": self.grant(FakeCompany(), pub: $0)] }, .error(CompanyOffers.notAdded), "another company")
        XCTAssertEqual(try answer { _ in ["grant": self.grant(self.other, pub: self.pub(self.phoneSeed))] }, .error(CompanyOffers.notAdded), "not the fresh key")
    }

    func testTheOtherAnswers() throws {
        XCTAssertEqual(try answer { _ in ["ask": true, "code": self.other.companyId] }, .ask(code: other.companyId))
        XCTAssertEqual(try answer { _ in ["off": true, "on": "Laptop"] }, .off(on: "Laptop"))
        XCTAssertEqual(try answer { _ in ["error": "Not here."] }, .error("Not here."))
    }

    func testALateCompanyIsAddedAndASecondTapSaysTheSameKey() throws {
        let r = try rig(waitMs: 300)
        r.offers.add(other.pub)
        eventually(5, "the person is told") { r.added.value.map { $0.added } == [.error(CompanyOffers.notAdded)] }
        XCTAssertTrue(r.offers.add(other.pub), "the person may tap again")
        eventually(5, "asked twice") { r.said("add").count == 2 }
        XCTAssertEqual(freshKey(r.said("add")[0]), freshKey(r.said("add")[1]), "one key, so one entry there")
        eventually(5, "told again") { r.added.value.count == 2 }
        r.says(["t": "added", "company": other.pub, "grant": grant(other, pub: freshKey(r.said("add")[0]))])
        eventually(5, "added late") { r.added.value.count == 3 }
        guard case .joined? = r.added.value.last?.added else { return XCTFail("a late company is thrown away") }

        r.offers.add(other.pub)
        eventually(5, "the next tap ends too") { r.added.value.count == 4 }
        r.says(["t": "added", "company": other.pub, "error": "Too late."])
        Thread.sleep(forTimeInterval: 0.3)
        XCTAssertEqual(r.added.value.count, 4, "the person heard an error already")
    }

    func testALinkThatEndsTellsThePersonAtOnceAndTheKeyIsSaidAgain() throws {
        let r = try rig(waitMs: 60_000)
        r.offers.add(other.pub)
        eventually(5, "asked") { !r.said("add").isEmpty }
        r.link.link.linked(r.link.channel, pc: "another", otherPc: true)
        eventually(5, "told without the wait") { r.added.value.map { $0.added } == [.error(CompanyOffers.notAdded)] }
        r.offers.add(other.pub)
        eventually(5, "asked again") { r.said("add").count == 2 }
        XCTAssertEqual(freshKey(r.said("add")[0]), freshKey(r.said("add")[1]), "the company gives the same key its place again")
    }

    // MARK: deleted from this phone

    private func deleted(_ store: StringStore, at: Int64) -> (DeletedCompanies, Paired) {
        let paired = Paired(relay: "wss://old.test/autark", seed: Crypto.b64url(phoneSeed), deviceId: "dev_x", pcs: Paired.pcsOf([pcRow] as [Any]), company: other.membership(phoneSeed: phoneSeed))
        let companies = DeletedCompanies(store: store)
        companies.keep(paired, name: "Orchard", icon: "data:image/png;base64,AA", person: "Ana Berg", gone: Leaving.gone(paired, at: at)!)
        return (companies, paired)
    }

    func testADeletedCompanyIsOfferedAgainUntilItIsBackOrAYearWentBy() {
        let store = MemoryStore(), now = Clock.nowMs()
        let (companies, _) = deleted(store, at: now)
        let rows = DeletedCompanies(store: store).rows(now: now)
        XCTAssertEqual(rows.map { $0.code }, [other.companyId])
        XCTAssertEqual(rows.map { $0.relay }, ["wss://old.test/autark"])
        XCTAssertEqual(Offer.list([], deleted: rows, held: []).map { Json.write($0.json) },
                       [Json.write(["key": other.pub, "name": "Orchard", "icon": "data:image/png;base64,AA", "again": true] as JSONObject)])
        let live = Offer(offer(other, ["on": "Laptop"]))!
        XCTAssertEqual(Offer.list([live], deleted: rows, held: []), [live], "a device that offers it wins")
        XCTAssertEqual(Offer.list([live], deleted: rows, held: [other.pub]), [], "never one this phone holds")
        XCTAssertEqual(companies.rows(now: now + Leaving.keepMs + 1).count, 0)
        XCTAssertNil(store.get("deleted"))
        _ = deleted(store, at: now)
        companies.forget(other.pub)
        XCTAssertNil(store.get("deleted"), "back on this phone")
    }

    func testComingBackCarriesTheGoodbyeAndTheOldKeysWord() throws {
        let relay = FakeRelay(), pc = FakeRelay.Pc(seed: Bytes(repeating: 0x07, count: 32), company: other), codes = Locked(0), done = Future<Paired>()
        relay.addPc(pc)
        let row = deleted(MemoryStore(), at: Clock.nowMs() - 1_000).0.rows()[0], key = other.pub
        spawn("pair-test") {
            do { done.complete(try PhonePairing.pair(relay: row.relay, code: row.code, company: key, name: "iPhone", pairing: Pairing(), connector: relay, back: row.back, person: row.person, codes: { _, _, _, _ in codes.with { $0 += 1 } })) } catch { done.fail(error) }
        }
        eventually(5, "code shown") { codes.value > 0 }
        eventually(5, "waits") { !pc.remote.abouts.isEmpty }
        pc.remote.decision.complete(true)
        let paired = try done.get(timeout: 10)
        XCTAssertTrue(pc.remote.comesBack, "the device knows before it asks its person")
        XCTAssertEqual(pc.remote.joins, "Ana Berg", "without a name nobody there could accept it")
        let back = try XCTUnwrap(pc.remote.about?["back"] as? JSONObject), gone = try XCTUnwrap(back["gone"] as? JSONObject)
        let old = Crypto.ed25519Public(seed: phoneSeed), at = Int64(try XCTUnwrap(gone["at"] as? Double))
        XCTAssertTrue(Crypto.verify(publicKey: old, message: Crypto.utf8("wf-gone-v1|dev_x|\(pub(phoneSeed))|\(at)"), signature: Crypto.fromB64url(Json.str(gone, "sig")!)))
        XCTAssertTrue(Crypto.verify(publicKey: old, message: Crypto.utf8("wf-back-v1|dev_x|\(pub(phoneSeed))|\(at)|\(Leaving.key(paired))"), signature: Crypto.fromB64url(Json.str(back, "sig")!)))
    }

    // MARK: two companies of one PC

    func testACompanyOfTheSamePcIsOneMoreAndTheOneInFrontStays() {
        let companies = Companies(store: MemoryStore()), home = FakeCompany(), pcs = Paired.pcsOf([pcRow] as [Any])
        func paired(_ company: FakeCompany?, _ seed: UInt8, by: String? = nil) -> Paired {
            let seed = Bytes(repeating: seed, count: 32)
            return Paired(relay: "wss://relay.test/autark", seed: Crypto.b64url(seed), deviceId: "dev_x", pcs: pcs, company: company?.membership(phoneSeed: seed), by: by)
        }
        let first = companies.add(paired(home, 1), show: false)
        XCTAssertEqual(companies.currentId, first, "the only one is in front")
        let second = companies.add(paired(other, 2), show: false)
        XCTAssertEqual(companies.ids, [first, second])
        XCTAssertEqual(companies.currentId, first, "nothing jumps")
        XCTAssertEqual(companies.id(company: other.pub), second)
        XCTAssertEqual(companies.add(paired(other, 3)), second, "the same company again")
        XCTAssertEqual(companies.currentId, second)

        let old = Companies(store: MemoryStore()), before = old.add(paired(nil, 4)) // paired before companies had a key
        XCTAssertEqual(old.add(paired(home, 5, by: pcs[0].fingerprint)), before, "known by the PC that answered")
    }
}
