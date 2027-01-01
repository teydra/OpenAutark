// The app's side of the control part, over a real loopback line to the runner's own protocol code (RunnerSession) with a made-up page
// behind it: setting it up, the screen in pixels, and the touches of `moon` that must happen – and the ones that must not.
import XCTest
@testable import AutarkCore

/// A page with a button, a field and a password field; it counts every touch.
private final class FakePhone {
    static let token = String(repeating: "ab", count: 32)
    let port: Int
    private let listener: LoopbackListener
    private let lock = NSLock()
    private var text = "", secretText = "", focus = "", added = 0, moved = false, taps = 0

    init() throws {
        var found: LoopbackListener?
        for port in 50_100..<50_140 where found == nil { found = try? LoopbackListener(port: port, fallback: false) }
        listener = try XCTUnwrap(found)
        port = listener.port
        Thread.detachNewThread { [self] in while let line = listener.accept() { Thread.detachNewThread { self.serve(line) } } }
    }

    /// The next `state` waits until release(); `arrived` says that it came.
    let arrived = DispatchSemaphore(value: 0)
    private let gate = DispatchSemaphore(value: 0)
    private var held = false
    func hold() { lock.lock(); held = true; lock.unlock() }
    func release() { gate.signal() }
    private func waitIfHeld() {
        lock.lock()
        let wait = held
        held = false
        lock.unlock()
        if wait { arrived.signal(); gate.wait() }
    }

    var touched: Int { lock.lock(); defer { lock.unlock() }; return taps }
    var secret: String { lock.lock(); defer { lock.unlock() }; return secretText }
    /// Another page comes up under the same finger.
    func move() { lock.lock(); moved = true; lock.unlock() }

    private func serve(_ line: TcpConnection) {
        let session = RunnerSession(token: RunnerWire.token(FakePhone.token)!, caps: ["tree"], now: Clock.nowMs(), welcome: { ["runner": "test"] }, uptimeMs: { 1 })
        while let bytes = line.read(max: 65_536, timeoutSeconds: 20) {
            var actions = session.receive(bytes, now: Clock.nowMs())
            while !actions.isEmpty {
                switch actions.removeFirst() {
                case .send(let out): _ = line.write(out)
                case .close: line.shutdown(); return
                case .perform(let id, let op): actions += session.complete(id: id, answer: .done(answer(op)))
                default: break
                }
            }
        }
    }

    private var screen: JSONObject { ["width": 390.0, "height": 844.0, "scale": 3.0, "orientation": "portrait"] }

    private func answer(_ op: RunnerOp) -> JSONObject {
        if case .state = op { waitIfHeld() }
        lock.lock(); defer { lock.unlock() }
        switch op {
        case .state: return ["front": ["bundle": "com.example.list"] as JSONObject, "screen": screen, "locked": false, "keyboard": !focus.isEmpty, "alert": false]
        case .tree:
            func node(_ i: Int, _ p: Int, _ type: String, _ frame: [Double], _ more: JSONObject = [:]) -> JSONObject {
                more.merging(["i": i, "p": p, "d": p < 0 ? 0 : 1, "type": type, "frame": frame]) { $1 }
            }
            let words = moved ? "Delete everything" : "Add"
            var nodes = [
                node(0, -1, "Application", [0, 0, 390, 844], ["label": "List", "app": "com.example.list"]),
                node(1, 0, "Button", [300, 60, 60, 40], ["label": words]),
                node(2, 0, "TextField", [20, 200, 350, 40], ["id": "title", "placeholder": "Title", "value": text.isEmpty ? "Title" : text, "focused": focus == "title"]),
                node(3, 0, "SecureTextField", [20, 300, 350, 40], ["id": "word", "secure": true, "filled": !secretText.isEmpty, "focused": focus == "word"]),
            ]
            for i in 0..<added { nodes.append(node(nodes.count, 0, "StaticText", [20, 400 + Double(i) * 30, 200, 20], ["label": "Line \(i)"])) }
            return ["front": ["bundle": "com.example.list"] as JSONObject, "screen": screen, "count": nodes.count, "truncated": false, "nodes": nodes]
        case .tap(let x, let y, _, _):
            taps += 1
            if x >= 300 && x < 360 && y >= 60 && y < 100 { added += 1 }
            focus = y >= 200 && y < 240 ? "title" : (y >= 300 && y < 340 ? "word" : focus)
            return [:]
        case .text(let typed):
            for c in typed {
                if c == "\u{8}" { if focus == "word" { secretText = String(secretText.dropLast()) } else { text = String(text.dropLast()) } }
                else if focus == "word" { secretText.append(c) } else { text.append(c) }
            }
            return ["typed": typed.count]
        default: return [:]
        }
    }

    func stop() { listener.close() }
}

final class HandTests: XCTestCase {
    private func ask(_ desk: HandDesk, _ op: String, _ args: JSONObject = [:], came: Int64 = Clock.nowMs()) throws -> JSONObject {
        // through JSON, as it comes from the PC
        let read = try Json.object(Json.write(args))
        let request = PhoneUseResponder.Request(id: "r", op: op, args: read, job: "run_1", by: "Juri", came: came)
        XCTAssertTrue(desk.takes(request), op)
        let done = expectation(description: op)
        var out: Result<JSONObject, UseState.Refusal>?
        desk.work(request, for: ObjectIdentifier(self)) { out = $0; done.fulfill() }
        wait(for: [done], timeout: 20)
        return try XCTUnwrap(out).get()
    }

    private func shot(_ answer: JSONObject) throws -> (id: Int, nodes: [JSONObject]) {
        let screen = try XCTUnwrap(answer["screen"] as? JSONObject)
        return (try XCTUnwrap(screen["id"] as? Int), try XCTUnwrap(screen["nodes"] as? [JSONObject]))
    }

    /// The PC gives up after 20 s and may ask again: a step that reaches its first touch too late leaves it.
    func testALateStepTouchesNothing() throws {
        let phone = try FakePhone()
        defer { phone.stop() }
        let desk = HandDesk(kept: "\(phone.port):\(FakePhone.token)", keep: { _ in }, launch: { false })
        let tap: JSONObject = ["x": 990, "y": 240]
        func late(_ op: String, _ args: JSONObject, ago: Int64) {
            XCTAssertThrowsError(try ask(desk, op, args, came: Clock.nowMs() - ago), op) { error in
                XCTAssertEqual((error as? UseState.Refusal)?.message.contains("Nothing was touched"), true, "\(error)")
            }
            XCTAssertEqual(phone.touched, 0, op)
        }
        late("tap", tap, ago: HandDesk.touchMs + 1000) // it waited behind other steps
        late("key", ["key": "home"], ago: HandDesk.touchMs + 1000)
        XCTAssertNoThrow(try ask(desk, "state", came: Clock.nowMs() - HandDesk.touchMs - 1000), "looking is never too late")

        phone.hold() // it came in time, and the look before its touch takes too long
        Thread.detachNewThread { phone.arrived.wait(); Thread.sleep(forTimeInterval: 2.5); phone.release() }
        late("tap", tap, ago: HandDesk.touchMs - 2000)

        XCTAssertNoThrow(try ask(desk, "tap", tap))
        XCTAssertEqual(phone.touched, 1)
    }

    func testMoonTouchesOnlyWhatItSaw() throws {
        let phone = try FakePhone()
        defer { phone.stop() }
        var kept: String?
        let desk = HandDesk(kept: nil, keep: { kept = $0 }, launch: { false })
        XCTAssertFalse(desk.takes(.init(id: "a", op: "tap")), "without a control part every step goes the way it went before")
        XCTAssertEqual(try ask(desk, "runner", ["port": phone.port, "token": FakePhone.token])["ready"] as? Bool, true)
        XCTAssertEqual(kept, "\(phone.port):\(FakePhone.token)")
        XCTAssertTrue(desk.ready)

        var seen = try shot(try ask(desk, "moon"))
        let button = try XCTUnwrap(seen.nodes.firstIndex { $0["text"] as? String == "Add" })
        XCTAssertEqual(seen.nodes[button]["bounds"] as? [Int], [900, 180, 1080, 300], "pixels, not points")
        let tap = try ask(desk, "moon", ["act": "tap", "seen": seen.id, "row": button, "x": 990, "y": 240])
        XCTAssertEqual(tap["done"] as? Bool, true)
        XCTAssertEqual(tap["changed"] as? Bool, true)

        seen = try shot(tap)
        let field = try XCTUnwrap(seen.nodes.firstIndex { $0["edit"] as? Bool == true })
        XCTAssertNil(seen.nodes[field]["text"], "a hint is never its text")
        var wrote = try ask(desk, "moon", ["act": "text", "seen": seen.id, "row": field, "mode": "set", "text": "Tea and milk"])
        XCTAssertEqual(wrote["done"] as? Bool, true, "\(wrote["why"] ?? "")")
        seen = try shot(wrote)
        wrote = try ask(desk, "moon", ["act": "text", "seen": seen.id, "row": field, "mode": "change", "old": "Tea", "text": "Coffee"])
        XCTAssertEqual(try shot(wrote).nodes[field]["text"] as? String, "Coffee and milk")

        seen = try shot(wrote)
        let word = try XCTUnwrap(seen.nodes.firstIndex { $0["password"] as? Bool == true })
        let plain = try ask(desk, "moon", ["act": "text", "seen": seen.id, "row": word, "mode": "set", "text": "hush"])
        XCTAssertEqual(plain["why"] as? String, "text", "only a saved login goes into a password field")
        seen = try shot(plain)
        let login = try ask(desk, "moon", ["act": "text", "seen": seen.id, "row": word, "mode": "set", "text": "hush", "secret": true])
        XCTAssertEqual(login["done"] as? Bool, true)
        XCTAssertEqual(phone.secret, "hush")
        XCTAssertFalse(Json.write(login).contains("hush"))

        // the page changes between the look and the touch: nothing is touched
        seen = try shot(login)
        let before = phone.touched
        phone.move()
        let late = try ask(desk, "moon", ["act": "tap", "seen": seen.id, "row": button, "x": 990, "y": 240])
        XCTAssertEqual(late["done"] as? Bool, false)
        XCTAssertEqual(late["why"] as? String, "changed")
        XCTAssertEqual(phone.touched, before)
    }

    func testAStrangerOnThePortIsNotAskedAnything() throws {
        let phone = try FakePhone()
        defer { phone.stop() }
        let desk = HandDesk(kept: "\(phone.port):" + String(repeating: "cd", count: 32), keep: { _ in }, launch: { false })
        XCTAssertThrowsError(try ask(desk, "tap", ["x": 990, "y": 240])) { XCTAssertEqual(($0 as? UseState.Refusal)?.code, "unavailable") }
        XCTAssertEqual(phone.touched, 0)
        XCTAssertFalse(desk.ready)
    }

    /// Stop holds for the step that runs and the one that waits, whatever another company asks meanwhile – and only for its own company.
    func testStopHoldsForItsOwnCompanyAlone() throws {
        let phone = try FakePhone()
        defer { phone.stop() }
        let desk = HandDesk(kept: "\(phone.port):\(FakePhone.token)", keep: { _ in }, launch: { false })
        var busy = true
        desk.onBusy = { busy = $0 }
        let one = ObjectIdentifier(phone), two = ObjectIdentifier(desk)
        let args = try Json.object(Json.write(["x": 990, "y": 240]))
        func tap(_ who: ObjectIdentifier) -> () throws -> JSONObject {
            let done = expectation(description: "tap")
            var out: Result<JSONObject, UseState.Refusal>?
            desk.work(.init(id: "r", op: "tap", args: args, job: "run_1", by: "Juri"), for: who) { out = $0; done.fulfill() }
            return { self.wait(for: [done], timeout: 20); return try XCTUnwrap(out).get() }
        }
        func ended(_ step: () throws -> JSONObject) {
            XCTAssertThrowsError(try step()) { XCTAssertEqual(($0 as? UseState.Refusal)?.code, "ended") }
        }
        phone.hold()
        let runs = tap(one), waits = tap(one)
        XCTAssertEqual(phone.arrived.wait(timeout: .now() + 20), .success)
        desk.rest(one)
        XCTAssertFalse(busy)
        let other = tap(two)
        phone.release()
        ended(runs)
        ended(waits)
        XCTAssertNoThrow(try other())
        XCTAssertEqual(phone.touched, 1)

        phone.hold()
        let goesOn = tap(two)
        XCTAssertEqual(phone.arrived.wait(timeout: .now() + 20), .success)
        desk.rest(one)
        XCTAssertTrue(busy, "the other company still works")
        phone.release()
        XCTAssertNoThrow(try goesOn())
        XCTAssertEqual(phone.touched, 2)
        XCTAssertNoThrow(try tap(one)(), "a new step after Stop, once the person agreed again")
    }

    /// A Stop that comes just as a step is handed over waits for that and then reaches it; the activity stays ended.
    func testStopWhileAStepIsHandedOver() {
        final class Hand: HandWork {
            var during: () -> Void = {}
            var order = [String]()
            func takes(_ request: PhoneUseResponder.Request) -> Bool { true }
            func work(_ request: PhoneUseResponder.Request, for who: ObjectIdentifier, _ done: @escaping (Result<JSONObject, UseState.Refusal>) -> Void) {
                during()
                order.append("work")
            }
            func rest(_ who: ObjectIdentifier) { order.append("rest") }
        }
        let hand = Hand(), responder = PhoneUseResponder(now: { 1 }, after: { _, _ in })
        responder.hand = hand
        var replies = [JSONObject](), shows = [LiveState.Phase]()
        responder.onReply = { replies.append($0) }
        responder.onShow = { shows.append($0.state) }
        responder.handle(.init(id: "line", op: "tap", job: "run_0")) // an earlier job, so that the activity stands
        XCTAssertTrue(responder.stop(job: "run_0"))
        hand.order = []; replies = []

        let stopped = expectation(description: "stop")
        hand.during = {
            Thread.detachNewThread { XCTAssertTrue(responder.stop(job: "run_1")); stopped.fulfill() }
            Thread.sleep(forTimeInterval: 0.3)
        }
        responder.handle(.init(id: "a", op: "tap", job: "run_1"))
        wait(for: [stopped], timeout: 20)
        XCTAssertEqual(hand.order, ["work", "rest"])
        XCTAssertEqual(responder.current?.state, .ended)
        XCTAssertEqual(shows.last, .ended)
        XCTAssertEqual(replies.map { ($0["error"] as? JSONObject)?["code"] as? String }, ["ended"])
    }

    /// Another company opens: the step of the one before ends untouched, and what still comes over its old link is not done.
    func testLeavingACompanyEndsItsStep() throws {
        let phone = try FakePhone()
        defer { phone.stop() }
        let desk = HandDesk(kept: "\(phone.port):\(FakePhone.token)", keep: { _ in }, launch: { false })
        let args = try Json.object(Json.write(["x": 990, "y": 240]))
        let old = PhoneUseResponder(), new = PhoneUseResponder()
        old.hand = desk; new.hand = desk
        old.onReply = { XCTFail("nobody hears it any more: \($0)") }
        phone.hold()
        old.handle(.init(id: "a", op: "tap", args: args, job: "run_1"))
        XCTAssertEqual(phone.arrived.wait(timeout: .now() + 20), .success)
        old.leave()
        phone.release()
        old.handle(.init(id: "b", op: "tap", args: args, job: "run_1"))
        let done = expectation(description: "the next company")
        new.onReply = { XCTAssertNotNil($0["result"], "\($0)"); done.fulfill() }
        new.handle(.init(id: "c", op: "tap", args: args, job: "run_2"))
        wait(for: [done], timeout: 20)
        XCTAssertEqual(phone.touched, 1)
    }

    /// Stop while the control part is being reached: it is not opened any more.
    func testStopWhileReachingDoesNotStartTheControlPart() throws {
        var found: LoopbackListener?
        for port in 50_140..<50_180 where found == nil { found = try? LoopbackListener(port: port, fallback: false) }
        let listener = try XCTUnwrap(found)
        defer { listener.close() }
        var launched = 0
        let desk = HandDesk(kept: "\(listener.port):\(FakePhone.token)", keep: { _ in }, launch: { launched += 1; return true }, pause: { _ in })
        let one = ObjectIdentifier(listener)
        Thread.detachNewThread { if let line = listener.accept() { desk.rest(one); line.shutdown() } }
        let done = expectation(description: "tap")
        var out: Result<JSONObject, UseState.Refusal>?
        desk.work(.init(id: "r", op: "tap", args: ["x": 990, "y": 240], job: "run_1"), for: one) { out = $0; done.fulfill() }
        wait(for: [done], timeout: 20)
        XCTAssertThrowsError(try XCTUnwrap(out).get()) { XCTAssertEqual(($0 as? UseState.Refusal)?.code, "ended") }
        XCTAssertEqual(launched, 0)
    }

    /// A web page as Safari gives it: the field has only its placeholder for a name, and texts and buttons claim the focus too.
    func testAWebFieldHasANameAndOnlyFieldsHaveTheFocus() {
        let screen = HandScreen(["width": 390.0, "height": 844.0, "scale": 3.0])
        func node(_ i: Int, _ type: String, _ more: JSONObject) -> JSONObject {
            more.merging(["i": i, "p": i - 1, "type": type, "focused": true, "frame": [10.0, 10.0, 100.0, 40.0]]) { $1 }
        }
        let rows = HandTree.rows(["nodes": [node(0, "WebView", [:]), node(1, "Button", ["label": "Count up"]),
                                            node(2, "TextField", ["label": "Your name", "placeholder": "Your name", "value": "Your name"])]], screen)
        XCTAssertEqual(rows.map(\.focused), [false, false, true])
        XCTAssertEqual(rows[2].json(moon: false)["desc"] as? String, "Your name")
        XCTAssertNil(rows[2].json(moon: false)["text"])
        XCTAssertEqual(rows[2].json(moon: true)["hint"] as? String, "Your name")
    }

    /// iOS lets nothing under a dialog be touched, and the keyboard's own keys are no things of the page.
    func testDialogAndKeyboard() {
        func row(_ type: String, _ depth: Int, _ parent: Int, _ text: String, _ bounds: [Int]) -> HandRow {
            var row = HandRow()
            row.type = type; row.depth = depth; row.parent = parent; row.text = text; row.bounds = bounds; row.clickable = type == "Button" || type == "Key"
            return row
        }
        let screen = HandScreen(["width": 100.0, "height": 200.0, "scale": 1.0])
        let page = [row("Application", 0, -1, "App", [0, 0, 100, 200]), row("Button", 1, 0, "Pay", [0, 0, 50, 20]), row("Keyboard", 1, 0, "", [0, 150, 100, 190]), row("Key", 2, 2, "a", [0, 150, 10, 160])]
        let typed = MoonShot(id: 1, screen: screen, app: "x", rows: page)
        XCTAssertEqual(typed.rows.map(\.type), ["Application", "Button"])
        XCTAssertEqual(typed.cover(5, 195)?.name, "keyboard")
        let asked = MoonShot(id: 2, screen: screen, app: "x", rows: page + [row("Alert", 0, -1, "Sure?", [10, 60, 90, 120]), row("Button", 1, 4, "OK", [10, 100, 90, 120])])
        XCTAssertEqual(asked.rows.map(\.text), ["Sure?", "OK"])
        XCTAssertEqual(asked.rows[1].parent, 0)
        XCTAssertFalse(typed.page(asked))
    }
}
