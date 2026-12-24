// Owns: the committed cases of a person's own devices, run with this app's code: the messages of one line, what another device may cost,
// whom a device keeps in touch with, and the marks and digests under them. The desktop and Android run the very same ones, so that three
// kinds of devices believe and answer alike. Never: a case of its own (PersonLineTests and the files beside it have those).
import Foundation
import XCTest
@testable import AutarkCore

final class PersonLineCaseTests: XCTestCase {
    func testTheKeysAreTheOnesOfTheFile() throws {
        let keys = try XCTUnwrap(LineCases.file["keys"] as? JSONObject)
        XCTAssertGreaterThanOrEqual(keys.count, 8)
        for (name, value) in keys {
            let one = person(name), it = try XCTUnwrap(value as? JSONObject)
            XCTAssertEqual(Crypto.hex(one.seed), it["seed"] as? String, name)
            XCTAssertEqual(one.text, it["pub"] as? String, name)
            XCTAssertEqual(PersonWhom.Pin(one.key).fp, it["fp"] as? String, name)
        }
    }

    func testEachEntryIsReadAndHasItsMark() {
        XCTAssertGreaterThanOrEqual(LineCases.entries.count, 18)
        XCTAssertEqual(LineCases.entries.map { $0?.mark ?? "not read" }, LineCases.ids)
    }

    func testTheDigestOfAList() throws {
        for one in LineCases.of("digests", atLeast: 3) {
            let list = try LineCases.list(one.numbers("list"))
            XCTAssertEqual(PersonEntry.digest(list), one.text("digest"))
            XCTAssertEqual(PersonEntry.digest(list.reversed()), one.text("digest"), "in another order")
        }
    }

    func testMessages() throws {
        for one in LineCases.of("messages", atLeast: 36) { try talks(one) }
    }

    /// The device `me` holds a list and has a line with `peer`; each step is one thing that happens there.
    private func talks(_ one: LineCase) throws {
        let me = person(one.text("me")), peer = person(one.text("peer")).key
        var now = LineCases.begin
        let place = PhonePlace()
        let held = listOf(try LineCases.list(one.numbers("holds")))
        place.keys[me.text] = Crypto.b64url(me.seed)
        try PersonRecord(place).change { snapshot in
            snapshot.now = PersonRecord.Row(key: me.key, root: held.open.root)
            snapshot.keep(held) { _ in PersonRecord.Seen(seen: now - TestPhone.day, before: false) }
        }
        let store = PersonStore(files: place, vault: place) { now }
        guard case .speaker(let speaker) = try store.speak(anew: false) else { return XCTFail("\(one.name): cannot speak") }
        let notes = PersonNotes(place), beside = LineCases.kept(one.object("beside"))
        notes.change { $0 = beside }
        XCTAssertEqual(notes.read(), beside, "\(one.name): what it has noted")

        let patience = PersonPatience { now }
        let purse = patience.purse(peer) { !((try? store.look())?.list?.standing.now.contains(peer) ?? false) }
        let card = try XCTUnwrap(PersonNotes.Card(one.object("card")))
        var changed = false
        /// A message with `waits` lies here until a step with `turn`: then all that lie here are heard, one after the other.
        var waits = false, lie = [() -> Void]()
        func opens() -> (wire: TestWire, line: PersonLine) {
            let wire = TestWire(peer)
            let deps = PersonLine.Deps(look: { try store.look() }, speaker: speaker, notes: notes, clock: { now }, card: { card }, changed: { changed = true }, noted: {})
            return (wire, PersonLine(wire, deps, purse) { if waits { lie.append($0) } else { $0() } })
        }
        var (wire, line) = opens()
        for (number, step) in one.rows("steps").enumerated() {
            let at = "\(one.name), step \(number + 1)"
            now = try XCTUnwrap(LineCases.moment(step["at"]))
            changed = false
            waits = step["waits"] as? Bool ?? false
            if step["line"] as? String == "new" { (wire, line) = opens() }
            let before = wire.sent.count
            if step["tell"] as? Bool == true { try line.tell() }
            if let gets = step["gets"] as? String { line.hears(try LineCases.message(gets)) }
            if step["turn"] as? Bool == true {
                XCTAssertGreaterThan(lie.count, 0, "\(at): something waits")
                while !lie.isEmpty { lie.removeFirst()() }
            }
            let says = try (step["says"] as? [String] ?? []).map { LineCases.same(try LineCases.message($0)) }
            XCTAssertEqual(wire.sent.dropFirst(before).map { LineCases.same($0) }, says, "\(at): what it says")
            XCTAssertEqual(!wire.closed, step["open"] as? Bool, "\(at): the line stays")
            XCTAssertEqual(changed, step["changed"] as? Bool, "\(at): the screen shows something else")
        }

        let then = one.object("then"), look = try store.look()
        XCTAssertEqual(look.is.rawValue, then["is"] as? String, "\(one.name): what it is")
        XCTAssertEqual(LineCases.numbers(look.list?.entries ?? []), (then["holds"] as? [Any] ?? []).compactMap(LineCases.whole), "\(one.name): what it holds")
        let noted = LineCases.written(notes.read())
        for field in ["cards", "agents", "heard", "told", "knows"] {
            XCTAssertEqual(LineCases.same(noted[field]), LineCases.same(then[field]), "\(one.name): \(field)")
        }
    }

    func testPatience() throws {
        for one in LineCases.of("patience", atLeast: 13) {
            var now = LineCases.begin
            let patience = PersonPatience { now }
            for (number, step) in one.rows("steps").enumerated() {
                let at = "\(one.name), step \(number + 1)"
                now = try XCTUnwrap(LineCases.moment(step["at"]))
                let key = person(step["of"] as? String ?? "").key, out = step["out"] as? Bool ?? false
                if let may = step["may"] as? Bool {
                    XCTAssertEqual(patience.may(key, out: out), may, "\(at): whether its signatures are looked at")
                    continue
                }
                if let spend = step["spend"] as? JSONObject {
                    var cost = PersonCost()
                    cost.messages = LineCases.whole(spend["messages"]) ?? 1
                    cost.useless = LineCases.whole(spend["useless"]) ?? 0
                    cost.how = (spend["how"] as? String).flatMap(PersonCost.How.init(rawValue:))
                    let stays = (0..<(LineCases.whole(step["times"]) ?? 1)).map { _ in patience.spend(key, out: out, cost) }
                    XCTAssertEqual(!stays.contains(false), step["open"] as? Bool, "\(at): the line stays")
                }
                XCTAssertEqual(Int64(patience.left(key, out: out).rounded()), LineCases.moment(step["wait"]), "\(at): the wait")
            }
        }
    }

    func testHowTwoDevicesAreDrawn() throws {
        for one in LineCases.of("draws", atLeast: 6) {
            let turn = try XCTUnwrap(LineCases.moment(one.it["turn"]))
            XCTAssertEqual(PersonWhom.drawn(one.text("one"), one.text("other"), turn), one.text("hash"))
        }
    }

    func testWhomADeviceKeepsInTouchWith() throws {
        for one in LineCases.of("whom", atLeast: 21) {
            let me = person(one.text("me")).key, entries = try one.numbers("list").map(LineCases.sketch)
            let list = listOf(entries)
            XCTAssertEqual(list.entries.count, entries.count, "\(one.name): the list as it is given")
            var seen = [String: Int64]()
            for (entry, day) in zip(entries, one.numbers("seen")) { seen[entry.mark] = Int64(day) }
            var snapshot = PersonRecord.Snapshot()
            snapshot.now = PersonRecord.Row(key: me, root: list.open.root)
            snapshot.keep(list) { PersonRecord.Seen(seen: seen[$0.mark] ?? 0, before: false) }
            var kept = PersonNotes.Kept()
            for name in one.names("told") { kept.told[person(name).key] = 1 }
            if one.it["knows"] != nil { kept.knows[try XCTUnwrap(list.left(me)).mark] = one.names("knows").map { person($0).key } }
            let whom = PersonWhom(PersonLook(.here(snapshot)), kept, now: try XCTUnwrap(LineCases.moment(one.it["at"])))
            XCTAssertEqual(whom.pins.map { nameList([$0.pub])[0] }, one.names("pins"), "\(one.name): whom")
            XCTAssertEqual(whom.next, LineCases.moment(one.it["next"]), "\(one.name): when it is asked again")
        }
    }
}
