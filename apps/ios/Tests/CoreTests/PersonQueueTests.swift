// Owns: the one queue My ID runs on, and how a socket's words get onto it. Never: what is done with those words (PersonLinks, PersonMeeting).
import XCTest
@testable import AutarkCore

final class PersonQueueTests: XCTestCase {
    /// A socket the test speaks for. Like the app's own, it holds who listens weakly.
    private final class Socket: WebSocketConnector, WebSocketLink {
        private(set) weak var listener: WebSocketListener?
        private(set) var sent: [String] = []
        private(set) var isClosed = false
        let lastFrameAt: TimeInterval = 0
        let frames = 0

        func connect(url: String, listener: WebSocketListener) throws -> WebSocketLink {
            self.listener = listener
            return self
        }
        func start() {}
        func sendText(_ text: String) throws { sent.append(text) }
        func sendBinary(_ data: Bytes) throws {}
        func ping() throws {}
        func close() { isClosed = true }
        func kill() { isClosed = true }
    }

    private final class Notes: WebSocketListener {
        private let queue: PersonQueue
        private(set) var said: [String] = []
        var onText: () -> Void = {}

        init(_ queue: PersonQueue) { self.queue = queue }
        private func note(_ word: String) { said.append(queue.here ? word : word + " beside the queue") }
        func text(_ text: String) { note(text); onText() }
        func binary(_ data: Bytes) { note("\(data.count) bytes") }
        func closed(_ reason: String) { note("closed: \(reason)") }
    }

    func testWordsOfASocketArriveOnTheQueueInTheirOrder() throws {
        let queue = PersonQueue(), socket = Socket(), notes = Notes(queue)
        let link = try PersonSockets(inner: socket, hears: queue.hears).connect(url: "wss://my-id.test", listener: notes)
        let ear = try found(socket.listener) // the link holds it
        for number in 1...50 { ear.text("\(number)") }
        ear.binary([1, 2, 3])
        ear.closed("gone")
        XCTAssertEqual(queue.ask { notes.said }, (1...50).map(String.init) + ["3 bytes", "closed: gone"])
        try link.sendText("out")
        link.kill()
        XCTAssertEqual(socket.sent, ["out"])
        XCTAssertTrue(link.isClosed)
    }

    func testAfterItsEndASocketSaysNothingAndIsGoneOnce() throws {
        let queue = PersonQueue(), socket = Socket(), notes = Notes(queue), gone = Locked(0)
        let link = try PersonSockets(inner: socket, hears: queue.hears)
            .connect(url: "wss://my-id.test", listener: notes, options: .relay, gone: { gone.with { $0 += 1 } })
        let ear = try found(socket.listener)
        ear.text("a")
        ear.closed("first")
        ear.closed("second")
        ear.text("b")
        ear.binary([1])
        XCTAssertEqual(queue.ask { notes.said }, ["a", "closed: first"])
        XCTAssertEqual(gone.value, 1)
        withExtendedLifetime(link) {}
    }

    /// A word that is said by the queue itself waits until the present work is done: nothing happens in the middle of something else.
    func testWhatTheQueueItselfSaysIsHeardAfterThePresentWork() throws {
        let queue = PersonQueue(), socket = Socket(), notes = Notes(queue), order = Locked([String]())
        let link = try PersonSockets(inner: socket, hears: queue.hears).connect(url: "wss://my-id.test", listener: notes)
        let ear = try found(socket.listener)
        notes.onText = { order.with { $0.append("word") } }
        queue.ask {
            ear.text("a")
            order.with { $0.append("work") }
        }
        queue.ask {}
        XCTAssertEqual(order.value, ["work", "word"])
        withExtendedLifetime(link) {}
    }

    /// Whoever talks faster than this device listens is slowed down: his next word is not taken before the last one was heard.
    func testAFastTalkerWaits() throws {
        let queue = PersonQueue(), socket = Socket(), notes = Notes(queue), taken = Locked(0)
        let link = try PersonSockets(inner: socket, hears: queue.hears).connect(url: "wss://my-id.test", listener: notes)
        let ear = try found(socket.listener), free = DispatchSemaphore(value: 0), busy = DispatchSemaphore(value: 0)
        queue.go { busy.signal(); free.wait() }
        busy.wait()
        spawn("test-talker") {
            for _ in 0..<20 { ear.text("a"); taken.with { $0 += 1 } }
        }
        Thread.sleep(forTimeInterval: 0.2)
        XCTAssertEqual(taken.value, 0)
        free.signal()
        eventually(5, "then all of it is heard") { taken.value == 20 }
        XCTAssertEqual(queue.ask { notes.said.count }, 20)
        withExtendedLifetime(link) {}
    }

    func testATimerRunsOnTheQueueAndAStoppedOneNever() {
        let queue = PersonQueue(), ran = Locked([String]())
        queue.ask {
            _ = queue.later(20) { ran.with { $0.append(queue.here ? "late" : "beside the queue") } }
            _ = queue.later(-5) { ran.with { $0.append("at once") } }
            let stop = queue.later(0) { ran.with { $0.append("stopped") } }
            Thread.sleep(forTimeInterval: 0.05) // it is due by now, and still does not run
            stop()
        }
        eventually(5, "both ran") { ran.value.count == 2 }
        Thread.sleep(forTimeInterval: 0.05)
        XCTAssertEqual(Set(ran.value), ["at once", "late"])
    }

    /// Dates of a clock that is years wrong must not make a wait that no timer can hold.
    func testAWaitOfManyYearsIsHeldToADay() {
        let queue = PersonQueue(), ran = Locked(false)
        let stop = queue.later(.max) { ran.value = true }
        queue.ask {}
        XCTAssertFalse(ran.value)
        stop()
    }

    func testAnAnswerAndAnErrorComeBackToWhoeverAsks() {
        let queue = PersonQueue()
        XCTAssertTrue(queue.ask { queue.here })
        XCTAssertFalse(queue.here)
        XCTAssertEqual(queue.ask { queue.ask { 7 } }, 7, "asked from the queue itself it does not wait for itself")
        XCTAssertThrowsError(try queue.ask { () -> Int in throw AutarkError("no") })
    }
}
