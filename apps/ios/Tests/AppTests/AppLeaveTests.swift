// Owns: leaving a company in the app on a simulator, with the meeting server and the PC as in-process stand-ins (TestSupport): the page's
// 'leave' with a PC there and without one, for the company in front and for another, a deletion the app did not live to end, and a PC's
// word, also for a company behind the one in front, what the other company's page keeps, this phone alone, and the companies added with one
// tap (AppOffers), a deleted one also beside a company with the same nine digits. The rules under it (whose word counts, the kept wish, the look) are LeavingTests' and LeaveLookTests', those of an offer
// CompanyOffersTests'; the real page and a real PC are the simulator run's.
import SwiftUI
import WebKit
import XCTest
@testable import Autark
@testable import AutarkCore

@MainActor
final class AppLeaveTests: XCTestCase {
    private let relay = FakeRelay()
    private var models = [AppModel]()

    override func tearDown() async throws {
        for model in models { model.closeConnection(); model.teller.front(false); model.bridge.unload() }
        models = []
    }

    private func waitFor(_ what: String, seconds: Double = 30, file: StaticString = #filePath, line: UInt = #line, _ condition: () -> Bool) async {
        let end = Date().addingTimeInterval(seconds)
        while Date() < end {
            if condition() { return }
            try? await Task.sleep(nanoseconds: 50_000_000)
        }
        XCTFail("timed out waiting for \(what)", file: file, line: line)
    }

    private func ownUi() throws -> PhoneUi {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent("autark-test-ui-" + UUID().uuidString, isDirectory: true)
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
        try "<!doctype html><html><head><title>Autark</title></head><body>Autark</body></html>"
            .write(to: root.appendingPathComponent("index.html"), atomically: true, encoding: .utf8)
        return PhoneUi(shipped: BundleUi(root: root), dir: root.appendingPathComponent("fetched"), keys: [])
    }

    private func pc(_ company: FakeCompany, _ byte: UInt8, takes: Bool = true) -> FakeRelay.Pc {
        let pc = FakeRelay.Pc(seed: Bytes(repeating: byte, count: 32), company: company)
        pc.onPeer = { _, frames in
            frames.answers["phone.forget"] = { _ in ["ok": true] as JSONObject }
            if takes { frames.answers["phone.leave"] = { _ in ["ok": true] as JSONObject } }
        }
        return pc
    }

    /// This phone in the company of `pc`, as its pairing left it.
    private func paired(_ company: FakeCompany, _ pc: FakeRelay.Pc, seed: UInt8) -> Paired {
        let own = Bytes(repeating: seed, count: 32)
        return Paired(relay: "wss://relay.test/autark", seed: Crypto.b64url(own), deviceId: "dev_phone",
                      pcs: Paired.pcsOf([pc.attachRow] as [Any]), company: company.membership(phoneSeed: own))
    }

    private func model(_ store: MemoryStore) throws -> AppModel {
        let model = AppModel(store: store, connector: relay, ui: try ownUi())
        models.append(model)
        return model
    }

    private func say(_ model: AppModel, _ message: JSONObject) { model.bridge.onMessage?(message["t"] as? String ?? "", message) }
    private func calls(_ method: String) -> [JSONObject] { relay.frameSides.flatMap { $0.calls(method) } }

    func testAllDevicesWithThePcThereTellsItOnceAndTheCompanyGoes() async throws {
        let company = FakeCompany(), store = MemoryStore(), studio = pc(company, 0x22)
        relay.addPc(studio); relay.attachPcs = [studio.attachRow]
        let id = Companies(store: store).add(paired(company, studio, seed: 0x31))
        let model = try model(store)
        model.start(arguments: [])
        await waitFor("the link") { model.useLink?.isLinked == true }
        say(model, ["t": "leave", "id": id, "all": true])
        say(model, ["t": "leave", "id": id, "all": true]) // a second tap changes nothing
        await waitFor("the start screen") { model.screen == .start }
        XCTAssertEqual(calls("phone.leave").count, 1)
        XCTAssertNil(calls("phone.leave").first?["at"], "now is the time of the wish: no time is sent")
        XCTAssertTrue(calls("phone.forget").isEmpty, "the leave takes this phone along")
        XCTAssertTrue(model.quickNote?.hasPrefix("You left ") == true, model.quickNote ?? "no line")
        XCTAssertTrue(Companies(store: store).ids.isEmpty)
        XCTAssertTrue(model.leaving.wishes.isEmpty, "nothing is left to tell")
    }

    func testAllDevicesWithoutAPcTheCompanyGoesAtOnceAndThePcHearsItWhenItIsBack() async throws {
        let company = FakeCompany(), store = MemoryStore(), studio = pc(company, 0x22)
        relay.attachPcs = [studio.attachRow]
        let id = Companies(store: store).add(paired(company, studio, seed: 0x31))
        let model = try model(store)
        model.start(arguments: [])
        let before = Clock.nowMs()
        say(model, ["t": "leave", "id": id, "all": true])
        await waitFor("the start screen") { model.screen == .start }
        XCTAssertTrue(Companies(store: store).ids.isEmpty)
        XCTAssertTrue(model.quickNote?.contains("Your other devices follow") == true, model.quickNote ?? "no line")
        let at = try XCTUnwrap(model.leaving.wishes.first?.at)
        XCTAssertTrue(at >= before && at <= Clock.nowMs())

        relay.pcCameOnline(studio) // the phone may be waiting at the meeting server already
        await waitFor("the PC told") { model.leaving.wishes.isEmpty }
        XCTAssertEqual(calls("phone.leave").map { Int64(Json.num($0, "at", 0)) }, [at], "once, with the time of the wish")
        XCTAssertEqual(model.screen, .start, "telling it opens nothing")
    }

    func testACompanyThatIsNotInFrontCanBeLeftAndTheOtherStays() async throws {
        let one = FakeCompany(), two = FakeCompany(), store = MemoryStore()
        let first = pc(one, 0x22), second = pc(two, 0x24)
        relay.addPc(first); relay.addPc(second)
        relay.attachPcs = [] // each phone knows its PC from its pairing
        let companies = Companies(store: store)
        let left = companies.add(paired(one, first, seed: 0x31))
        let stays = companies.add(paired(two, second, seed: 0x33))
        let model = try model(store)
        model.start(arguments: [])
        XCTAssertEqual(model.companies.currentId, stays)
        say(model, ["t": "leave", "id": left, "all": true])
        await waitFor("the company gone") { Companies(store: store).ids == [stays] }
        await waitFor("the other company in front") { model.companies.currentId == stays && model.screen == .page }
        XCTAssertEqual(calls("phone.leave").count, 1)
        XCTAssertNil(model.leavingId)
        await waitFor("the other company's link") { model.useLink?.isLinked == true }
    }

    func testADeletionTheAppDidNotLiveToEndIsFinishedAtTheNextStart() async throws {
        let company = FakeCompany(), store = MemoryStore(), studio = pc(company, 0x22), phone = paired(company, studio, seed: 0x31)
        _ = Companies(store: store).add(phone)
        let at = Clock.nowMs() // a wish older than a year is dropped (Leaving.keepMs)
        Leaving(store: store).keep(phone, at: at, port: Companies.firstPort)
        relay.addPc(studio); relay.attachPcs = [studio.attachRow]
        let model = try model(store)
        model.start(arguments: [])
        XCTAssertEqual(model.screen, .start, "the company does not open once more")
        XCTAssertTrue(Companies(store: store).ids.isEmpty)
        await waitFor("the PC told") { model.leaving.wishes.isEmpty }
        XCTAssertEqual(calls("phone.leave").map { Int64(Json.num($0, "at", 0)) }, [at])
    }

    func testAPcThatSaysThePersonLeftTakesTheCompanyOffThisPhone() async throws {
        let company = FakeCompany(), store = MemoryStore(), studio = pc(company, 0x22)
        let answer = studio.onPeer
        studio.onPeer = { peer, frames in
            answer?(peer, frames)
            spawn("says-left") { if (try? peer.authenticated.get(timeout: 10)) == true { peer.send(["t": "left"]) } }
        }
        relay.addPc(studio); relay.attachPcs = [studio.attachRow]
        _ = Companies(store: store).add(paired(company, studio, seed: 0x31))
        let model = try model(store)
        model.start(arguments: [])
        await waitFor("the start screen") { model.screen == .start }
        XCTAssertTrue(model.quickNote?.contains("on another device") == true, model.quickNote ?? "no line")
        XCTAssertTrue(Companies(store: store).ids.isEmpty)
        XCTAssertTrue(model.leaving.wishes.isEmpty)
        XCTAssertTrue(calls("phone.leave").isEmpty && calls("phone.forget").isEmpty, "the PC knows it already")
    }

    /// Runs `script` in the company's own page once that stands on its origin; the page is the one the app shows.
    private func inPage(_ model: AppModel, _ script: String) async throws -> String? {
        let origin = "http://127.0.0.1:\(model.companies.port)"
        await waitFor("the page on \(origin)") { model.bridge.webView.url?.absoluteString.hasPrefix(origin) == true && !model.bridge.webView.isLoading }
        return try await model.bridge.webView.callAsyncJavaScript(script, arguments: [:], in: nil, contentWorld: .page) as? String
    }

    private static let writes = """
    localStorage.setItem('draft', 'mine');
    await new Promise((resolve, reject) => { const r = indexedDB.open('kv'); r.onupgradeneeded = () => r.result.createObjectStore('s'); r.onerror = reject; r.onsuccess = () => { r.result.close(); resolve(); }; });
    return 'ok';
    """
    private static let reads = "return (localStorage.getItem('draft') ?? '-') + ' ' + (await indexedDB.databases()).map((entry) => entry.name).join(',');"

    func testACompanyBehindTheOneInFrontHearsItTooAndTheOtherKeepsItsPagesData() async throws {
        let one = FakeCompany(), two = FakeCompany(), store = MemoryStore()
        let first = pc(one, 0x22), second = pc(two, 0x24)
        relay.addPc(first); relay.addPc(second)
        relay.attachPcs = []
        let companies = Companies(store: store)
        let goes = companies.add(paired(one, first, seed: 0x31)), stays = companies.add(paired(two, second, seed: 0x33))
        let port = companies.port(of: goes)
        let model = try model(store)
        model.start(arguments: [])
        model.switchCompany(goes)
        let wrote = try await inPage(model, Self.writes)
        XCTAssertEqual(wrote, "ok")
        model.switchCompany(stays)
        _ = try await inPage(model, Self.writes)

        let answer = first.onPeer
        first.onPeer = { peer, frames in
            answer?(peer, frames)
            spawn("says-left") { if (try? peer.authenticated.get(timeout: 10)) == true { peer.send(["t": "left"]) } }
        }
        model.scenePhaseChanged(.active)
        await waitFor("the company behind gone") { Companies(store: store).ids == [stays] }
        XCTAssertEqual(model.screen, .page)
        XCTAssertEqual(model.companies.currentId, stays)
        XCTAssertTrue(model.quickNote?.contains("on another device") == true, model.quickNote ?? "no line")
        await waitFor("its page's data cleared") { model.leaving.unfinished.isEmpty }
        let kept = try await inPage(model, Self.reads)
        XCTAssertEqual(kept, "mine kv", "the other company's drafts and unsent messages stay")

        // the origin of the one that went, read by a document of its own
        let web = WKWebView(frame: .zero, configuration: { let c = WKWebViewConfiguration(); c.websiteDataStore = model.bridge.webView.configuration.websiteDataStore; return c }())
        web.loadHTMLString("<!doctype html><title></title>", baseURL: URL(string: "http://127.0.0.1:\(port)/"))
        await waitFor("the empty document") { !web.isLoading }
        let left = try await web.callAsyncJavaScript(Self.reads, arguments: [:], in: nil, contentWorld: .page) as? String
        XCTAssertEqual(left, "- ", "nothing of the company that went is left")
    }

    /// WebKit carries out a deletion long after it was asked: what a company joined meanwhile has by then must not go with the old one's data.
    func testACompanyJoinedRightAfterTheLastOneWentKeepsItsPageItsDataAndItsEntrance() async throws {
        let one = FakeCompany(), two = FakeCompany(), store = MemoryStore()
        let first = pc(one, 0x22), second = pc(two, 0x24)
        relay.addPc(first); relay.addPc(second)
        relay.attachPcs = []
        let goes = Companies(store: store).add(paired(one, first, seed: 0x31))
        let model = try model(store)
        model.start(arguments: [])
        _ = try await inPage(model, Self.writes)
        await waitFor("the link") { model.useLink?.isLinked == true }
        say(model, ["t": "leave", "id": goes, "all": true])
        await waitFor("the start screen") { model.screen == .start }

        model.switchCompany(model.companies.add(paired(two, second, seed: 0x33)))
        _ = try await inPage(model, Self.writes)
        await waitFor("the last one's data cleared") { model.leaving.unfinished.isEmpty }
        let kept = try await inPage(model, Self.reads)
        XCTAssertEqual(kept, "mine kv")
        let shown = try await inPage(model, "return document.body.innerText;")
        XCTAssertEqual(shown, "Autark", "its entrance let the page in")
        let cookies = await model.bridge.webView.configuration.websiteDataStore.httpCookieStore.allCookies()
        XCTAssertTrue(cookies.contains { $0.name == Entrance.gateCookie }, "and does so at the next load")
    }

    func testThisPhoneOnlyGoesAtOnceAndItsPcTakesItOffTheList() async throws {
        let company = FakeCompany(), store = MemoryStore(), studio = pc(company, 0x22)
        relay.addPc(studio); relay.attachPcs = [studio.attachRow]
        let phone = paired(company, studio, seed: 0x31), id = Companies(store: store).add(phone)
        let model = try model(store)
        model.start(arguments: [])
        await waitFor("the link") { model.useLink?.isLinked == true }
        say(model, ["t": "leave", "id": id, "all": false])
        XCTAssertEqual(model.screen, .start, "it waits for no PC")
        XCTAssertTrue(Companies(store: store).ids.isEmpty)
        XCTAssertTrue(model.quickNote?.hasSuffix(" is gone from this phone.") == true, model.quickNote ?? "no line")
        await waitFor("the PC told") { model.leaving.wishes.isEmpty }
        XCTAssertEqual(calls("phone.forget").map { ($0["gone"] as? JSONObject).flatMap { Json.str($0, "key") } }, [Leaving.key(phone)])
        XCTAssertTrue(calls("phone.leave").isEmpty, "the person's other devices keep the company")
    }

    func testThisPhoneOnlyWithoutAPcIsToldWhenOneIsBack() async throws {
        let company = FakeCompany(), store = MemoryStore(), studio = pc(company, 0x22)
        relay.attachPcs = [studio.attachRow]
        let id = Companies(store: store).add(paired(company, studio, seed: 0x31))
        let model = try model(store)
        model.start(arguments: [])
        say(model, ["t": "leave", "id": id, "all": false])
        XCTAssertEqual(model.screen, .start)
        XCTAssertEqual(model.leaving.wishes.map { $0.alone }, [true])
        relay.pcCameOnline(studio)
        await waitFor("the PC told") { model.leaving.wishes.isEmpty }
        XCTAssertEqual(calls("phone.forget").count, 1)
        XCTAssertEqual(model.screen, .start, "telling it opens nothing")
    }

    // MARK: companies added with one tap (AppOffers)

    private func offers(_ model: AppModel) -> [JSONObject] {
        (model.bridge.lastOffers.flatMap { try? Json.object($0) }?["list"] as? [Any] ?? []).compactMap { $0 as? JSONObject }
    }

    /// `pc` offers `other` and answers a tap on it with `answer`; returns the taps it heard.
    private func offering(_ pc: FakeRelay.Pc, _ other: FakeCompany, answer: @escaping (_ fresh: String) -> JSONObject) -> Locked<[JSONObject]> {
        let taps = Locked([JSONObject]()), before = pc.onPeer
        pc.onPeer = { peer, frames in
            before?(peer, frames)
            let calls = peer.onMessage
            peer.onMessage = { [weak peer] message in
                calls?(message)
                switch message["t"] as? String {
                case "companies": peer?.send(["t": "companies", "companies": [Any](), "offers": [["key": other.pub, "name": other.name, "on": "Laptop"] as JSONObject] as [Any]])
                case "add":
                    taps.with { $0.append(message) }
                    let fresh = (message["device"] as? JSONObject).flatMap { Json.str($0, "pub") } ?? ""
                    peer?.send(answer(fresh).merging(["t": "added", "company": other.pub]) { $1 })
                default: break
                }
            }
        }
        return taps
    }

    func testAnOfferedCompanyIsAddedWithOneTapAndTheOneInFrontStays() async throws {
        let home = FakeCompany(), other = FakeCompany(name: "Orchard"), store = MemoryStore()
        let studio = pc(home, 0x22), laptop = pc(other, 0x24)
        let taps = offering(studio, other) { fresh in
            ["grant": other.grant(phonePub: fresh, phoneId: "dev_new", device: 9, user: 2, by: laptop.pubText, devices: [["n": 1, "user": 1, "kind": "pc", "name": "Laptop", "key": laptop.pubText, "ref": "dev_laptop"] as JSONObject])]
        }
        relay.addPc(studio); relay.addPc(laptop); relay.attachPcs = []
        let id = Companies(store: store).add(paired(home, studio, seed: 0x31))
        let model = try model(store)
        model.start(arguments: [])
        await waitFor("the offer") { self.offers(model).map { Json.str($0, "key") } == [other.pub] }
        XCTAssertEqual(model.companies.ids, [id], "nothing comes by itself")
        XCTAssertTrue(taps.value.isEmpty)
        say(model, ["t": "offerAdd", "key": other.pub])
        say(model, ["t": "offerAdd", "key": other.pub])
        await waitFor("the company added") { model.companies.ids.count == 2 }
        XCTAssertEqual(taps.value.count, 1)
        XCTAssertNil(model.adding)
        XCTAssertTrue(offers(model).isEmpty, "this phone holds it now")
        XCTAssertEqual(model.companies.currentId, id)
        XCTAssertEqual(model.screen, .page)
    }

    func testAnOfferSomeoneHasToTypeACodeForShowsItsSheetUntilTheRequestIsOver() async throws {
        let home = FakeCompany(), other = FakeCompany(name: "Orchard"), store = MemoryStore(), studio = pc(home, 0x22), laptop = pc(other, 0x24)
        _ = offering(studio, other) { _ in ["ask": true, "code": other.companyId] }
        laptop.remote.types = true
        relay.addPc(studio); relay.addPc(laptop); relay.attachPcs = []
        _ = Companies(store: store).add(paired(home, studio, seed: 0x31))
        let model = try model(store)
        model.start(arguments: [])
        await waitFor("the offer") { !self.offers(model).isEmpty }
        say(model, ["t": "offerAdd", "key": other.pub])
        await waitFor("the sheet") { model.offerCode.card != nil }
        XCTAssertEqual(model.offerCode.card?.line, "To add Orchard, type this code on \(laptop.remote.name).")
        XCTAssertEqual(model.offerCode.card?.code, laptop.remote.code, "the key is known: four digits")
        XCTAssertEqual(model.screen, .page)

        model.cancelOffer()
        XCTAssertNil(model.offerCode.card)
        XCTAssertNil(model.adding)
        await waitFor("the other device hears it") { laptop.remote.wasCancelled }

        say(model, ["t": "offerAdd", "key": other.pub])
        await waitFor("the sheet again") { model.offerCode.card?.code == laptop.remote.code }
        XCTAssertTrue(laptop.remote.typedThere(laptop.remote.code))
        await waitFor("the company added") { model.companies.ids.count == 2 }
        XCTAssertNil(model.offerCode.card)
        XCTAssertNil(model.adding)
    }

    func testAFailedTapLeavesTheNextOneFree() async throws {
        let home = FakeCompany(), other = FakeCompany(name: "Orchard"), store = MemoryStore(), studio = pc(home, 0x22)
        let taps = offering(studio, other) { _ in ["off": true, "on": "Laptop"] }
        relay.addPc(studio); relay.attachPcs = []
        _ = Companies(store: store).add(paired(home, studio, seed: 0x31))
        let model = try model(store)
        model.start(arguments: [])
        await waitFor("the offer") { !self.offers(model).isEmpty }
        for n in 1...2 {
            say(model, ["t": "offerAdd", "key": other.pub])
            await waitFor("the answer") { taps.value.count == n && model.adding == nil }
        }
        XCTAssertEqual(model.companies.count, 1)
    }

    func testTheOnlyCompanyDeletedHereComesBackFromTheStartScreen() async throws {
        let company = SameNumber.first(), store = MemoryStore(), studio = pc(company, 0x22), other = pc(SameNumber.second(), 0x24)
        relay.addPc(studio); relay.addPc(other); relay.attachPcs = [studio.attachRow]
        let phone = paired(company, studio, seed: 0x31), id = Companies(store: store).add(phone)
        let model = try model(store)
        model.start(arguments: [])
        say(model, ["t": "card", "name": company.name, "person": "Ana Berg"])
        say(model, ["t": "leave", "id": id, "all": false])
        let row = try XCTUnwrap(model.offeredAgain.first)
        XCTAssertEqual(row.name, company.name)
        model.connect(PairCode(digits: row.code, company: row.company), again: row)
        await waitFor("the request on the PC") { model.waiting.code != nil }
        XCTAssertEqual(model.waiting.line, "Press Accept on one of your devices in \(company.name).")
        XCTAssertTrue(studio.remote.comesBack)
        XCTAssertEqual(studio.remote.joins, "Ana Berg")
        XCTAssertEqual(other.remote.code, "", "the other company with these nine digits is not asked")
        studio.remote.decision.complete(true)
        await waitFor("the company open") { model.screen == .page }
        XCTAssertNotEqual(model.companies.currentPaired.map { Leaving.key($0) }, Leaving.key(phone), "a fresh key")
        XCTAssertTrue(model.deleted.rows().isEmpty)
    }

    func testWithNoDeviceOnlineTheStartScreenSaysWhatToDo() async throws {
        let company = FakeCompany(), store = MemoryStore(), studio = pc(company, 0x22)
        let id = Companies(store: store).add(paired(company, studio, seed: 0x31))
        let model = try model(store)
        model.start(arguments: [])
        say(model, ["t": "leave", "id": id, "all": false])
        let row = try XCTUnwrap(model.offeredAgain.first)
        model.connect(PairCode(digits: row.code, company: row.company), again: row)
        await waitFor("the answer") { model.screen == .start }
        XCTAssertEqual(model.message, "No device of \(company.name) is online. Turn one on to add it.")
        XCTAssertEqual(model.offeredAgain.count, 1, "it can be tried again")
    }

    func testACompanyDeletedHereComesBackFromTheListBehindThePage() async throws {
        let one = SameNumber.first(), two = SameNumber.second(), store = MemoryStore(), first = pc(one, 0x22), second = pc(two, 0x24)
        relay.addPc(first); relay.addPc(second); relay.attachPcs = []
        let companies = Companies(store: store)
        let goes = companies.add(paired(one, first, seed: 0x31)), stays = companies.add(paired(two, second, seed: 0x33))
        let model = try model(store)
        model.start(arguments: [])
        say(model, ["t": "leave", "id": goes, "all": false])
        XCTAssertEqual(model.companies.ids, [stays])
        XCTAssertEqual(offers(model).map { $0["again"] as? Bool }, [true])
        XCTAssertTrue(model.offeredAgain.isEmpty, "with a company on the phone it stands in the list")
        say(model, ["t": "offerAdd", "key": one.pub])
        await waitFor("the request on the PC") { !first.remote.code.isEmpty }
        XCTAssertEqual(second.remote.code, "", "the other company with these nine digits is not asked")
        XCTAssertEqual(model.screen, .page)
        first.remote.decision.complete(true)
        await waitFor("the company back") { model.companies.ids.count == 2 }
        XCTAssertEqual(model.companies.currentId, stays)
        XCTAssertTrue(offers(model).isEmpty)
    }
}
