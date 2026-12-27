// Host tests of the parts of "the same Wi-Fi talks directly to the PC": the question whether a socket still lives (Probe), which known PC
// is dialed without the meeting server's word and when (Known), the quick tries where the direct way is likely (DirectAgain), a patient
// dial (Route), and the log's words on why a link ended (Ended, PhoneConnection). Never a real network.
import Foundation
import XCTest
@testable import AutarkCore

/// A socket of which a test says when something arrives.
private final class QuietSocket: WebSocketLink {
    private let count = Locked(0), pinged = Locked(0), ended = Locked(false)
    var pings: Int { pinged.value }
    func arrives() { count.with { $0 += 1 } }
    func start() {}
    func sendText(_ text: String) throws {}
    func sendBinary(_ data: Bytes) throws {}
    func ping() throws { pinged.with { $0 += 1 } }
    func close() { kill() }
    func kill() { ended.with { $0 = true } }
    var isClosed: Bool { ended.value }
    var lastFrameAt: TimeInterval { 0 }
    var frames: Int { count.value }
}

final class ProbeTests: XCTestCase {
    func testASocketIsLateFirstAndEndsLater() {
        let socket = QuietSocket(), probe = Probe(socket)
        XCTAssertFalse(probe.late, "nobody asked")
        probe.ask()
        XCTAssertEqual(socket.pings, 1)
        Thread.sleep(forTimeInterval: 1.5)
        XCTAssertFalse(probe.late)
        probe.ask()
        XCTAssertEqual(socket.pings, 1, "a question that is open is not asked again: its time goes on")
        Thread.sleep(forTimeInterval: 1.5)
        XCTAssertTrue(probe.late, "after 2 s its place may be prepared")
        XCTAssertFalse(socket.isClosed, "but it has not ended")
        eventually(4, "after 5 s it ends") { socket.isClosed }
        XCTAssertFalse(probe.late, "an ended one is not late")
    }

    func testWhateverArrivesIsTheAnswer() {
        let socket = QuietSocket(), probe = Probe(socket)
        probe.ask()
        Thread.sleep(forTimeInterval: 2.5)
        XCTAssertTrue(probe.late)
        XCTAssertTrue(Probe.stillLate { probe.late })
        socket.arrives()
        XCTAssertFalse(probe.late)
        XCTAssertFalse(Probe.stillLate { probe.late })
        Thread.sleep(forTimeInterval: 3.5)
        XCTAssertFalse(socket.isClosed)
    }

    func testAQuestionThatRanOutWhileTheAppWasStoppedIsAskedAgain() {
        let time = Locked(Int64(1_000))
        let socket = QuietSocket(), probe = Probe(socket, now: { time.value })
        probe.ask()
        time.with { $0 += 600_000 } // iOS stopped the app right after the question; it comes back ten minutes later
        Thread.sleep(forTimeInterval: 5.5)
        XCTAssertFalse(socket.isClosed, "it never had its time to answer")
        XCTAssertEqual(socket.pings, 2, "so it is asked once more")
        time.with { $0 += Probe.deadMs }
        eventually(6, "and ends when that finds nobody") { socket.isClosed }
    }
}

final class KnownTests: XCTestCase {
    private let home = ["http://192.168.1.20:47812"]

    private func known(_ own: [String], _ time: Locked<Int64>, stoodMs: Int64 = 60_000) throws -> Known {
        let nets = try own.map { try XCTUnwrap(Net(address: try XCTUnwrap(Net.ipv4(Substring($0))), prefix: 24)) }
        let known = Known(door: Door(nets: { nets }, now: { time.value }), stoodMs: stoodMs)
        known.addresses = { [home] _ in home }
        return known
    }

    func testWhichAddressIsNear() throws {
        let known = try known(["192.168.1.5"], Locked(1))
        XCTAssertTrue(known.near(home))
        XCTAssertTrue(known.near(["http://10.0.0.2:47812"] + home))
        XCTAssertFalse(known.near(["http://192.168.2.20:47812"]))
        XCTAssertFalse(known.near(["https://studio.example"]))
        XCTAssertFalse(known.near([]))
        XCTAssertFalse(try self.known([], Locked(1)).near(home), "on mobile data nothing is near")
    }

    func testWithoutTheServerANearPcIsDueAtOnceAndAnotherOnceTheServerIsLate() throws {
        let near = try known(["192.168.1.5"], Locked(1)), far = try known(["10.7.0.5"], Locked(1))
        XCTAssertTrue(near.due("a", home, up: false, listed: false, late: false))
        XCTAssertFalse(far.due("a", home, up: false, listed: false, late: false))
        XCTAssertTrue(far.due("a", home, up: false, listed: false, late: true))
        XCTAssertFalse(near.due("a", [], up: false, listed: false, late: true), "without an address there is nothing to dial")
    }

    func testAPcTheServerDoesNotListIsDueOnTheSteps() throws {
        let time = Locked(Int64(1_000))
        let known = try known(["10.7.0.5"], time)
        XCTAssertFalse(known.due("a", home, up: true, listed: true, late: false), "one that is listed is opened the usual way")
        XCTAssertTrue(known.due("a", home, up: true, listed: false, late: false))
        known.begin("a")
        known.failed("a")
        XCTAssertTrue(known.missed("a"))
        XCTAssertFalse(known.due("a", home, up: true, listed: false, late: false))
        XCTAssertGreaterThan(known.waitMs(["a"]), 1_000)
        let wait = known.waitMs(["a"]) // read first: it asks the same clock
        time.with { $0 += wait }
        XCTAssertTrue(known.due("a", home, up: true, listed: false, late: false))
        XCTAssertFalse(known.missed("a"), "that was a while ago")
        known.begin("a")
        known.failed("a")
        known.startOver()
        XCTAssertTrue(known.due("a", home, up: true, listed: false, late: false), "another network: every PC is due")
        XCTAssertFalse(known.missed("a"))
    }

    func testTheWayStaysLikelyForAWhileAfterADirectChannelThatHadStood() throws {
        let time = Locked(Int64(1_000))
        let known = try known(["10.7.0.5"], time)
        XCTAssertFalse(known.likely("a"))
        XCTAssertFalse(known.ended("a", direct: true, ms: 59_999))
        XCTAssertFalse(known.ended("a", direct: false, ms: 600_000))
        XCTAssertFalse(known.likely("a"), "a short one, or a tunnel, says nothing")
        XCTAssertTrue(known.ended("a", direct: true, ms: 60_000))
        XCTAssertTrue(known.likely("a"))
        XCTAssertFalse(known.likely(nil))
        time.with { $0 += Known.latelyMs }
        XCTAssertFalse(known.likely("a"))
        XCTAssertTrue(try self.known(["192.168.1.5"], time).likely("a"), "in the PC's own Wi-Fi it is likely at any time")
    }

    func testTheQuickTriesAreUsedUpOnceAndNeverLongerThanTheSteps() {
        let again = DirectAgain()
        again.likely = { true }
        again.onTunnel(0)
        var time: Int64 = 0, waits = [Int64]()
        for _ in 0..<6 {
            waits.append(again.waitMs(time))
            time += again.waitMs(time)
            XCTAssertTrue(again.begin(time))
            again.failed(time)
        }
        XCTAssertEqual(Array(waits.prefix(DirectAgain.soon.count)), DirectAgain.soon)
        XCTAssertGreaterThanOrEqual(waits[DirectAgain.soon.count], 30_000, "then the usual steps")
        again.reset()
        again.onTunnel(time)
        XCTAssertEqual(again.waitMs(time), 30_000, "a Wi-Fi that drops each link gets no quick tries anew")
        again.reset()
        again.stood()
        again.onTunnel(time)
        XCTAssertEqual(again.waitMs(time), DirectAgain.soon[0], "one that had stood does")
    }

    func testAPatientDialGoesOnOnlyWhileNothingElseIsNew() throws {
        let slow: Route.Opener = { Thread.sleep(forTimeInterval: 2.5); return FakePipe("slow", direct: true) }
        let since = Date()
        let pipe = try Route.open(direct: [slow], windowMs: 1_500, patientMs: 5_000, patient: { true }, tunnel: nil) { $0 }
        XCTAssertTrue(pipe.direct, "a busy PC gets its time")
        XCTAssertLessThan(Date().timeIntervalSince(since), 4)
        let hurried = Date()
        XCTAssertThrowsError(try Route.open(direct: [slow], windowMs: 1_500, patientMs: 5_000, patient: { false }, tunnel: nil) { $0 })
        XCTAssertLessThan(Date().timeIntervalSince(hurried), 2.2, "with something new it has the short window only")
    }
}

final class EndedTests: XCTestCase {
    func testOnlyFixedWordsReachTheLog() {
        XCTAssertEqual(Ended.kind("closed"), Ended.here)
        XCTAssertEqual(Ended.kind("killed"), Ended.silent)
        XCTAssertEqual(Ended.kind("closed by the server (4001)"), "closed by the other side (4001)")
        XCTAssertEqual(Ended.kind("closed by the server (from 192.168.1.20)"), "connection lost")
        XCTAssertEqual(Ended.kind("Could not connect to 192.168.1.20"), "connection lost")
        XCTAssertEqual(Ended.kind(nil), "connection lost")
        XCTAssertEqual(Ended.server("quota"), "meeting server: quota")
        XCTAssertEqual(Ended.server("192.168.1.20"), "meeting server: no code")
        XCTAssertEqual(Ended.server(nil), "meeting server: no code")
    }

    func testTheLogSaysWhyAChannelAndTheServerLinkEnded() throws {
        let r = DirectRig(addresses: ["http://192.168.1.20:47812"])
        r.direct.host("192.168.1.20:47812", pc: r.pc)
        let lines = Locked([String]())
        let home = try XCTUnwrap(Net(address: try XCTUnwrap(Net.ipv4("192.168.1.5")), prefix: 24)) // in the PC's own Wi-Fi no tunnel takes the place
        let (connection, statuses) = try r.start { paired, connector, status in
            PhoneConnection(paired: paired, connector: connector, again: DirectAgain(), door: Door(nets: { [home] }), log: { line in lines.with { $0.append(line) } }, status: status)
        }
        defer { connection.stop() }
        eventually(10, "connected directly") { statuses.value.contains("+Connected to Studio PC directly.") }
        eventually(5, "the enrolment asked and answered") { r.direct.frameSides.first?.enrolAsked == 1 }
        Thread.sleep(forTimeInterval: 0.3)
        r.direct.openDelay = 6 // and no new direct channel is there before it ends
        r.direct.sockets[0].answerPings = false
        connection.check()
        eventually(8, "the silent channel's end is written down") { lines.value.contains { $0.hasPrefix("channel to PC 1 ended ") && $0.hasSuffix(", direct: no answer") } }
        r.relay.killAllSockets()
        eventually(5, "and the server link's") { lines.value.contains { $0.hasPrefix("meeting-server link ended ") } }
        for line in lines.value {
            XCTAssertFalse(line.contains("192.168") || line.contains("Studio") || line.contains(r.pc.fingerprint), "no address, name or key: \(line)")
        }
    }
}
