// Owns: the `dial` cases of person-line-v1.json, run as the desktop runs them (test/link-vectors/person-line-links.ts): who opens a line to
// the other one, when, which of two lines stays, and who is refused. Never: a case changed or left out.
import Foundation
import XCTest
@testable import AutarkCore

final class PersonDialCaseTests: XCTestCase {
    func testWhoOpensALineAndWhichOneStays() throws {
        for one in LineCases.of("dial", atLeast: 22) {
            let got = try DialBench(one).runs()
            XCTAssertEqual(LineCases.same(got), LineCases.same(one.rows("happens")), one.name)
        }
    }

    /// `found` in a case: that device has a new place. Written as the shared file writes its cases, so that those with it are read as well.
    func testANewPlaceInACase() throws {
        let cases = [#"""
        {"name": "a new place: its device is tried at once, three times at most", "me": "B", "other": "A", "list": [0, 1], "smaller": "B",
         "events": [{"at": 0, "way": "fails", "start": true}, {"at": 5000, "found": "C"}, {"at": 20000, "found": "A"}, {"at": 20100, "found": "A"},
                    {"at": 20200, "found": "A"}, {"at": 20300, "found": "A"}], "until": 35000,
         "happens": [{"at": 0, "does": "dials"}, {"at": 2000, "does": "dials"}, {"at": 6000, "does": "dials"}, {"at": 14000, "does": "dials"},
                     {"at": 20000, "does": "dials"}, {"at": 20100, "does": "dials"}, {"at": 20200, "does": "dials"}, {"at": 22200, "does": "dials"},
                     {"at": 26200, "does": "dials"}, {"at": 34200, "does": "dials"}]}
        """#, #"""
        {"name": "a new place: the larger one leaves it to the other once more", "me": "A", "other": "B", "list": [0, 1], "smaller": "B",
         "events": [{"at": 0, "way": "fails", "start": true}, {"at": 20000, "found": "B"}], "until": 35000,
         "happens": [{"at": 2000, "does": "dials"}, {"at": 6000, "does": "dials"}, {"at": 14000, "does": "dials"}, {"at": 22000, "does": "dials"},
                     {"at": 26000, "does": "dials"}, {"at": 34000, "does": "dials"}]}
        """#]
        for text in cases {
            let one = LineCase(group: "dial", it: try Json.object(text))
            XCTAssertEqual(LineCases.same(try DialBench(one).runs()), LineCases.same(one.rows("happens")), one.name)
        }
    }
}

/// One phone with its lines, and the other device as far as a case has it: it dials when told to, and answers.
private final class DialBench {
    /// The far end of a line.
    private final class Far: PeerListener {
        let channel: PeerChannel
        let ends: () -> Void
        init(_ channel: PeerChannel, _ ends: @escaping () -> Void) { self.channel = channel; self.ends = ends; channel.listen(self) }
        func message(_ message: JSONObject) {}
        func closed() { ends() }
    }

    private let one: LineCase
    private let time = TestTime(LineCases.begin)
    private let phone = try! TestPhone()
    private let me: Named
    private let other: Named
    private var links: PersonLinks!
    private var way = "works"
    private var happens = [JSONObject]()
    private var count = 0
    private var lines = [Int: Far]()
    /// Sockets that say nothing.
    private var silent = [TestPipe]()

    init(_ one: LineCase) throws {
        self.one = one
        me = person(one.text("me"))
        other = person(one.text("other"))
        phone.time = time
        try phone.stands(as: me, listOf(try LineCases.list(one.numbers("list"))))
        XCTAssertEqual(fingerprint(me.key) < fingerprint(other.key) ? me.name : other.name, one.text("smaller"), one.name)
        let time = self.time, phone = self.phone, fp = fingerprint(other.key)
        let line = PersonLine.Deps(look: { try phone.look }, speaker: phone.speaker, notes: PersonNotes(phone.place), clock: { time.at },
                                   card: { PersonNotes.Card(name: "My own device", kind: .pc) }, changed: { [unowned self] in self.links.tell() }, noted: {})
        links = PersonLinks(PersonLinks.Deps(line: line, ways: [{ [unowned self] asked in asked == fp ? self.dials() : nil }], timers: { time.set($0, $1) },
                                             sign: { try found(Crypto.fromB64url(try phone.speaker.sign($0))) }, others: {}))
    }

    func runs() throws -> [JSONObject] {
        for event in one.rows("events") {
            passes(to: LineCases.moment(event["at"]) ?? 0)
            try happen(event)
            time.run(0)
        }
        passes(to: LineCases.moment(one.it["until"]) ?? 0)
        let got = happens
        links.stop()
        for pipe in silent { pipe.close() }
        time.run(0)
        return got
    }

    private func passes(to end: Int64) { time.run(max(0, LineCases.begin + end - time.at)) }

    private func happen(_ event: JSONObject) throws {
        let over: PersonFrom = event["over"] as? String == "meeting" ? .meeting : .near
        if let next = event["way"] as? String { way = next }
        if event["learns"] != nil {
            let list = try LineCases.list(LineCase(group: "dial", it: event).numbers("learns"))
            XCTAssertGreaterThan(try phone.speaker.take(from: other.key, overTheLine(list.map(\.json)))?.news ?? 0, 0, one.name)
            links.tell()
        }
        if event["start"] != nil { links.reach() }
        if event["wake"] != nil { links.wake() }
        if let name = event["found"] as? String { links.found(fingerprint(person(name).key)) }
        if event["breaks"] != nil { for line in lines.sorted(by: { $0.key < $1.key }) { line.value.channel.close() } }
        for _ in 0..<(LineCases.whole(event["knocks"]) ?? 0) {
            let (near, far) = TestPipe.pair(time)
            silent.append(near)
            links.answer(far, from: over)
        }
        if let from = event["theirs"] as? String { theirs(person(from), over) }
    }

    private func does(_ what: String, _ more: JSONObject = [:]) {
        happens.append(more.merging(["at": Double(time.at - LineCases.begin), "does": what]) { $1 })
    }

    private func stands(_ channel: PeerChannel, by: Named) {
        count += 1
        let line = count
        does("opens", ["line": Double(line), "by": by.name])
        lines[line] = Far(channel) { [unowned self] in if self.lines.removeValue(forKey: line) != nil { self.does("ends", ["line": Double(line)]) } }
    }

    private func own(_ one: Named) -> PeerSelf { PeerSelf(deviceId: "my-id", pub: one.key.bytes) { Crypto.sign(seed: one.seed, message: $0) } }

    /// This phone dials the other device.
    private func dials() -> PersonLinks.Dial? {
        if way == "none" { return nil }
        does("dials")
        return { [unowned self] then in
            if self.way == "fails" { then(nil); return }
            let (near, far) = TestPipe.pair(self.time), me = self.me
            PeerChannel.answer(far, as: self.own(self.other), knows: { $0 == me.key.bytes }) { [unowned self] result in
                if case .success(let channel) = result { self.stands(channel, by: me) }
            }
            then(near)
        }
    }

    /// `from` dials this phone.
    private func theirs(_ from: Named, _ over: PersonFrom) {
        let (near, far) = TestPipe.pair(time)
        links.answer(far, from: over)
        PeerChannel.dial(near, as: own(from), to: me.key.bytes) { [unowned self] result in
            if case .success(let channel) = result { self.stands(channel, by: from); return }
            self.does("refuses", ["from": from.name].merging(near.code.map { ["code": Double($0)] as JSONObject } ?? [:]) { $1 })
        }
    }
}
