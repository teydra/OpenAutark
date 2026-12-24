// Owns: what this phone keeps of My ID when things go wrong: an app that is ended at any write, a full disk, a keychain that does not open,
// a deleted app, files that are gone, damaged or too new. A list that was lost never looks like a person who has none, and a key that does
// not open is not a lost one. As the desktop's test/unit/person/record.test.ts. Never: the real keychain (PersonPlace runs on Apple only).
import Foundation
import XCTest
@testable import AutarkCore

final class PersonRecordTests: XCTestCase {
    private let join = String(repeating: "j", count: 22)
    private let file = "my-id.json", marker = "my-id.made"

    private func refused<T>(_ why: PersonRecord.Unusable, _ what: String = "", _ step: () throws -> T, line: UInt = #line) {
        XCTAssertThrowsError(try step(), what, line: line) { XCTAssertEqual($0 as? PersonRecord.Unfit, PersonRecord.Unfit(why: why), what, line: line) }
    }
    private func says<T>(_ words: String, _ step: () throws -> T, line: UInt = #line) {
        XCTAssertThrowsError(try step(), line: line) { XCTAssertTrue($0.localizedDescription.contains(words), $0.localizedDescription, line: line) }
    }

    // MARK: the app is ended at any moment

    /// Sets the scene anew, ends the app at the first write of `step`, then at the second and so on until `step` comes through; each time the app
    /// starts again and `after` looks whether it goes on from there. Returns how many ends there were.
    private func endsAnywhere<Scene>(_ scene: () throws -> Scene, _ phone: (Scene) -> TestPhone, _ step: (Scene) throws -> Void, _ after: (Scene, String) throws -> Void) throws -> Int {
        for lives in 0..<200 {
            let stage = try scene()
            let one = phone(stage)
            one.place.lives = lives
            var through = true
            do { try step(stage) } catch { through = false }
            let ended = one.place.ended
            one.place.lives = nil
            try one.restart()
            XCTAssertFalse([.lost, .damaged, .newer].contains(try one.look.is), "ended after \(lives)")
            try after(stage, "ended after \(lives)")
            if !ended {
                XCTAssertTrue(through)
                return lives
            }
        }
        XCTFail("it never comes through")
        return 0
    }

    func testTheFirstStartGoesOnWhereverItWasEnded() throws {
        let ends = try endsAnywhere({ try TestPhone() }, { $0 }, { try $0.speaker.begin() }) { a, when in
            if try a.look.is == .none { try a.speaker.begin() }
            XCTAssertEqual(try a.look.is, .in, when)
            XCTAssertNotNil(try a.speaker.proof(), when)
            // An end before the first key was cleared away leaves it for the next new key, and no longer.
            _ = try a.speaker.newKey()
            XCTAssertEqual(a.place.keys.count, 2, when)
        }
        XCTAssertGreaterThan(ends, 6)
    }

    func testAJoinGoesOnWhereverItWasEnded() throws {
        let ends = try endsAnywhere({ () -> (TestPhone, TestPhone) in
            let (a, b) = (try TestPhone(), try TestPhone())
            try a.speaker.begin()
            return (a, b)
        }, { $0.1 }, { try $0.1.joins($0.0) }) { phones, when in
            let (a, b) = phones
            if try b.look.is != .in {
                if let key = try b.look.joining?.key, try a.there.contains(key) { // a let it in, and its answer was lost
                    XCTAssertEqual(try b.speaker.joined(try a.lists(for: key)), .in, when)
                } else {
                    XCTAssertEqual(try b.joins(a), "in", when)
                }
            }
            XCTAssertEqual(try a.there, [try a.me, try b.me], "\(when): and no key that nobody has")
            XCTAssertTrue(try b.speaker.trusts(try a.me), when)
        }
        XCTAssertGreaterThan(ends, 12)
    }

    func testAChangeOfMyIDGoesOnWhereverItWasEnded() throws {
        let ends = try endsAnywhere({ () -> [TestPhone] in
            let all = [try TestPhone(), try TestPhone(), try TestPhone()]
            try all[0].speaker.begin()
            try all[2].speaker.begin()
            try all[1].joins(all[0])
            return all
        }, { $0[1] }, { all in
            _ = try all[1].speaker.newKey()
            try all[1].speaker.leave()
            let list = try all[1].asks(all[2]).get()
            _ = try all[1].speaker.joined(list)
        }) { all, when in
            let (a, b, c) = (all[0], all[1], all[2])
            let now = try b.look, old = try a.root, new = try c.root
            XCTAssertTrue(now.is == .left || (now.is == .in && (now.root == old || now.root == new)), when)
            if now.is == .in, now.root == old {
                XCTAssertTrue(try b.speaker.trusts(try a.me), "\(when): still in the old one, whole")
                try b.speaker.leave()
            }
            if try b.look.is == .left {
                try b.meets(a)
                XCTAssertEqual(try a.there, [try a.me], "\(when): the old ones still hear that it left")
                if let key = try b.look.joining?.key, try c.there.contains(key) {
                    XCTAssertEqual(try b.speaker.joined(try c.lists(for: key)), .in, when)
                } else {
                    XCTAssertEqual(try b.joins(c), "in", when)
                }
            }
            XCTAssertTrue(try c.speaker.trusts(try b.me), when)
            XCTAssertEqual(try c.there.count, 2, when)
        }
        XCTAssertGreaterThan(ends, 15)
    }

    func testARemovalIsOnTheDiskBeforeAnybodyHearsOfIt() throws {
        var said = 0
        _ = try endsAnywhere({ () -> (TestPhone, TestPhone) in
            let (a, b) = (try TestPhone(), try TestPhone())
            try a.speaker.begin()
            try b.joins(a)
            return (a, b)
        }, { $0.0 }, { phones in
            let me = try phones.1.me
            if case .entry = try phones.0.removes(me) { said += 1 }
        }) { phones, when in
            let (a, b) = phones
            if try a.speaker.trusts(try b.me) { XCTAssertTrue(done(try a.removes(try b.me)), when) }
            try a.meets(b)
            XCTAssertEqual(try b.look.is, .out, when)
            XCTAssertEqual(try a.there, [try a.me], when)
        }
        XCTAssertGreaterThan(said, 0)
    }

    func testWhatADeviceHearsStandsWholeOrNotAtAll() throws {
        let ends = try endsAnywhere({ () -> [TestPhone] in
            let all = [try TestPhone(), try TestPhone(), try TestPhone()]
            try all[0].speaker.begin()
            try all[1].joins(all[0])
            try all[2].joins(all[0])
            XCTAssertTrue(done(try all[0].removes(try all[2].me)))
            return all
        }, { $0[1] }, { try $0[0].tells($0[1]) }) { all, when in
            XCTAssertEqual(try all[1].look.is, .in, when)
            try all[0].tells(all[1])
            XCTAssertEqual(try all[1].there, [try all[0].me, try all[1].me], when)
        }
        XCTAssertGreaterThan(ends, 2)
    }

    func testWhatCouldNotBeWrittenIsNotSaid() throws {
        let (a, b, c, newer) = (try TestPhone(), try TestPhone(), try TestPhone(), try TestPhone())
        try a.speaker.begin()
        try b.joins(a)
        try c.joins(a)
        let key = try newer.speaker.newKey()
        let word = try newer.speaker.joinBy(root: try a.root, by: try a.me, join: join).get()
        XCTAssertTrue(done(try c.removes(try b.me)))
        let before = a.place.files
        a.place.full = true
        says("disk full") { try a.speaker.letIn(key, join: join, sig: word) }
        says("disk full") { try a.removes(try b.me) }
        says("disk full") { try a.speaker.leave() }
        says("disk full") { try a.speaker.newKey() }
        says("disk full") { try a.speaker.take(from: try c.me, overTheLine(try c.entries.map(\.json))) }
        XCTAssertEqual(a.place.files, before)
        says("no key to sign with") { try a.speaker.sign([1], as: .next) }
        a.place.full = false
        try a.meets(c)
        XCTAssertFalse(try a.speaker.trusts(try b.me))
    }

    func testAMyIDThatCouldNotBeWrittenHasNotBegun() throws {
        let a = try TestPhone()
        let next = try a.speaker.newKey()
        a.place.full = true
        says("disk full") { try a.speaker.begin() }
        XCTAssertEqual(try a.look.is, .none)
        XCTAssertEqual(try a.look.joining?.key, next)
        says("can speak for") { try a.speaker.leave() }
    }

    // MARK: the keychain

    /// On a phone that may not use its keychain right now it is shut: no file takes the key instead, and nothing is taken for lost.
    func testAFileStandsInForTheKeychainInTheSimulatorOnly() {
        XCTAssertEqual(PersonVaultAnswer.Said.allCases.map { PersonVaultAnswer($0, simulator: false) }, [.done, .notThere, .shut, .shut])
        XCTAssertEqual(PersonVaultAnswer.Said.allCases.map { PersonVaultAnswer($0, simulator: true) }, [.done, .notThere, .standIn, .shut])
    }

    func testAKeychainThatOpensAMinuteLaterLosesNothing() throws {
        let (a, b) = (try TestPhone(), try TestPhone())
        try a.speaker.begin()
        try b.joins(a)
        let (me, files, keys, writes) = (try b.me, b.place.files, b.place.keys, b.place.writes)
        b.place.shut = true
        for _ in 0..<3 {
            guard case .sealed = try b.store.speak() else { return XCTFail("it is only shut") }
            XCTAssertEqual(try b.look.is, .in, "and the list can still be seen")
        }
        XCTAssertEqual(b.place.writes, writes, "nothing is written meanwhile, and no key is made")
        b.place.shut = false
        try b.restart()
        XCTAssertEqual(try b.me, me)
        XCTAssertEqual(b.place.files, files)
        XCTAssertEqual(b.place.keys, keys)
        XCTAssertTrue(try b.speaker.trusts(try a.me))
        XCTAssertTrue(try a.speaker.trusts(me))
    }

    func testAJoinOnItsWayIsNotGivenUpForAShutKeychain() throws {
        let (a, b) = (try TestPhone(), try TestPhone())
        try a.speaker.begin()
        _ = try b.speaker.newKey()
        b.place.shut = true
        guard case .speaker = try b.store.speak() else { return XCTFail("a key that nobody was shown is no reason to wait") }
        b.place.shut = false
        let list = try b.isLetIn(by: a).get()
        b.place.shut = true
        guard case .sealed = try b.store.speak() else { return XCTFail("a lists it already, and it is all this one has") }
        b.place.shut = false
        try b.restart()
        XCTAssertEqual(try b.speaker.joined(list), .in)
        XCTAssertEqual(try a.there.count, 2)
    }

    func testNoKeyIsMadeThatCouldNotBeOpenedAgain() throws {
        let a = try TestPhone()
        a.place.shut = true
        says("cannot keep a key safely") { try a.speaker.begin() }
        says("cannot keep a key safely") { try a.speaker.newKey() }
        XCTAssertTrue(a.place.files.isEmpty)
        a.place.shut = false
        XCTAssertEqual(try a.look.is, .none)
        try a.speaker.begin()
        XCTAssertEqual(try a.look.is, .in)
    }

    func testARecordWithoutItsKeyIsNotSpokenForAndOnlyThePersonsWordReplacesIt() throws {
        let other = try TestPhone()
        try other.speaker.begin()
        let foreign = try found(other.place.keys.values.first)
        for (what, value) in [("gone", nil), ("something else", "x"), ("another one", foreign)] as [(String, String?)] {
            let (a, b) = (try TestPhone(), try TestPhone())
            try a.speaker.begin()
            try b.joins(a)
            let (me, files) = (try b.me, b.place.files)
            b.place.keys[me.text] = value
            guard case .copied = try b.store.speak() else { return XCTFail(what) }
            XCTAssertEqual(b.place.files, files, what)
            try b.restart(anew: true)
            says("no key to sign with") { try b.speaker.sign([1]) }
            says("can speak for") { try b.speaker.leave() }
            says("can speak for") { try b.speaker.give(to: try a.me) }
            says("can speak for") { try b.speaker.trusts(try a.me) }
            XCTAssertEqual(b.place.files, files, "\(what): asking alone changes nothing")
            XCTAssertEqual(try b.joins(a), "in", "\(what): it comes in as a device of its own")
            XCTAssertNotEqual(try b.me, me, what)
            try b.restart()
            XCTAssertTrue(try a.speaker.trusts(try b.me), what)
        }
    }

    func testAKeychainThatOpensInTheMiddleOfAJoinLeavesTheOldMyIDFirst() throws {
        let (a, b) = (try TestPhone(), try TestPhone())
        try a.speaker.begin()
        try b.speaker.begin()
        a.place.shut = true
        try a.restart(anew: true)
        a.place.shut = false
        let list = try a.isLetIn(by: b).get()
        let key = try a.look.joining?.key
        try a.restart()
        says("leave it first") { try a.speaker.joined(list) }
        try a.speaker.leave()
        XCTAssertEqual(try a.speaker.joined(list), .in)
        XCTAssertEqual(try a.me, key)
    }

    func testADeletedAppBeginsAnewAndItsOldKeyGoes() throws {
        let a = try TestPhone()
        try a.speaker.begin()
        let old = try a.me
        a.place.files = [:] // the keychain stays when an app is deleted
        try a.restart()
        XCTAssertEqual(try a.look.is, .none)
        XCTAssertNil(try a.look.joining)
        XCTAssertEqual(Array(a.place.keys.keys), [old.text], "looking and starting drop nothing")
        says("no key to sign with") { try a.speaker.sign([1]) }
        try a.speaker.begin()
        XCTAssertNotEqual(try a.me, old)
        XCTAssertEqual(Array(a.place.keys.keys), [try a.me.text])
    }

    func testAReplacedKeyGoes() throws {
        let (a, b) = (try TestPhone(), try TestPhone())
        try a.speaker.begin()
        try b.joins(a)
        XCTAssertTrue(done(try a.removes(try b.me)))
        try a.meets(b)
        XCTAssertEqual(try b.joins(a), "in")
        XCTAssertEqual(Array(b.place.keys.keys), [try b.me.text])
        let unused = try b.speaker.newKey(), next = try b.speaker.newKey()
        XCTAssertEqual(Set(b.place.keys.keys), [try b.me.text, next.text])
        XCTAssertNotEqual(unused, next)
    }

    // MARK: the disk

    func testADiskThatCannotBeReadYetSaysNothingAboutTheRecord() throws {
        let a = try TestPhone()
        try a.speaker.begin()
        let (me, files, keys) = (try a.me, a.place.files, a.place.keys)
        a.place.blind = true
        says("not open yet") { try a.look }
        says("not open yet") { try a.store.speak() }
        says("not open yet") { try a.store.speak(anew: true) }
        says("not open yet") { try a.speaker.begin() }
        says("not open yet") { try a.speaker.startOver() }
        a.place.blind = false
        try a.restart()
        XCTAssertEqual(try a.me, me)
        XCTAssertEqual(a.place.files, files)
        XCTAssertEqual(a.place.keys, keys)
    }

    /// Changes the first list's rows or the keys, as the file has them.
    private func edit(_ phone: TestPhone, _ change: (inout JSONObject) throws -> Void) throws {
        var all = try Json.object(Crypto.string(try found(phone.place.files[file])))
        try change(&all)
        phone.place.files[file] = Crypto.utf8(Json.write(all))
    }
    private func rows(_ all: inout JSONObject, _ change: (inout [JSONObject]) throws -> Void) throws {
        var lists = try found(all["lists"] as? [Any]).compactMap { $0 as? JSONObject }
        var rows = try found(lists[0]["entries"] as? [Any]).compactMap { $0 as? JSONObject }
        try change(&rows)
        lists[0]["entries"] = rows
        all["lists"] = lists
    }
    private func entry(_ all: inout JSONObject, _ at: Int, _ change: (inout JSONObject) -> Void) throws {
        try rows(&all) { rows in
            var one = try found(rows[at]["entry"] as? JSONObject)
            change(&one)
            rows[at]["entry"] = one
        }
    }
    private func key(_ all: inout JSONObject, _ change: (inout JSONObject) -> Void) throws {
        var keys = try found(all["keys"] as? JSONObject)
        change(&keys)
        all["keys"] = keys
    }

    private var harm: [(what: String, why: PersonRecord.Unusable, how: (TestPhone) throws -> Void)] {
        let file = self.file
        var all: [(what: String, why: PersonRecord.Unusable, how: (TestPhone) throws -> Void)] = []
        func on(_ what: String, _ why: PersonRecord.Unusable, _ how: @escaping (TestPhone) throws -> Void) { all.append((what, why, how)) }
        on("the file is gone", .lost, { $0.place.files[file] = nil })
        on("the file is empty", .lost, { $0.place.files[file] = [] })
        on("the file is cut short", .damaged, { phone in phone.place.files[file] = phone.place.files[file].map { Bytes($0.prefix($0.count / 2)) } })
        on("the file is something else", .damaged, { $0.place.files[file] = Crypto.utf8("no record ") })
        on("a part of it is overwritten", .damaged, { phone in for at in 200..<260 { phone.place.files[file]?[at] = 0xff } })
        on("it has no version", .damaged, { phone in try self.edit(phone) { $0["v"] = nil } })
        on("its keys are gone", .damaged, { phone in try self.edit(phone) { $0["keys"] = JSONObject() } })
        on("it has a key for something else", .damaged, { phone in try self.edit(phone) { all in try self.key(&all) { $0["old"] = $0["now"] } } })
        on("its lists are gone", .damaged, { phone in try self.edit(phone) { $0["lists"] = [Any]() } })
        on("its entries are gone", .damaged, { phone in try self.edit(phone) { all in try self.rows(&all) { $0 = [] } } })
        on("the entry that let it in is gone", .damaged, { phone in try self.edit(phone) { all in try self.rows(&all) { $0.removeLast() } } })
        on("the first entry is gone", .damaged, { phone in try self.edit(phone) { all in try self.rows(&all) { $0.removeFirst() } } })
        on("an entry stands there twice", .damaged, { phone in try self.edit(phone) { all in try self.rows(&all) { $0.append($0[1]) } } })
        on("an entry has no day", .damaged, { phone in try self.edit(phone) { all in try self.rows(&all) { $0[1]["seen"] = nil } } })
        on("an entry says something else", .damaged, { phone in try self.edit(phone) { all in try self.entry(&all, 1) { $0["join"] = String(repeating: "A", count: 22) } } })
        on("a signature is another one", .damaged, { phone in try self.edit(phone) { all in try self.entry(&all, 0) { $0["sig"] = $0["yes"] } } })
        on("half a join stands beside it", .damaged, { phone in try self.edit(phone) { all in try self.key(&all) { $0["next"] = $0["now"] } } })
        on("the key is another one", .damaged, { phone in
                let other = person("X").text
                try self.edit(phone) { all in try self.key(&all) { keys in var now = keys["now"] as? JSONObject ?? [:]; now["key"] = other; keys["now"] = now } }
            })
        on("the key belongs to no list", .damaged, { phone in
                try self.edit(phone) { all in try self.key(&all) { keys in var now = keys["now"] as? JSONObject ?? [:]; now["root"] = nil; keys["now"] = now } }
            })
        on("the list is filed under another one", .damaged, { phone in
                let other = person("X").text
                try self.edit(phone) { all in
                    var lists = (all["lists"] as? [Any] ?? []).compactMap { $0 as? JSONObject }
                    lists[0]["root"] = other
                    all["lists"] = lists
                }
            })
        return all
    }

    func testNeverAFreshStartByItself() throws {
        for (what, why, how) in harm {
            let (a, b) = (try TestPhone(), try TestPhone())
            try a.speaker.begin()
            try b.joins(a)
            try how(b)
            let (files, keys) = (b.place.files, b.place.keys)
            XCTAssertEqual(try b.look.is, why == .lost ? .lost : .damaged, what)
            try b.restart()
            let peer = try a.me
            refused(why, what) { try b.speaker.begin() }
            refused(why, what) { try b.speaker.newKey() }
            refused(why, what) { try b.speaker.leave() }
            refused(why, what) { try b.speaker.give(to: peer) }
            refused(why, what) { try b.speaker.trusts(peer) }
            refused(why, what) { try b.speaker.proof() }
            refused(why, what) { try b.speaker.take(from: peer, [Any]()) }
            XCTAssertEqual(b.place.files, files, "\(what): nothing was touched")
            XCTAssertEqual(b.place.keys, keys, "\(what): nothing was touched")
            // Only on the person's word does it start over, and the old file stays.
            try b.speaker.startOver()
            XCTAssertEqual(try b.look.is, .none, what)
            if why == .damaged { XCTAssertEqual(b.place.files["\(file).\(TestPhone.begin)"], files[file], what) }
            XCTAssertEqual(try b.joins(a), "in", what)
            XCTAssertEqual(b.place.keys.count, 1, "\(what): the old key goes with the first new one")
            says("is fine") { try b.speaker.startOver() }
        }
    }

    func testARecordOfANewerVersionIsLeftAloneWhateverIsPressed() throws {
        let a = try TestPhone()
        try a.speaker.begin()
        try edit(a) { $0["v"] = 2; $0["lists"] = "in a way nobody here knows" }
        let (files, keys) = (a.place.files, a.place.keys)
        try a.restart()
        XCTAssertEqual(try a.look.is, .newer)
        refused(.newer) { try a.speaker.begin() }
        refused(.newer) { try a.speaker.newKey() }
        refused(.newer) { try a.speaker.leave() }
        XCTAssertThrowsError(try a.speaker.startOver())
        XCTAssertEqual(a.place.files, files)
        XCTAssertEqual(a.place.keys, keys)
    }

    func testAStopWhileARecordIsPutAsideAsksAgain() throws {
        let ends = try endsAnywhereLost { try $0.speaker.startOver() }
        XCTAssertGreaterThan(ends, 2)
        let a = try TestPhone()
        try a.speaker.begin()
        a.place.files[marker] = nil
        _ = try a.speaker.newKey()
        XCTAssertNotNil(a.place.files[marker], "a marker that went missing comes back")
    }

    /// Ends the app at each write of `step` on a phone whose record is damaged: it is never `none` unless `step` came through.
    private func endsAnywhereLost(_ step: (TestPhone) throws -> Void) throws -> Int {
        for lives in 0..<20 {
            let a = try TestPhone()
            try a.speaker.begin()
            a.place.files[file] = Crypto.utf8("no record")
            try a.restart()
            a.place.lives = lives
            try? step(a)
            let ended = a.place.ended
            a.place.lives = nil
            try a.restart()
            if !ended { XCTAssertEqual(try a.look.is, .none); return lives }
            if a.place.files[marker] != nil {
                XCTAssertTrue([.lost, .damaged].contains(try a.look.is), "ended after \(lives)")
                try a.speaker.startOver()
            }
            XCTAssertEqual(try a.look.is, .none, "ended after \(lives)")
            XCTAssertEqual(a.place.files["\(file).\(TestPhone.begin)"], Crypto.utf8("no record"))
        }
        XCTFail("it never comes through")
        return 0
    }

    func testARecordExchangedUnderTheRunningAppIsNotSpokenFor() throws {
        let (a, b, c, d) = (try TestPhone(), try TestPhone(), try TestPhone(), try TestPhone())
        try a.speaker.begin()
        try b.speaker.begin()
        a.place.files = b.place.files
        says("can speak for") { try a.speaker.leave() }
        says("can speak for") { try a.speaker.proof() }
        _ = try c.speaker.newKey()
        _ = try d.speaker.newKey()
        c.place.files = d.place.files
        says("no key to join with") { try c.speaker.joinBy(root: try b.root, by: try b.me, join: join) }
    }

    // MARK: long lists

    func testAListOneBelowEachLimitIsKeptAndReadAgain() throws {
        let a = try TestPhone(), R = person("R")
        let all = (0..<200).map { person("d\($0)") }
        let adds = (1..<200).map { lets(R, all[($0 - 1) / 2], all[$0]) }
        let removals = all[151...].map { removes(R, all[0], [$0.key]) }
        var entries: [PersonEntry] = [opens(R, all[0])]
        entries.append(contentsOf: adds)
        entries.append(contentsOf: removals)
        try a.stands(as: all[0], listOf(entries))
        XCTAssertEqual(try a.look.is, .in)
        XCTAssertEqual(try a.entries.count, 249)
        XCTAssertEqual(try a.there.count, 151)
    }

    func testAMyIDThatReachedItsLimitTrustsNobodyAndANewOneCanBegin() throws {
        let a = try TestPhone(), R = person("R"), first = person("d0")
        let rest = (1..<52).map { person("d\($0)") }
        let last = rest[49], stays = rest[50]
        var entries: [PersonEntry] = [opens(R, first)]
        for one in rest { entries.append(lets(R, first, one)) }
        for one in rest.prefix(49) { entries.append(removes(R, first, [one.key])) }
        try a.stands(as: first, listOf(entries))
        XCTAssertEqual(try a.look.is, .in)
        XCTAssertTrue(try a.speaker.trusts(stays.key))
        XCTAssertEqual(try a.speaker.proof()?.root, R.key)
        XCTAssertEqual(try a.removes(last.key), .full, "its own 50th is not signed")
        XCTAssertEqual(try a.look.is, .in)
        _ = try a.speaker.take(from: stays.key, overTheLine(rest.prefix(PersonList.maxRemovals).map { removes(R, stays, [$0.key]).json }))
        XCTAssertEqual(try a.look.is, .finished)
        XCTAssertFalse(try a.speaker.trusts(stays.key))
        XCTAssertNil(try a.speaker.proof())
        XCTAssertNil(try a.speaker.give(to: stays.key))
        says("in no My ID") { try a.speaker.leave() }
        try a.speaker.begin()
        XCTAssertEqual(try a.look.is, .in)
        XCTAssertNotEqual(try a.root, R.key)
    }

    // MARK: real files

    private func folder(_ body: (String) throws -> Void) throws {
        let path = NSTemporaryDirectory() + "my-id-" + UUID().uuidString
        defer { try? FileManager.default.removeItem(atPath: path) }
        try body(path)
    }

    func testAFolderKeepsWholeFilesAndTellsNoFileFromOneItCannotRead() throws {
        try folder { path in
            let place = PersonFolder(path)
            XCTAssertNil(try place.read("a"), "not even the folder is there")
            XCTAssertFalse(FileManager.default.fileExists(atPath: path), "and asking makes none")
            let long = Bytes((0..<200_000).map { UInt8($0 % 251) })
            try place.write("a", long)
            XCTAssertEqual(try place.read("a"), long)
            try place.write("a", [1, 2])
            XCTAssertEqual(try place.read("a"), [1, 2])
            try place.write("empty", [])
            XCTAssertEqual(try place.read("empty"), [])
            XCTAssertEqual(try FileManager.default.contentsOfDirectory(atPath: path).sorted(), ["a", "empty"])
            // The app was ended while it wrote.
            XCTAssertTrue(FileManager.default.createFile(atPath: path + "/a.new", contents: Data([9])))
            XCTAssertEqual(try place.read("a"), [1, 2])
            try place.write("a", [3])
            XCTAssertEqual(try place.read("a"), [3])
            try place.move("a", to: "b")
            XCTAssertNil(try place.read("a"))
            XCTAssertEqual(try place.read("b"), [3])
            try place.remove("b")
            try place.remove("b")
            XCTAssertNil(try place.read("b"))
            // Something is there and it is no file: that is not "there is none".
            try FileManager.default.createDirectory(atPath: path + "/c", withIntermediateDirectories: false)
            XCTAssertThrowsError(try place.read("c"))
            XCTAssertThrowsError(try place.write("c", [1]))
            XCTAssertThrowsError(try place.move("none", to: "d"))
        }
    }

    func testAMyIDOnRealFilesIsThereAfterEachStart() throws {
        try folder { path in
            let vault = PhonePlace()
            func speaks() throws -> PersonSpeaker {
                guard case .speaker(let one) = try PersonStore(files: PersonFolder(path), vault: vault).speak() else { throw AutarkError("cannot speak") }
                return one
            }
            _ = try speaks()
            XCTAssertFalse(FileManager.default.fileExists(atPath: path), "a start alone makes nothing")
            try speaks().begin()
            let root = try speaks().proof()?.root
            XCTAssertNotNil(root)
            try speaks().leave()
            XCTAssertNil(try speaks().proof())
            XCTAssertEqual(try FileManager.default.contentsOfDirectory(atPath: path).sorted(), [file, marker])
        }
    }
}
