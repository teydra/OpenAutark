// Owns: leaving a company in the app on a simulator, with the meeting server and the PC as in-process stand-ins (TestSupport): the page's
// 'leave' with a PC there and without one, for the company in front and for another, a deletion the app did not live to end, and a PC's
// word, also for a company behind the one in front, and what the other company's page keeps. The rules under it (whose word counts, the
// kept wish, the look) are LeavingTests' and LeaveLookTests'; the real page and a real PC are the simulator run's.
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
        Leaving(store: store).keep(phone, at: 1_766_400_000_123, port: Companies.firstPort)
        relay.addPc(studio); relay.attachPcs = [studio.attachRow]
        let model = try model(store)
        model.start(arguments: [])
        XCTAssertEqual(model.screen, .start, "the company does not open once more")
        XCTAssertTrue(Companies(store: store).ids.isEmpty)
        await waitFor("the PC told") { model.leaving.wishes.isEmpty }
        XCTAssertEqual(calls("phone.leave").map { Int64(Json.num($0, "at", 0)) }, [1_766_400_000_123])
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

    func testThisDeviceOnlyForgetsThisPhone() async throws {
        let company = FakeCompany(), store = MemoryStore(), studio = pc(company, 0x22)
        relay.addPc(studio); relay.attachPcs = [studio.attachRow]
        let id = Companies(store: store).add(paired(company, studio, seed: 0x31))
        let model = try model(store)
        model.start(arguments: [])
        say(model, ["t": "leave", "id": id, "all": false])
        await waitFor("the start screen") { model.screen == .start }
        XCTAssertEqual(calls("phone.forget").count, 1)
        XCTAssertTrue(calls("phone.leave").isEmpty, "the person's other devices keep the company")
        XCTAssertTrue(model.leaving.wishes.isEmpty)
    }
}
