// Host tests of the retry of the direct way (DirectAgain, PhoneConnection.upgrade): the steps themselves, a page left on the tunnel
// that moves to the direct way at a later step although nobody touches the phone and that hears nothing of it, a resume that
// starts the steps over, and the clock the steps run on. The Swift side of apps/android/test/relay/DirectAgainTest.java. Never a real network.
import Foundation
import XCTest
@testable import AutarkCore

final class DirectAgainTests: XCTestCase {
    private let address = "http://192.168.1.20:47812"
    private let hosted = "192.168.1.20:47812"

    private func start(_ r: DirectRig, steps: [Int64]) throws -> (PhoneConnection, Locked<[String]>) {
        try r.start { PhoneConnection(paired: $0, connector: $1, again: DirectAgain(steps: steps), door: Door(), stays: Replaced.Times(graceMs: 100), status: $2) }
    }

    func testTheStepsBetweenTwoTries() {
        let again = DirectAgain()
        XCTAssertEqual(again.waitMs(0), Int64.max, "nothing is planned without a tunnel")
        XCTAssertFalse(again.due(1_000_000))
        XCTAssertFalse(again.begin(1_000_000))
        again.onTunnel(1_000)
        XCTAssertFalse(again.due(30_999), "the first try waits 30 s")
        XCTAssertTrue(again.due(31_000))
        again.onTunnel(20_000)
        XCTAssertEqual(again.waitMs(20_000), 11_000, "the same tunnel named again pushes nothing back")
        var now: Int64 = 31_000
        for wait: Int64 in [60_000, 120_000, 300_000, 300_000, 300_000] {
            XCTAssertTrue(again.begin(now))
            XCTAssertFalse(again.begin(now), "one try per step")
            again.failed(now)
            XCTAssertEqual(again.waitMs(now), wait)
            now += wait
        }
        again.now()
        XCTAssertEqual(again.waitMs(now), 0, "after a resume the next try is due at once")
        XCTAssertTrue(again.begin(now))
        again.now() // another network during the dial
        again.failed(now)
        XCTAssertTrue(again.due(now), "a resume during the dial is not lost")
        XCTAssertTrue(again.begin(now))
        again.failed(now)
        XCTAssertEqual(again.waitMs(now), 60_000, "and the steps start over")
        again.reset()
        XCTAssertEqual(again.waitMs(now), Int64.max, "the direct way is there: nothing is planned")
        again.onTunnel(now)
        XCTAssertEqual(again.waitMs(now), 30_000, "the next tunnel starts at the first step")
    }

    func testAPageLeftOnTheTunnelMovesToTheDirectWayAtALaterStepWithoutAResume() throws {
        let r = DirectRig(addresses: [address])
        let (connection, statuses) = try start(r, steps: [300])
        defer { connection.stop() }
        connection.front(false) // the phone lies on the table: nobody opens the app, no network change
        let linked = Locked(0)
        connection.onLinked { linked.with { $0 += 1 } }
        let page = FakePage()
        connection.pageLink.attach(page)
        eventually(10, "connected through the tunnel") { statuses.value.contains("+Connected to Studio PC.") }
        eventually(5, "a step went by and found nothing") { r.direct.attempts.count >= 3 }
        XCTAssertFalse(statuses.value.contains { $0.contains("directly") })
        XCTAssertEqual(r.relay.peers.count, 1, "a try that finds nothing leaves the tunnel as it is")
        let before = linked.value
        let states = page.states.count
        r.direct.host(hosted, pc: r.pc) // the PC answers now
        eventually(5, "moved at a later step, long before the loop's own 15 s") { statuses.value.contains("+Connected to Studio PC directly.") }
        eventually(5, "the old tunnel ended") { r.relay.peers[0].pipe.isClosed }
        Thread.sleep(forTimeInterval: 0.3)
        XCTAssertEqual(linked.value, before, "a better way to the same PC is no move: the page hears no resume")
        XCTAssertEqual(page.states.count, states, "and no link state")
        XCTAssertEqual(connection.linkedCount, 1, "the direct socket replaced the tunnel")
        XCTAssertEqual(DirectRig.ping(connection), "Studio PC")
        XCTAssertEqual(r.direct.frameSides.first?.calls("ping").count, 1, "the frames take the direct channel now")
        let dialed = r.direct.attempts.count
        Thread.sleep(forTimeInterval: 1)
        XCTAssertEqual(r.direct.attempts.count, dialed, "on the direct way no step dials any more")
    }

    func testAResumeStartsTheStepsOver() throws {
        let r = DirectRig(addresses: [address])
        let (connection, statuses) = try start(r, steps: [200, 400, 60_000])
        defer { connection.stop() }
        eventually(10, "connected through the tunnel") { statuses.value.contains("+Connected to Studio PC.") }
        eventually(5, "the first link's own try and two steps") { r.direct.attempts.count == 3 }
        Thread.sleep(forTimeInterval: 1)
        XCTAssertEqual(r.direct.attempts.count, 3, "the third step is a minute away")
        connection.check() // the app came forward
        eventually(5, "one try at once and the next after the short step again") { r.direct.attempts.count == 5 }
        Thread.sleep(forTimeInterval: 1)
        XCTAssertEqual(r.direct.attempts.count, 5, "then the long step holds again")
    }

    /// No test can set the time of day back, so the steps get a clock moved by hand: they follow it alone, through every try.
    func testTheStepsRunOnTheClockThatIsNeverSetBack() throws {
        let r = DirectRig(addresses: [address])
        let clock = Locked<Int64>(1_000), reads = Locked(0)
        let door = Door(nets: { [] }, now: { reads.with { $0 += 1 }; return clock.value })
        let (connection, statuses) = try r.start { PhoneConnection(paired: $0, connector: $1, again: DirectAgain(steps: [60_000]), door: door, status: $2) }
        defer { connection.stop() }
        eventually(10, "connected through the tunnel") { statuses.value.contains("+Connected to Studio PC.") }
        Thread.sleep(forTimeInterval: 0.5)
        let before = reads.value
        Thread.sleep(forTimeInterval: 0.5)
        XCTAssertLessThan(reads.value - before, 20, "the loop sleeps until the step")
        XCTAssertEqual(r.direct.attempts.count, 1, "the first link's own try")
        for tries in 2...3 {
            clock.with { $0 += 59_000 }
            connection.nudge()
            Thread.sleep(forTimeInterval: 0.3)
            XCTAssertEqual(r.direct.attempts.count, tries - 1, "a second too early")
            clock.with { $0 += 1_000 }
            connection.nudge()
            eventually(5, "the step is due") { r.direct.attempts.count == tries }
            Thread.sleep(forTimeInterval: 0.3) // the try is over and the next step planned
        }
    }
}
