// What phone.open really brings up on an iPhone: each case starts the app with -AutarkQuickOpen <entry id>, which sends that entry as the
// step `open` through the same responder and opener a PC's request takes (QuickOpener.runDemo), and then looks at what is in front.
// The Simulator has Apple's own apps only, so an app from elsewhere is checked by its refusal: the link must not fall into the browser.
// Its Settings lack some pages an iPhone has, and on some versions they never arrive at a page below Apps. A page is skipped only after the
// test found the reason itself: it walked there by hand and there is no such row, or Apple's own Calendar page does not open there either.
// Everything else that did not open is red.
// How long the activity stays behind another app is not checked here: in the run of 24 Dec 2026 the app that the UI test had started read no
// limit for its background time, on both iOS versions, so nothing ran out. Tools/quick-open-sim.sh checks it without XCTest.
// Runs in .github/workflows/ios-quick-open.yml; without its folder in the environment every case is skipped (ios-e2e.yml has this target too).
import XCTest

final class QuickOpenUITests: XCTestCase {
    private var dir = ""
    private var file = ""
    private var app: XCUIApplication!
    @MainActor private var springboard: XCUIApplication { XCUIApplication(bundleIdentifier: "com.apple.springboard") }
    @MainActor private var settings: XCUIApplication { XCUIApplication(bundleIdentifier: "com.apple.Preferences") }

    override func setUpWithError() throws {
        continueAfterFailure = true
        guard let folder = ProcessInfo.processInfo.environment["AUTARK_QUICK_OPEN_DIR"], !folder.isEmpty else { throw XCTSkip("runs in ios-quick-open.yml") }
        dir = folder
    }

    /// Answers what iOS asks over Autark, as the person would: yes to opening the app, yes to Autark's own notifications when the case asks
    /// for them, no to everything else (Maps asks for the location only after its case is over, and Autark cannot open anything under it).
    @MainActor
    private func answer(asks: Bool) -> Bool {
        let alert = springboard.alerts.firstMatch
        guard alert.exists else { return false }
        let text = alert.label
        if alert.buttons["Open"].exists { alert.buttons["Open"].tap(); return true }
        let own = asks && text.contains("Autark") && alert.buttons["Allow"].exists
        for name in own ? ["Allow"] : ["Don\u{2019}t Allow", "Not Now", "Cancel"] where alert.buttons[name].exists {
            print("QUICK-OPEN answered \(name) to: \(text)")
            alert.buttons[name].tap()
            break
        }
        return false
    }

    /// Opens one entry and gives the responder's answer as text ("" when none came). An alert that asks whether Autark may open the app
    /// is answered as the person would. `asks`: the app asks for notifications first, as one that is in use has. `keeps`: the activity of the
    /// start before stays on the Lock Screen until this run begins.
    @MainActor
    private func open(_ id: String, asks: Bool = false, keeps: Bool = false) -> String {
        file = dir + "/reply-" + UUID().uuidString + ".json"
        app = XCUIApplication()
        app.launchArguments = ["-AutarkQuickOpen", id, "-AutarkQuickOpenReply", file, "-AppleLanguages", "(en)", "-AppleLocale", "en_US"]
        if asks { app.launchArguments += ["-AutarkQuickOpenAsk", "1"] }
        if keeps { app.launchArguments += ["-AutarkQuickOpenKeep", "1"] }
        app.launch()
        var asked = false
        let end = Date().addingTimeInterval(30)
        while Date() < end {
            if let text = try? String(contentsOfFile: file, encoding: .utf8), !text.isEmpty {
                print("QUICK-OPEN \(id) asked=\(asked) reply=\(text)")
                return text
            }
            if answer(asks: asks) { asked = true }
            RunLoop.current.run(until: Date().addingTimeInterval(0.2))
        }
        print("QUICK-OPEN \(id) asked=\(asked) no reply")
        return ""
    }

    /// "<agent> is using this phone" on the Lock Screen: how many ran when the last answer came, how many run now, the seconds since then,
    /// the background time iOS had left, and how many an earlier start of the app had left there before the run began (their states follow, and
    /// are not read here). The app writes it twice a second; empty when it told nothing within 10 s.
    @MainActor
    private func activities() -> [Double] {
        let end = Date().addingTimeInterval(10)
        while Date() < end {
            if let text = try? String(contentsOfFile: file + ".live", encoding: .utf8), !text.isEmpty { return text.split(separator: " ").compactMap { Double($0) } }
            RunLoop.current.run(until: Date().addingTimeInterval(0.2))
        }
        return []
    }

    /// The words an app shows right now, each once, from one reading of the screen: a page that is still moving has no element to ask twice.
    @MainActor
    private func words(_ shown: XCUIApplication, switchesOnly: Bool = false) -> [String] {
        guard let root = try? shown.snapshot() else { return [] }
        var out = [String]()
        var open: [any XCUIElementSnapshot] = [root]
        while !open.isEmpty {
            let node = open.removeFirst()
            open.append(contentsOf: node.children)
            if switchesOnly && node.elementType != .switch { continue }
            switch node.elementType {
            case .navigationBar: out += [node.identifier, node.label]
            case .staticText, .button, .switch, .cell: out.append(node.label)
            default: break
            }
        }
        var seen = Set<String>()
        return out.filter { !$0.isEmpty && seen.insert($0).inserted }
    }

    /// A picture of the screen for the run's artifact (a second round keeps the first one's), and the apps that are in front.
    @MainActor
    private func look(_ name: String) {
        let plain = name.map { $0.isLetter || $0.isNumber ? String($0) : "-" }.joined()
        var picture = dir + "/" + plain + ".png"
        if FileManager.default.fileExists(atPath: picture) { picture = dir + "/" + plain + "-again.png" }
        try? XCUIScreen.main.screenshot().pngRepresentation.write(to: URL(fileURLWithPath: picture))
        let front = ["com.apple.mobilesafari", "com.apple.Maps", "com.apple.Preferences", "com.apple.MobileSMS", "com.apple.shortcuts", "com.teydralab.autark"]
            .filter { XCUIApplication(bundleIdentifier: $0).state == .runningForeground }
        print("QUICK-OPEN \(name) in front: \(front) alerts: \(springboard.alerts.allElementsBoundByIndex.map(\.label))")
    }

    // An unreadable page or a row we saw but could not tap is not evidence that this Simulator lacks a setting.
    private enum WalkError: Error { case unreadable(String), unreachable(String) }

    /// The row with this name on the page of Settings in front, scrolled to; nil when the page has none.
    @MainActor
    private func row(_ name: String) throws -> XCUIElement? {
        // The row changed its name in iOS 27. Look for both on each screen before scrolling past either.
        let names = name == "Add Audio in Calls" ? [name, "Allow Apps to Add Audio to Calls"] : [name]
        var all = [String]()
        var stalls = 0
        for _ in 0..<12 {
            for title in names {
                let button = settings.buttons[title].firstMatch
                if button.exists, button.isHittable { return button }
                let cell = settings.cells.containing(.staticText, identifier: title).firstMatch
                if cell.exists, cell.isHittable { return cell }
            }
            let labels = words(settings)
            guard !labels.isEmpty else { throw WalkError.unreadable(name) }
            let more = labels.filter { !all.contains($0) }
            // Off-screen rows can already be in the snapshot. Seeing the same labels does not mean we reached them.
            stalls = more.isEmpty ? stalls + 1 : 0
            if stalls >= 2 && !all.contains(where: names.contains) { break }
            all += more
            settings.swipeUp()
            RunLoop.current.run(until: Date().addingTimeInterval(0.7))
        }
        if stalls < 2 || all.contains(where: names.contains) { throw WalkError.unreachable(name) }
        print("QUICK-OPEN no row \"\(name)\" among: \(all.joined(separator: " | "))")
        return nil
    }

    /// Walks there by hand. Gives the first name this Simulator's Settings do not have, nil when the whole way is there.
    @MainActor
    private func missing(_ way: [String]) throws -> String? {
        settings.terminate()
        settings.launch()
        for (at, name) in way.enumerated() {
            guard let found = try row(name) else { return at == 0 ? nil : name } // the first one every iPhone has: not finding it is this test's fault
            if at < way.count - 1 { found.tap(); RunLoop.current.run(until: Date().addingTimeInterval(1.5)) }
        }
        return nil
    }

    /// Whether these Settings arrive at an app's page at all: asked of Apple's own Calendar, by the address iOS turns openSettingsURLString
    /// into. (That address is private; it stands in this test only, never in the app.)
    @MainActor
    private func reachesAnAppsPage() -> Bool {
        settings.terminate()
        settings.launch()
        RunLoop.current.run(until: Date().addingTimeInterval(4))
        XCUIDevice.shared.system.open(URL(string: "app-prefs:com.apple.mobilecal")!)
        var seen = [String]()
        for _ in 0..<20 {
            RunLoop.current.run(until: Date().addingTimeInterval(1))
            seen = words(settings)
            if seen.contains(where: { $0 == "Allow Calendar to Access" || $0 == "Time Zone Override" }) { return true }
        }
        print("QUICK-OPEN Calendar's page=\(seen.prefix(24).joined(separator: " | "))")
        look("control-calendar")
        return false
    }

    /// The entry opens Settings, and the page shows one of these words – words of the page itself, not of the row that leads to it. `way`:
    /// where the page is by hand, for a Simulator that has none. `underApps`: the page is one below Apps. Settings runs already, as it does on
    /// a phone in use.
    @MainActor
    private func check(page id: String, shows expected: [String], switchesOnly: Bool = false, way: [String] = [], underApps: Bool = false, line: UInt = #line) throws {
        settings.terminate()
        settings.launch()
        RunLoop.current.run(until: Date().addingTimeInterval(4))
        let reply = open(id, asks: true)
        XCTAssertTrue(reply.contains("\"away\":true"), "\(id): \(reply)", line: line)
        XCTAssertEqual(activities().first, 1, "\(id): the way back is on the Lock Screen", line: line)
        guard settings.wait(for: .runningForeground, timeout: 20) else { look(id); XCTFail("\(id): Settings did not come to the front", line: line); return }
        var seen = [String]()
        let end = Date().addingTimeInterval(20)
        repeat {
            RunLoop.current.run(until: Date().addingTimeInterval(1))
            seen = words(settings, switchesOnly: switchesOnly)
        } while !seen.contains(where: expected.contains) && Date() < end
        print("QUICK-OPEN \(id) page=\(seen.prefix(24).joined(separator: " | "))")
        look(id)
        if seen.contains(where: expected.contains) { return }
        if !way.isEmpty, let none = try missing(way) { throw XCTSkip("\(id): Settings came up, but this Simulator has no \"\(none)\" (\(way.joined(separator: " > ")))") }
        if underApps, !reachesAnAppsPage() { throw XCTSkip("\(id): Settings came up, but this Simulator's Settings do not arrive at Calendar's page either") }
        XCTFail("\(id) shows \(seen.prefix(12))", line: line)
    }

    /// `shows`: words of that app's screen. XCTest can keep calling an app that is in front a background one, or one that does not run, so what
    /// it shows counts too: it was ended before, and runs only because the entry started it.
    @MainActor
    private func check(app id: String, brings bundle: String, shows: String? = nil, line: UInt = #line) {
        let other = XCUIApplication(bundleIdentifier: bundle)
        other.terminate()
        let reply = open(id)
        XCTAssertTrue(reply.contains("\"away\":true"), "\(id): \(reply)", line: line)
        XCTAssertEqual(activities().first, 1, "\(id): the way back is on the Lock Screen", line: line)
        var front = other.wait(for: .runningForeground, timeout: 20)
        if !front, let shows = shows { front = words(XCUIApplication(bundleIdentifier: bundle)).contains { $0.contains(shows) } }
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

    @MainActor func testAutarksSettings() throws { try check(page: "settings:autark", shows: ["Allow Autark to Access"], underApps: true) }

    @MainActor func testNotifications() throws { try check(page: "settings:notifications", shows: ["Allow Notifications"], underApps: true) }

    @MainActor func testPasswords() throws { try check(page: "settings:passwords", shows: ["AutoFill & Passwords", "AutoFill Passwords and Passkeys"]) }

    @MainActor func testVerificationCodes() throws { try check(page: "settings:verificationCodes", shows: ["AutoFill & Passwords", "Set Up Codes In"]) }

    @MainActor
    func testDefaultApps() throws {
        guard #available(iOS 18.3, *) else { throw XCTSkip("from iOS 18.3") }
        try check(page: "settings:defaultApps", shows: ["Browser App", "Browser", "Email", "Calling"], way: ["Apps", "Default Apps"], underApps: true)
    }

    @MainActor
    func testPersonalVoice() throws {
        guard #available(iOS 18.0, *) else { throw XCTSkip("from iOS 18") }
        try check(page: "settings:personalVoice", shows: ["Allow Apps to Request to Use"], way: ["Accessibility", "Personal Voice"])
    }

    @MainActor
    func testCallAudio() throws {
        guard #available(iOS 18.2, *) else { throw XCTSkip("from iOS 18.2") }
        // Only the switch on the destination page counts, not the row that opens it.
        try check(page: "settings:callAudio", shows: ["Allow Apps to Add Audio to Calls", "Allow Apps to Add Audio in Calls"],
                  switchesOnly: true, way: ["Accessibility", "Audio & Visual", "Add Audio in Calls"])
    }

    @MainActor
    func testAssistiveTouch() throws {
        guard #available(iOS 26.0, *) else { throw XCTSkip("from iOS 26") }
        try check(page: "settings:assistiveTouch", shows: ["Customize Top Level Menu", "Customize Top Level Menu\u{2026}"], way: ["Accessibility", "Touch", "AssistiveTouch"])
    }

    @MainActor
    func testAssistiveTouchDevices() throws {
        guard #available(iOS 26.0, *) else { throw XCTSkip("from iOS 26") }
        try check(page: "settings:assistiveTouchDevices", shows: ["Bluetooth Devices\u{2026}", "Bluetooth Devices", "Mouse Keys"], way: ["Accessibility", "Touch", "AssistiveTouch", "Devices"])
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

    /// By its universal link, and by its own scheme: neither may end in the browser. The second start of the app finds the activity of the
    /// first one, whose run nobody ended: only the new run's may stay.
    @MainActor
    func testAMissingAppSaysSoAndNothingOpens() {
        let safari = XCUIApplication(bundleIdentifier: "com.apple.mobilesafari")
        safari.terminate()
        for (id, keeps) in [("app:net.whatsapp.WhatsApp", false), ("app:com.spotify.client", true)] {
            let reply = open(id, keeps: keeps)
            XCTAssertTrue(reply.contains("\"unavailable\"") && reply.contains("Nothing opened"), "\(id): \(reply)")
            RunLoop.current.run(until: Date().addingTimeInterval(2))
            let last = activities()
            print("QUICK-OPEN \(id) the activities: \(last)")
            look(id)
            if keeps { XCTAssertEqual(last.last, 1, "\(id): the activity of the start before was still there, so this case checks something") }
            XCTAssertEqual(last.count == 5 ? last[1] : -1, 1, "\(id): Autark is in front, the run goes on, and it is the only one")
            XCTAssertEqual(app.state, .runningForeground, "Autark stays in front")
            XCTAssertNotEqual(safari.state, .runningForeground)
        }
    }
}
