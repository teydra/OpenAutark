// Owns: leaving a company in the app on a simulator, with the meeting server and the PC as in-process stand-ins (TestSupport): the page's
// 'leave' with a PC there and without one, for the company in front and for another, a deletion the app did not live to end, and a PC's
// word. The rules under it (whose word counts, the kept wish) are LeavingTests'; the real page and a real PC are the simulator run's.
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

        relay.addPc(studio)
        model.teller.tryNow()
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
        Leaving(store: store).keep(phone, at: 1_766_400_000_123)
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
