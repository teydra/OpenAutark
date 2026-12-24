// Owns: that what stands beside the list stays readable however much comes, as the desktop's test/unit/person/notes-size.test.ts: names go
// before anything that decides who still has to hear of a removal. Never: what the notes say (PersonLineTests).
import Foundation
import XCTest
@testable import AutarkCore

final class PersonNotesSizeTests: XCTestCase {
    private static let most = 512 * 1024

    private func mark(_ kind: String, _ i: Int) -> String {
        let number = String(i), front = kind + String(repeating: "0", count: 5 - number.count) + number
        return front + String(repeating: "x", count: 43 - front.count)
    }
    /// A key that is only named here: nobody holds it.
    private func key(_ kind: UInt8, _ i: Int) -> PersonKey {
        PersonKey(Crypto.b64url([kind, UInt8(i / 256), UInt8(i % 256)] + Bytes(repeating: 1, count: 29)))!
    }
    /// `rows` removals, each known by `each` devices.
    private func knows(_ rows: Int, _ each: Int) -> [String: [PersonKey]] {
        let devices = (0..<each).map { key(1, $0) }
        return Dictionary(uniqueKeysWithValues: (0..<rows).map { (mark("r", $0), devices) })
    }

    func testMoreThanTheFileMayHoldCostsNamesFirstAndNeverWhatCounts() throws {
        let place = PhonePlace(), notes = PersonNotes(place), root = key(9, 9)
        func size() -> Int { place.files[PersonNotes.file]?.count ?? 0 }
        XCTAssertTrue(notes.change { kept in
            kept.number = root
            for i in 0..<300 {
                kept.agents[mark("a", i)] = String(repeating: "\u{1F600}", count: 60)
                kept.heard[key(2, i)] = Int64(i)
                kept.cards[key(3, i)] = PersonNotes.Card(name: "PC \(i)", kind: .pc, own: i < 20)
                kept.told[key(4, i)] = Int64(i)
            }
        })
        let many = knows(160, 60), more = knows(180, 60)
        XCTAssertTrue(notes.change { $0.knows = many })
        XCTAssertLessThanOrEqual(size(), Self.most)
        XCTAssertGreaterThan(size(), Self.most - 1_000, "no more goes than has to")
        let kept = notes.read()
        XCTAssertEqual(kept.number, root)
        XCTAssertEqual(kept.knows, many)
        XCTAssertEqual([kept.told.count, kept.heard.count, kept.cards.count], [300, 300, 300])
        XCTAssertTrue((1..<300).contains(kept.agents.count), "\(kept.agents.count) names")

        // With more still, when a device was heard goes next, and then names of devices: those that somebody else gave them first.
        XCTAssertTrue(notes.change { $0.knows = more })
        let less = notes.read()
        XCTAssertLessThanOrEqual(size(), Self.most)
        XCTAssertEqual(less.knows.count, 180)
        XCTAssertEqual([less.agents.count, less.heard.count, less.told.count], [0, 0, 300])
        XCTAssertEqual(less.number, root)
        XCTAssertTrue((20..<300).contains(less.cards.count), "\(less.cards.count) devices")
        XCTAssertEqual(less.cards.values.filter { $0.own }.count, 20, "how a device calls itself goes last")
    }

    func testWhenADeviceWasHeardGoesTheLongestAgoFirst() throws {
        let place = PhonePlace(), notes = PersonNotes(place), many = knows(184, 60)
        XCTAssertTrue(notes.change { kept in
            for i in 0..<300 { kept.heard[key(2, i)] = Int64(i) }
            kept.knows = many
        })
        let left = notes.read().heard.values.sorted()
        XCTAssertTrue((1..<300).contains(left.count), "\(left.count) of them")
        XCTAssertEqual(left, (300 - left.count..<300).map { Int64($0) })
    }

    func testWhereEvenThatDoesNotFitTheOldFileStaysAsItIs() throws {
        let place = PhonePlace(), notes = PersonNotes(place), root = key(9, 9), few = knows(3, 5), many = knows(300, 60)
        XCTAssertTrue(notes.change { kept in
            kept.number = root
            kept.knows = few
            kept.agents[mark("a", 1)] = "Scout"
        })
        let before = place.files
        XCTAssertFalse(notes.change { $0.knows = many })
        XCTAssertEqual(place.files, before)
        XCTAssertEqual(notes.read().number, root)
        XCTAssertEqual(notes.read().knows, few)
        XCTAssertTrue(notes.change { $0.told[key(4, 1)] = 1 }, "and what fits is written again")
    }
}
