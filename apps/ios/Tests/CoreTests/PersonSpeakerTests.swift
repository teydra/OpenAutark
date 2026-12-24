// Owns: this phone in its person's My ID, from the first key to the last, with real signatures: what it says, takes and refuses. The cases of
// the desktop's test/unit/person/store.test.ts; the names in quotes are those of the design. What happens when the disk, the keychain or
// the app fails stands in PersonRecordTests. Never: a connection.
import Foundation
import XCTest
@testable import AutarkCore

final class PersonSpeakerTests: XCTestCase {
    private let join = String(repeating: "j", count: 22)

    private func phones(_ count: Int) throws -> [TestPhone] { try (0..<count).map { _ in try TestPhone() } }
    private func says<T>(_ words: String, _ step: () throws -> T, line: UInt = #line) {
        XCTAssertThrowsError(try step(), line: line) { XCTAssertTrue($0.localizedDescription.contains(words), $0.localizedDescription, line: line) }
    }

    func testAFirstDeviceBeginsAndWhatItShowsHolds() throws {
        let a = try TestPhone()
        XCTAssertEqual(try a.look.is, .none)
        XCTAssertNil(try a.look.joining)
        XCTAssertEqual(a.place.writes, 0, "a look writes nothing, and neither does a start")
        try a.speaker.begin()
        let me = try a.me
        XCTAssertEqual(try a.look.is, .in)
        XCTAssertEqual(try a.there, [me])
        XCTAssertEqual(try a.entries.count, 1)
        XCTAssertEqual(PersonProof(overTheLine(try found(try a.speaker.proof()).json), for: me)?.root, try a.root)
    }

    func testNoFileHoldsAPrivateKeyAndTheVaultHoldsOne() throws {
        let a = try TestPhone()
        try a.speaker.begin()
        XCTAssertEqual(Array(a.place.keys.keys), [try a.me.text], "R is nowhere, and the key is found by its public half")
        let seed = try found(Crypto.fromB64url(try found(a.place.keys.values.first)))
        for (name, bytes) in a.place.files {
            let text = Crypto.string(bytes)
            for form in [Crypto.b64url(seed), Data(seed).base64EncodedString(), Crypto.hex(seed)] { XCTAssertFalse(text.contains(form.prefix(14)), name) }
        }
    }

    func testASecondDeviceJoinsAndTheTwoTrustEachOtherAndNobodyElse() throws {
        let p = try phones(3), (a, b, c) = (p[0], p[1], p[2])
        try a.speaker.begin()
        try c.speaker.begin()
        XCTAssertEqual(try b.joins(a), "in")
        XCTAssertEqual(try b.entries, try a.entries)
        XCTAssertTrue(try a.speaker.trusts(try b.me))
        XCTAssertTrue(try b.speaker.trusts(try a.me))
        XCTAssertFalse(try a.speaker.trusts(try a.me))
        XCTAssertFalse(try a.speaker.trusts(try c.me))
        XCTAssertFalse(try c.speaker.trusts(try a.me))
        XCTAssertEqual(PersonProof(overTheLine(try found(try b.speaker.proof()).json), for: try b.me)?.links.count, 2)
        let before = b.place.files
        XCTAssertNil(try b.speaker.take(from: try c.me, overTheLine(try c.entries.map(\.json))), "nothing from a stranger")
        XCTAssertNil(try b.speaker.give(to: try c.me))
        XCTAssertEqual(b.place.files, before)
        XCTAssertEqual(b.place.keys.count, 1)
    }

    func testChangeMyID() throws {
        let p = try phones(3), (a, b, c) = (p[0], p[1], p[2])
        try a.speaker.begin()
        try c.speaker.begin()
        try b.joins(a)
        let old = try b.me
        _ = try b.speaker.newKey() // the digits are proven with it while b is still in
        XCTAssertEqual(try b.look.is, .in)
        says("leave it first") { try b.speaker.joinBy(root: try c.root, by: try c.me, join: join) }
        says("leave it first") { try b.speaker.begin() }
        let word = try b.speaker.leave()
        XCTAssertEqual(try b.look.is, .left)
        says("in no My ID") { try b.speaker.leave() }
        XCTAssertFalse(try b.speaker.trusts(try a.me), "who left trusts nobody by the old list")
        XCTAssertNil(try b.speaker.proof())
        XCTAssertNil(try b.speaker.way())
        try a.meets(b)
        XCTAssertEqual(try a.there, [try a.me])
        XCTAssertEqual(try b.joins(c), "in")
        XCTAssertNotEqual(try b.me, old)
        XCTAssertEqual(try b.root, try c.root)
        XCTAssertTrue(try c.speaker.trusts(try b.me))
        XCTAssertFalse(try a.speaker.trusts(try b.me))
        XCTAssertFalse(try a.speaker.trusts(old))
        guard case .leave(let leave) = word else { return XCTFail("no leave") }
        XCTAssertTrue(old.signed(PersonEntry.leaveText(leave.root, by: old), leave.sig))
    }

    func testOutAndBack() throws {
        let p = try phones(3), (a, b, c) = (p[0], p[1], p[2])
        try a.speaker.begin()
        try b.joins(a)
        try c.joins(a)
        try a.meets(b)
        let old = try b.me
        XCTAssertTrue(done(try a.removes(old)))
        XCTAssertTrue(try b.speaker.trusts(try a.me), "b was off and does not know yet")
        try b.meets(a)
        XCTAssertEqual(try b.look.is, .out)
        XCTAssertFalse(try b.speaker.trusts(try a.me))
        XCTAssertNil(try b.speaker.give(to: try a.me))
        XCTAssertNil(try b.speaker.proof())
        XCTAssertNil(try b.speaker.take(from: try c.me, overTheLine(try c.entries.map(\.json))), "and it takes nothing")
        XCTAssertEqual(try a.speaker.letIn(old, join: join, sig: person("X").sign("anything")), .no(.known))
        b.day = 5
        XCTAssertEqual(try b.joins(a), "in")
        XCTAssertNotEqual(try b.me, old)
        XCTAssertEqual(try b.look.is, .in)
        XCTAssertEqual(try a.there, [try a.me, try b.me, try c.me])
        XCTAssertEqual(try b.there, try a.there)
    }

    func testARemovedDeviceChangesNothingAndLearnsNothing() throws {
        let p = try phones(3), (a, b, c) = (p[0], p[1], p[2])
        try a.speaker.begin()
        try b.joins(a)
        try c.joins(a)
        try a.meets(b)
        let (old, stale) = (try b.me, try b.entries)
        XCTAssertTrue(done(try a.removes(old)))
        let before = a.place.files
        // Still sure that it is in, it lets one in and removes one.
        let friend = try TestPhone()
        XCTAssertEqual(try friend.joins(b), "in")
        XCTAssertTrue(done(try b.removes(try c.me)))
        XCTAssertNil(try a.speaker.take(from: old, overTheLine(try b.entries.map(\.json))))
        XCTAssertFalse(try a.speaker.hear(from: old, overTheLine(try found(try b.look.list?.notice(for: try c.me)).json)).holds)
        if case .list? = try a.speaker.meet(from: try friend.me, overTheLine(try found(try friend.speaker.way()).map(\.json))) { XCTFail("whom it let in is not in either") }
        XCTAssertEqual(a.place.files, before)
        XCTAssertTrue(try a.speaker.trusts(try c.me))
        guard case .notice(let notice)? = try a.speaker.give(to: old) else { return XCTFail("it gets the notice alone") }
        XCTAssertTrue(notice.chain.entries.allSatisfy { stale.contains($0) }, "with nothing in it that it did not know")
    }

    func testADeviceThatJoinsAgainUsesTheRemovalsItHoldsAndThoseOthersTell() throws {
        let p = try phones(5), (a, b, c, d, e) = (p[0], p[1], p[2], p[3], p[4])
        try a.speaker.begin()
        for one in [b, c, d] { try one.joins(a) }
        for one in [b, c, d] { try a.meets(one) }
        // d removes b while a and c are off, then goes itself: it knows that b is out, a and c do not.
        XCTAssertTrue(done(try d.removes(try b.me)))
        let told = try d.entries
        try d.speaker.leave()
        let (me, entries, list) = (try d.me, try d.entries, try b.entries)
        XCTAssertEqual(try d.joins(b), "removed", "its own list says that b is out")
        XCTAssertEqual(try b.entries, list, "so b never let in a key for it")
        XCTAssertEqual(try d.look.is, .left)
        XCTAssertEqual(try d.me, me)
        XCTAssertEqual(try d.entries, entries)
        XCTAssertEqual(try e.joins(b, told: [try found(overTheLine(told.map(\.json)))]), "removed", "another device says so")
        XCTAssertEqual(try e.look.is, .none)
        XCTAssertEqual(try d.joins(c), "in", "c is a way in")
        XCTAssertFalse(try d.there.contains(try b.me), "the removal d holds counts on")
        let removals = { (all: [PersonEntry]) in all.filter { if case .remove = $0 { return true } else { return false } } }
        XCTAssertEqual(removals(try d.entries), removals(told))
    }

    func testWhatOthersTellANewDeviceDecidesOnTheJoinAndIsNotKept() throws {
        let p = try phones(4), (a, b, c, quiet) = (p[0], p[1], p[2], p[3])
        try a.speaker.begin()
        try b.joins(a)
        try c.joins(a)
        try a.meets(b)
        XCTAssertTrue(done(try c.removes(try b.me)))
        let told: [Any] = [try found(overTheLine(try c.entries.map(\.json))), "no list", [["t": "remove"]], NSNull()]
        XCTAssertEqual(try quiet.joins(a, told: told), "in", "it names neither of the two")
        XCTAssertTrue(try quiet.speaker.trusts(try b.me))
        try a.meets(c)
        try quiet.meets(a)
        XCTAssertFalse(try quiet.speaker.trusts(try b.me), "it comes from a device that is in")
    }

    func testAllThrownOut() throws {
        let p = try phones(3), (a, b, thief) = (p[0], p[1], p[2])
        try a.speaker.begin()
        try b.joins(a)
        try thief.joins(a)
        try a.meets(b)
        let first = try a.root
        XCTAssertTrue(done(try thief.removes(try a.me, asked: [try b.me])))
        for one in [a, b] {
            try thief.meets(one)
            XCTAssertEqual(try one.look.is, .out)
            XCTAssertFalse(try one.speaker.trusts(try thief.me))
        }
        try a.speaker.begin()
        XCTAssertEqual(try b.joins(a), "in")
        XCTAssertNotEqual(try a.root, first)
        XCTAssertTrue(try a.speaker.trusts(try b.me))
        XCTAssertTrue(try b.speaker.trusts(try a.me))
        XCTAssertFalse(try a.speaker.trusts(try thief.me))
        XCTAssertNil(try a.speaker.give(to: try thief.me))
        XCTAssertNil(try a.speaker.take(from: try thief.me, overTheLine(try thief.entries.map(\.json))))
    }

    func testOfANoticeThatDoesNotHoldTheRightWayInItStays() throws {
        let p = try phones(4), (office, phone, laptop, later) = (p[0], p[1], p[2], p[3])
        try office.speaker.begin()
        XCTAssertEqual(try phone.joins(office), "in")
        XCTAssertEqual(try laptop.joins(office), "in")
        try office.meets(phone)
        XCTAssertEqual(try later.joins(phone), "in")
        XCTAssertTrue(done(try later.removes(try laptop.me)))
        guard case .notice(let said)? = try later.speaker.give(to: try laptop.me) else { return XCTFail("no notice") }
        let notice = try found(overTheLine(said.json) as? JSONObject)
        var (wrong, removal) = (notice, try found(notice["removal"] as? JSONObject))
        removal["sig"] = person("X").sign("another text").text
        wrong["removal"] = removal
        XCTAssertFalse(try laptop.speaker.trusts(try later.me), "it never heard of that one")
        XCTAssertEqual(try laptop.speaker.hear(from: try phone.me, wrong), PersonSpeaker.Heard(holds: false, news: 1, useless: 1, stopped: false))
        XCTAssertTrue(try laptop.speaker.trusts(try later.me))
        XCTAssertEqual(try laptop.speaker.hear(from: try phone.me, wrong), PersonSpeaker.Heard(holds: false, news: 0, useless: 1, stopped: false))
        XCTAssertEqual(try laptop.look.is, .in)
        XCTAssertEqual(try laptop.speaker.hear(from: try later.me, notice), PersonSpeaker.Heard(holds: true, news: 1, useless: 0, stopped: false))
        XCTAssertEqual(try laptop.look.is, .out)
    }

    func testTwoThatRemoveEachOtherHaveNothingToSayAnyMore() throws {
        let p = try phones(2), (a, b) = (p[0], p[1])
        try a.speaker.begin()
        try b.joins(a)
        XCTAssertTrue(done(try a.removes(try b.me)))
        XCTAssertTrue(done(try b.removes(try a.me)))
        try a.meets(b)
        for (one, other) in [(a, b), (b, a)] {
            XCTAssertEqual(try one.there, [try one.me])
            XCTAssertFalse(try one.speaker.trusts(try other.me))
        }
    }

    func testTheDayIsTheOneThisDeviceSawItOnWhateverAnybodySays() throws {
        let p = try phones(3), (a, b, c) = (p[0], p[1], p[2])
        try a.speaker.begin()
        a.day = 2
        try b.joins(a)
        b.day = 10
        try c.joins(b)
        func day(_ one: TestPhone, _ key: PersonKey) throws -> String {
            let entry = try found(try one.entries.first { if case .add(let add) = $0 { return add.key == key } else { return false } })
            let seen = try found(try one.look.days[entry.id])
            return "\((seen.seen - TestPhone.begin) / TestPhone.day)\(seen.before ? " before" : "")"
        }
        XCTAssertEqual(try day(a, try b.me), "2")
        XCTAssertEqual(try day(b, try b.me), "0", "its own entry is no older than itself")
        c.day = 40
        XCTAssertEqual(try day(c, try b.me), "0 before", "c came later and knows no day for it")
        XCTAssertEqual(try day(c, try c.me), "0")
        a.day = 33
        let told = try b.entries.map(\.json)
        let dated = told.map { line -> JSONObject in var line = line; line["seen"] = 1; line["day"] = "2020-01-01"; return line }
        XCTAssertEqual(try a.speaker.take(from: try b.me, overTheLine(dated))?.news, 0, "an entry with a date in it is none")
        XCTAssertEqual(try a.speaker.take(from: try b.me, overTheLine(told))?.news, 1)
        XCTAssertEqual(try day(a, try c.me), "33")
        a.day = 50
        try a.meets(b)
        try a.restart()
        XCTAssertEqual(try day(a, try c.me), "33", "and it stays that day")
        XCTAssertEqual(try day(a, try b.me), "2")
    }

    func testAClockThatIsAYearOffLocksNobodyOut() throws {
        for off in [-365, 365] {
            let p = try phones(3), (a, b, c) = (p[0], p[1], p[2])
            try a.speaker.begin()
            b.day = off
            XCTAssertEqual(try b.joins(a), "in")
            a.day = -off
            XCTAssertEqual(try c.joins(a), "in")
            for one in [a, b, c] { try one.restart() }
            try a.meets(b)
            XCTAssertEqual(try b.there, [try a.me, try b.me, try c.me])
            XCTAssertTrue(done(try b.removes(try c.me)))
            try b.meets(a)
            XCTAssertEqual(try a.there, [try a.me, try b.me])
        }
    }

    func testANewKeyGivesItsWordOnce() throws {
        let p = try phones(2), (a, b) = (p[0], p[1])
        try a.speaker.begin()
        let (root, by) = (try a.root, try a.me)
        says("no key to join with") { try b.speaker.joinBy(root: root, by: by, join: join) }
        says("no key to join with") { try b.speaker.joined([Any]()) }
        let own = try b.speaker.newKey()
        says("no key to join with") { try b.speaker.joined(overTheLine(try a.entries.map(\.json))) } // nor is there a list for a key that gave no word
        says("no key to join with") { try b.speaker.joinBy(root: root, by: own, join: join) } // nobody lets himself in
        says("no key to join with") { try b.speaker.joinBy(root: own, by: by, join: join) }
        _ = try b.speaker.joinBy(root: root, by: by, join: join).get()
        let files = b.place.files
        XCTAssertNoThrow(try b.speaker.joinBy(root: root, by: by, join: join).get(), "the same question gets its answer again")
        XCTAssertEqual(b.place.files, files)
        says("already on its way") { try b.speaker.joinBy(root: root, by: by, join: String(repeating: "k", count: 22)) }
        says("already on its way") { try b.speaker.joinBy(root: root, by: person("other").key, join: join) }
        says("unreadable") { try b.speaker.joinBy(root: root, by: root, join: join) }
        says("unreadable") { try b.speaker.joinBy(root: root, by: by, join: "short") }
    }

    func testADeviceIsLetInOnlyWithItsOwnWordAndOnlyIntoAListThatLetsItBeIn() throws {
        let p = try phones(2), (a, b) = (p[0], p[1])
        try a.speaker.begin()
        let key = try b.speaker.newKey()
        let sig = try b.speaker.joinBy(root: try a.root, by: try a.me, join: join).get()
        let before = a.place.files
        let nothing = try found(PersonSignature(String(repeating: "A", count: 86)))
        XCTAssertEqual(try a.speaker.letIn(key, join: String(repeating: "k", count: 22), sig: sig), .refused)
        XCTAssertEqual(try a.speaker.letIn(key, join: join, sig: nothing), .refused)
        XCTAssertEqual(try a.speaker.letIn(person("X").key, join: join, sig: sig), .refused)
        XCTAssertEqual(try a.speaker.letIn(key, join: "x", sig: sig), .refused)
        XCTAssertEqual(a.place.files, before)
        XCTAssertEqual(try b.speaker.joined(overTheLine(try a.entries.map(\.json))), .refused, "the list does not have b")
        XCTAssertEqual(try b.look.is, .none)
        XCTAssertTrue(done(try a.speaker.letIn(key, join: join, sig: sig)))
        XCTAssertEqual(try a.speaker.letIn(key, join: join, sig: sig), .no(.known))
    }

    func testARemovalGoesOnlyAsFarAsThePersonWasAsked() throws {
        let p = try phones(3), (a, b, c) = (p[0], p[1], p[2])
        try a.speaker.begin()
        try b.joins(a)
        try c.joins(b)
        try a.meets(b)
        XCTAssertEqual(try a.removes(try b.me), .changed, "c came in through b since the question")
        XCTAssertEqual(try a.there.count, 3)
        XCTAssertTrue(done(try a.removes(try b.me, asked: [try c.me], mine: [try c.me])))
        XCTAssertEqual(try a.there, [try a.me, try c.me])
        XCTAssertEqual(try a.removes(try b.me), .changed, "once more would take c after all")
        XCTAssertEqual(try a.there.count, 2)
        XCTAssertEqual(try a.removes(try a.me, asked: [try c.me]), .nothing, "nobody removes himself")
        XCTAssertEqual(try a.removes(person("X").key), .nothing)
    }

    func testTooMany() throws {
        let a = try TestPhone(), T = person("T")
        try a.speaker.begin()
        let (root, me) = (Named(name: "its R", seed: [], key: try a.root), try a.me)
        XCTAssertTrue(done(try a.speaker.letIn(T.key, join: join, sig: T.sign(PersonEntry.joinText(root.key, by: me, key: T.key, join: join)))))
        let own = (0..<10).map { person("made up \($0)") }
        let many = own.flatMap { by in (0..<40).map { removes(root, by, [person("gone \($0)").key]) } }.prefix(PersonList.maxRemovalsInAll - 1)
        let given: [PersonEntry] = own.map { lets(root, T, $0) } + Array(many)
        let took = try a.speaker.take(from: T.key, overTheLine(given.map(\.json)))
        XCTAssertEqual(took?.news, own.count + many.count)
        let before = a.place.files
        XCTAssertEqual(try a.removes(T.key, asked: own.map(\.key)), .full)
        XCTAssertEqual(a.place.files, before, "nothing is signed")
        XCTAssertTrue(try a.speaker.trusts(T.key), "it is not out, so nobody may be told that it is")
        try a.speaker.leave() // the way that is left: a new My ID, without that device
        try a.speaker.begin()
        XCTAssertFalse(try a.speaker.trusts(T.key))
    }

    func testItGivesNoWordForAJoinThatItKnowsWillFail() throws {
        let p = try phones(3), (a, b, c) = (p[0], p[1], p[2])
        try a.speaker.begin()
        try b.joins(a)
        try c.joins(a)
        try a.meets(b)
        XCTAssertTrue(done(try b.removes(try c.me)))
        try b.speaker.leave()
        XCTAssertEqual(try b.speaker.mayJoin(root: try c.root, by: try c.me), .removed)
        let key = try b.speaker.newKey()
        guard case .failure(.removed) = try b.speaker.joinBy(root: try c.root, by: try c.me, join: join) else { return XCTFail("the other one would list a key nobody has") }
        XCTAssertEqual(try b.look.joining?.key, key)
        XCTAssertNil(try b.look.joining?.root, "the key is still free for another device")
        XCTAssertNil(try b.speaker.mayJoin(root: try c.root, by: try a.me))
        XCTAssertNoThrow(try b.speaker.joinBy(root: try c.root, by: try a.me, join: join).get())
    }

    func testItSignsForAConnectionAndNeverAnEntry() throws {
        let a = try TestPhone()
        let hello = Crypto.utf8("wf-relay-hello|x")
        says("no key to sign with") { try a.speaker.sign(hello) }
        try a.speaker.begin()
        let holds = { (key: PersonKey, sig: String) in Crypto.verify(publicKey: key.bytes, message: hello, signature: Crypto.fromB64url(sig)) }
        XCTAssertTrue(holds(try a.me, try a.speaker.sign(hello)))
        let next = try a.speaker.newKey()
        XCTAssertTrue(holds(next, try a.speaker.sign(hello, as: .next)))
        for role in [PersonRecord.Role.now, .next] {
            for text in [PersonEntry.leaveText(try a.root, by: try a.me), PersonEntry.addText(try a.root, by: try a.me, key: next, join: join), PersonEntry.joinText(try a.root, by: try a.me, key: next, join: join),
                         PersonEntry.removeText(try a.root, by: try a.me, out: [next], stay: []), PersonEntry.firstText(try a.root, next), PersonEntry.openText(try a.root, next)] {
                says("not for a connection") { try a.speaker.sign(Crypto.utf8(text), as: role) }
            }
        }
    }

    func testADeviceThatWasNeverHeardOfShowsItsWay() throws {
        let p = try phones(4), (a, b, c, d) = (p[0], p[1], p[2], p[3])
        try a.speaker.begin()
        try b.joins(a)
        try c.joins(b)
        try d.speaker.begin()
        XCTAssertNil(try a.speaker.give(to: try c.me), "a never heard of c")
        let way = overTheLine(try found(try c.speaker.way()).map(\.json))
        XCTAssertNil(try a.speaker.meet(from: try d.me, way), "somebody else's way")
        XCTAssertNil(try a.speaker.meet(from: try d.me, overTheLine(try found(try d.speaker.way()).map(\.json))), "a way in another My ID")
        guard case .list? = try a.speaker.meet(from: try c.me, way) else { return XCTFail("it is in") }
        XCTAssertTrue(try a.speaker.trusts(try c.me))
    }

    func testAnotherNumberOnlyWhileNoOtherDeviceWasEverIn() throws {
        let p = try phones(2), (a, b) = (p[0], p[1])
        try a.speaker.begin()
        let (root, me) = (try a.root, try a.me)
        try a.speaker.begin(another: true)
        XCTAssertNotEqual(try a.root, root)
        XCTAssertNotEqual(try a.me, me)
        XCTAssertEqual(Array(a.place.keys.keys), [try a.me.text])
        try b.joins(a)
        says("leave it first") { try a.speaker.begin(another: true) }
        XCTAssertTrue(done(try a.removes(try b.me)))
        says("leave it first") { try a.speaker.begin(another: true) }
    }
}
