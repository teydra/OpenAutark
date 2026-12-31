// A new person joins a company by its Company ID, the way an App Store reviewer does: AI consent, "Enter a code instead" and nine digits,
// or "Choose from gallery" and a picture of its QR code (which goes on as a scan does; the Simulator has no camera), their name, the wait screen, then the company's chats in the page; they write a question and must see an answer on screen.
// Everything goes through what is on the screen (taps, the keyboard, accessibility labels). No hook of the app is used, so the app can
// be built with APP_STORE alone, as the shipped one is.
//   pc    the runner's own throw-away PC with the fake engine: the answer is an "Echo: …". That engine writes into a chat only for the
//         company's owner, so the harness asks the same as the owner once the new person's question has reached the PC (e2e-pc.mjs)
//   live  a real company with a real model: the answer must hold the product of two numbers the question names, which no echo does
// The run log is public. This test prints only fixed lines ("REVIEWER-E2E …"): never the ID, a name, a chat or any text of the screen.
// Started by Tools/reviewer-sim.sh, which writes /tmp/autark-reviewer.json; without that file the test is skipped.
import XCTest

final class CompanyIdJoinUITests: XCTestCase {
    private struct Question: Decodable {
        var ask: String
        var words: [String]?  // each must stand in the answer
    }

    private struct Setup: Decodable {
        var mode: String      // pc | live
        var id: String        // the Company ID, nine digits
        var name: String      // the name to join with
        var chat: String      // words of the chat row to open
        var join: String?     // live: "already" (nil too) or "plain", the Join button for someone who is a member already
        var until: String?    // live: "chat" ends with the chat open and writes nothing; "declined": the company must turn the join down and say why; nil: the answer
        var questions: [Question]? // live: asked one after the other in place of the two numbers; an answer is new text that has come to rest
        var shots: String?    // live: a folder for pictures of the screen, which the harness encrypts for the sender alone
        var link: String?     // the QR code's text: its picture lies in the photos, and the test chooses it there; nil: the digits are typed
        var relay: String?    // the runner's own meeting server; nil: the app's own
        var out: String?      // the PC's folder (typed-code)
    }

    private var app: XCUIApplication!
    private var shots: String? // Setup.shots, for the picture of a failed step

    @MainActor
    func testJoinByCompanyIdAndGetAnAnswer() throws {
        continueAfterFailure = false
        guard let data = FileManager.default.contents(atPath: "/tmp/autark-reviewer.json") else { throw XCTSkip("no reviewer setup") }
        let setup = try JSONDecoder().decode(Setup.self, from: data)
        let live = setup.mode == "live"
        shots = setup.shots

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

        // 2. the Company ID, as a picture of its QR code or typed
        if setup.link != nil {
            guard step("QR picture chosen", choosesPicture()) else { return }
        } else {
            enter.tap()
            let field = app.textFields["code-field"]
            guard step("code screen", field.waitForExistence(timeout: 20)) else { return }
            field.tap()
            field.typeText(setup.id)
            let connect = app.buttons["connect"]
            guard step("company id typed", wait(10) { connect.exists && connect.isEnabled }) else { return }
            connect.tap()
        }

        // 3. the name step
        let name = app.textFields["who-name"]
        guard step("name step", wait(90) { name.exists }) else { return }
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
        let tapped = Date()
        if plain {
            // The company may refuse a new account under a name it has; the screen then says so, and the other button is the way on.
            _ = wait(40) { self.shows("who-note") || self.app.webViews.firstMatch.exists }
            if shows("who-note") {
                say(shows("who-note", "is already in this company") ? "Join refused: the name is taken" : "Join refused: another reason")
                guard step("button for a member", wait(10) { already.exists && already.isEnabled }) else { return }
                already.tap()
            } else { say("Join was not refused") }
        }

        // 4. the company lets them in. The runner's PC wants the digits the phone shows; the live company accepts by itself, so its
        // wait screen may be gone before anyone looks.
        // Typed digits alone show eight (four are the phone's own, which a person has to carry over), a QR code read here four.
        let shown = app.staticTexts["pair-code"]
        if live {
            var count = 0
            _ = wait(90) {
                if shown.exists { count = self.digits(shown.label).count }
                return count > 0 || self.app.webViews.firstMatch.exists || self.shows("message")
            }
            say(count > 0 ? "wait screen seen after \(seconds(since: tapped)) s, it shows \(count) digits" : "wait screen not seen, waited \(seconds(since: tapped)) s")
        } else {
            guard step("wait screen", wait(60) { shown.exists && self.digits(shown.label).count == (setup.link == nil ? 8 : 4) }), let out = setup.out else { return }
            try Data(digits(shown.label).utf8).write(to: URL(fileURLWithPath: out + "/typed-code"), options: .atomic)
        }
        let page = app.webViews.firstMatch
        if setup.until == "declined" {
            _ = wait(90) { self.shows("message") || page.exists }
            guard step("not let in", !page.exists) else { return }
            guard step("declined, the screen says to scan the QR code", shows("message", "scan the QR code")) else { return }
            say("done live")
            return
        }
        let terms = page.buttons["Accept and continue"]
        let chats = page.buttons.matching(NSPredicate(format: "label MATCHES %@", "([0-9]+[+]? ?)?Chats")).firstMatch
        let composer = page.textViews.matching(NSPredicate(format: "label BEGINSWITH %@", "Message ")).firstMatch
        guard step("joined, the company's page shows", wait(150) { terms.exists || chats.exists || composer.exists }) else { return }
        say("joined at \(clock()) UTC, \(seconds(since: tapped)) s after the tap")
        if terms.exists {
            say("terms question shown")
            terms.tap()
        }

        // 5. the chat
        if !composer.exists {
            guard step("chats tab", wait(40) { chats.exists && chats.isHittable }) else { return }
            chats.tap()
            let row = page.buttons.matching(NSPredicate(format: "label CONTAINS %@", setup.chat)).firstMatch
            // Chats quiet for a week lie in a folded section (ChatList.tsx).
            let older = page.buttons.matching(NSPredicate(format: "label CONTAINS %@", "Older than")).firstMatch
            _ = wait(60) { row.exists || older.exists }
            shot("0-list")
            if !row.exists, older.exists { say("the chat lies under Older, folded"); older.tap() }
            guard step("chat visible in the list", wait(90) { row.exists && row.isHittable }) else { return }
            shot("1-chats")
            row.tap()
        }
        guard step("chat open", wait(40) { composer.exists && composer.isHittable }) else { return }
        if setup.until == "chat" { say("done live"); return }
        Thread.sleep(forTimeInterval: 3) // its earlier messages are drawn

        if let questions = setup.questions, !questions.isEmpty {
            for (index, question) in questions.enumerated() {
                guard asks(question, index + 1, page: page, composer: composer, setup: setup) else { return }
            }
            say("done live")
            return
        }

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

    /// "Choose from gallery": the newest picture first, then the others (the Simulator brings a few of its own), until the app goes on.
    @MainActor private func choosesPicture() -> Bool {
        let gallery = app.descendants(matching: .any)["gallery"].firstMatch
        guard gallery.waitForExistence(timeout: 10) else { say("no gallery button"); return false }
        let pictures = app.images.matching(NSPredicate(format: "identifier == 'PXGGridLayout-Info' OR label BEGINSWITH 'Photo' OR label BEGINSWITH 'Screenshot'"))
        var tried = Set<Int>()
        for round in 0..<8 {
            // iOS brings this picker, and on a freshly erased Simulator it can stay away or empty. Then once more, as a person would, and each
            // time it is said, with what the app shows: a line of its own would be the app's fault, not the picker's.
            var open = false
            for go in 1...3 where !open {
                if go == 1 || gallery.isHittable { gallery.tap() }
                open = wait(40) { pictures.count > 0 }
                if open { break }
                say("no picture in the photo picker, time \(go), picker open: \(!gallery.isHittable), the app says something: \(shows("message"))")
                let cancel = app.buttons["Cancel"].firstMatch
                if !gallery.isHittable, cancel.exists { cancel.tap(); _ = wait(10) { gallery.isHittable } }
            }
            guard open else { say("the photo picker shows no picture"); return false }
            Thread.sleep(forTimeInterval: 2) // the grid settles
            let all = pictures.allElementsBoundByIndex
            // the Simulator's own pictures carry dates up to 2018
            let own = all.indices.filter { all[$0].label.range(of: "20(0[0-9]|1[0-9])", options: .regularExpression) == nil }
            guard let next = (own + Array(all.indices)).first(where: { !tried.contains($0) }) else { say("no picture left"); return false }
            tried.insert(next)
            say("picture \(next + 1) of \(all.count), \(own.count) not from the Simulator")
            all[next].coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
            if round > 0 { Thread.sleep(forTimeInterval: 6) } // the line about the picture before stands until this one is read
            var none = false
            let on = wait(90) { // the app tries a lost connection again, up to five times
                none = self.shows("message", "No QR code")
                return none || self.app.textFields["who-name"].exists || self.app.staticTexts["pair-code"].exists || self.shows("message")
            }
            if !none { return on }
            say("no QR code in it")
        }
        return false
    }

    /// Is there a line with this identifier that holds these words (none: any text)? Asked in one query: an element's label read after
    /// `exists` ends the test when the screen has changed between the two.
    @MainActor private func shows(_ id: String, _ words: String = "") -> Bool {
        let line = NSPredicate(format: "identifier == %@ AND label != ''", id)
        let query = app.staticTexts.matching(line)
        return (words.isEmpty ? query : query.matching(NSPredicate(format: "label CONTAINS %@", words))).count > 0
    }

    @MainActor private func say(_ line: String) { print("REVIEWER-E2E \(line)") }

    /// Types a question, sends it and waits for its answer: text that was not there before, is not the question, and rests for ten seconds.
    @MainActor private func asks(_ question: Question, _ nr: Int, page: XCUIElement, composer: XCUIElement, setup: Setup) -> Bool {
        let before = Set(texts(page))
        let limits = limitTexts(page)
        composer.tap()
        keyboardTip()
        composer.typeText(question.ask)
        guard step("question \(nr) typed", wait(15) { (composer.value as? String)?.contains(question.ask) == true }) else { return false }
        let send = page.buttons["Send"]
        guard step("send button", wait(10) { send.exists && send.isEnabled }) else { return false }
        send.tap()
        guard step("question \(nr) sent and visible", wait(40) {
            (composer.value as? String)?.contains(question.ask) != true && self.texts(page).contains { $0.contains(question.ask) }
        }) else { return false }
        say("question \(nr) sent at \(clock()) UTC")
        var answer = ""
        var since = Date()
        let whole = wait(240) {
            let now = self.texts(page).filter { !before.contains($0) && !$0.contains(question.ask) }.joined(separator: " ")
            if now != answer { answer = now; since = Date() }
            let words = (question.words ?? []).allSatisfy { answer.localizedCaseInsensitiveContains($0) }
            return answer.count >= 60 && words && Date().timeIntervalSince(since) > 10
        }
        shot("\(nr + 1)-answer")
        if limitTexts(page) > limits { say("the page names a usage limit") }
        guard step("answer \(nr) visible", whole && !answer.contains("Echo:")) else { return false }
        say("answer \(nr) at rest at \(clock()) UTC")
        return true
    }

    @MainActor private func texts(_ page: XCUIElement) -> [String] {
        page.staticTexts.allElementsBoundByIndex.map { $0.label }.filter { !$0.isEmpty }
    }

    /// With a comma: the harness lets no full stop through.
    private func seconds(since start: Date) -> String {
        let tenths = Int(Date().timeIntervalSince(start) * 10)
        return "\(tenths / 10),\(tenths % 10)"
    }

    private func clock() -> String {
        let format = DateFormatter()
        format.locale = Locale(identifier: "en_US_POSIX")
        format.timeZone = TimeZone(identifier: "UTC")
        format.dateFormat = "HH:mm:ss"
        return format.string(from: Date())
    }

    @MainActor private func shot(_ name: String) {
        guard let folder = shots else { return }
        do { try XCUIScreen.main.screenshot().pngRepresentation.write(to: URL(fileURLWithPath: "\(folder)/\(name).png")) } catch { say("no picture written") }
    }

    /// One fixed line for the step, and on failure what kind of screen stood there, by yes and no alone.
    @MainActor private func step(_ what: String, _ ok: Bool) -> Bool {
        say("\(ok ? "ok" : "FAILED") \(what)")
        if ok { return true }
        shot("failed")
        for id in ["ai-consent-agree", "enter-code", "code-field", "connect", "who-name", "who-join", "pair-code", "message", "who-note", "gallery"] {
            if app.descendants(matching: .any)[id].firstMatch.exists { say("on screen \(id)") }
        }
        let words = ["Pairing failed", "nine digits", "digits", "not found", "No company", "offline", "did not answer", "No answer", "Declined", "declined",
                     "network", "internet", "too old", "update", "expired", "try again", "Try again", "reach", "in time", "connection",
                     "with this code is online", "Several companies", "Someone called", "meeting server", "Update Autark", "Too many requests", "did not accept", "prove its identity", "Cancelled",
                     "not an Autark pairing code", "not complete", "scan the QR code", "needs a person", "person declined"]
        for id in ["message", "who-note"] {
            if shows(id) {
                say("\(id) is set")
                for word in words where shows(id, word) { say("\(id) holds the words: \(word)") }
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
