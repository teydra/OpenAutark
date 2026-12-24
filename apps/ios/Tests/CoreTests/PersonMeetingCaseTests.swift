// Owns: the committed cases of `meeting` and `find` (person-line-v1.json) on this core: what a phone says to the meeting server and when, and
// which devices it believes the server under a number. The socket is not part of it: that a connection comes again after it broke is written
// down by MeetingBench and shown on a real one elsewhere. Never: a case changed or left out.
import Foundation
import XCTest
@testable import AutarkCore

final class PersonMeetingCaseTests: XCTestCase {
    func testWhatADeviceSaysToTheMeetingServer() throws {
        for one in LineCases.of("meeting", atLeast: 27) {
            let me = person(one.text("me")), entries = try LineCases.list(one.numbers("list")), phone = try TestPhone()
            try phone.stands(as: me, listOf(entries))
            let bench = try MeetingBench(phone, box: Crypto.fromHex(one.text("box")), at: LineCases.begin)
            bench.pins = one.names("peers").map { PersonWhom.Pin(person($0).key) }
            let root = try phone.root
            bench.notes.change { kept in
                if one.it["number"] as? Bool == true { kept.number = root }
                if let count = LineCases.whole(one.object("taken")["count"]), let at = LineCases.moment(one.object("taken")["at"]) {
                    kept.taken = PersonNotes.Taken(count: count, at: LineCases.begin + at)
                }
            }

            bench.connects()
            var nonce = "" // the same one on every connection of a case
            for event in one.rows("events") {
                bench.reaches(try XCTUnwrap(LineCases.moment(event["at"])))
                if let names = event["peers"] as? [String] { bench.pins = names.map { PersonWhom.Pin(person($0).key) } }
                if let text = event["gets"] as? String {
                    let frame = try Json.object(text)
                    if frame["t"] as? String == "challenge" { nonce = frame["n"] as? String ?? "" }
                    bench.gets(frame)
                } else if event["breaks"] != nil {
                    bench.breaks()
                } else {
                    let learned = try LineCases.list((event["learns"] as? [Any] ?? []).compactMap(LineCases.whole))
                    if !learned.isEmpty {
                        XCTAssertNotNil(try phone.speaker.take(from: person("B").key, overTheLine((entries + learned).map(\.json))), "\(one.name): the list grew")
                    }
                    bench.meeting.refresh()
                }
            }
            bench.reaches(try XCTUnwrap(LineCases.moment(one.it["until"])))

            let given = try one.rows("happens").map { row -> JSONObject in
                guard let text = row["says"] as? String else { return row }
                return row.merging(["says": try Json.object(text)]) { $1 }
            }
            let (got, wanted) = (bench.happens.map { spelled($0, me.key, nonce) }, given.map { spelled($0, me.key, nonce) })
            XCTAssertEqual(got.count, wanted.count, "\(one.name): so many things happen: \(got)")
            for (index, (got, wanted)) in zip(got, wanted).enumerated() { XCTAssertEqual(got, wanted, "\(one.name): \(index)") }
            let anew = given.contains { $0["does"] as? String == "a new My ID" }
            XCTAssertEqual(try phone.root != root, anew, "\(one.name): the root")
            XCTAssertEqual(try phone.me != me.key, anew, "\(one.name): the key")
        }
    }

    /// One thing that happens as text. Two signatures of the same text need not be the same bytes, so of those in a hello counts that they hold.
    private func spelled(_ happened: JSONObject, _ me: PersonKey, _ nonce: String) -> String {
        guard var frame = happened["says"] as? JSONObject, frame["t"] as? String == "hello" else { return LineCases.same(happened) }
        for (field, text) in ["sig": "wf-relay-v1|hello|" + nonce, "boxSig": "wf-relay-v1|box|" + (frame["box"] as? String ?? "")] {
            frame[field] = PersonSignature(frame[field]).map { me.signed(text, $0) } ?? false
        }
        return LineCases.same(happened.merging(["says": frame]) { $1 })
    }

    func testWhichDevicesCountUnderANumber() throws {
        for one in LineCases.of("find", atLeast: 25) {
            let found = PersonFound(try LineCases.read(one.text("reply")) as? JSONObject ?? [:], digits: one.text("digits"))
            guard let wanted = one.it["is"] as? [JSONObject] else { XCTAssertNil(found, one.name); continue }
            let got = found?.devices.map { device -> JSONObject in
                XCTAssertEqual(device.fp, Crypto.fingerprint(device.pub.bytes), one.name)
                return ["of": nameList([device.pub])[0], "box": device.box, "links": Double(device.links.count)]
            }
            XCTAssertEqual(LineCases.same(got), LineCases.same(wanted), one.name)
            if let root = found?.root { XCTAssertEqual(PersonNumber.digits(PersonNumber.long(root)), one.text("digits"), one.name) }
        }
    }
}
