// Owns: the app's own logic on a simulator with the meeting server and the PC as in-process stand-ins (TestSupport) – the levels
// of the connect flow, the pairing from typing a Company ID to the app's page in the web view on the company's link, restarting with a
// stored pairing, pair links, a foreign QR code, forgetting a company – and the keychain store. A real PC, the real meeting server, the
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
        model.backFromLevel()
        model.openLink(URL(string: "https://evil.example/pair/#341120624")!)
        XCTAssertEqual(model.screen, .start, "a foreign link does nothing")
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
        filter.setValue(Data("https://openautark.com/pair/#\(company.companyId)".utf8), forKey: "inputMessage")
        let code = try XCTUnwrap(filter.outputImage).transformed(by: CGAffineTransform(scaleX: 8, y: 8))
        let page = CIImage(color: .white).cropped(to: code.extent.insetBy(dx: -64, dy: -64))
        let png = try XCTUnwrap(CIContext().pngRepresentation(of: code.composited(over: page), format: .RGBA8, colorSpace: CGColorSpaceCreateDeviceRGB()))
        let text = try XCTUnwrap(QRPicture.text(in: png))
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
        XCTAssertEqual(model.screen, .waiting)
        await waitFor("the code to show") { model.waiting.code != nil }
        XCTAssertEqual(model.waiting.code, w.pc.remote.code, "the phone shows the code the other device shows")
        XCTAssertTrue(model.waiting.line.hasPrefix("Joining Teydra Lab"), model.waiting.line)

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
        again.forgetCurrent() // phone.forget over the link first (at most 3 s), then the company goes here
        await waitFor("the connect level after Forget") { again.screen == .start }
        let third = AppModel(store: store, connector: w.relay, ui: ui)
        third.start(arguments: [])
        XCTAssertEqual(third.screen, .start)
        model.forgetCurrent()
    }

    func testCancellingTheWaitReturnsToTheLevelItCameFrom() async throws {
        let w = world()
        let model = AppModel(store: MemoryStore(), connector: w.relay)
        model.start(arguments: [])
        model.showCode()
        model.typed = company.companyId
        model.connectTyped()
        await waitForDetailed("the code", seconds: 20, detail: { "\(model.screen), \(model.waiting.line), \(model.message)" }) { model.waiting.code != nil }
        model.backFromLevel()
        XCTAssertEqual(model.screen, .code)
    }

    func testADeviceThatDeclinesLeavesTheReasonOnTheLevel() async throws {
        let w = world()
        let model = AppModel(store: MemoryStore(), connector: w.relay)
        model.start(arguments: [])
        model.showCode()
        model.typed = company.companyId
        model.connectTyped()
        await waitForDetailed("the code", seconds: 20, detail: { "\(model.screen), \(model.waiting.line), \(model.message)" }) { model.waiting.code != nil }
        w.pc.remote.decision.complete(false)
        await waitFor("back on the code level") { model.screen == .code }
        XCTAssertEqual(model.message, "The person declined on the other device.")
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
