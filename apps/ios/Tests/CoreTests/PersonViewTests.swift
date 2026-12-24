// What the page gets to see of My ID (PersonView), field for field as the desktop's shared/model/my-id.ts says it.
import Foundation
import XCTest
@testable import AutarkCore

final class PersonViewTests: XCTestCase {
    private let card = PersonNotes.Card(name: "S24", kind: .phone)
    private let names = ["B": "Office", "C": "Laptop", "D": "Old phone", "E": "Kitchen"]

    /// Phone A with this list; the names above are known beside it.
    private func phone(_ text: String, as name: String = "A") throws -> TestPhone {
        let phone = try TestPhone()
        try phone.stands(as: person(name), listOf(text))
        return phone
    }
    private func kept(_ change: (inout PersonNotes.Kept) -> Void = { _ in }) -> PersonNotes.Kept {
        var kept = PersonNotes.Kept()
        for (letter, name) in names { kept.cards[person(letter).key] = PersonNotes.Card(name: name, kind: letter == "D" ? .phone : .pc) }
        change(&kept)
        return kept
    }
    private func view(_ phone: TestPhone, _ kept: PersonNotes.Kept? = nil) throws -> PersonView {
        var view = PersonView(look: try phone.look, kept: kept ?? self.kept(), card: card)
        view.companies = 3
        view.opened = true
        return view
    }
    private func rows(_ answer: JSONObject, _ field: String) throws -> [JSONObject] { try found(answer[field] as? [JSONObject]) }
    private func device(_ view: PersonView, _ name: String) throws -> JSONObject? { try rows(view.myId, "devices").first { $0["key"] as? String == person(name).text } }

    func testBeforeTheAnswerItAsksAndSaysNothingElse() throws {
        let answer = try view(try TestPhone(), PersonNotes.Kept()).myId
        XCTAssertEqual(answer["is"] as? String, "ask")
        XCTAssertEqual(answer["companies"] as? Int, 3)
        XCTAssertEqual(Set(answer.keys), ["is", "companies", "devices", "news"])
        XCTAssertTrue(try rows(answer, "devices").isEmpty && rows(answer, "news").isEmpty)
    }

    func testUntilTheKeyWasOpenedOnceNobodySeesTheNumberOrTheOthers() throws {
        let a = try phone("R:A A+B")
        var view = try self.view(a, kept { $0.number = person("R").key })
        view.opened = false
        let answer = view.myId
        XCTAssertEqual(answer["is"] as? String, "in")
        XCTAssertEqual(answer["waits"] as? String, "soon")
        XCTAssertNil(answer["number"])
        XCTAssertTrue(try rows(answer, "news").isEmpty)
        let devices = try rows(answer, "devices")
        XCTAssertEqual(devices.count, 1)
        XCTAssertEqual(devices[0]["name"] as? String, "S24")
        XCTAssertEqual(devices[0]["here"] as? Bool, true)
        XCTAssertEqual(devices[0]["key"] as? String, person("A").text, "the page leaves out a row without a key")
        view.waits = .offline
        XCTAssertEqual(view.myId["waits"] as? String, "offline")
    }

    func testAKeyOrARecordThatCannotBeUsedShowsNoNumberAndNoDevice() throws {
        let known = kept { $0.number = person("R").key }
        func only(_ what: String, _ view: PersonView, line: UInt = #line) throws {
            let answer = view.myId
            XCTAssertEqual(answer["is"] as? String, what, line: line)
            XCTAssertEqual(Set(answer.keys), ["is", "companies", "devices", "news"], line: line)
            XCTAssertTrue(try rows(answer, "devices").isEmpty && rows(answer, "news").isEmpty, line: line)
        }
        for text in ["R:A A+B", "R:A A+B B-A", "R:A A+B A!"] {
            var view = try self.view(try phone(text), known)
            view.silent = .sealed
            try only("sealed", view)
            view.silent = .copied
            try only("copied", view)
        }
        let a = try phone("R:A A+B")
        a.place.files["my-id.json"] = Crypto.utf8("no record")
        try only("lost", try view(a, known))
        a.place.files["my-id.json"] = nil
        try only("lost", try view(a, known))
        a.place.files["my-id.json"] = Crypto.utf8("{\"v\":99}")
        try only("newer", try view(a, known))
    }

    func testTheNumberIsShownOnlyAfterTheServerSaidYesToThisVeryMyId() throws {
        let a = try phone("R:A")
        XCTAssertNil(try view(a).myId["number"])
        XCTAssertEqual(try view(a).myId["waits"] as? String, "soon")
        XCTAssertNil(try view(a, kept { $0.number = person("Q").key }).myId["number"], "that was the number of an earlier one")
        let answer = try view(a, kept { $0.number = person("R").key }).myId
        let number = try found(answer["number"] as? String)
        XCTAssertTrue(PersonNumber.isNumber(number))
        XCTAssertEqual(number, PersonNumber.digits(PersonNumber.long(person("R").key)))
        XCTAssertNil(answer["waits"])
        for text in ["R:A A+B A!", "R:A A+B B-A"] {
            let gone = try view(try phone(text), kept { $0.number = person("R").key }).myId
            XCTAssertNil(gone["number"], "it is not this phone's number any more")
            XCTAssertNil(gone["waits"])
        }
    }

    func testTheDevicesStandWithWhatIsKnownOfThem() throws {
        let a = try phone("R:A A+B A+C B+D C+F D! A-E")
        var view = try self.view(a, kept { $0.heard[person("B").key] = 77 })
        view.online = { $0 == person("B").key }
        let devices = try rows(view.myId, "devices")
        XCTAssertEqual(devices.compactMap { $0["key"] as? String }, ["A", "B", "C", "F", "D"].map { person($0).text }, "this one, those that are in from the first device on, those that left")
        XCTAssertEqual(devices.map { $0["here"] as? Bool }, [true, nil, nil, nil, nil])
        let b = try found(try device(view, "B"))
        XCTAssertEqual(b["name"] as? String, "Office")
        XCTAssertEqual(b["kind"] as? String, "pc")
        XCTAssertEqual(b["online"] as? Bool, true)
        XCTAssertEqual(b["lastSeen"] as? Int64, 77)
        let c = try found(try device(view, "C"))
        XCTAssertNil(c["online"])
        XCTAssertNil(c["lastSeen"])
        let f = try found(try device(view, "F"))
        XCTAssertNil(f["name"], "the page says what it is, the phone makes no name up")
        XCTAssertNil(f["kind"])
        let d = try found(try device(view, "D"))
        XCTAssertEqual(d["left"] as? Int64, TestPhone.begin)
        XCTAssertNil(b["left"])
    }

    func testOneThatLeftAndWasRemovedIsGoneForGood() throws {
        XCTAssertNotNil(try device(try view(try phone("R:A A+B B!")), "B"))
        XCTAssertNil(try device(try view(try phone("R:A A+B B! A-B")), "B"))
    }

    func testWhoHasNotHeardOfARemovalMadeHereIsMarked() throws {
        let a = try phone("R:A A+B A+C A+D A-D")
        let mark = try found(try a.entries.last).mark
        XCTAssertEqual(try device(try view(a), "B")?["behind"] as? Bool, true)
        let told = try view(a, kept { $0.knows[mark] = [person("B").key] })
        XCTAssertNil(try device(told, "B")?["behind"])
        XCTAssertEqual(try device(told, "C")?["behind"] as? Bool, true)
        let theirs = try view(try phone("R:A A+B A+C B+D B-D"))
        XCTAssertNil(try device(theirs, "C")?["behind"], "a removal made elsewhere is not this phone's to follow")
    }

    func testOneThatIsOutSeesByWhomAndNoDevice() throws {
        let answer = try view(try phone("R:A A+B B-A")).myId
        XCTAssertEqual(answer["is"] as? String, "out")
        XCTAssertEqual(answer["outBy"] as? String, "Office")
        XCTAssertTrue(try rows(answer, "devices").isEmpty)
        XCTAssertNil(try view(try phone("R:A A+B B-A"), PersonNotes.Kept()).myId["outBy"], "a name that was never heard is not made up")
        let left = try view(try phone("R:A A+B A!")).myId
        XCTAssertEqual(left["is"] as? String, "left")
        XCTAssertNil(left["outBy"])
    }

    func testTheNewsTellWhatHappenedByWhomAndNewestFirst() throws {
        let a = try TestPhone()
        try a.stands(as: person("A"), listOf("R:A A+B B+C"))
        a.day = 1
        try PersonRecord(a.place).change { snapshot in snapshot.keep(listOf("R:A A+B B+C B-CF")) { _ in PersonRecord.Seen(seen: a.now, before: false) } }
        a.day = 2
        try PersonRecord(a.place).change { snapshot in snapshot.keep(listOf("R:A A+B B+C B-CF A+D")) { _ in PersonRecord.Seen(seen: a.now, before: false) } }
        a.day = 3
        try PersonRecord(a.place).change { snapshot in snapshot.keep(listOf("R:A A+B B+C B-CF A+D D!")) { _ in PersonRecord.Seen(seen: a.now, before: false) } }
        let removal = try found(try a.entries.first { if case .remove = $0 { return true } else { return false } })
        let news = try rows(try view(a, kept { $0.agents[removal.mark] = "Helper" }).myId, "news")
        XCTAssertEqual(news.map { $0["what"] as? String }, ["left", "added", "removed", "removed", "added", "added"])
        // B-CF: the keys of one removal stand in their own order.
        let out: [String?] = person("C").key < person("F").key ? ["Laptop", ""] : ["", "Laptop"]
        let devices: [String?] = ["Old phone", "Old phone"] + out + ["Office", "Laptop"]
        let days: [Int64?] = [3, 2, 1, 1, 0, 0].map { (day: Int64) -> Int64? in TestPhone.begin + day * TestPhone.day }
        XCTAssertEqual(news.map { $0["device"] as? String }, devices)
        XCTAssertEqual(news.map { $0["by"] as? String }, [nil, "S24", "Office", "Office", "S24", "Office"])
        XCTAssertEqual(news.map { $0["agent"] as? String }, [nil, nil, "Helper", "Helper", nil, nil])
        XCTAssertEqual(news.map { $0["at"] as? Int64 }, days)
        XCTAssertEqual(Set(news.compactMap { $0["id"] as? String }).count, 6, "each its own")
        XCTAssertEqual(news[2]["id"] as? String, removal.mark)
        XCTAssertEqual(news[3]["id"] as? String, removal.mark + "1")
    }

    func testWhatWasThereBeforeAndItsOwnComingAreNoNews() throws {
        let (a, b) = (try TestPhone(), try TestPhone())
        try a.speaker.begin()
        XCTAssertTrue(try rows(try view(a).myId, "news").isEmpty)
        try b.joins(a)
        try a.meets(b)
        XCTAssertTrue(try rows(try view(b).myId, "news").isEmpty)
        XCTAssertEqual(try rows(try view(a).myId, "news").map { $0["what"] as? String }, ["added"])
    }

    func testTheNewsEndAtTwenty() throws {
        let a = try TestPhone()
        try a.stands(as: person("A"), listOf(said("R:A") + flood("A", 30)))
        let news = try rows(try view(a).myId, "news")
        XCTAssertEqual(news.count, 20)
        let first = try found(try a.entries.dropFirst().first)
        XCTAssertEqual(news[0]["id"] as? String, first.mark, "of one moment: in the list's order")
    }

    func testWhatElseGoesStandsWithWhoLetItIn() throws {
        let a = try phone("R:A A+B B+C C+D B+E E!")
        let falls = try view(a).falls(person("B").key)
        XCTAssertEqual(falls.compactMap { $0["key"] as? String }, [person("C").text, person("D").text], "E left by itself")
        XCTAssertEqual(falls.map { $0["name"] as? String }, ["Laptop", "Old phone"])
        XCTAssertEqual(falls.map { $0["by"] as? String }, ["Office", "Laptop"])
        XCTAssertEqual(falls.map { $0["seen"] as? Int64 }, [TestPhone.begin, TestPhone.begin])
        XCTAssertTrue(try view(a).falls(person("D").key).isEmpty)
        XCTAssertTrue(try view(a).falls(person("X").key).isEmpty)
        XCTAssertTrue(try view(try TestPhone()).falls(person("B").key).isEmpty)
        let (one, two) = (try TestPhone(), try TestPhone())
        try one.speaker.begin()
        try two.joins(one)
        try one.meets(two)
        let row = try view(two).falls(try one.me)
        XCTAssertTrue(row.isEmpty, "it never goes with what it removes itself")
    }

    /// The page keeps only what stands in my-id.ts; a field of another name would be lost without a word.
    func testNoRowHasAFieldThatThePageDoesNotKnow() throws {
        let a = try phone("R:A A+B B+C C+D B-E D!")
        var view = try self.view(a, kept { $0.heard[person("B").key] = 7 })
        view.online = { _ in true }
        let answer = view.myId
        XCTAssertTrue(Set(answer.keys).isSubset(of: ["is", "number", "waits", "devices", "companies", "outBy", "news"]))
        for row in try rows(answer, "devices") { XCTAssertTrue(Set(row.keys).isSubset(of: ["key", "name", "kind", "here", "online", "lastSeen", "left", "behind"]), "\(row.keys)") }
        for row in try rows(answer, "news") { XCTAssertTrue(Set(row.keys).isSubset(of: ["id", "at", "what", "device", "by", "agent"]), "\(row.keys)") }
        for row in view.falls(person("B").key) { XCTAssertTrue(Set(row.keys).isSubset(of: ["key", "name", "kind", "by", "seen"]), "\(row.keys)") }
        XCTAssertNotNil(try? Json.parse(Json.write(answer)), "and it can be written")
    }
}
