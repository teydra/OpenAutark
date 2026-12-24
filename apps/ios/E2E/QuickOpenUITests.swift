// What phone.open really brings up on an iPhone: each case starts the app with -AutarkQuickOpen <entry id>, which sends that entry as the
// step `open` through the same responder and opener a PC's request takes (QuickOpener.runDemo), and then looks at what is in front.
// The Simulator has Apple's own apps only, so an app from elsewhere is checked by its refusal: the link must not fall into the browser.
// Runs in .github/workflows/ios-quick-open.yml; without its folder in the environment every case is skipped (ios-e2e.yml has this target too).
import XCTest

final class QuickOpenUITests: XCTestCase {
    private var dir = ""
    private var app: XCUIApplication!
    @MainActor private var springboard: XCUIApplication { XCUIApplication(bundleIdentifier: "com.apple.springboard") }
    @MainActor private var settings: XCUIApplication { XCUIApplication(bundleIdentifier: "com.apple.Preferences") }

    override func setUpWithError() throws {
        continueAfterFailure = true
        guard let folder = ProcessInfo.processInfo.environment["AUTARK_QUICK_OPEN_DIR"], !folder.isEmpty else { throw XCTSkip("runs in ios-quick-open.yml") }
        dir = folder
    }

    /// Opens one entry and gives the responder's answer as text ("" when none came). An alert that asks whether Autark may open the app
    /// is answered as the person would.
    @MainActor
    private func open(_ id: String) -> String {
        let file = dir + "/reply-" + UUID().uuidString + ".json"
        app = XCUIApplication()
        app.launchArguments = ["-AutarkQuickOpen", id, "-AutarkQuickOpenReply", file, "-AppleLanguages", "(en)", "-AppleLocale", "en_US"]
        app.launch()
        var asked = false
        let end = Date().addingTimeInterval(30)
        while Date() < end {
            if let text = try? String(contentsOfFile: file, encoding: .utf8), !text.isEmpty {
                print("QUICK-OPEN \(id) asked=\(asked) reply=\(text)")
                return text
            }
            let button = springboard.alerts.buttons["Open"]
            if button.exists { asked = true; button.tap() }
            RunLoop.current.run(until: Date().addingTimeInterval(0.2))
        }
        print("QUICK-OPEN \(id) asked=\(asked) no reply")
        return ""
    }

    /// The words on the page in front: its bar, then its texts, switches and buttons.
    @MainActor
    private func words(_ shown: XCUIApplication) -> [String] {
        let bars = shown.navigationBars.allElementsBoundByIndex.prefix(3).flatMap { [$0.identifier, $0.label] }
        let texts = shown.staticTexts.allElementsBoundByIndex.prefix(40).map(\.label)
        let more = shown.buttons.allElementsBoundByIndex.prefix(30).map(\.label) + shown.switches.allElementsBoundByIndex.prefix(10).map(\.label)
        return (bars + texts + more).filter { !$0.isEmpty }
    }

    /// The entry opens Settings, and the page shows one of these words.
    @MainActor
    private func check(page id: String, shows expected: [String], line: UInt = #line) {
        settings.terminate()
        let reply = open(id)
        XCTAssertTrue(reply.contains("\"away\":true"), "\(id): \(reply)", line: line)
        guard settings.wait(for: .runningForeground, timeout: 20) else { XCTFail("\(id): Settings did not come to the front", line: line); return }
        var seen = [String]()
        let end = Date().addingTimeInterval(20)
        repeat {
            RunLoop.current.run(until: Date().addingTimeInterval(1))
            seen = words(settings)
        } while !seen.contains(where: expected.contains) && Date() < end
        print("QUICK-OPEN \(id) page=\(seen.prefix(24).joined(separator: " | "))")
        XCTAssertTrue(seen.contains(where: expected.contains), "\(id) shows \(seen.prefix(12))", line: line)
    }

    @MainActor
    private func check(app id: String, brings bundle: String, line: UInt = #line) {
        let other = XCUIApplication(bundleIdentifier: bundle)
        other.terminate()
        let reply = open(id)
        XCTAssertTrue(reply.contains("\"away\":true"), "\(id): \(reply)", line: line)
        let front = other.wait(for: .runningForeground, timeout: 20)
        print("QUICK-OPEN \(id) front=\(front)")
        XCTAssertTrue(front, "\(bundle) did not come to the front", line: line)
    }

    // MARK: settings pages

    @MainActor func testAutarksSettings() { check(page: "settings:autark", shows: ["Autark"]) }

    @MainActor func testNotifications() { check(page: "settings:notifications", shows: ["Allow Notifications"]) }

    @MainActor func testPasswords() { check(page: "settings:passwords", shows: ["AutoFill & Passwords", "AutoFill Passwords and Passkeys"]) }

    @MainActor func testVerificationCodes() { check(page: "settings:verificationCodes", shows: ["AutoFill & Passwords", "Set Up Codes In"]) }

    @MainActor
    func testDefaultApps() throws {
        guard #available(iOS 18.3, *) else { throw XCTSkip("from iOS 18.3") }
        check(page: "settings:defaultApps", shows: ["Default Apps"])
    }

    @MainActor
    func testPersonalVoice() throws {
        guard #available(iOS 18.0, *) else { throw XCTSkip("from iOS 18") }
        check(page: "settings:personalVoice", shows: ["Personal Voice"])
    }

    @MainActor
    func testCallAudio() throws {
        guard #available(iOS 18.2, *) else { throw XCTSkip("from iOS 18.2") }
        check(page: "settings:callAudio", shows: ["Allow Apps to Add Audio to Calls"])
    }

    @MainActor
    func testAssistiveTouch() throws {
        guard #available(iOS 26.0, *) else { throw XCTSkip("from iOS 26") }
        check(page: "settings:assistiveTouch", shows: ["AssistiveTouch"])
    }

    @MainActor
    func testAssistiveTouchDevices() throws {
        guard #available(iOS 26.0, *) else { throw XCTSkip("from iOS 26") }
        check(page: "settings:assistiveTouchDevices", shows: ["Devices"])
    }

    @MainActor
    func testDwellControl() throws {
        guard #available(iOS 26.0, *) else { throw XCTSkip("from iOS 26") }
        check(page: "settings:dwellControl", shows: ["Dwell Control"])
    }

    // MARK: apps and web addresses

    @MainActor func testMaps() { check(app: "app:com.apple.Maps", brings: "com.apple.Maps") }

    @MainActor func testMessages() { check(app: "app:com.apple.MobileSMS", brings: "com.apple.MobileSMS") }

    @MainActor func testShortcuts() { check(app: "app:com.apple.shortcuts", brings: "com.apple.shortcuts") }

    @MainActor func testAWebAddress() { check(app: "https://example.org/", brings: "com.apple.mobilesafari") }

    /// By its universal link, and by its own scheme: neither may end in the browser.
    @MainActor
    func testAMissingAppSaysSoAndNothingOpens() {
        let safari = XCUIApplication(bundleIdentifier: "com.apple.mobilesafari")
        safari.terminate()
        for id in ["app:net.whatsapp.WhatsApp", "app:com.spotify.client"] {
            let reply = open(id)
            XCTAssertTrue(reply.contains("\"unavailable\"") && reply.contains("Nothing opened"), "\(id): \(reply)")
            XCTAssertEqual(app.state, .runningForeground, "Autark stays in front")
            XCTAssertNotEqual(safari.state, .runningForeground)
        }
    }
}
