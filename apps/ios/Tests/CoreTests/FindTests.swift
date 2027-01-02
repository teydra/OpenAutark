// Owns: the proof that two devices find each other over public relays with no server of ours (Core/Find), as Android's FindTest: the app's
// own Finder twice, over small relays in memory that do what a Nostr relay does and lose, refuse or end what the test says.
// Never: real relays, WebRTC (the offers and answers are the vectors' SDPs), or the form of a message (FindVectorTests).
import Foundation
import XCTest
@testable import AutarkCore

private typealias Fields = Find.Fields

final class FindTests: XCTestCase {
    private let hosts = (1...8).map { "relay\($0).example" }

    private func text(_ x: String) -> Fields { Fields(("w", "text"), ("msg", .object(Fields(("x", .text(x)))))) }

    private func phone(_ of: RelayDevice, row: [Fields]? = nil) -> Find.Finder.Other { .listed(of.key, phone: true, known: row == nil, row: row) }

    /// One of the two offers and hears the answer, the other hears the offer: an introduction from end to end.
    private func introduced(_ a: RelayDevice, _ b: RelayDevice) -> Bool { a.has("answer") && b.has("offer") || b.has("answer") && a.has("offer") }

    func testTwoPhonesAreIntroducedAndSayWordsOnce() throws {
        XCTAssertFalse(RelayDevice.sdp("offer").isEmpty || RelayDevice.sdp("answer").isEmpty, "the vectors hold no SDP to use")
        let relays = SmallRelays(), a = RelayDevice(relays, hosts), b = RelayDevice(relays, hosts)
        defer { a.stop(); b.stop() }
        a.finder.others([phone(b)])
        b.finder.others([phone(a)])
        eventually(30, "the introduction") { self.introduced(a, b) }
        XCTAssertFalse(a.has("another offer") || b.has("another offer"), "an SDP changed on its way")
        eventually(10, "both heard") { a.has("heard " + b.key) && b.has("heard " + a.key) }

        let got = expectation(description: "got")
        try a.finder.say(b.key, Find.Words.doc(), text("hello"), got: { got.fulfill() })
        wait(for: [got], timeout: 30)
        let long = String(repeating: "x", count: 3 * Find.Messages.piece), whole = expectation(description: "got the long one")
        try b.finder.say(a.key, Find.Words.doc(), text(long), got: { whole.fulfill() })
        wait(for: [whole], timeout: 30)
        XCTAssertEqual(b.count("word text hello"), 1, "a word comes from several relays and counts once")
        XCTAssertEqual(a.count("word text " + long), 1, "a word in pieces")

        // What the relays see: no key of a device, no word, and nothing malformed.
        XCTAssertEqual(relays.refused, [])
        for event in relays.seen {
            for secret in [a.key, b.key, Crypto.hex(a.pub), Crypto.hex(b.pub), "hello", "offer", "candidate"] { XCTAssertFalse(event.contains(secret), "a relay reads \(secret)") }
        }
    }

    func testRelaysThatAreAwayAndThatEnd() throws {
        let relays = SmallRelays()
        let b = RelayDevice(relays, hosts, speed: 5), a = RelayDevice(relays, hosts, speed: 5)
        defer { a.stop(); b.stop() }
        let order = Find.Roots.order(Find.Roots.place(b.pub), hosts)
        relays.lose(Array(order.prefix(2)))
        a.finder.others([phone(b)])
        b.finder.others([phone(a)])
        eventually(40, "the introduction past two that are away") { self.introduced(a, b) }
        relays.lose(Array(order.dropFirst(2).prefix(3))) // where b stood until now
        let got = expectation(description: "got")
        try a.finder.say(b.key, Find.Words.doc(), text("again"), got: { got.fulfill() })
        wait(for: [got], timeout: 60)
        XCTAssertEqual(b.count("word text again"), 1)
    }

    func testAClockAnHourOff() {
        let relays = SmallRelays(), a = RelayDevice(relays, hosts, slow: -3_600_000 * 3, speed: 5), b = RelayDevice(relays, hosts, speed: 5)
        defer { a.stop(); b.stop() }
        a.finder.others([phone(b)])
        b.finder.others([phone(a)])
        eventually(40, "the introduction with a wrong clock") { self.introduced(a, b) }
    }

    /// b has a in no list: a shows its rows at b's door, and b lets them in.
    func testAnUnknownDeviceShowsItsRows() {
        let relays = SmallRelays(), a = RelayDevice(relays, hosts), b = RelayDevice(relays, hosts)
        defer { a.stop(); b.stop() }
        a.finder.others([phone(b, row: [Fields(("x", "mine"))])])
        eventually(30, "the rows at the door") { b.has("row \(a.key) mine") }
        XCTAssertFalse(b.has("offers") || b.has("offer"), "nothing but rows is heard from a stranger")
        b.know(a.key)
        b.finder.others([phone(a)])
        eventually(40, "the introduction afterwards") { self.introduced(a, b) }
    }

    func testARemovedDeviceHearsItAndNothingElse() {
        let relays = SmallRelays(), a = RelayDevice(relays, hosts), b = RelayDevice(relays, hosts)
        defer { a.stop(); b.stop() }
        b.finder.others([.removed(a.key, gone: Fields(("w", "gone"), ("entry", .object(Fields(("x", "out"))))))])
        a.finder.others([phone(b)])
        eventually(30, "the word that it is out") { a.has("word gone ") && b.has("told " + a.key) }
        XCTAssertFalse(a.has("offers") || a.has("offer") || b.has("offers") || b.has("offer"), "a removed device is not introduced")
    }

    // MARK: the thread and its timers

    func testTimersRunInOrderAndCanBeTakenBack() {
        let due = Find.Due(), done = expectation(description: "done"), lock = NSLock()
        var said: [Int] = []
        func say(_ n: Int) { lock.lock(); said.append(n); lock.unlock() }
        due.after(60) { say(3); done.fulfill() }
        let off = due.after(30) { say(9) }
        due.after(20) { say(2) }
        due.post { say(1) }
        due.off(off)
        wait(for: [done], timeout: 5)
        lock.lock()
        XCTAssertEqual(said, [1, 2, 3])
        lock.unlock()
        due.stop()
    }

    /// The queue's clock stands still while the iPhone sleeps, `elapsed` goes on: the first thing afterwards must not wait for the old wake-up.
    func testWhatFellDueInSleepComesWithTheNextThing() {
        let slept = Locked(0), said = Locked<[Int]>([]), real = Find.Due.Time.device, done = expectation(description: "done")
        let due = Find.Due(.init(elapsed: { real.elapsed() + slept.value }, wall: real.wall))
        defer { due.stop() }
        due.after(60_000) { said.with { $0.append(1) } }
        slept.value = 600_000
        due.post {
            said.with { $0.append(2) }
            done.fulfill()
        }
        wait(for: [done], timeout: 5)
        XCTAssertEqual(said.value, [1, 2])
    }
}
