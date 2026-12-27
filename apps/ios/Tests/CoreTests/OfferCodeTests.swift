// Owns: the words and digits of a code this phone shows (CodeWords), the field for an older device's four digits key by key, and when the
// sheet of "Add to this phone" stands, changes and closes (OfferCode).
// Never: the sheet's look (the app's Views) or the request behind it (PairCompanyTests).
import XCTest
import Foundation
@testable import AutarkCore

final class OfferCodeTests: XCTestCase {
    private func key(_ now: String, _ at: Int, _ length: Int, _ text: String) -> String? { CodeWords.keyed(now, NSRange(location: at, length: length), text) }

    /// What the request says once the device `pcName` answered.
    private func wait(_ code: String, there: Bool = true) -> PairRun.Wait { PairRun.Wait(line: "the wait's line", code: code, there: there, pcName: there ? "Laptop" : "") }

    // MARK: words

    func testTheDigitsOnTheScreenAndForVoiceOver() {
        XCTAssertEqual(CodeWords.spaced("4536"), "4 5 3 6")
        XCTAssertEqual(CodeWords.spaced("45368127"), "4536 8127")
        XCTAssertEqual(CodeWords.spaced(nil), "")
        XCTAssertEqual(CodeWords.spoken("45368127"), "4 5 3 6 8 1 2 7")
        XCTAssertEqual(CodeWords.spaced("4x5\n3 6４٤"), "4 5 3 6", "only 0-9")
        XCTAssertEqual(CodeWords.spoken("4x5\n3 6４٤"), "4 5 3 6", "only 0-9")
    }

    func testTheSentences() {
        XCTAssertEqual(CodeWords.type("Studio PC"), "Type this code on Studio PC.")
        XCTAssertEqual(CodeWords.offer("Orchard", "Laptop"), "To add Orchard, type this code on Laptop.")
        XCTAssertEqual(CodeWords.offer("", "Laptop"), "To add this company, type this code on Laptop.")
        XCTAssertEqual(CodeWords.again("Orchard"), "Adding Orchard again. If one of your devices there asks, type this code.")
    }

    // MARK: the field

    func testOneDigitAfterTheOther() {
        XCTAssertEqual(key("", 0, 0, "4"), "4")
        XCTAssertEqual(key("453", 3, 0, "6"), "4536")
        XCTAssertEqual(key("4536", 1, 1, "0"), "4036", "one replaces one")
        XCTAssertEqual(key("4536", 3, 1, ""), "453")
        XCTAssertEqual(key("4536", 0, 4, ""), "", "all of it can go")
    }

    func testNothingElseComesIn() {
        XCTAssertNil(key("", 0, 0, "4536"), "a paste, a drop or a suggestion")
        XCTAssertNil(key("", 0, 0, "45"))
        XCTAssertNil(key("4", 0, 1, "4536"))
        XCTAssertNil(key("4536", 4, 0, "7"), "a fifth digit")
        for text in ["a", " ", "٤", "½", "\n"] { XCTAssertNil(key("4", 1, 0, text), text) }
        XCTAssertNil(key("45", 3, 0, "6"), "outside of the text")
        XCTAssertNil(key("45", 1, 2, ""))
    }

    // MARK: the sheet

    func testTheSheetStandsFromTheCodeToTheEndOfTheRequest() {
        var sheet = OfferCode()
        XCTAssertNil(sheet.card)
        sheet.starts("orchard", name: "Orchard", again: false)
        XCTAssertFalse(sheet.hears("orchard", PairRun.Wait(line: "Finding…", code: nil)))
        XCTAssertNil(sheet.card, "no device answered yet")
        XCTAssertFalse(sheet.hears("orchard", wait("4536")), "nothing is held back")
        XCTAssertEqual(sheet.card, OfferCode.Card(key: "orchard", line: "To add Orchard, type this code on Laptop.", code: "4536"))
        XCTAssertFalse(sheet.hears("orchard", wait("9999")))
        XCTAssertEqual(sheet.card?.code, "9999", "asked once more: the new code")
        sheet.ends("orchard")
        XCTAssertNil(sheet.card)
        XCTAssertFalse(sheet.hears("orchard", wait("4536")))
        sheet.due("orchard")
        XCTAssertNil(sheet.card, "nothing opens it after the end")
    }

    func testAnotherCompanysRequestChangesNothing() {
        var sheet = OfferCode()
        sheet.starts("orchard", name: "Orchard", again: false)
        XCTAssertFalse(sheet.hears("garden", wait("1111")))
        XCTAssertNil(sheet.card)
        _ = sheet.hears("orchard", wait("4536"))
        sheet.ends("garden")
        XCTAssertEqual(sheet.card?.code, "4536")
    }

    func testACompanyDeletedHereGetsAMomentToComeBackByItself() {
        var sheet = OfferCode()
        sheet.starts("orchard", name: "Orchard", again: true)
        XCTAssertTrue(sheet.hears("orchard", wait("4536")), "held back")
        XCTAssertNil(sheet.card)
        sheet.due("garden")
        XCTAssertNil(sheet.card)
        sheet.due("orchard")
        XCTAssertEqual(sheet.card, OfferCode.Card(key: "orchard", line: "Adding Orchard again. If one of your devices there asks, type this code.", code: "4536"))
        XCTAssertFalse(sheet.hears("orchard", wait("9999")))
        XCTAssertEqual(sheet.card?.code, "9999", "the sheet stands: no second moment")

        sheet.starts("orchard", name: "Orchard", again: true)
        XCTAssertNil(sheet.card)
        _ = sheet.hears("orchard", wait("4536"))
        sheet.ends("orchard")
        sheet.due("orchard")
        XCTAssertNil(sheet.card, "it came back in time")
    }

    func testAnOlderDeviceKeepsTheLineOfTheWait() {
        var sheet = OfferCode()
        sheet.starts("orchard", name: "Orchard", again: false)
        _ = sheet.hears("orchard", wait("4536", there: false))
        XCTAssertEqual(sheet.card?.line, "the wait's line")
    }
}
