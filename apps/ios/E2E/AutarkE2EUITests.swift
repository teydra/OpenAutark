// The Simulator E2E test against the headless PC (real runtime and relay, deterministic fake engine).
// XCTest verifies native pairing. The app's Simulator-only WKWebView probe drives the rendered page:
// native XCTest keyboard synthesis does not reliably target the WebKit composer on this runtime.
// Each screenshot is gated on the app's UI state, and the PC must see a human message and its reply.
// The harness does not send any messages. This test does not verify the native keyboard.
import XCTest

final class AutarkE2EUITests: XCTestCase {
    private var out = ""   // the PC's folder: pc.json, pc.log, typed-code
    private var shots = "" // where the screenshots go
    private var join = ""  // without our meeting server: "number" or "qr"
    private var app: XCUIApplication!
    // MARK: the test

    @MainActor
    func testPairOpenChatSendAndEcho() throws {
        continueAfterFailure = false
        try readConfig()
        let pc = try readPcJson()
        let relay = try XCTUnwrap(pc["relay"] as? String, "pc.json has no relay")
        let link = try XCTUnwrap(pc["link"] as? String, "pc.json has no link (the QR code of the person's My ID)")
        let chatId = try XCTUnwrap(pc["chatId"] as? String, "pc.json has no chatId")
        let expectedStore = pc["store"] as? Bool == true
        #if APP_STORE
        XCTAssertTrue(expectedStore, "test target has APP_STORE but this is not the Store run")
        #else
        XCTAssertFalse(expectedStore, "the Store run did not compile the test target with APP_STORE")
        #endif
        print("AUTARK-E2E PC ready (relay, link and chat read; values not printed)")
        let statusFile = shots + "/app-status.json"
        try? FileManager.default.removeItem(atPath: statusFile)
        try? FileManager.default.removeItem(atPath: statusFile + ".go")
        try? FileManager.default.removeItem(atPath: statusFile + ".send")
        try? FileManager.default.removeItem(atPath: statusFile + ".chat")
        let devicesMarker = statusFile + ".devices"
        try? FileManager.default.removeItem(atPath: devicesMarker)

        addUIInterruptionMonitor(withDescription: "system alerts") { alert in
            for name in ["Allow", "Allow While Using App", "OK"] where alert.buttons[name].exists { alert.buttons[name].tap(); return true }
            return false
        }

        app = XCUIApplication()
        app.launchArguments = ["-AutarkRelay", relay, "-AutarkConnect", link, "-AutarkChat", chatId, "-AutarkE2EStatus", statusFile,
                               "-AppleLanguages", "(en)", "-AppleLocale", "en_US"]
        app.launch()

        // 0. a fresh phone is asked about AI data use first; without Agree the page could not send "Hallo"
        let agree = app.buttons["ai-consent-agree"]
        guard require(agree.waitForExistence(timeout: 30), "the AI data question is not shown at the first start") else { return }
        shot("00-ai-consent.png")
        agree.tap()

        // 1. pairing: the phone shows the 4-digit code; the person types it on the PC (the harness reads it from `typed-code` beside its log)
        let pairCode = app.staticTexts["pair-code"]
        guard require(wait(60) { pairCode.exists && self.digits(pairCode.label).count == 4 }, "the wait screen never showed a 4-digit code") else { return }
        let shown = digits(pairCode.label)
        guard require(wait(60) { self.log().contains("\"event\":\"request\"") }, "no connect request reached the PC") else { return }
        try Data(shown.utf8).write(to: URL(fileURLWithPath: out + "/typed-code"), options: .atomic)
        // The PC takes only the right code; the harness deletes the file, and the code is never captured in the public artifact.

        // 2. The PC accepts, and the native app displays the correct phone UI route and composer.
        guard require(wait(90) { !self.logEvents("phone-listed").isEmpty }, "the PC never listed the phone") else { return }
        guard require(wait(90) {
            guard let state = self.status() else { return false }
            return state["atChat"] as? Bool == true && state["composer"] as? Bool == true && state["connectCard"] as? Bool == false
        }, "phone chat not visible on the expected route: \(statusText())") else { return }
        XCTAssertEqual(status()?["store"] as? Bool, expectedStore, "native WebView Store flag differs from the E2E configuration")
        shot("02-verbunden-chat-offen.png")

        // 3. Fill the actual textarea, check the page enabled Send, and capture it BEFORE sending.
        print("AUTARK-E2E input by Simulator WebView DOM, not XCTest keyboard synthesis")
        try Data().write(to: URL(fileURLWithPath: statusFile + ".go"), options: .atomic)
        guard require(wait(30) { self.status()?["sendReady"] as? Bool == true }, "the visible composer does not have Hallo ready to send: \(statusText())") else { return }
        shot("03-hallo-getippt.png")
        try Data().write(to: URL(fileURLWithPath: statusFile + ".send"), options: .atomic)
        guard require(wait(30) { self.status()?["sent"] as? Bool == true }, "the app did not activate Send: \(statusText())") else { return }

        // 4. Check provenance on the PC and that BOTH messages are visible in the phone UI.
        guard require(wait(60) {
            let messages = self.logEvents("message")
            let human = messages.contains { $0["author"] as? String == "human" && $0["body"] as? String == "Hallo" }
            let echo = messages.contains { entry in
                guard entry["author"] as? String == "agent", entry["state"] as? String == "final",
                      let body = entry["body"] as? String else { return false }
                // The fake engine echoes the text on line one and may append image context on later lines.
                guard let line = body.split(whereSeparator: { $0.isNewline }).first else { return false }
                let first = line.trimmingCharacters(in: .whitespaces)
                return first.hasPrefix("Echo:") && (first == "Echo: Hallo" || first.hasSuffix("] Hallo"))
            }
            return human && echo
        }, "the PC did not receive a human Hallo and produce its Echo") else { return }
        #if APP_STORE
        guard require(wait(30) { self.logEvents("photo-received").contains { $0["valid"] as? Bool == true } }, "synthetic PNG not received intact on the PC") else { return }
        #endif
        XCTAssertTrue(logEvents("sent").isEmpty, "the PC harness injected a message")
        guard require(wait(60) {
            // The WebView driver fills the composer without the system keyboard and blurs it if focused.
            // Do not tap an optional iOS keyboard tip here: it can disappear between lookup and tap (run 47183509392).
            guard let state = self.status(), state["atChat"] as? Bool == true else { return false }
            if expectedStore { return state["halloSeen"] as? Bool == true && state["echoSeen"] as? Bool == true }
            return state["halloVisible"] as? Bool == true && state["echoVisible"] as? Bool == true
        }, "the written message and its Echo must be visible in the chat: \(statusText())") else { return }

        shot("04-chat-antwort.png")
        print("AUTARK-E2E verified both visible messages and PC provenance: \(statusText())")

        // 5. The interface is the app's own: the PC's copy of it was replaced by a marker before the app paired (pc-up.sh,
        //    AUTARK_POISON_UI=1), so a single interface request that had reached the PC would not have shown this chat. The app
        //    answered the page itself.
        let served = status()?["uiServed"] as? Int ?? 0
        XCTAssertGreaterThan(served, 0, "the app answered no interface request itself: \(statusText())")
        XCTAssertEqual(status()?["poisoned"] as? Bool, false, "the PC's marker page reached the phone: \(statusText())")

        if expectedStore {
            try Data().write(to: URL(fileURLWithPath: devicesMarker), options: .atomic)
            defer { try? FileManager.default.removeItem(atPath: devicesMarker) }
            guard require(wait(45) { self.status()?["deviceSettingsReady"] as? Bool == true },
                          "Devices settings lack the native notification hint or still show browser instructions: \(statusText())") else { return }
            print("AUTARK-E2E verified the native Devices hint")
            // The 6.9-inch App Store screenshot is not a function of the app (Konrad #418, run 47257828845): it is asked for here, where
            // the page shows the Devices settings, but its outcome only gets its own line and never stops the test, so the cold start
            // without a PC below is always checked.
            // Even the request may fail to be written (Felix #229): then a fixed line, no wait, on to the cold start.
            if (try? Data().write(to: URL(fileURLWithPath: shots + "/hires-5-geraete.req"), options: .atomic)) == nil {
                print("AUTARK-E2E store screenshot request not written (not a test failure)")
            } else if wait(15, { FileManager.default.fileExists(atPath: self.shots + "/hires-5-geraete.done") }) {
                print("AUTARK-E2E store screenshot captured (store-5-geraete.png, native 1320x2868)")
            } else {
                print("AUTARK-E2E store screenshot not captured (not a test failure)")
            }
        }

        // 5b. The company lives only on an Android phone (AUTARK_E2E_HOME=phone): its runtime ends and starts again, as Android does it to
        //     an app. The open app must find it again by itself, and the agent answers the next message.
        if pc["home"] as? String == "phone" {
            guard require(wait(20) { self.logEvents("phone-way").contains { $0["direct"] as? Bool == true } }, "the iPhone has no direct way to the Android phone") else { return }
            print("AUTARK-E2E the iPhone reached the Android phone's company")
            let pid = try XCTUnwrap(status()?["pid"] as? Int, "no app process before restart")
            guard require(pid > 0, "no app process before restart") else { return }
            try FileManager.default.removeItem(atPath: statusFile + ".go")
            try FileManager.default.removeItem(atPath: statusFile + ".send")
            try Data().write(to: URL(fileURLWithPath: out + "/restart"), options: .atomic)
            guard require(wait(60) { !self.logEvents("home-away").isEmpty }, "the Android phone's runtime did not end") else { return }
            if wait(9, { self.status()?["notReachable"] as? Bool == true }) { print("AUTARK-E2E the page says the Android phone is not reachable") }
            guard require(wait(90) { !self.logEvents("home-back").isEmpty }, "the Android phone's runtime did not start again") else { return }
            try Data("Nochmal".utf8).write(to: URL(fileURLWithPath: statusFile + ".go"), options: .atomic)
            guard require(wait(30) { self.status()?["sendReady"] as? Bool == true }, "the composer does not have the second word ready: \(statusText())") else { return }
            try Data().write(to: URL(fileURLWithPath: statusFile + ".send"), options: .atomic)
            guard require(wait(90) {
                let messages = self.logEvents("message")
                return messages.contains { $0["author"] as? String == "human" && $0["body"] as? String == "Nochmal" }
                    && messages.contains { $0["author"] as? String == "agent" && $0["state"] as? String == "final" && ($0["body"] as? String ?? "").hasSuffix("Nochmal") }
            }, "no second message and Echo after the Android phone's runtime started again: \(statusText())") else { return }
            guard require(wait(60) {
                guard let state = self.status() else { return false }
                return state["halloVisible"] as? Bool == true && state["echoVisible"] as? Bool == true
            }, "the second message and its Echo are not visible in the chat: \(statusText())") else { return }
            guard require(wait(20) { self.logEvents("phone-way").contains { $0["afterRestart"] as? Bool == true && $0["direct"] as? Bool == true } }
                          && !logEvents("phone-way").contains { $0["relay"] as? Bool == true },
                          "the iPhone did not go straight to the Android phone after restart") else { return }
            print("AUTARK-E2E verified the direct way after restart")
            guard require(status()?["pid"] as? Int == pid, "the app was started again in between") else { return }
            shot("06-telefon-wieder-da.png")
            print("AUTARK-E2E verified the second message after the Android phone's runtime started again: \(statusText())")
        }

        // 5c. The same network without the meeting server: it goes away for good, the PC stays. The open app keeps its PC, and a cold start
        //     finds it again; each time a message goes both ways, which nothing but the direct way can carry now.
        if pc["home"] as? String == "pc", !expectedStore {
            try Data().write(to: URL(fileURLWithPath: out + "/server-off"), options: .atomic)
            guard require(wait(30) { !self.logEvents("server-off").isEmpty }, "the meeting server did not go away") else { return }
            guard require(try sendAndSee("Direkt", statusFile), "no message both ways in the open app without the meeting server: \(statusText())") else { return }
            shot("07-ohne-server.png")
            print("AUTARK-E2E verified a message both ways without the meeting server, in the open app")
            let pid = try XCTUnwrap(status()?["pid"] as? Int)
            app.terminate()
            for file in [statusFile, statusFile + ".go", statusFile + ".send"] { try? FileManager.default.removeItem(atPath: file) }
            try Data().write(to: URL(fileURLWithPath: statusFile + ".chat"), options: .atomic) // the driver opens the chat on the start page
            app.launch()
            guard require(wait(60) {
                guard let state = self.status(), let fresh = state["pid"] as? Int else { return false }
                return fresh != pid && state["atChat"] as? Bool == true && state["composer"] as? Bool == true
            }, "the chat did not open after a cold start without the meeting server: \(statusText())") else { return }
            guard require(try sendAndSee("Kaltstart", statusFile), "no message both ways after a cold start without the meeting server: \(statusText())") else { return }
            shot("08-ohne-server-kaltstart.png")
            print("AUTARK-E2E verified a message both ways without the meeting server, after a cold start")
            try FileManager.default.removeItem(atPath: statusFile + ".chat") // step 6 looks at the start page
        }
        // 6. The PC is gone (it and the meeting server stop), the app is quit and started cold: its own interface comes up at once,
        //    without any PC, and shows its connection state itself – no native screen, no "Try again".
        let firstPid = status()?["pid"] as? Int ?? 0
        try FileManager.default.removeItem(atPath: statusFile + ".go")
        try FileManager.default.removeItem(atPath: statusFile + ".send")
        try Data().write(to: URL(fileURLWithPath: out + "/stop"), options: .atomic)
        guard require(wait(60) { !self.logEvents("stopping").isEmpty }, "the PC did not stop") else { return }
        Thread.sleep(forTimeInterval: 4)
        app.terminate()
        try? FileManager.default.removeItem(atPath: statusFile)
        let launchedAt = Date()
        app.launch()
        guard require(wait(60) {
            guard let state = self.status() else { return false }
            return state["phase"] as? String == "page" && state["rendered"] as? Bool == true && (state["pid"] as? Int ?? 0) != firstPid
        }, "the app's own interface did not come up without a PC after a cold start: \(statusText())") else { return }
        XCTAssertGreaterThan(status()?["uiServed"] as? Int ?? 0, 0, "the cold-started page was not answered by the app: \(statusText())")
        XCTAssertEqual(status()?["poisoned"] as? Bool, false, "the PC's marker page reached the phone: \(statusText())")
        XCTAssertGreaterThan(status()?["textLength"] as? Int ?? 0, 0, "the page is empty: \(statusText())")
        XCTAssertFalse(app.staticTexts["Can't reach"].exists, "a native offline screen covers the page")
        XCTAssertFalse(app.buttons["Try again"].exists, "a native Try-again button covers the page")
        XCTAssertFalse(app.buttons["ai-consent-agree"].exists, "the AI data question is asked a second time")
        // The page must say on its own that the PC is not reachable (seen about 2 s after the start since d1dd1c79); the screenshot
        // is taken no earlier than 6 s after the cold start, so the connection line and the lists have settled.
        guard require(wait(15) { self.status()?["notReachable"] as? Bool == true }, "the page does not say 'not reachable' after a cold start without a PC: \(statusText())") else { return }
        let sinceLaunch = Date().timeIntervalSince(launchedAt)
        if sinceLaunch < 6 { Thread.sleep(forTimeInterval: 6 - sinceLaunch) }
        shot("05-pc-weg-eigene-oberflaeche.png")
        print("AUTARK-E2E own interface after the PC was gone and a cold start (screenshot \(Int(Date().timeIntervalSince(launchedAt))) s after launch): \(statusText())")
    }

    // MARK: without our meeting server

    /// There is no meeting server (ios-e2e.yml, no_server): the phone joins over the public relays by the company's number or its QR code,
    /// a message goes both ways, and again after a cold start. Nothing but the introduction over the relays can bring the two together.
    @MainActor
    func testJoinWithoutOurServer() throws {
        continueAfterFailure = false
        try readConfig()
        let pc = try readPcJson()
        XCTAssertNil(pc["relay"], "pc.json has a meeting server")
        let byNumber = join == "number"
        let code = try XCTUnwrap(pc[byNumber ? "companyId" : "link"] as? String, "pc.json has no number or QR code")
        let owner = try XCTUnwrap(pc["owner"] as? String, "pc.json has no owner")
        let chatId = try XCTUnwrap(pc["chatId"] as? String, "pc.json has no chatId")
        let statusFile = shots + "/app-status.json"
        for end in ["", ".go", ".send", ".chat", ".devices"] { try? FileManager.default.removeItem(atPath: statusFile + end) }
        let before = logEvents("accepted").count, asked = logEvents("request").count
        addUIInterruptionMonitor(withDescription: "system alerts") { alert in
            for name in ["Allow", "Allow While Using App", "OK"] where alert.buttons[name].exists { alert.buttons[name].tap(); return true }
            return false
        }

        app = XCUIApplication()
        app.launchArguments = ["-AutarkConnect", code, "-AutarkChat", chatId, "-AutarkE2EStatus", statusFile, "-AppleLanguages", "(en)", "-AppleLocale", "en_US"]
        let began = Date()
        func mark(_ step: String) { print("AUTARK-E2E no-server \(step) [\(Int(Date().timeIntervalSince(began))) s]") }
        app.launch()
        mark("the app is started")
        let agree = app.buttons["ai-consent-agree"]
        guard require(agree.waitForExistence(timeout: 30), "the AI data question is not shown at the first start") else { return }
        agree.tap()
        mark("Agree is tapped")
        if !agree.waitForNonExistence(timeout: 10) { // the very first start on a fresh Simulator is slow: a tap may come too early
            mark("Agree was still there after the first tap")
            agree.tap()
        }

        // 1. Who joins: the company's owner, on a phone of their own.
        let name = app.textFields["who-name"]
        let asks = name.waitForExistence(timeout: 60)
        if !asks { mark("instead of who joins: \(standsThere())") }
        guard require(asks, "the phone never asked who joins") else { return }
        mark("the phone asked who joins")
        name.tap()
        name.typeText(owner)
        app.buttons["who-already"].tap()

        // 2. By number the PC wants the four digits this phone shows; whoever scanned the code stood in front of it, so nothing is typed.
        if byNumber {
            let pairCode = app.staticTexts["pair-code"]
            guard require(wait(90) { pairCode.exists && self.digits(pairCode.label).count == 4 }, "the phone never showed four digits") else { return }
            mark("the phone shows four digits")
            let shown = digits(pairCode.label)
            guard require(wait(60) { self.logEvents("request").count > asked }, "no request over the public relays reached the PC") else { return }
            try Data(shown.utf8).write(to: URL(fileURLWithPath: out + "/typed-code"), options: .atomic)
        } else {
            guard require(wait(120) { self.logEvents("request").count > asked }, "no request over the public relays reached the PC") else { return }
        }
        guard require(wait(90) { self.logEvents("accepted").count > before }, "the PC never accepted over the public relays") else { return }
        if !byNumber { mark("joined by QR code") }
        mark("the PC accepted")

        // 3. The chat opens, and a message goes both ways.
        guard require(wait(120) { self.status()?["atChat"] as? Bool == true && self.status()?["composer"] as? Bool == true },
                      "the chat did not open after joining over the public relays: \(statusText())") else { return }
        guard require(try sendAndSee(byNumber ? "Nummer" : "Scan", statusFile), "no message both ways in the open app over the public relays: \(statusText())") else { return }
        mark("a message both ways in the open app")

        // 4. The app is ended and started cold: it finds the PC again over the relays.
        let pid = try XCTUnwrap(status()?["pid"] as? Int)
        app.terminate()
        for end in ["", ".go", ".send"] { try? FileManager.default.removeItem(atPath: statusFile + end) }
        try Data().write(to: URL(fileURLWithPath: statusFile + ".chat"), options: .atomic) // the driver opens the chat on the start page
        app.launch()
        guard require(wait(90) {
            guard let state = self.status(), let fresh = state["pid"] as? Int else { return false }
            return fresh != pid && state["atChat"] as? Bool == true && state["composer"] as? Bool == true
        }, "the chat did not open after a cold start over the public relays: \(statusText())") else { return }
        guard require(try sendAndSee(byNumber ? "NummerKalt" : "ScanKalt", statusFile), "no message both ways after a cold start over the public relays: \(statusText())") else { return }
        mark("a message both ways after a cold start")
        XCTAssertFalse(logEvents("phone-way").contains { $0["relay"] as? Bool == true }, "bytes went over a meeting server")
        if logEvents("phone-way").contains(where: { $0["direct"] as? Bool == true }) { mark("the PC counts the way as direct") }
    }

    // MARK: helpers

    /// Which level of the app is on screen, as one of a few fixed words: the run's log is public, so never a text of the app itself.
    @MainActor private func standsThere() -> String {
        if app.state != .runningForeground { return app.state == .notRunning ? "app ended" : "app not in front" }
        if app.buttons["ai-consent-agree"].exists { return "AI data question" }
        if app.staticTexts["who-title"].exists { return "question without its field" }
        if app.staticTexts["pair-code"].exists { return "digits" }
        if app.buttons["cancel"].exists { return "wait level" }
        if app.buttons["scan"].exists {
            let said = app.staticTexts["message"].exists ? app.staticTexts["message"].label : ""
            if said.isEmpty { return "start level, no reason" }
            if said.hasPrefix("Nothing answered") || said.hasPrefix("No device with this code") { return "start level, nobody answered" }
            if said.hasPrefix("Enter the 9-digit") || said.hasPrefix("A code has 9") || said.hasPrefix("This code has a typo") { return "start level, number refused" }
            if said.contains("meeting server") { return "start level, meeting server" }
            return "start level, another reason"
        }
        return "none of them"
    }

    /// Writes `word` into the chat, sends it and waits until the PC has it and its Echo, and both stand in the chat on the phone.
    @MainActor private func sendAndSee(_ word: String, _ statusFile: String) throws -> Bool {
        for file in [statusFile + ".go", statusFile + ".send"] { try? FileManager.default.removeItem(atPath: file) }
        try Data(word.utf8).write(to: URL(fileURLWithPath: statusFile + ".go"), options: .atomic)
        guard wait(30, {
            guard let state = self.status() else { return false }
            return state["word"] as? String == word && state["sendReady"] as? Bool == true
        }) else { return false }
        try Data().write(to: URL(fileURLWithPath: statusFile + ".send"), options: .atomic)
        guard wait(45, {
            let messages = self.logEvents("message")
            return messages.contains { $0["author"] as? String == "human" && $0["body"] as? String == word }
                && messages.contains { $0["author"] as? String == "agent" && $0["state"] as? String == "final" && ($0["body"] as? String ?? "").hasSuffix(word) }
        }) else { return false }
        return wait(45) {
            guard let state = self.status() else { return false }
            return state["word"] as? String == word && state["sent"] as? Bool == true
                && state["halloVisible"] as? Bool == true && state["echoVisible"] as? Bool == true
        }
    }

    /// A finding that ends the test: recorded as a failure, the caller returns.
    @MainActor private func require(_ ok: Bool, _ message: String) -> Bool {
        if !ok {
            if !XCUIApplication().staticTexts["pair-code"].exists { shot("98-fehler.png") }
            XCTFail(message)
        }
        return ok
    }

    @MainActor private func readConfig() throws {
        let env = ProcessInfo.processInfo.environment
        var folder = env["AUTARK_E2E_OUT"]
        var target = env["AUTARK_E2E_SHOTS"]
        if folder == nil || target == nil,
           let data = FileManager.default.contents(atPath: "/tmp/autark-e2e-config.json"),
           let json = try? JSONSerialization.jsonObject(with: data) as? [String: String] {
            folder = folder ?? json["out"]
            target = target ?? json["shots"]
            join = json["join"] ?? ""
        }
        join = env["AUTARK_E2E_JOIN"] ?? join
        out = try XCTUnwrap(folder, "AUTARK_E2E_OUT is not set (and /tmp/autark-e2e-config.json is missing)")
        shots = try XCTUnwrap(target, "AUTARK_E2E_SHOTS is not set")
        try FileManager.default.createDirectory(atPath: shots, withIntermediateDirectories: true)
    }

    @MainActor private func readPcJson() throws -> [String: Any] {
        let data = try XCTUnwrap(FileManager.default.contents(atPath: out + "/pc.json"), "no pc.json in \(out)")
        return try XCTUnwrap(try JSONSerialization.jsonObject(with: data) as? [String: Any])
    }

    @MainActor private func log() -> String { (try? String(contentsOfFile: out + "/pc.log", encoding: .utf8)) ?? "" }

    @MainActor private func logEvents(_ name: String) -> [[String: Any]] {
        log().split(separator: "\n").compactMap { line in
            guard let object = try? JSONSerialization.jsonObject(with: Data(line.utf8)) as? [String: Any], object["event"] as? String == name else { return nil }
            return object
        }
    }

    /// What the app's E2EDriver reported last (nil: no file yet).
    @MainActor private func status() -> [String: Any]? {
        guard let data = FileManager.default.contents(atPath: shots + "/app-status.json") else { return nil }
        return (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
    }

    @MainActor private func statusText() -> String {
        guard let data = FileManager.default.contents(atPath: shots + "/app-status.json"), let text = String(data: data, encoding: .utf8) else { return "no report file" }
        return text
    }

    @MainActor private func digits(_ text: String) -> String { text.filter { $0.isASCII && $0.isNumber } }

    /// Polls `check` twice a second until it is true or the seconds are over.
    @MainActor private func wait(_ seconds: TimeInterval, _ check: () -> Bool) -> Bool {
        let end = Date().addingTimeInterval(seconds)
        while Date() < end {
            if check() { return true }
            Thread.sleep(forTimeInterval: 0.5)
        }
        return check()
    }

    @MainActor private func shot(_ name: String) {
        let screenshot = XCUIScreen.main.screenshot()
        do {
            try screenshot.pngRepresentation.write(to: URL(fileURLWithPath: shots + "/" + name), options: .atomic)
        } catch {
            XCTFail("could not write screenshot \(name): \(error)")
        }
        let attachment = XCTAttachment(screenshot: screenshot)
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
        print("AUTARK-E2E screenshot \(name)")
    }
}
