// Owns: the tests of what the person presses in My ID on this phone (PersonService): the first device, a new My ID in the place of the present
// one, taking a device out, each after the other, and the one object the app speaks to (PersonRuntime), which is not there while My ID is off.
// Never: when it speaks by itself (PersonServiceTests), what may be removed (PersonListCaseTests), the words of the page.
import Foundation
import XCTest
@testable import AutarkCore

final class PersonPressTests: XCTestCase {
    private let minute: Int64 = 60_000
    private let hour: Int64 = 3_600_000
    private let server = TestServer(TestTime(TestPhone.begin))
    private var time: TestTime { server.time }

    func testTheFirstDeviceGetsItsNumber() throws {
        let a = ServicePhone(server)
        a.service.front(true)
        let pressed = a.presses()
        XCTAssertTrue(pressed.worked, "it does not wait for the server")
        XCTAssertEqual(a.word, "in")
        XCTAssertNil(a.service.get()["number"], "nobody said yes to it yet")
        time.run(minute)
        XCTAssertEqual(a.service.get()["number"] as? String, PersonNumber.digits(PersonNumber.long(try a.phone.root)))
        XCTAssertEqual(a.devices.map { $0["here"] as? Bool }, [true])
    }

    func testPressedTwiceThereIsOneMyId() throws {
        let a = ServicePhone(server)
        a.service.front(true)
        let first = a.presses(), root = try a.phone.root, second = a.presses()
        time.run(minute)
        XCTAssertTrue(first.worked)
        XCTAssertEqual(second.code, "conflict")
        XCTAssertEqual(try a.phone.root, root)
        XCTAssertEqual(a.phone.place.keys.count, 1)
    }

    func testANumberThatBelongsToSomebodyElseIsChangedForANewOne() throws {
        let a = try phones(server, 1)[0], root = try a.phone.root, me = try a.phone.me
        server.taken = [root.text]
        a.service.front(true)
        time.run(minute)
        XCTAssertNotEqual(try a.phone.root, root)
        XCTAssertNotEqual(try a.phone.me, me)
        XCTAssertEqual(a.word, "in")
        XCTAssertEqual(a.service.get()["number"] as? String, PersonNumber.digits(PersonNumber.long(try a.phone.root)))
        XCTAssertEqual(server.online, [fingerprint(try a.phone.me)], "the connection of the old key is over")
    }

    // MARK: a new one in its place

    func testANewMyIdBeginsOnceTheOthersHeardThatThisPhoneLeft() throws {
        let all = try phones(server, 2), (a, b) = (all[0], all[1]), old = try a.phone.root
        for one in all { one.service.front(true) }
        time.run(minute)
        XCTAssertEqual(a.presses().code, "conflict", "the page asks first")
        let begun = time.at, pressed = a.presses(instead: true)
        while !pressed.done, time.at - begun < 10_000 { time.run(100) }
        XCTAssertTrue(pressed.worked)
        XCTAssertLessThan(time.at - begun, 3_000, "they heard it, so nothing is waited for")
        XCTAssertNotEqual(try a.phone.root, old)
        XCTAssertEqual(a.devices.count, 1)
        time.run(minute)
        XCTAssertEqual(b.word, "in")
        XCTAssertEqual(b.devices.filter { $0["left"] != nil }.count, 1)
        XCTAssertNotNil(a.service.get()["number"])
    }

    func testOthersThatDoNotAnswerHoldANewBeginningForFiveSecondsOnly() throws {
        let all = try phones(server, 2), a = all[0], old = try a.phone.root
        for one in all { one.service.front(true) }
        time.run(minute)
        server.drops = true
        let pressed = a.presses(instead: true)
        time.run(4_800)
        XCTAssertFalse(pressed.done)
        XCTAssertEqual(try a.phone.root, old)
        time.run(400)
        XCTAssertTrue(pressed.worked)
        XCTAssertNotEqual(try a.phone.root, old)
    }

    /// The person looks at something else the moment they pressed it.
    func testANewBeginningIsFinishedBehindOtherApps() throws {
        let all = try phones(server, 2), a = all[0], old = try a.phone.root
        for one in all { one.service.front(true) }
        time.run(minute)
        let pressed = a.presses(instead: true)
        a.service.front(false)
        time.run(minute)
        XCTAssertTrue(pressed.worked)
        XCTAssertNotEqual(try a.phone.root, old)
        XCTAssertEqual(all[1].devices.filter { $0["left"] != nil }.count, 1)
        XCTAssertEqual(server.open, 1)
    }

    // MARK: a key that did not open

    /// It may open in a minute, and then this phone is what it was to all others.
    func testAPressWhileTheKeyIsShutChangesNothingAndSaysWhy() throws {
        let all = try phones(server, 2), (a, b) = (all[0], all[1]), (me, root) = (try a.phone.me, try a.phone.root)
        a.phone.place.shut = true
        for one in all { one.service.front(true) }
        let (files, keys, writes) = (a.phone.place.files, a.phone.place.keys, a.phone.place.writes)
        for _ in 0..<3 {
            let pressed = a.presses()
            guard pressed.done, case .failure(let error) = pressed.results[0] else { return XCTFail("nothing may begin") }
            XCTAssertEqual(error as? LinkRefusal, LinkRefusal("The key of this device can't be opened right now. Try again in a minute.", code: "unavailable"))
            time.run(10_000)
        }
        XCTAssertEqual(a.word, "sealed")
        XCTAssertEqual(a.phone.place.files, files)
        XCTAssertEqual(a.phone.place.keys, keys)
        XCTAssertEqual(a.phone.place.writes, writes)
        a.phone.place.shut = false
        time.run(minute)
        XCTAssertEqual(a.word, "in")
        XCTAssertEqual([try a.phone.me, try a.phone.root], [me, root])
        XCTAssertTrue(try b.online(a))
        XCTAssertEqual(b.devices.count, 2)
    }

    /// The person said to go on without it, and in that moment it opens: then this phone leaves first, as with any other key.
    func testAKeyThatOpensAtThePressSaysThatItLeavesBeforeItGoes() throws {
        let a = try phones(server, 2)[0], (me, root) = (try a.phone.me, try a.phone.root)
        a.phone.place.shut = true
        a.service.front(true)
        a.phone.place.shut = false
        let pressed = a.presses(instead: true)
        time.run(minute)
        XCTAssertTrue(pressed.worked)
        XCTAssertNotEqual(try a.phone.root, root)
        guard case .here(let snapshot) = try PersonRecord(a.phone.place).look() else { return XCTFail("there is a record") }
        XCTAssertNotNil(try found(snapshot.lists[root]).list.left(me))
    }

    func testAKeyThatNeverOpensAgainGivesWayToThePersonsWord() throws {
        let all = try phones(server, 2), (a, b) = (all[0], all[1]), (me, root) = (try a.phone.me, try a.phone.root)
        a.phone.place.stuck = [me.text]
        a.service.front(true)
        time.run(hour)
        XCTAssertEqual(a.word, "sealed")
        XCTAssertEqual(a.presses().code, "unavailable")
        let pressed = a.presses(instead: true)
        time.run(minute)
        XCTAssertTrue(pressed.worked)
        XCTAssertEqual(a.word, "in")
        XCTAssertNotEqual(try a.phone.me, me)
        XCTAssertNotEqual(try a.phone.root, root)
        XCTAssertNotNil(a.service.get()["number"])
        XCTAssertTrue(try b.phone.there.contains(me), "the others keep the old one, with Remove")
    }

    func testAKeyThatOpensAfterAllIsNotGivenUpForAPress() throws {
        let a = try phones(server, 1)[0], me = try a.phone.me
        a.phone.place.shut = true
        a.service.front(true)
        a.phone.place.shut = false
        let pressed = a.presses()
        time.run(minute)
        XCTAssertEqual(pressed.code, "conflict")
        XCTAssertEqual(try a.phone.me, me)
        XCTAssertEqual(a.word, "in")
    }

    func testARecordWithoutItsKeyBeginsAnewWhenThePersonSaysSo() throws {
        let a = try phones(server, 1)[0], root = try a.phone.root
        a.phone.place.keys = [:]
        a.service.front(true)
        time.run(5_000)
        XCTAssertEqual(a.word, "copied")
        let pressed = a.presses(instead: true)
        time.run(minute)
        XCTAssertTrue(pressed.worked)
        XCTAssertNotEqual(try a.phone.root, root)
        XCTAssertEqual(a.word, "in")
        XCTAssertNotNil(a.service.get()["number"])
    }

    /// The keychain said twice that the key is not there, and it is: until the person was asked, nothing of it is given up.
    func testAPressAloneKeepsAKeyThatSeemedToBeGone() throws {
        let all = try phones(server, 2), (a, b) = (all[0], all[1]), (me, root) = (try a.phone.me, try a.phone.root)
        let keys = a.phone.place.keys
        a.phone.place.keys = [:]
        for one in all { one.service.front(true) }
        time.run(5_000)
        XCTAssertEqual(a.word, "copied")
        let (files, writes) = (a.phone.place.files, a.phone.place.writes)
        XCTAssertEqual(a.presses().code, "conflict", "the page asks first")
        time.run(minute)
        XCTAssertEqual(a.word, "copied")
        XCTAssertEqual(a.phone.place.files, files)
        XCTAssertEqual(a.phone.place.writes, writes)
        a.phone.place.keys = keys
        a.service.wake()
        time.run(minute)
        XCTAssertEqual(a.word, "in")
        XCTAssertEqual([try a.phone.me, try a.phone.root], [me, root])
        XCTAssertTrue(try b.online(a))
    }

    /// The disk is full in that moment: nothing is half done, and what was before still holds.
    func testANewBeginningThatCannotBeWrittenLeavesEverythingAsItWas() throws {
        let a = ServicePhone(server)
        a.service.front(true)
        a.phone.place.full = true
        let failed = a.presses()
        time.run(minute)
        XCTAssertNotNil(failed.code)
        XCTAssertEqual(a.word, "ask")
        XCTAssertTrue(server.tries.isEmpty)
        a.phone.place.full = false
        XCTAssertTrue(a.presses().worked)
        XCTAssertEqual(a.word, "in")
    }

    // MARK: taking out

    func testWhatIsPressedMeanwhileWaitsForItsTurn() throws {
        let all = try phones(server, 3), (a, b, c) = (all[0], all[1], all[2])
        for one in all { one.service.front(true) }
        time.run(minute)
        server.drops = true
        let anew = a.presses(instead: true), removed = a.removes(try b.phone.me), again = a.presses()
        time.run(1_000)
        XCTAssertFalse(anew.done || removed.done || again.done)
        time.run(minute)
        XCTAssertTrue(anew.worked)
        XCTAssertEqual(removed.code, "not_found", "it is in no list of the new one")
        XCTAssertEqual(again.code, "conflict")
        server.drops = false
        time.run(10 * minute)
        XCTAssertEqual([b.word, c.word], ["in", "in"])
    }

    func testThePageHasToNameWhoFallsWithIt() throws {
        let a = try phones(server, 1)[0], b = ServicePhone(server), c = ServicePhone(server)
        XCTAssertEqual(try b.phone.joins(a.phone), "in")
        XCTAssertEqual(try c.phone.joins(b.phone), "in")
        try a.phone.meets(b.phone)
        let (second, third) = (try b.phone.me, try c.phone.me)
        XCTAssertEqual(try a.service.falls(second).map { $0["key"] as? String }, [third.text])
        guard case .success(let no?)? = a.removes(second).results.first else { return XCTFail("the person was not asked about it") }
        XCTAssertEqual(no, .changed)
        XCTAssertEqual(try a.phone.there.count, 3)
        guard case .success(nil)? = a.removes(second, asked: [third]).results.first else { return XCTFail("not removed") }
        XCTAssertEqual(try a.phone.there, [try a.phone.me])
    }

    // MARK: the one object of the app

    private func parts(_ place: PhonePlace, _ tells: DispatchQueue, _ changed: @escaping () -> Void = {}) -> PersonRuntime.Parts {
        var parts = PersonRuntime.Parts(files: place, vault: place, connector: Nowhere(), name: "Phone", companies: 1, changed: changed)
        parts.url = "ws://nowhere"
        parts.tells = tells
        parts.around = nil
        return parts
    }

    private struct Nowhere: WebSocketConnector {
        func connect(url: String, listener: WebSocketListener) throws -> WebSocketLink { throw AutarkError("Nobody answers.") }
    }

    func testWhileItIsOffNothingIsMade() {
        var asked = 0
        let place = PhonePlace()
        func make() -> PersonRuntime.Parts {
            asked += 1
            return parts(place, .main)
        }
        XCTAssertFalse(PersonSwitch.on)
        XCTAssertNil(PersonRuntime.opens(make))
        XCTAssertNil(PersonRuntime.opens(on: false, make))
        XCTAssertEqual([asked, place.writes, place.keys.count, place.files.count], [0, 0, 0, 0])
        XCTAssertNotNil(PersonRuntime.opens(on: true, make))
        XCTAssertEqual(asked, 1)
    }

    func testTheAppAsksAndIsAnsweredWithoutWaiting() throws {
        let place = PhonePlace(), tells = DispatchQueue(label: "test.tells"), told = expectation(description: "the page is told")
        told.assertForOverFulfill = false
        let runtime = try found(PersonRuntime.opens(on: true) { parts(place, tells) { told.fulfill() } })
        func asks(_ what: (@escaping PersonRuntime.Answer) -> Void) throws -> JSONObject {
            let answered = expectation(description: "answered")
            var result: Result<JSONObject, Error>?
            what { result = $0; answered.fulfill() }
            wait(for: [answered], timeout: 10)
            return try found(result).get()
        }
        runtime.front(true)
        XCTAssertEqual(try asks(runtime.get)["is"] as? String, "ask")
        XCTAssertEqual(try asks { runtime.first(instead: false, $0) }["is"] as? String, "in")
        wait(for: [told], timeout: 10)
        runtime.about(name: "Kitchen", companies: 3)
        let answer = try asks(runtime.get), rows = answer["devices"] as? [JSONObject] ?? []
        XCTAssertEqual(rows.map { $0["name"] as? String }, ["Kitchen"])
        XCTAssertEqual(answer["companies"] as? Int, 3)
        let mine = try found(rows.first?["key"] as? String)
        XCTAssertEqual((try asks { runtime.falls(key: mine, $0) }["falls"] as? [JSONObject])?.count, 0)
        XCTAssertThrowsError(try asks { runtime.falls(key: "no key", $0) }) { XCTAssertEqual(($0 as? LinkRefusal)?.code, "not_found") }
        XCTAssertThrowsError(try asks { runtime.remove(key: "no key", asked: [], mine: [], $0) }) { XCTAssertEqual(($0 as? LinkRefusal)?.code, "not_found") }
        runtime.stop()
        XCTAssertThrowsError(try asks { runtime.first(instead: true, $0) }) { XCTAssertEqual(($0 as? LinkRefusal)?.code, "unavailable") }
    }
}
