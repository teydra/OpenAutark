// Owns: the tests of a removed device's last word (My ID), as the desktop's links.test.ts: it says that it heard, and that line stands until
// the other side closed it, ten seconds at most, because whoever hangs up right after a word can lose it. Never: the other tests of the lines.
import Foundation
import XCTest
@testable import AutarkCore

final class PersonLastWordTests: XCTestCase {
    private struct Bench {
        let net: TestNet
        let office: TestPhone, laptop: TestPhone, phone: TestPhone
        let p: LineSite, b: LineSite
        let remover: StolenPhone
        let line: StolenPhone.Line
        let says: JSONObject
    }

    /// The office removes the phone and never answers its last word. The phone has a line to the laptop as well.
    private func unanswered() throws -> Bench {
        let net = TestNet(), all = try net.people(("office", nil), ("phone", "office"), ("laptop", "phone")) // so the two know each other
        let (office, laptop, phone) = (try found(all["office"]), try found(all["laptop"]), try found(all["phone"]))
        let (b, p) = (try LineSite(net, laptop), try LineSite(net, phone))
        b.links.reach()
        p.links.reach()
        net.pass(60_000)
        XCTAssertTrue(try p.online(laptop))
        let remover = StolenPhone(net, office), line = try found(try remover.opens(phone))
        net.pass(60_000)
        XCTAssertTrue(done(try office.removes(phone.me)))
        guard case .notice(let notice)? = try office.speaker.give(to: phone.me) else { throw AutarkError("no notice") }
        let says: JSONObject = ["t": "notice", "v": 1, "notice": notice.json]
        line.channel.send(says)
        net.pass(1_000)
        XCTAssertEqual(try phone.look.is, .out)
        XCTAssertEqual(line.kinds.last, "heard")
        return Bench(net: net, office: office, laptop: laptop, phone: phone, p: p, b: b, remover: remover, line: line, says: says)
    }

    func testItsLineStandsUntilTheOtherSideClosesItForTenSecondsAtMost() throws {
        let one = try unanswered()
        XCTAssertFalse(one.line.isClosed)
        XCTAssertFalse(try one.p.online(one.laptop), "that one line stands, every other one ended at once")
        XCTAssertEqual(one.p.ends, 0)
        XCTAssertEqual(try one.p.links.pins().map(\.pub), [try one.office.me], "the way to it stays")
        XCTAssertEqual(one.p.links.known(), [], "and it looks for nobody")
        XCTAssertNil(try one.remover.opens(one.phone), "no other line")
        one.net.pass(PersonLinks.last - 2_000)
        XCTAssertFalse(one.line.isClosed)
        XCTAssertEqual(one.p.ends, 0)
        one.net.pass(3_000)
        XCTAssertTrue(one.line.isClosed)
        XCTAssertEqual(one.p.ends, 1)
        XCTAssertTrue(try one.p.links.pins().isEmpty)
        one.net.pass(5 * 60_000)
        XCTAssertEqual(one.p.ends, 1, "once")
    }

    func testClosedByTheOtherSideItIsDoneAtOnce() throws {
        let one = try unanswered()
        one.line.channel.close()
        one.net.settle()
        XCTAssertEqual(one.p.ends, 1)
        one.net.pass(60_000)
        XCTAssertEqual(one.p.ends, 1)
    }

    func testItSaysNothingMoreAndNothingItHearsThenCounts() throws {
        let one = try unanswered()
        let heard = one.line.heard.count, held = try one.phone.entries, takes = one.p.takes, gives = one.p.gives
        let tablet = try TestPhone()
        tablet.time = one.net.time
        XCTAssertEqual(try tablet.joins(one.laptop), "in")
        for message in [one.remover.says(try one.laptop.entries.map(\.json)), ["t": "have", "v": 1, "h": "other"], one.says, ["t": "heard", "v": 1]] as [JSONObject] { one.line.channel.send(message) }
        one.p.links.tell()
        one.p.links.reach()
        one.p.links.wake()
        one.net.pass(PersonLinks.last - 2_000)
        XCTAssertEqual(one.line.heard.count, heard)
        XCTAssertFalse(one.line.isClosed)
        XCTAssertEqual(try one.phone.entries, held)
        XCTAssertEqual([one.p.takes, one.p.gives], [takes, gives])
        XCTAssertFalse(try one.office.speaker.trusts(one.phone.me))
    }

    /// The word is heard on both sides although the way is slow: the remover closes, and then the removed one is done.
    func testTheRemoverHearsItAndClosesTheLine() throws {
        let net = TestNet(), all = try net.people(("office", nil), ("phone", "office"))
        let (office, phone) = (try found(all["office"]), try found(all["phone"]))
        let (a, p) = (try LineSite(net, office), try LineSite(net, phone))
        a.links.reach()
        p.links.reach()
        net.pass(60_000)
        XCTAssertTrue(done(try office.removes(phone.me)))
        a.links.tell()
        net.pass(5_000)
        XCTAssertEqual(try phone.look.is, .out)
        XCTAssertNotNil(a.notes.read().told[try phone.me], "it does not show \u{201C}does not know yet\u{201D} for good")
        XCTAssertEqual(p.ends, 1)
        XCTAssertFalse(try a.online(phone))
    }

    /// Stopped in between, as when the app goes to the background: at once, and nobody is told that it is done.
    func testStoppedItEndsAtOnce() throws {
        let one = try unanswered()
        one.p.links.stop()
        one.net.settle()
        XCTAssertTrue(one.line.isClosed)
        one.net.pass(60_000)
        XCTAssertEqual(one.p.ends, 0)
    }
}
