// What phone.open really brings up on an iPhone: each case starts the app with -AutarkQuickOpen <entry id>, which sends that entry as the
// step `open` through the same responder and opener a PC's request takes (QuickOpener.runDemo), and then looks at what is in front.
// The Simulator has Apple's own apps only, so an app from elsewhere is checked by its refusal: the link must not fall into the browser.
// Its Settings lack some pages an iPhone has. A page is skipped only after the test walked there by hand and found no such row; a page that
// is there and did not open is red.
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
    /// is answered as the person would. `asks`: the app asks for notifications first, as one that is in use has.
    @MainActor
    private func open(_ id: String, asks: Bool = false) -> String {
        let file = dir + "/reply-" + UUID().uuidString + ".json"
        app = XCUIApplication()
        app.launchArguments = ["-AutarkQuickOpen", id, "-AutarkQuickOpenReply", file, "-AppleLanguages", "(en)", "-AppleLocale", "en_US"]
        if asks { app.launchArguments += ["-AutarkQuickOpenAsk", "1"] }
        app.launch()
        var asked = false
        let end = Date().addingTimeInterval(30)
        while Date() < end {
            if let text = try? String(contentsOfFile: file, encoding: .utf8), !text.isEmpty {
                print("QUICK-OPEN \(id) asked=\(asked) reply=\(text)")
                return text
            }
            let allow = springboard.alerts.buttons["Allow"]
            if asks, allow.exists { allow.tap() }
            let button = springboard.alerts.buttons["Open"]
            if button.exists { asked = true; button.tap() }
            RunLoop.current.run(until: Date().addingTimeInterval(0.2))
        }
        print("QUICK-OPEN \(id) asked=\(asked) no reply")
        return ""
    }

    /// The words an app shows right now, each once, from one reading of the screen: a page that is still moving has no element to ask twice.
    @MainActor
    private func words(_ shown: XCUIApplication) -> [String] {
        guard let root = try? shown.snapshot() else { return [] }
        var out = [String]()
        var open: [any XCUIElementSnapshot] = [root]
        while !open.isEmpty {
            let node = open.removeFirst()
            switch node.elementType {
            case .navigationBar: out += [node.identifier, node.label]
            case .staticText, .button, .switch, .cell: out.append(node.label)
            default: break
            }
            open.append(contentsOf: node.children)
        }
        var seen = Set<String>()
        return out.filter { !$0.isEmpty && seen.insert($0).inserted }
    }

    /// A picture of the screen for the run's artifact, and the apps that are in front.
    @MainActor
    private func look(_ name: String) {
        let plain = name.map { $0.isLetter || $0.isNumber ? String($0) : "-" }.joined()
        try? XCUIScreen.main.screenshot().pngRepresentation.write(to: URL(fileURLWithPath: dir + "/" + plain + ".png"))
        let front = ["com.apple.mobilesafari", "com.apple.Maps", "com.apple.Preferences", "com.apple.MobileSMS", "com.apple.shortcuts", "com.teydralab.autark"]
            .filter { XCUIApplication(bundleIdentifier: $0).state == .runningForeground }
        print("QUICK-OPEN \(name) in front: \(front) alerts: \(springboard.alerts.allElementsBoundByIndex.map(\.label))")
    }

    /// The row with this name on the page of Settings in front, scrolled to; nil when the page has none.
    @MainActor
    private func row(_ name: String) -> XCUIElement? {
        var all = [String]()
        for _ in 0..<12 {
            let button = settings.buttons[name].firstMatch
            if button.exists, button.isHittable { return button }
            let cell = settings.cells.containing(.staticText, identifier: name).firstMatch
            if cell.exists, cell.isHittable { return cell }
            let more = words(settings).filter { !all.contains($0) }
            if more.isEmpty { break }
            all += more
            settings.swipeUp()
            RunLoop.current.run(until: Date().addingTimeInterval(0.7))
        }
        print("QUICK-OPEN no row \"\(name)\" among: \(all.joined(separator: " | "))")
        return nil
    }

    /// Walks there by hand. Gives the first name this Simulator's Settings do not have, nil when the whole way is there.
    @MainActor
    private func missing(_ way: [String]) -> String? {
        settings.terminate()
        settings.launch()
        for (at, name) in way.enumerated() {
            guard let found = row(name) else { return at == 0 ? nil : name } // the first one every iPhone has: not finding it is this test's fault
            if at < way.count - 1 { found.tap(); RunLoop.current.run(until: Date().addingTimeInterval(1.5)) }
        }
        return nil
    }

    /// The entry opens Settings, and the page shows one of these words. `way`: where the page is by hand, for a Simulator that has none.
    @MainActor
    private func check(page id: String, shows expected: [String], way: [String] = [], line: UInt = #line) throws {
        settings.terminate()
        let reply = open(id, asks: true)
        XCTAssertTrue(reply.contains("\"away\":true"), "\(id): \(reply)", line: line)
        guard settings.wait(for: .runningForeground, timeout: 20) else { look(id); XCTFail("\(id): Settings did not come to the front", line: line); return }
        var seen = [String]()
        let end = Date().addingTimeInterval(20)
        repeat {
            RunLoop.current.run(until: Date().addingTimeInterval(1))
            seen = words(settings)
        } while !seen.contains(where: expected.contains) && Date() < end
        print("QUICK-OPEN \(id) page=\(seen.prefix(24).joined(separator: " | "))")
        look(id)
        if seen.contains(where: expected.contains) { return }
        if !way.isEmpty, let none = missing(way) { throw XCTSkip("\(id): Settings came up, but this Simulator has no \"\(none)\" (\(way.joined(separator: " > ")))") }
        XCTFail("\(id) shows \(seen.prefix(12))", line: line)
    }

    /// `shows`: words of that app's screen. XCTest can keep calling an app that is in front a background one, so what it shows counts too:
    /// it was ended before, and runs only because the entry started it.
    @MainActor
    private func check(app id: String, brings bundle: String, shows: String? = nil, line: UInt = #line) {
        let other = XCUIApplication(bundleIdentifier: bundle)
        other.terminate()
        let reply = open(id)
        XCTAssertTrue(reply.contains("\"away\":true"), "\(id): \(reply)", line: line)
        var front = other.wait(for: .runningForeground, timeout: 20)
        if !front, let shows = shows, other.state != .notRunning { front = words(other).contains { $0.contains(shows) } }
        print("QUICK-OPEN \(id) front=\(front) state=\(other.state.rawValue)")
        look(id)
        XCTAssertTrue(front, "\(bundle) did not come to the front", line: line)
    }

    // MARK: settings pages

    /// Runs before any case that asks (XCTest goes by the alphabet): iOS has no page for notifications nobody was asked about.
    @MainActor
    func testANotificationsPageIsRefusedBeforeAutarkAsked() {
        let reply = open("settings:notifications")
        XCTAssertTrue(reply.contains("\"unavailable\"") && reply.contains("has not asked"), reply)
        XCTAssertEqual(app.state, .runningForeground, "Autark stays in front")
    }

    @MainActor func testAutarksSettings() throws { try check(page: "settings:autark", shows: ["Autark"]) }

    @MainActor func testNotifications() throws { try check(page: "settings:notifications", shows: ["Allow Notifications"]) }

    @MainActor func testPasswords() throws { try check(page: "settings:passwords", shows: ["AutoFill & Passwords", "AutoFill Passwords and Passkeys"]) }

    @MainActor func testVerificationCodes() throws { try check(page: "settings:verificationCodes", shows: ["AutoFill & Passwords", "Set Up Codes In"]) }

    @MainActor
    func testDefaultApps() throws {
        guard #available(iOS 18.3, *) else { throw XCTSkip("from iOS 18.3") }
        try check(page: "settings:defaultApps", shows: ["Default Apps"], way: ["Apps", "Default Apps"])
    }

    @MainActor
    func testPersonalVoice() throws {
        guard #available(iOS 18.0, *) else { throw XCTSkip("from iOS 18") }
        try check(page: "settings:personalVoice", shows: ["Personal Voice"], way: ["Accessibility", "Personal Voice"])
    }

    @MainActor
    func testCallAudio() throws {
        guard #available(iOS 18.2, *) else { throw XCTSkip("from iOS 18.2") }
        try check(page: "settings:callAudio", shows: ["Allow Apps to Add Audio to Calls"], way: ["Accessibility", "Audio & Visual", "Allow Apps to Add Audio to Calls"])
    }

    @MainActor
    func testAssistiveTouch() throws {
        guard #available(iOS 26.0, *) else { throw XCTSkip("from iOS 26") }
        try check(page: "settings:assistiveTouch", shows: ["AssistiveTouch"], way: ["Accessibility", "Touch", "AssistiveTouch"])
    }

    @MainActor
    func testAssistiveTouchDevices() throws {
        guard #available(iOS 26.0, *) else { throw XCTSkip("from iOS 26") }
        try check(page: "settings:assistiveTouchDevices", shows: ["Devices"], way: ["Accessibility", "Touch", "AssistiveTouch", "Devices"])
    }

    @MainActor
    func testDwellControl() throws {
        guard #available(iOS 26.0, *) else { throw XCTSkip("from iOS 26") }
        try check(page: "settings:dwellControl", shows: ["Dwell Control"], way: ["Accessibility", "Touch", "AssistiveTouch", "Dwell Control"])
    }

    // MARK: apps and web addresses

    @MainActor func testMaps() { check(app: "app:com.apple.Maps", brings: "com.apple.Maps") }

    @MainActor func testMessages() { check(app: "app:com.apple.MobileSMS", brings: "com.apple.MobileSMS") }

    @MainActor func testShortcuts() { check(app: "app:com.apple.shortcuts", brings: "com.apple.shortcuts") }

    @MainActor func testAWebAddress() { check(app: "https://example.org/", brings: "com.apple.mobilesafari", shows: "example.org") }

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
