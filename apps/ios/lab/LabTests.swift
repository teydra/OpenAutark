// Throwaway, never merged. One test that reads its steps from the environment (LAB_PLAN in the .xctestrun file), so a new order of
// tries needs no new build. Steps are separated by ";", their parts by "|":
//   setup                      starts the app empty, allows the microphone, records once in front as the control
//   closed|<start>             app ended, phone locked, start
//   opened|<seconds>|<start>   app ended, opened by its icon, home, left that long, phone locked, start
//   free|<seconds>|<start>     the same without locking
//      <start> is siri:<words>, siri2:<words>=<answer 6 s later> or button:<name on the Lock Screen activity>
//   app|<button>               presses a button in the app
//   launch|<bundle>  kill|<bundle>  tap|<bundle>|<label>  hold|<bundle>|<label>  type|<bundle>|<text>  swipe|<bundle>|up  dump|<bundle>  siri|<words>
//   live                       puts the Lock Screen activity up once and allows it   place|<bundle>|<x>|<y> taps a point
//   nobutton                   takes the activity away again   siriOn  answers the page "Turn On Siri"
//   make|<action>             a shortcut of that one action in the Shortcuts app; it gets the action's name, so "Run <action>" starts it
//   home  lock  unlock  wait|<seconds>  shot|<name>  read
//   set|<a,b or none>          the app's test switches (Lab.swift), kept until the next set
//   choose|<words>|<words>     takes the first words with which Siri really starts the action; "@" stands for them from then on
//   <start> siriq:<words>=<answer>  answers only once Autark's question is in sight; HOME presses the home button instead,
//                              KEYS <words> types them into the question
//   reply|<words>             types them into the question that is open and presses Done; CANCEL presses Cancel, nothing presses Done at once
// It never fails a try: what iOS did stands in the app's own log, which it prints line by line.
import XCTest

final class LabTests: XCTestCase {
    static let blue = "com.teydralab.autark"
    static let standard = "setup;read"
    let app = XCUIApplication(bundleIdentifier: LabTests.blue)
    let board = XCUIApplication(bundleIdentifier: "com.apple.springboard")
    var seen: Set<String> = []
    var said: [String] = []
    var shots = 0
    var siriWorks = true
    var chosen = "Run Echo Way"
    let born = Date()

    func say(_ t: String) {
        let f = DateFormatter(); f.dateFormat = "HH:mm:ss.SSS"; f.timeZone = TimeZone(identifier: "UTC"); f.locale = Locale(identifier: "en_US_POSIX")
        let line = "LAB \(f.string(from: Date()))Z +\(Int(Date().timeIntervalSince(born))) lock=\(LabLockState()) | \(t)"
        said.append(line)
        NSLog("%@", line)
    }
    func rest(_ s: Double) { RunLoop.current.run(until: Date().addingTimeInterval(s)) }
    func shot(_ name: String) {
        shots += 1
        let a = XCTAttachment(screenshot: XCUIScreen.main.screenshot(), quality: .low)
        a.name = String(format: "%02d-%@", shots, name.replacingOccurrences(of: " ", with: "_")); a.lifetime = .keepAlways
        add(a)
    }

    /// A failure of XCTest is a line in the log, so that the other tries still run.
    override func record(_ issue: XCTIssue) { say("XCTEST \(issue.compactDescription.prefix(300))") }

    func testPlan() {
        continueAfterFailure = true
        let plan = ProcessInfo.processInfo.environment["LAB_PLAN"].flatMap { $0.isEmpty ? nil : $0 } ?? LabTests.standard
        say("PLAN \(plan)")
        say("iOS \(UIDevice.current.systemVersion) \(Locale.preferredLanguages.first ?? "") \(TimeZone.current.identifier)")
        for step in plan.split(separator: ";").map({ $0.trimmingCharacters(in: .whitespaces) }) {
            XCTContext.runActivity(named: step) { _ in
                say("STEP \(step)")
                // XCTest throws when a list changes while it is read; that ends this step, not the whole plan.
                if let why = LabTry({ self.run(step.components(separatedBy: "|")) }) { say("STEP BROKE OFF: \(why.prefix(300))") }
            }
        }
        say("PLAN done")
        let a = XCTAttachment(string: said.joined(separator: "\n")); a.name = "lab.txt"; a.lifetime = .keepAlways
        add(a)
    }

    func run(_ p: [String]) {
        func at(_ i: Int) -> String { i < p.count ? p[i] : "" }
        let other = XCUIApplication(bundleIdentifier: at(1).isEmpty ? LabTests.blue : at(1))
        switch at(0) {
        case "setup": setup()
        case "closed": attempt(wait: nil, lock: true, at(1))
        case "opened": attempt(wait: Double(at(1)) ?? 240, lock: true, at(2))
        case "free": attempt(wait: Double(at(1)) ?? 60, lock: false, at(2))
        case "app": app.activate(); press(app, at(1)); rest(1)
        case "launch": other.activate(); rest(4); answer(); shot(at(1))
        case "kill": other.terminate()
        case "tap": if other == board && LabLockState() == 1 { onLockScreen(at(2)) } else { press(other, at(2)) }; rest(1.5); answer()
        case "hold": press(other, at(2), long: true); rest(1.5); shot("hold " + at(2))
        case "type": other.typeText(at(2)); rest(2)
        case "swipe": if at(2) == "down" { other.swipeDown() } else if at(2) == "left" { other.swipeLeft() } else { other.swipeUp() }; rest(1)
        case "dump": dump(other, all: true)
        case "make": make(at(1))
        case "siri": start("siri:" + at(1)); look("siri"); home(); read()
        case "live": live()
        case "place": other.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: Double(at(2)) ?? 0, dy: Double(at(3)) ?? 0)).tap(); rest(2); answer()
        case "nobutton": app.activate(); press(app, "no button"); rest(1); read()
        case "siriOn": siriOn()
        case "set": set(at(1))
        case "choose": choose(Array(p.dropFirst()))
        case "reply": reply(at(1))
        case "home": home()
        case "lock": say(LabLock())
        case "unlock": unlock()
        case "wait": rest(Double(at(1)) ?? 5)
        case "shot": shot(at(1))
        case "read": read()
        default: say("unknown step")
        }
    }

    // MARK: the tries

    func setup() {
        app.launchArguments = ["-labreset", "1"]
        app.launch()
        app.launchArguments = []
        press(app, "Allow mic"); rest(2); answer()
        press(app, "Allow notices"); rest(2); answer()
        for _ in 0..<2 where !said.contains(where: { $0.contains(" HEARD ") }) { press(app, "Talk now"); rest(12); collect() }
        shot("front")
        home(); rest(1); shot("home")
    }

    func set(_ switches: String) {
        unlock(); app.terminate(); rest(1)
        app.launchArguments = ["-labset", switches.isEmpty ? "none" : switches]
        app.launch(); rest(2)
        app.launchArguments = []
        collect(); home(); app.terminate(); rest(1)
    }

    func choose(_ all: [String]) {
        func begun() -> Int { said.filter { $0.contains(" RUN begins") }.count }
        for words in all {
            let before = begun()
            home(); say("Siri <- \(words) \(LabSiri(words) ?? "sent")"); for _ in 0..<6 where !siriYes() { rest(2) }; shot("choose " + words); for id in ["com.apple.siri", "com.apple.springboard"] { dump(XCUIApplication(bundleIdentifier: id), all: false) }; answer(); rest(12)
            home(); read()
            if begun() > before { chosen = words; say("CHOSEN \(words)"); return }
            say("does not start it: \(words)")
        }
        say("NOTHING CHOSEN")
    }

    /// Before an app's first action Siri asks once "Turn on <app> shortcuts with Siri?" in its own window; the yes also starts the action.
    func siriYes() -> Bool {
        for id in ["com.apple.siri", "com.apple.SiriViewService"] {
            let a = XCUIApplication(bundleIdentifier: id)
            guard a.state == .runningForeground, let list = (try? a.snapshot()).map({ flat($0) }) else { continue }
            guard list.contains(where: { $0.elementType == .button && $0.label == "Turn On" }) else { continue }
            shot("siri asks to turn on"); press(a, "Turn On"); say("Siri's question to turn on Autark's shortcuts: Turn On, in \(id)"); rest(2)
            return true
        }
        return false
    }

    /// Autark's question, wherever Siri shows it.
    func question() -> String? {
        for id in ["com.apple.SiriViewService", "com.apple.siri", "com.apple.springboard", "com.apple.shortcuts", "com.apple.ShortcutsUI", "com.apple.shortcuts.runtime", LabTests.blue] {
            let a = XCUIApplication(bundleIdentifier: id)
            guard a.state == .runningForeground || a.state == .runningBackground, let list = (try? a.snapshot()).map({ flat($0) }) else { continue }
            if list.contains(where: { $0.label.contains("What should Autark do") }) { return id }
        }
        return nil
    }

    /// The question that is open gets its answer by hand, as a person would type it.
    func reply(_ words: String) {
        var place: String?
        for _ in 0..<12 where place == nil { place = question(); if place == nil { rest(1) } }
        shot("question before the answer")
        say(place.map { "QUESTION SEEN in \($0)" } ?? "the question is in no window the test can read: tapped by its place on the screen")
        let host = place.map { XCUIApplication(bundleIdentifier: $0) }
        func at(_ x: Double, _ y: Double) { board.coordinate(withNormalizedOffset: CGVector(dx: x / 750, dy: y / 1334)).tap() }
        func button(_ label: String, _ x: Double, _ y: Double) {
            if let b = host?.buttons[label].firstMatch, b.exists, b.isHittable { b.tap() } else { at(x, y) }
            say("pressed \(label)")
        }
        if words == "CANCEL" { button("Cancel", 204, 336); rest(3); shot("cancelled"); return }
        if !words.isEmpty {
            if let host, let field = [host.textFields.firstMatch, host.textViews.firstMatch].first(where: { $0.exists }) {
                field.tap(); rest(0.5); field.typeText(words); say("typed \(words)")
            } else {
                // the keys of an iPhone SE, small letters and spaces only
                let rows: [(String, Double, Double)] = [("qwertyuiop", 44, 958), ("asdfghjkl", 81, 1066), ("zxcvbnm", 154, 1164)]
                for c in words.lowercased() {
                    if c == " " { at(411, 1283) } else {
                        for (keys, x, y) in rows { if let i = keys.firstIndex(of: c) { at(x + 73.7 * Double(keys.distance(from: keys.startIndex, to: i)), y) } }
                    }
                }
                say("tapped the keys of \(words)")
            }
        }
        rest(1); shot("answer typed")
        button("Done", 545, 336); rest(4); shot("answered")
    }

    /// The first activity on the Lock Screen comes with a question of its own; it is answered once, before the tries.
    func live() {
        byIcon(); press(app, "lock button"); rest(2); home(); say(LabLock()); rest(2)
        XCUIDevice.shared.press(.home); rest(2); shot("live question")
        press(board, "Allow"); rest(2); shot("live answered"); dump(board, all: true)
        unlock(); read()
    }

    func attempt(wait: Double?, lock: Bool, _ how: String) {
        // Each try with a Siri that is off costs minutes of the 45 and shows nothing.
        if how.hasPrefix("siri"), !siriWorks { say("LEFT OUT, Siri is off"); return }
        unlock()
        app.terminate(); rest(1)
        if how.hasPrefix("button:") { byIcon(); press(app, "lock button"); rest(2); home(); app.terminate(); rest(1) }
        if let wait {
            byIcon(); rest(3)
            home()
            // The app is not looked at again from here on: asking after it could keep it awake.
            rest(wait)
        } else { home() }
        if lock { rest(1); say(LabLock()); rest(3) }
        start(how)
        look(how)
        unlock(); answer()
        read()
    }

    /// The names must be words iOS does not use itself: "Dictate" is also a key of the keyboard and of the search field.
    func make(_ action: String, again: Bool = true) {
        let s = XCUIApplication(bundleIdentifier: "com.apple.shortcuts")
        s.terminate(); rest(1); s.activate(); rest(4); answer()
        // The app comes back with the shortcut that was open last.
        let back = s.buttons.matching(NSPredicate(format: "identifier == 'BackButton' AND label == 'Back'")).firstMatch
        if back.exists { back.tap(); rest(2) }
        press(s, "Create Shortcut"); rest(2.5)
        press(s, "Search Actions"); rest(1.5)
        // The first tap can open the list without the keyboard; typing would then go nowhere.
        for round in 1...5 where !s.keyboards.firstMatch.waitForExistence(timeout: 3) {
            say("\(action): no keyboard yet (\(round))")
            let field = s.searchFields.firstMatch
            if field.exists { field.tap() } else { press(s, "Search Actions") }
            rest(1.5)
        }
        s.typeText(action)
        // The first typing brings a page about sliding over the keys, and the list of a new app's actions can come late.
        let row = s.descendants(matching: .any).matching(NSPredicate(format: "label == %@ AND elementType != %d", action, XCUIElement.ElementType.searchField.rawValue)).firstMatch
        for round in 1...4 {
            let go = s.buttons["Continue"].firstMatch
            if go.exists { go.tap(); rest(1.5) }
            if row.waitForExistence(timeout: 8) { break }
            say("\(action): not in the list yet (\(round))")
            s.typeText(XCUIKeyboardKey.delete.rawValue); rest(1); s.typeText(String(action.suffix(1)))
        }
        shot("found " + action)
        press(s, action); rest(3); shot("made " + action)
        let names = (try? s.snapshot()).map { flat($0) }?.map(\.label).filter { !$0.isEmpty } ?? []
        let made = names.contains { $0.contains(action + ", Actions Menu") }
        say("MADE \(action): \(made ? "yes" : "NO") \(names.prefix(12))")
        if back.exists { back.tap(); rest(2) }
        home()
        if !made, again { make(action, again: false) }
    }

    /// A held home button brings up Siri, or the page that turns it on.
    /// Behind "Turn On Siri" come more pages (first the choice of a voice, with "Next" waiting for one). Leaving before the last page leaves Siri off.
    func siriOn() {
        say(LabHoldHome()); rest(2); shot("siri page")
        for round in 1...8 {
            answer(); dump(board, all: false)
            let labels = Set(((try? board.snapshot()).map { flat($0) } ?? []).filter { $0.elementType == .button || $0.elementType == .cell || $0.elementType == .staticText }.map(\.label))
            if labels.contains("Voice 2") { press(board, "Voice 2"); rest(4); shot("voice chosen"); press(board, "Next") }
            else if let go = ["Turn On Siri", "Next", "Continue", "Agree", "Done", "Not Now"].first(where: { labels.contains($0) }) { press(board, go); say("Siri page \(round): \(go)") }
            else { say("Siri page \(round): nothing left to press"); break }
            rest(4); shot("siri page after \(round)")
        }
        home(); home()
        let why = LabSiri("What time is it"); rest(6); shot("siri works"); say("Siri <- What time is it \(why ?? "sent")")
        siriWorks = !said.contains { $0.contains("it is not enabled on this device") }
        say("SIRI \(siriWorks ? "is on" : "is OFF, tries with Siri are left out")")
        home(); home()
    }

    /// No swipe here: beside the Lock Screen lies the camera, and a swiped activity moves away from under the tap.
    /// Several activities lie on a stack; the first tap opens it, the next one reaches the button.
    func onLockScreen(_ what: String) {
        let always = board.descendants(matching: .any).matching(NSPredicate(format: "label == 'Always Allow'")).firstMatch
        if what != "Always Allow", always.exists { always.tap(); say("Always Allow answered"); rest(1) }
        shot("before " + what)
        for round in 1...3 {
            let hits = board.descendants(matching: .any).matching(NSPredicate(format: "label == %@", what)).allElementsBoundByIndex
            guard let e = hits.last(where: { $0.isHittable }) ?? hits.last else { say("\(what): not on the Lock Screen (\(round))"); shot("no " + what); rest(1); continue }
            let free = e.isHittable, f = e.frame
            if free { e.tap() } else { e.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap() }
            say("\(what): tap \(round) at \(Int(f.midX)),\(Int(f.midY)), \(hits.count) of that name, \(free ? "free" : "covered"), lock=\(LabLockState())")
            if free { return }
            rest(1.2); shot("after tap \(round)")
        }
    }

    func start(_ how: String) {
        let p = how.split(separator: ":", maxSplits: 1).map(String.init)
        let what = p.count > 1 ? p[1] : ""
        if p.first == "button" {
            if LabLockState() == 1 { XCUIDevice.shared.press(.home); rest(1.5) }
            say("Lock Screen, lock state now \(LabLockState())")
            onLockScreen(what)
            return
        }
        let words = what.replacingOccurrences(of: "@", with: chosen).components(separatedBy: "=")
        say("Siri <- \(words[0]) \(LabSiri(words[0]) ?? "sent")")
        if p.first == "siriq", words.count > 1 {
            var place: String?
            for _ in 0..<20 where place == nil { rest(1); if !siriYes() { place = question() } }
            shot("asks")
            guard let place else { say("Siri shows no question"); return }
            say("QUESTION SEEN in \(place)"); rest(1.5)
            if words[1] == "HOME" { home(); say("cancelled with the home button") } else if words[1].hasPrefix("KEYS ") { reply(String(words[1].dropFirst(5))) } else { say("Siri <- \(words[1]) \(LabSiri(words[1]) ?? "sent")") }
        }
        if p.first == "siri2", words.count > 1 { rest(6); shot("asks"); say("Siri <- \(words[1]) \(LabSiri(words[1]) ?? "sent")") }
    }

    func look(_ name: String) {
        rest(4); shot(name + " 4s")
        for id in ["com.apple.springboard", "com.apple.siri", "com.apple.SiriViewService"] { dump(XCUIApplication(bundleIdentifier: id), all: false) }
        let asks = answer()
        rest(5); shot(name + " 9s")
        if asks { rest(5); shot(name + " after the question") }
    }

    // MARK: hands

    /// The icon, so that the app starts the way a person starts it and not as a child of the test.
    func byIcon() {
        home(); home()
        let icon = board.icons["Autark"].firstMatch
        for _ in 0..<5 where !(icon.exists && icon.isHittable) { board.swipeLeft(); rest(1) }
        if icon.exists && icon.isHittable { icon.tap(); say("opened by its icon") } else { app.activate(); say("no icon in reach, activated by the test") }
    }

    func home() { XCUIDevice.shared.press(.home); rest(1.2) }

    func unlock() {
        guard LabLockState() == 1 else { return }
        for _ in 0..<3 where LabLockState() == 1 { home(); home() }
        if LabLockState() == 1 { board.swipeUp(); rest(1.5) }
        if LabLockState() == 1 { say("STILL LOCKED"); shot("still locked") }
    }

    func press(_ a: XCUIApplication, _ label: String, long: Bool = false) {
        for test in ["label == %@ OR identifier == %@", "label BEGINSWITH[c] %@ OR value BEGINSWITH[c] %@"] {
            let hits = a.descendants(matching: .any).matching(NSPredicate(format: test, label, label))
            _ = hits.firstMatch.waitForExistence(timeout: 5)
            var list = hits.allElementsBoundByIndex
            // A row that runs out of the screen: a tap beside the screen would do nothing.
            for _ in 0..<3 where !list.isEmpty && !list.contains(where: { $0.isHittable }) && a.scrollViews.firstMatch.exists { a.scrollViews.firstMatch.swipeLeft(); rest(0.7); list = hits.allElementsBoundByIndex }
            if let e = list.last(where: { $0.isHittable }) { if long { e.press(forDuration: 1.4) } else { e.tap() }; return }
            if let e = list.last { e.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap(); say("\(label): tapped at its place"); return }
        }
        say("NOT FOUND \(label)"); shot("not found " + label)
    }

    /// iOS's own questions: the microphone and Siri's "turn on" get a yes, the location a no.
    @discardableResult
    func answer() -> Bool {
        var any = false
        for _ in 0..<4 {
            let alert = board.alerts.firstMatch
            guard alert.waitForExistence(timeout: 1) else { break }
            guard let all = (try? alert.snapshot()).map({ self.flat($0) }) else { break }
            let names = all.filter { $0.elementType == .button }.map(\.label), texts = all.filter { $0.elementType == .staticText }.map(\.label)
            say("QUESTION \(texts) \(names)")
            shot("question")
            let no = texts.contains { $0.lowercased().contains("location") }
            let yes = ["Allow", "Always Allow", "Turn On", "OK", "Continue", "Enable", "Not Now", "Close"]
            let wish = no ? names.first(where: { $0.hasPrefix("Don") }) : yes.first(where: { names.contains($0) })
            guard let wish = wish ?? names.last else { break }
            alert.buttons[wish].tap(); say("answered \(wish)"); any = true
            rest(1)
        }
        return any
    }

    /// Read from one snapshot: asking element by element fails when the screen changes in between.
    func flat(_ s: any XCUIElementSnapshot) -> [any XCUIElementSnapshot] { [s] + s.children.flatMap { flat($0) } }

    func dump(_ a: XCUIApplication, all: Bool) {
        guard a.state == .runningForeground || a.state == .runningBackground else { say("\(a) state=\(a.state.rawValue)"); return }
        let list: [any XCUIElementSnapshot]
        do { list = flat(try a.snapshot()) } catch { say("no snapshot of \(a): \(error.localizedDescription.prefix(200))"); return }
        if all {
            for e in list where !(e.label.isEmpty && e.identifier.isEmpty) || [.button, .textField, .textView, .cell, .switch].contains(e.elementType) {
                let f = e.frame
                say("  type\(e.elementType.rawValue) \(Int(f.minX)),\(Int(f.minY)) \(Int(f.width))x\(Int(f.height)) id=\(e.identifier) label=\(e.label.prefix(120)) value=\("\(e.value ?? "")".prefix(60))\(e.isEnabled ? "" : " disabled")")
            }
        } else {
            func names(_ k: XCUIElement.ElementType) -> [String] { list.filter { $0.elementType == k && !$0.label.isEmpty }.prefix(25).map { "\($0.label.prefix(120))" } }
            say("  sees state=\(a.state.rawValue) texts=\(names(.staticText)) buttons=\(names(.button)) fields=\(names(.textView) + names(.textField))")
        }
    }

    // MARK: the app's own log

    /// What waited goes to the stand-in once the app is open: that takes a moment.
    func read() { app.activate(); rest(5); collect(); home() }

    func collect() {
        let text = app.staticTexts["log"].firstMatch
        guard text.waitForExistence(timeout: 8) else { say("NO LOG"); shot("no log"); return }
        for line in text.label.components(separatedBy: "\n") where !line.isEmpty && !seen.contains(line) { seen.insert(line); say("APP \(line)") }
    }
}
