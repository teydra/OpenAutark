// Owns: what Apple's call screen is told of an agent's ring in every state (RingDesk), without a phone, a clock or a device.
import XCTest
@testable import AutarkCore

final class RingDeskTests: XCTestCase {
    private let ids = (0..<4).map { _ in UUID() }
    private var made = 0
    private lazy var desk = RingDesk(makeId: { [unowned self] in defer { self.made += 1 }; return self.ids[self.made] })
    private let start: Int64 = 1_000_000

    private func ring(_ call: String = "call_1", in company: String = "lab", _ name: String = "Jonas") -> LiveRing {
        LiveRing(company: company, callId: call, chat: "3.1.9", name: name, until: start + 44_000)
    }

    private func list(_ rings: [LiveRing] = [], in company: String = "lab", pc: String = "pc1", running: Set<String> = []) -> RingList {
        RingList(company: company, pc: pc, rings: rings, running: running)
    }

    /// The app is behind, the push came, and the PC named the ring.
    private func ringing() {
        XCTAssertEqual(desk.push(start), [.report(ids[0], "Autark")], "reported before anybody is asked")
        XCTAssertEqual(desk.heard(list([ring()]), start + 900), [.rename(ids[0], "Jonas")])
    }

    func testAnAnswerGoesToThePageOnlyOnceTheAppIsInFrontAndTheSoundIsFree() {
        ringing()
        XCTAssertEqual(desk.answered(ids[0], start + 5_000), [])
        XCTAssertEqual(desk.tick(companies: ["lab"], start + 9_000), [])
        XCTAssertEqual(desk.seen(active: true, front: "lab", start + 9_500), [.end(ids[0], .over)])
        XCTAssertEqual(desk.heard(list(running: ["call_1"]), start + 9_600), [], "the page answers now: its call is no other device's")
        XCTAssertEqual(desk.soundFree(start + 9_700), [.open(ring())])
        XCTAssertFalse(desk.busy(start + 9_700))
        XCTAssertEqual(ring().route, "/#/chat/3.1.9?answer=call_1&autoAudio=1")
        XCTAssertEqual(NoticeRoute.hash(of: ring().route), "#/chat/3.1.9?answer=call_1&autoAudio=1")
    }

    func testAnAnswerInTheLastSecondIsNotLostAndNeedsNoWordFromCallKit() {
        ringing()
        XCTAssertEqual(desk.answered(ids[0], start + 44_500), [])
        XCTAssertEqual(desk.seen(active: true, front: "lab", start + 44_900), [.end(ids[0], .over)])
        XCTAssertEqual(desk.tick(companies: ["lab"], start + 45_100), [])
        XCTAssertEqual(desk.tick(companies: ["lab"], start + 44_900 + RingDesk.soundMs), [.open(ring())])
    }

    func testAnAppThatDoesNotComeToTheFrontLeavesANoticeThatGoesWithTheCall() {
        ringing()
        _ = desk.answered(ids[0], start + 5_000)
        XCTAssertEqual(desk.tick(companies: ["lab"], start + 10_000), [.notice(ring())])
        XCTAssertEqual(desk.tick(companies: ["lab"], start + 11_000), [], "once")
        XCTAssertEqual(desk.seen(active: true, front: "lab", start + 12_000), [.clearNotice(ring()), .end(ids[0], .over)])
    }

    func testTheScreenGoesAwayWithTheReason() {
        let cases: [(RingList, Int64, RingDesk.End)] = [
            (list(pc: "pc2", running: ["call_1"]), 5_000, .answeredElsewhere),
            (list(), 5_000, .declinedElsewhere),
            (list(), 44_100, .missed),
        ]
        for (heard, after, end) in cases {
            desk = RingDesk(makeId: { [ids] in ids[0] })
            ringing()
            XCTAssertEqual(desk.heard(list(pc: "pc3"), start + 1_000), [], "a PC that never had the ring says nothing about it")
            XCTAssertEqual(desk.heard(heard, start + after), [.end(ids[0], end)])
            XCTAssertFalse(desk.busy(start + after))
        }
    }

    func testWithoutAnyPcItEndsAsMissedAndWithoutARingItIsOver() {
        _ = desk.push(start)
        XCTAssertEqual(desk.tick(companies: ["lab", "other"], start + 44_999), [])
        XCTAssertEqual(desk.tick(companies: nil, start + 45_000), [.end(ids[0], .missed)])
        _ = desk.push(start)
        _ = desk.heard(list(), start + 1_000)
        XCTAssertEqual(desk.tick(companies: ["lab", "other"], start + 20_000), [], "one company has not answered yet")
        _ = desk.heard(list(in: "other", pc: "pc9"), start + 20_100)
        XCTAssertEqual(desk.tick(companies: ["lab", "other"], start + 20_200), [])
        XCTAssertEqual(desk.tick(companies: ["lab", "other"], start + 20_200 + RingDesk.emptyMs), [.end(ids[1], .over)])
    }

    func testADeclineReachesThePcAlsoWhenItWasSaidBeforeTheRingWasKnown() {
        ringing()
        XCTAssertEqual(desk.declined(ids[0], start + 2_000), [.decline(ring())])
        desk.declineEnded(ring(), taken: false)
        XCTAssertEqual(desk.heard(list([ring()]), start + 4_000), [.decline(ring())], "again with the next word of a PC")
        desk.declineEnded(ring(), taken: true)
        XCTAssertFalse(desk.busy(start + 4_000))

        let later = ring("call_2")
        _ = desk.push(start)
        XCTAssertEqual(desk.declined(ids[1], start + 300), [])
        XCTAssertTrue(desk.busy(start + 300))
        XCTAssertEqual(desk.heard(list([ring(), later]), start + 3_000), [.decline(later)], "the ring it had declined before is not this one")
    }

    func testWithTheAppInFrontThePageRingsAndAnotherCompanysRingIsANotice() {
        _ = desk.seen(active: true, front: "lab", start)
        XCTAssertEqual(desk.push(start), [.report(ids[0], "Autark"), .end(ids[0], .over)])
        XCTAssertEqual(desk.heard(list([ring()]), start + 500), [], "its page rings")
        let other = ring("call_7", in: "other", "Mia")
        XCTAssertEqual(desk.heard(list([other], in: "other", pc: "pc9"), start + 600), [.notice(other)])
        XCTAssertEqual(desk.heard(list([other], in: "other", pc: "pc9"), start + 2_600), [])
        XCTAssertEqual(desk.tapped(company: "other", callId: "call_7"), [.open(other)])
        _ = desk.seen(active: false, front: "lab", start + 3_000)
        XCTAssertEqual(desk.heard(list([ring()]), start + 3_100), [.report(ids[1], "Jonas")], "the phone was put away: now only the call screen rings")
    }

    func testTheAppOpenedWhileItRingsLeavesTheRingToItsPage() {
        ringing()
        XCTAssertEqual(desk.seen(active: true, front: "lab", start + 5_000), [])
        XCTAssertEqual(desk.tick(companies: ["lab"], start + 6_900), [])
        XCTAssertEqual(desk.tick(companies: ["lab"], start + 7_000), [.end(ids[0], .over)])
    }

    func testASecondRingWaitsForTheFirstToEnd() {
        ringing()
        XCTAssertEqual(desk.push(start + 3_000), [.report(ids[1], "Autark"), .end(ids[1], .over)])
        let second = ring("call_2", "Sara")
        XCTAssertEqual(desk.heard(list([ring(), second]), start + 4_000), [])
        XCTAssertEqual(desk.heard(list([second]), start + 6_000), [.end(ids[0], .declinedElsewhere), .report(ids[2], "Sara")])
    }

    func testAPcsListIsReadForThisPhoneOnly() throws {
        let text = """
        {"calls":[
          {"callId":"a","conversationId":"3.1.9","state":"ringing","agentName":" Jonas ","until":1000044000,"phoneRing":{"id":"r","until":1,"devices":[{"device":"dev_phone"}]}},
          {"callId":"b","conversationId":"3.1.9","state":"ringing","phoneRing":{"id":"r","until":1,"devices":[{"device":"dev_tablet"}]}},
          {"callId":"c","conversationId":"3.1.9","state":"ringing","until":5},
          {"callId":"d","conversationId":"3.1.9","state":"running"},
          {"callId":"e?x=1","conversationId":"3.1.9","state":"ringing"},
          {"callId":"f","conversationId":"../x","state":"ringing"}]}
        """
        let heard = RingList(company: "lab", pc: "pc1", result: try Json.parse(text), device: "dev_phone")
        XCTAssertEqual(heard, RingList(company: "lab", pc: "pc1", rings: [
            LiveRing(company: "lab", callId: "a", chat: "3.1.9", name: "Jonas", until: 1_000_044_000),
            LiveRing(company: "lab", callId: "c", chat: "3.1.9", name: "Agent", until: 5),
        ], running: ["d"]))
    }
}
