// A new person joins a company by typing its Company ID, the way an App Store reviewer does: AI consent, "Enter a code instead", nine
// digits, their name, the wait screen, then the company's chats in the page; they write a question and must see an answer on screen.
// Everything goes through what is on the screen (taps, the keyboard, accessibility labels). No hook of the app is used, so the app can
// be built with APP_STORE alone, as the shipped one is.
//   pc    the runner's own throw-away PC with the fake engine: the answer is an "Echo: …". That engine writes into a chat only for the
//         company's owner, so the harness asks the same as the owner once the new person's question has reached the PC (e2e-pc.mjs)
//   live  a real company with a real model: the answer must hold the product of two numbers the question names, which no echo does
// The run log is public. This test prints only fixed lines ("REVIEWER-E2E …"): never the ID, a name, a chat or any text of the screen.
// Started by Tools/reviewer-sim.sh, which writes /tmp/autark-reviewer.json; without that file the test is skipped.
import XCTest

final class CompanyIdJoinUITests: XCTestCase {
    private struct Setup: Decodable {
        var mode: String      // pc | live
        var id: String        // the Company ID, nine digits
        var name: String      // the name to join with
        var chat: String      // words of the chat row to open
        var join: String?     // live: "already" (nil too) or "plain", the Join button for someone who is a member already
        var relay: String?    // the runner's own meeting server; nil: the app's own
        var out: String?      // the PC's folder (typed-code)
    }

    private var app: XCUIApplication!

    @MainActor
    func testJoinByCompanyIdAndGetAnAnswer() throws {
        continueAfterFailure = false
        guard let data = FileManager.default.contents(atPath: "/tmp/autark-reviewer.json") else { throw XCTSkip("no reviewer setup") }
        let setup = try JSONDecoder().decode(Setup.self, from: data)
        let live = setup.mode == "live"

        addUIInterruptionMonitor(withDescription: "system alerts") { alert in
            for name in ["Allow", "Allow While Using App", "OK"] where alert.buttons[name].exists { alert.buttons[name].tap(); return true }
            return false
        }
        app = XCUIApplication()
        app.launchArguments = ["-AppleLanguages", "(en)", "-AppleLocale", "en_US"]
        if let relay = setup.relay { app.launchArguments += ["-AutarkRelay", relay] }
        app.launch()

        // 1. the first start: AI data question, then the start screen
        let agree = app.buttons["ai-consent-agree"]
        guard step("consent shown", agree.waitForExistence(timeout: 40)) else { return }
        agree.tap()
        let enter = app.buttons["enter-code"]
        guard step("start screen", enter.waitForExistence(timeout: 20)) else { return }
        enter.tap()

        // 2. the Company ID, typed
        let field = app.textFields["code-field"]
        guard step("code screen", field.waitForExistence(timeout: 20)) else { return }
        field.tap()
        field.typeText(setup.id)
        let connect = app.buttons["connect"]
        guard step("company id typed", wait(10) { connect.exists && connect.isEnabled }) else { return }
        connect.tap()

        // 3. the name step
        let name = app.textFields["who-name"]
        guard step("name step", wait(60) { name.exists }) else { return }
        name.tap()
        keyboardTip()
        name.typeText(setup.name)
        // the live company has its reviewer as a member already; on the runner's PC the person is new
        let plain = live && setup.join == "plain"
        let already = app.buttons["who-already"]
        let join = live && !plain ? already : app.buttons["who-join"]
        guard step("name typed", wait(10) { join.exists && join.isEnabled }) else { return }
        say(join == already ? "taps the button for a member" : "taps Join")
        join.tap()
        if plain {
            // The company may refuse a new account under a name it has; the screen then says so, and the other button is the way on.
            let note = app.staticTexts["who-note"]
            _ = wait(40) { (note.exists && !note.label.isEmpty) || self.app.webViews.firstMatch.exists }
            if note.exists, !note.label.isEmpty {
                say(note.label.contains("is already in this company") ? "Join refused: the name is taken" : "Join refused: another reason")
                guard step("button for a member", wait(10) { already.exists && already.isEnabled }) else { return }
                already.tap()
            } else { say("Join was not refused") }
        }

        // 4. the company lets them in. The runner's PC wants the digits the phone shows; the live company accepts by itself, so its
        // wait screen may be gone before anyone looks.
        let shown = app.staticTexts["pair-code"]
        if live {
            say(wait(20) { shown.exists } ? "wait screen seen" : "wait screen not seen")
        } else {
            guard step("wait screen", wait(60) { shown.exists && self.digits(shown.label).count == 8 }), let out = setup.out else { return }
            try Data(digits(shown.label).utf8).write(to: URL(fileURLWithPath: out + "/typed-code"), options: .atomic)
        }
        let page = app.webViews.firstMatch
        let terms = page.buttons["Accept and continue"]
        let chats = page.buttons.matching(NSPredicate(format: "label MATCHES %@", "([0-9]+[+]? ?)?Chats")).firstMatch
        let composer = page.textViews.matching(NSPredicate(format: "label BEGINSWITH %@", "Message ")).firstMatch
        guard step("joined, the company's page shows", wait(150) { terms.exists || chats.exists || composer.exists }) else { return }
        if terms.exists {
            say("terms question shown")
            terms.tap()
        }

        // 5. the chat
        if !composer.exists {
            guard step("chats tab", wait(40) { chats.exists && chats.isHittable }) else { return }
            chats.tap()
            let row = page.buttons.matching(NSPredicate(format: "label CONTAINS %@", setup.chat)).firstMatch
            guard step("chat visible in the list", wait(90) { row.exists && row.isHittable }) else { return }
            row.tap()
        }
        guard step("chat open", wait(40) { composer.exists && composer.isHittable }) else { return }
        Thread.sleep(forTimeInterval: 3) // its earlier messages are drawn

        // 6. a question whose answer stands nowhere on the screen yet
        var a = 0, b = 0
        repeat { a = Int.random(in: 12...19); b = Int.random(in: 13...19) } while holds(page, number: a * b)
        let question = "What is \(a) times \(b)? Please answer with the number only."
        let limitsBefore = limitTexts(page)
        composer.tap()
        keyboardTip()
        composer.typeText(question)
        if !wait(8, { (composer.value as? String)?.contains(question) == true }) {
            say("question not whole in the field, typed once more")
            composer.tap()
            if let half = composer.value as? String { composer.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: half.count)) }
            composer.typeText(question)
        }
        guard step("question typed", wait(10) { (composer.value as? String)?.contains(question) == true }) else { return }
        let send = page.buttons["Send"]
        guard step("send button", wait(10) { send.exists && send.isEnabled }) else { return }
        send.tap()
        let asked = page.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", question))
        guard step("message sent and visible", wait(40) { (composer.value as? String)?.contains(question) != true && asked.count > 0 }) else { return }

        // 7. the answer, on the screen
        if live {
            var limited = false
            let answered = wait(240) {
                if self.holds(page, number: a * b) { return true }
                limited = self.limitTexts(page) > limitsBefore
                return limited
            }
            if limited { say("no answer: the page names a usage limit") }
            guard step("real answer visible (right number, not in the question)", answered && !limited) else { return }
        } else {
            let echo = page.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", "Echo:"))
            guard step("echo answer visible", wait(90) { echo.count > 0 }) else { return }
        }
        say("done \(live ? "live" : "pc")")
    }

    // MARK: what it needs

    @MainActor private func say(_ line: String) { print("REVIEWER-E2E \(line)") }

    /// One fixed line for the step, and on failure what kind of screen stood there, by yes and no alone.
    @MainActor private func step(_ what: String, _ ok: Bool) -> Bool {
        say("\(ok ? "ok" : "FAILED") \(what)")
        if ok { return true }
        for id in ["ai-consent-agree", "enter-code", "code-field", "connect", "who-name", "who-join", "pair-code", "message", "who-note"] {
            if app.descendants(matching: .any)[id].firstMatch.exists { say("on screen \(id)") }
        }
        let words = ["Pairing failed", "nine digits", "digits", "not found", "No company", "offline", "did not answer", "No answer", "Declined", "declined",
                     "network", "internet", "too old", "update", "expired", "try again", "Try again", "reach", "in time", "connection",
                     "with this code is online", "Several companies", "Someone called", "meeting server", "Update Autark", "Too many requests", "did not accept", "prove its identity", "Cancelled"]
        for id in ["message", "who-note"] {
            let text = app.staticTexts[id].firstMatch
            if text.exists, !text.label.isEmpty {
                say("\(id) is set")
                for word in words where text.label.contains(word) { say("\(id) holds the words: \(word)") }
            }
        }
        let page = app.webViews.firstMatch
        if page.exists {
            say("page there with \(min(page.buttons.count, 999)) buttons and \(min(page.staticTexts.count, 999)) texts and \(min(page.textViews.count, 99)) fields")
            for word in ["Accept and continue", "Chats", "Tasks", "Team", "Meetings", "Back", "Send", "Allow", "Not now", "Continue", "Close", "Retry"] where page.buttons[word].exists { say("page button \(word)") }
        } else { say("no page") }
        XCTFail("step failed: \(what)")
        return false
    }

    /// The system keyboard's first-use card ("Speed up your typing…") lies over the keys.
    @MainActor private func keyboardTip() {
        let go = app.keyboards.buttons["Continue"]
        if go.waitForExistence(timeout: 2) { go.tap() } else if app.buttons["Continue"].exists, app.keyboards.count > 0 { app.buttons["Continue"].tap() }
    }

    /// Does a text of the page hold this number on its own (not inside a longer one or a time)?
    @MainActor private func holds(_ page: XCUIElement, number: Int) -> Bool {
        page.staticTexts.matching(NSPredicate(format: "label MATCHES %@", "(?s)(.*[^0-9:.,])?\(number)([^0-9:].*)?")).count > 0
    }

    @MainActor private func limitTexts(_ page: XCUIElement) -> Int {
        page.staticTexts.matching(NSPredicate(format: "label CONTAINS[c] 'usage limit' OR label CONTAINS[c] 'limit reached' OR label CONTAINS[c] 'quota' OR label CONTAINS[c] 'out of credits' OR label CONTAINS[c] 'hit your limit'")).count
    }

    @MainActor private func digits(_ text: String) -> String { text.filter { $0.isASCII && $0.isNumber } }

    @MainActor private func wait(_ seconds: TimeInterval, _ check: () -> Bool) -> Bool {
        let end = Date().addingTimeInterval(seconds)
        while Date() < end {
            if check() { return true }
            Thread.sleep(forTimeInterval: 0.5)
        }
        return check()
    }
}
