// What the person presses about the list of their devices (PersonActs), whether a phone speaks at all, and that nothing happens while it is off.
import Foundation
import XCTest
@testable import AutarkCore

final class PersonActsTests: XCTestCase {
    private func acts(_ phone: TestPhone) -> PersonActs { PersonActs(speaker: phone.speaker, notes: PersonNotes(phone.place)) }
    private func start(_ phone: TestPhone) throws -> PersonActs.Start? { PersonActs.start(try phone.look, PersonNotes(phone.place).read(), now: phone.now) }
    /// The code of the refusal; nil: there was none.
    private func refused(_ step: () throws -> Void) -> String? {
        do { try step() } catch { return (error as? LinkRefusal)?.code ?? "another error" }
        return nil
    }
    private func leavesFirst(_ phone: TestPhone, silent: PersonView.Silent? = nil, instead: Bool = false, joining: Bool = false) throws -> Bool {
        try PersonActs.leavesFirst(try phone.look, silent: silent, instead: instead, joining: joining)
    }

    // MARK: off

    func testItIsOff() {
        XCTAssertFalse(PersonSwitch.on, "it goes on when joining works on PC and phone")
        var made = 0
        XCTAssertNil(PersonSwitch.opens { made += 1 })
        XCTAssertEqual(made, 0)
        XCTAssertNotNil(PersonSwitch.opens(on: true) { made += 1 })
        XCTAssertEqual(made, 1)
    }

    func testWhileItIsOffNoKeyAndNoFileIsMadeOrLookedAt() throws {
        let place = PhonePlace()
        (place.blind, place.shut) = (true, true) // whatever asked would fail
        XCTAssertNil(try PersonSwitch.opens { try TestPhone(place).speaker.begin() })
        XCTAssertEqual(place.writes, 0)
        XCTAssertTrue(place.files.isEmpty && place.keys.isEmpty)
    }

    // MARK: whether it speaks

    func testNoPhoneBeginsByItself() throws {
        let a = try TestPhone()
        for _ in 0..<3 {
            XCTAssertNil(try start(a))
            try a.restart()
        }
        XCTAssertEqual(a.place.writes, 0)
        XCTAssertEqual(try a.look.is, .none)
    }

    func testAPhoneThatIsInSpeaksFromItsStartOn() throws {
        let a = try TestPhone()
        try PersonActs.begins(a.speaker, try a.look)
        XCTAssertEqual(try start(a), .speaks)
    }

    func testOneThatWasRemovedSaysNothingAnyMore() throws {
        let (a, b) = (try TestPhone(), try TestPhone())
        try a.speaker.begin()
        try b.joins(a)
        try a.meets(b)
        XCTAssertNil(try acts(a).remove(try b.me, mine: [], asked: []))
        try a.meets(b)
        XCTAssertEqual(try b.look.is, .out)
        XCTAssertNil(try start(b))
    }

    func testOneThatLeftSpeaksOnlyWhileItHasNotedThatOthersDoNotKnow() throws {
        let (a, b) = (try TestPhone(), try TestPhone())
        try a.speaker.begin()
        try b.joins(a)
        let leaving = try acts(b).leave()
        XCTAssertEqual(try b.look.is, .left)
        XCTAssertEqual(try start(b), .speaks)
        PersonNotes(b.place).change { $0.knows[leaving.mark] = nil }
        XCTAssertNil(try start(b))
    }

    func testOneThatLeftSpeaksUntilTheLastOneKnowsIt() throws {
        let (a, b, c) = (try TestPhone(), try TestPhone(), try TestPhone())
        try a.speaker.begin()
        try b.joins(a)
        try c.joins(a)
        let leaving = try acts(c).leave(), (one, other) = (try a.me, try b.me)
        XCTAssertEqual(try start(c), .speaks)
        PersonNotes(c.place).change { $0.knows[leaving.mark] = [one] }
        XCTAssertEqual(try start(c), .speaks)
        PersonNotes(c.place).change { $0.knows[leaving.mark] = [one, other] }
        XCTAssertNil(try start(c))
        _ = try c.speaker.newKey()
        _ = try c.asks(a).get()
        XCTAssertEqual(try start(c), .joins, "coming back is asked for as by any other device")
        c.day = 31
        XCTAssertEqual(try start(c), .joins)
    }

    func testOneThatLeftAloneHasNobodyToTell() throws {
        let a = try TestPhone()
        try a.speaker.begin()
        _ = try acts(a).leave()
        XCTAssertEqual(PersonNotes(a.place).read().knows.count, 1)
        XCTAssertNil(try start(a))
    }

    /// From the day it saw its own leaving, whenever it came to that My ID.
    func testOneThatLeftGoesOnTellingForThirtyDaysAtMost() throws {
        let (a, b) = (try TestPhone(), try TestPhone())
        try a.speaker.begin()
        try b.joins(a)
        b.day = 100
        _ = try acts(b).leave()
        for (day, speaks) in [(100, true), (129, true), (130, false), (500, false)] {
            b.day = day
            XCTAssertEqual(try start(b) == .speaks, speaks, "day \(day)")
        }
        b.day = 90
        XCTAssertEqual(try start(b), .speaks, "a clock that was put back ends nothing")
    }

    func testOneWhoseWordWentOutAsksForItsListAgain() throws {
        let (a, b) = (try TestPhone(), try TestPhone())
        try a.speaker.begin()
        _ = try b.speaker.newKey()
        XCTAssertNil(try start(b), "nobody was shown that key")
        let list = try b.asks(a).get()
        XCTAssertEqual(try start(b), .joins)
        guard case .speaker(let speaker) = try b.store.speak(joins: true) else { return XCTFail("its key is here") }
        XCTAssertEqual(try speaker.joined(list), .in)
        XCTAssertEqual(try start(b), .speaks)
    }

    /// The other device may have let that key in already: with another one this phone would stand there twice and wait for good.
    func testAWaitingKeyThatDoesNotOpenRightNowIsWaitedForAlsoAfterAnEarlierMyId() throws {
        let (a, b) = (try TestPhone(), try TestPhone())
        try a.speaker.begin()
        try b.speaker.begin()
        try b.speaker.leave()
        _ = try b.speaker.newKey()
        let list = try b.asks(a).get()
        let (files, writes) = (b.place.files, b.place.writes)
        b.place.shut = true
        XCTAssertEqual(try start(b), .joins)
        guard case .sealed = try b.store.speak(joins: true) else { return XCTFail("it is only shut") }
        b.place.shut = false
        b.place.stuck = [try found(try b.look.joining).key.text]
        guard case .sealed = try b.store.speak() else { return XCTFail("its earlier key opens, but this one is waited for") }
        guard case .speaker = try b.store.speak(anew: true) else { return XCTFail("the person goes on without it") }
        b.place.stuck = []
        XCTAssertEqual(b.place.files, files)
        XCTAssertEqual(b.place.writes, writes)
        guard case .speaker(let speaker) = try b.store.speak(joins: true) else { return XCTFail("it opens again") }
        XCTAssertEqual(try speaker.joined(list), .in)
        XCTAssertEqual(try b.root, try a.root)
    }

    func testAnEarlierKeyThatIsGoneDoesNotStandInTheWayOfAJoin() throws {
        let (a, b) = (try TestPhone(), try TestPhone())
        try a.speaker.begin()
        try b.speaker.begin()
        let old = try b.me
        try b.speaker.leave()
        _ = try b.speaker.newKey()
        let list = try b.asks(a).get()
        b.place.keys[old.text] = nil
        guard case .speaker(let speaker) = try b.store.speak(joins: true) else { return XCTFail("only the new one counts") }
        XCTAssertEqual(try speaker.joined(list), .in)
    }

    func testAWaitingKeyThatIsNotThereIsNoShutOne() throws {
        let (a, b) = (try TestPhone(), try TestPhone())
        try a.speaker.begin()
        _ = try b.isLetIn(by: a).get()
        b.place.keys = [:]
        guard case .copied = try b.store.speak(joins: true) else { return XCTFail("whoever waits with it hears so") }
        guard case .speaker = try b.store.speak() else { return XCTFail("the next join makes a new one") }
    }

    // MARK: beginning

    /// The key may open in a minute, whatever this phone is in its My ID.
    func testNoPressGoesOnWithoutAKeyThatIsOnlyShut() throws {
        let (none, here, left) = (try TestPhone(), try TestPhone(), try TestPhone())
        for one in [here, left] { try one.speaker.begin() }
        _ = try acts(left).leave()
        for one in [none, here, left] {
            XCTAssertThrowsError(try leavesFirst(one, silent: .sealed)) {
                XCTAssertEqual($0 as? LinkRefusal, LinkRefusal("The key of this device can't be opened right now. Try again in a minute.", code: "unavailable"))
            }
            XCTAssertFalse(try leavesFirst(one, silent: .sealed, instead: true), "the person was asked")
        }
    }

    func testASecondTapMakesNoSecondMyId() throws {
        let a = try TestPhone()
        XCTAssertFalse(try leavesFirst(a))
        try PersonActs.begins(a.speaker, try a.look)
        let root = try a.root
        XCTAssertEqual(refused { _ = try leavesFirst(a) }, "conflict")
        XCTAssertThrowsError(try PersonActs.begins(a.speaker, try a.look))
        XCTAssertEqual(try a.root, root)
        XCTAssertTrue(try leavesFirst(a, instead: true))
    }

    func testBeginningAnewAfterLeavingIsAnotherMyId() throws {
        let a = try TestPhone()
        try PersonActs.begins(a.speaker, try a.look)
        let (root, me) = (try a.root, try a.me)
        _ = try acts(a).leave()
        XCTAssertFalse(try leavesFirst(a))
        try PersonActs.begins(a.speaker, try a.look)
        XCTAssertEqual(try a.look.is, .in)
        XCTAssertNotEqual(try a.root, root)
        XCTAssertNotEqual(try a.me, me)
    }

    func testNothingBeginsWhileItJoinsOrUnderANewerRecord() throws {
        let a = try TestPhone()
        XCTAssertEqual(refused { _ = try leavesFirst(a, joining: true) }, "conflict")
        try a.speaker.begin()
        a.place.files["my-id.json"] = Crypto.utf8("{\"v\":99}")
        let files = a.place.files
        for silent in [nil, .sealed, .copied] as [PersonView.Silent?] { XCTAssertEqual(refused { _ = try leavesFirst(a, silent: silent, instead: true) }, "unavailable") }
        XCTAssertThrowsError(try PersonActs.begins(a.speaker, try a.look))
        XCTAssertEqual(a.place.files, files, "a press touches it no more than a start does")
    }

    func testOnlyThePressGoesOnWithoutAKeyThatDoesNotOpen() throws {
        let (a, b) = (try TestPhone(), try TestPhone())
        try a.speaker.begin()
        try b.joins(a)
        let old = try b.me
        b.place.keys[old.text] = nil
        XCTAssertEqual(refused { _ = try leavesFirst(b, silent: .copied) }, "conflict", "the page asks first")
        XCTAssertFalse(try leavesFirst(b, silent: .copied, instead: true), "it cannot sign that it leaves")
        try b.restart(anew: true)
        try PersonActs.begins(b.speaker, try b.look)
        XCTAssertEqual(try b.look.is, .in)
        XCTAssertNotEqual(try b.root, try a.root)
        XCTAssertTrue(try a.there.contains(old), "the others keep the old one, with Remove")
    }

    func testAfterALostRecordThePressBeginsAnew() throws {
        for spoil in [nil, Crypto.utf8("no record")] as [Bytes?] {
            let a = try TestPhone()
            try a.speaker.begin()
            a.place.files["my-id.json"] = spoil
            XCTAssertNil(try start(a), "nothing begins by itself")
            XCTAssertFalse(try leavesFirst(a))
            try a.restart()
            try PersonActs.begins(a.speaker, try a.look)
            XCTAssertEqual(try a.look.is, .in)
        }
    }

    // MARK: taking out and leaving

    func testARemovalIsNotedWithNobodyThatKnowsOfIt() throws {
        let (a, b, c) = (try TestPhone(), try TestPhone(), try TestPhone())
        try a.speaker.begin()
        try b.joins(a)
        try c.joins(a)
        try a.meets(b)
        XCTAssertNil(try acts(a).remove(try c.me, mine: [], asked: [], agent: "Helper"))
        let mark = try found(try a.entries.last).mark
        let kept = PersonNotes(a.place).read()
        XCTAssertEqual(kept.knows[mark], [])
        XCTAssertEqual(kept.agents[mark], "Helper")
        XCTAssertFalse(try a.there.contains(try c.me))
        XCTAssertFalse(try a.speaker.trusts(try c.me))
        var view = PersonView(look: try a.look, kept: kept, card: PersonNotes.Card(name: "S24", kind: .phone))
        view.opened = true
        let row = try found((view.myId["devices"] as? [JSONObject])?.first { $0["key"] as? String == (try? b.me.text) })
        XCTAssertEqual(row["behind"] as? Bool, true)
    }

    func testWhoWouldFallIsAskedAboutFirst() throws {
        let (a, b, c) = (try TestPhone(), try TestPhone(), try TestPhone())
        try a.speaker.begin()
        try b.joins(a)
        try c.joins(b)
        try a.meets(b)
        let files = a.place.files
        XCTAssertEqual(try acts(a).remove(try b.me, mine: [], asked: []), .changed)
        XCTAssertEqual(a.place.files, files, "nothing was removed and nothing noted")
        let view = PersonView(look: try a.look, kept: PersonNotes(a.place).read(), card: PersonNotes.Card(name: "S24", kind: .phone))
        let asked = view.falls(try b.me).compactMap { PersonKey($0["key"]) }
        XCTAssertEqual(asked, [try c.me])
        XCTAssertNil(try acts(a).remove(try b.me, mine: [try c.me], asked: asked))
        XCTAssertEqual(try a.there, [try a.me, try c.me])
    }

    func testWhatIsNotInTheListIsNotRemoved() throws {
        let (a, b) = (try TestPhone(), try TestPhone())
        try a.speaker.begin()
        try b.joins(a)
        XCTAssertEqual(refused { _ = try acts(a).remove(person("X").key, mine: [], asked: []) }, "not_found")
        XCTAssertEqual(refused { _ = try acts(a).remove(try a.me, mine: [], asked: [try b.me]) }, "not_found", "this phone leaves, it does not remove itself")
        XCTAssertNil(try acts(a).remove(try b.me, mine: [], asked: []))
        XCTAssertEqual(refused { _ = try acts(a).remove(try b.me, mine: [], asked: []) }, "not_found")
        XCTAssertTrue(PersonNotes(a.place).read().knows.count == 1)
    }

    /// One more would finish the list, a finished one goes to nobody, and the others would go on trusting the removed device.
    func testTheLastRemovalThatWouldFinishTheMyIdIsNotSigned() throws {
        let a = try TestPhone()
        try a.stands(as: person("A"), listOf(said("R:A A+B") + strikes("A", PersonList.maxRemovals - 1)))
        let files = a.place.files
        XCTAssertEqual(try acts(a).remove(person("B").key, mine: [], asked: []), .full)
        XCTAssertEqual(a.place.files, files)
        XCTAssertEqual(try a.look.is, .in)
    }

    func testAPressAfterItWasRemovedChangesNothing() throws {
        let (a, b, c) = (try TestPhone(), try TestPhone(), try TestPhone())
        try a.speaker.begin()
        try b.joins(a)
        try c.joins(a)
        try a.meets(b)
        _ = try acts(a).remove(try b.me, mine: [], asked: [])
        try a.meets(b)
        let files = b.place.files
        XCTAssertEqual(refused { _ = try acts(b).remove(try c.me, mine: [], asked: []) }, "not_found")
        XCTAssertEqual(refused { _ = try acts(b).leave() }, "another error")
        XCTAssertEqual(b.place.files, files)
        XCTAssertEqual(try a.there, [try a.me, try c.me])
    }

    func testLeavingIsOverWhenEveryDeviceOnALineKnows() throws {
        let (a, b, c) = (try TestPhone(), try TestPhone(), try TestPhone())
        try a.speaker.begin()
        try b.joins(a)
        try c.joins(a)
        try b.meets(a)
        let acts = self.acts(b)
        let leaving = try acts.leave()
        let there = [try a.me, try c.me]
        XCTAssertFalse(acts.known(leaving, there: there) { _ in true })
        PersonNotes(b.place).change { $0.knows[leaving.mark] = [there[0]] }
        XCTAssertFalse(acts.known(leaving, there: there) { _ in true })
        XCTAssertTrue(acts.known(leaving, there: there) { $0 != there[1] }, "the other one's line has ended")
        XCTAssertTrue(acts.known(leaving, there: []) { _ in true })
    }

    /// Ended between the signed step and the note beside it, or before either.
    func testTheAppEndsAnywhereInARemovalAndInLeaving() throws {
        func ends(_ step: (PersonActs, PersonKey) throws -> Void, _ after: (TestPhone, PersonKey, String) throws -> Void) throws {
            for lives in 0..<60 {
                let (a, b) = (try TestPhone(), try TestPhone())
                try a.speaker.begin()
                try b.joins(a)
                let (me, other) = (try a.me, try b.me)
                a.place.lives = lives
                try? step(acts(a), other)
                let through = !a.place.ended
                a.place.lives = nil
                try a.restart()
                PersonActs.mend(try a.look, PersonNotes(a.place)) // as the service does at its start
                XCTAssertEqual(try a.me, me, "ended after \(lives)")
                try after(a, other, "ended after \(lives)")
                if through { return XCTAssertGreaterThan(lives, 2) }
            }
            XCTFail("it never came through")
        }
        try ends({ acts, other in _ = try acts.remove(other, mine: [], asked: []) }) { a, other, when in
            XCTAssertEqual(try a.look.is, .in, when)
            if try a.there.contains(other) { XCTAssertNil(try self.acts(a).remove(other, mine: [], asked: []), when) }
            XCTAssertFalse(try a.speaker.trusts(other), when)
            XCTAssertEqual(PersonNotes(a.place).read().knows.count, 1, when)
        }
        try ends({ acts, _ in _ = try acts.leave() }) { a, _, when in
            XCTAssertTrue(try a.look.is == .in || a.look.is == .left, when)
            if try a.look.is == .in { _ = try self.acts(a).leave() }
            XCTAssertEqual(try a.look.is, .left, when)
            XCTAssertEqual(try self.start(a), .speaks, when)
        }
    }

    // MARK: an entry signed here always has its note

    /// `speaker` alone writes the entry: so it stands there when the app ends right after it.
    func testAnEntryWithoutItsNoteGetsTheEmptyOneAtTheNextStart() throws {
        let (a, b, c) = (try TestPhone(), try TestPhone(), try TestPhone())
        try a.speaker.begin()
        try b.joins(a)
        try c.joins(a)
        XCTAssertTrue(done(try a.removes(try b.me)))
        let removal = try found(try a.entries.last).mark
        XCTAssertNil(PersonNotes(a.place).read().knows[removal])
        PersonActs.mend(try a.look, PersonNotes(a.place))
        XCTAssertEqual(PersonNotes(a.place).read().knows, [removal: []], "and none for letting one in")
        try a.speaker.leave()
        XCTAssertNil(try start(a))
        PersonActs.mend(try a.look, PersonNotes(a.place))
        XCTAssertEqual(PersonNotes(a.place).read().knows.count, 2)
        XCTAssertEqual(try start(a), .speaks)
    }

    func testANoteThatIsThereStaysAndNothingIsWritten() throws {
        let (a, b, c) = (try TestPhone(), try TestPhone(), try TestPhone())
        try a.speaker.begin()
        try b.joins(a)
        try c.joins(a)
        XCTAssertNil(try acts(a).remove(try c.me, mine: [], asked: []))
        let removal = try found(try a.entries.last).mark, knows = [try b.me]
        PersonNotes(a.place).change { $0.knows[removal] = knows }
        let (files, writes) = (a.place.files, a.place.writes)
        for _ in 0..<5 {
            try a.restart()
            PersonActs.mend(try a.look, PersonNotes(a.place))
        }
        XCTAssertEqual(a.place.files, files)
        XCTAssertEqual(a.place.writes, writes)
        try a.speaker.leave()
        PersonActs.mend(try a.look, PersonNotes(a.place))
        XCTAssertEqual(PersonNotes(a.place).read().knows[removal], knows, "also when the one beside it is missing")
        XCTAssertEqual(PersonNotes(a.place).read().knows.count, 2)
    }

    func testAnEntryOfAnotherDeviceGetsNoNoteHere() throws {
        let (a, b, c, d) = (try TestPhone(), try TestPhone(), try TestPhone(), try TestPhone())
        try a.speaker.begin()
        for one in [b, c, d] { try one.joins(a) }
        try a.meets(b)
        XCTAssertTrue(done(try a.removes(try c.me)))
        try d.speaker.leave()
        try d.tells(a)
        try a.meets(b)
        XCTAssertEqual(try b.there, [try a.me, try b.me], "it holds both entries")
        let writes = b.place.writes
        PersonActs.mend(try b.look, PersonNotes(b.place))
        XCTAssertTrue(PersonNotes(b.place).read().knows.isEmpty)
        XCTAssertEqual(b.place.writes, writes)
    }

    func testOneThatIsOutNotesNothingAnyMore() throws {
        let (a, b, c) = (try TestPhone(), try TestPhone(), try TestPhone())
        try a.speaker.begin()
        try b.joins(a)
        try c.joins(a)
        try a.meets(b)
        XCTAssertTrue(done(try b.removes(try c.me)))
        try a.meets(b)
        XCTAssertTrue(done(try a.removes(try b.me)))
        try a.meets(b)
        XCTAssertEqual(try b.look.is, .out)
        PersonActs.mend(try b.look, PersonNotes(b.place))
        XCTAssertTrue(PersonNotes(b.place).read().knows.isEmpty)
    }

    func testADiskThatCannotNoteItNowStopsNothing() throws {
        let (a, b) = (try TestPhone(), try TestPhone())
        try a.speaker.begin()
        try b.joins(a)
        XCTAssertTrue(done(try a.removes(try b.me)))
        a.place.full = true
        PersonActs.mend(try a.look, PersonNotes(a.place))
        XCTAssertEqual(try start(a), .speaks)
        XCTAssertTrue(PersonNotes(a.place).read().knows.isEmpty)
        a.place.full = false
        PersonActs.mend(try a.look, PersonNotes(a.place))
        XCTAssertEqual(PersonNotes(a.place).read().knows.count, 1, "the next start does it")
    }
}
