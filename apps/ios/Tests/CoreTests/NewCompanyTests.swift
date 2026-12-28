// Owns: "New company" on the iPhone (NewCompany) over a real channel to TestSupport's PC: one id over every repeat and a restart, a PC of
// somebody else, a PC that does not know the question, and that only the PC that was asked is asked again.
import XCTest
@testable import AutarkCore

final class NewCompanyTests: XCTestCase {
    private struct Rig {
        let link: LinkRig
        let making: NewCompany
        let heard: Locked<[JSONObject]>
        let words: Locked<[NewCompany.Word]>
        var asked: [JSONObject] { heard.value.filter { $0["t"] as? String == "create" } }
        func says(_ more: JSONObject) { link.pc.send(more.merging(["t": "created", "id": asked.last.flatMap { Json.str($0, "id") } ?? ""]) { $1 }) }
    }

    private let key = Crypto.b64url(Bytes(repeating: 0x33, count: 32))

    private func rig(_ store: StringStore, pc: String = "pc-1", silentMs: Int = 10_000, awayMs: Int = 10_000) throws -> Rig {
        let link = try makeLinkRig(), heard = Locked([JSONObject]()), words = Locked([NewCompany.Word]())
        let calls = link.pc.onMessage
        link.pc.onMessage = { message in heard.with { $0.append(message) }; calls?(message) }
        let making = NewCompany(link: link.link, store: store, at: "home", pc: { (id: pc, name: "Studio PC") }, mark: "mark-1", everyMs: 50, silentMs: silentMs, awayMs: awayMs,
                                on: { word in words.with { $0.append(word) } })
        return Rig(link: link, making: making, heard: heard, words: words)
    }

    func testPressedTwiceAndAfterARestartItIsOneCompany() throws {
        let store = MemoryStore(), first = try rig(store)
        first.making.create(" Garden ")
        first.making.create("Garden")
        eventually(5, "asked again and again") { first.asked.count >= 3 }
        XCTAssertEqual(Json.str(first.asked[0], "name"), "Garden")
        XCTAssertEqual(Json.str(first.asked[0], "mark"), "mark-1")
        let id = try XCTUnwrap(Json.str(first.asked[0], "id"))

        let again = try rig(store) // the app was ended before an answer came
        XCTAssertEqual(again.making.going, "Garden")
        again.making.resume()
        eventually(5, "asked after the restart") { !again.asked.isEmpty }
        XCTAssertEqual(Set((first.asked + again.asked).compactMap { Json.str($0, "id") }), [id])
        again.says(["making": true])
        again.says(["key": key, "name": "Garden"])
        eventually(5, "made") { again.words.value == [.made(key: self.key, name: "Garden")] }
        XCTAssertNil(again.making.going)

        again.making.create("Garden") // it did not come to the phone: the same company, not a second one
        eventually(5, "asked once more") { again.words.value.contains(.making("Garden")) }
        XCTAssertEqual(Set(again.asked.compactMap { Json.str($0, "id") }), [id])
        again.making.finish(key)
        XCTAssertNil(store.get("newCompany"))
    }

    func testAPcOfSomebodyElseCreatesNothingAndIsNotAskedAgain() throws {
        let store = MemoryStore(), r = try rig(store)
        r.making.create("Garden")
        eventually(5, "asked") { !r.asked.isEmpty }
        r.says(["no": "refused"])
        eventually(5, "told") { r.words.value.count == 2 }
        guard case .over(let sentence)? = r.words.value.last else { return XCTFail("not over") }
        XCTAssertTrue(sentence.contains("belongs to somebody else"))
        XCTAssertNil(store.get("newCompany"))
        Thread.sleep(forTimeInterval: 0.2)
        let count = r.asked.count
        Thread.sleep(forTimeInterval: 0.3)
        XCTAssertEqual(r.asked.count, count)
    }

    func testAnOlderPcAndAnotherPcEndTheWait() throws {
        let store = MemoryStore(), old = try rig(store, silentMs: 200)
        old.making.create("Garden")
        eventually(5, "the older PC says nothing") { old.words.value.count == 2 }
        XCTAssertEqual(old.words.value.last, .over("Studio PC did not answer. Update Autark there and try again."))

        let other = try rig(store, pc: "pc-2", awayMs: 200)
        other.making.create("Garden")
        eventually(5, "the asked PC is not there") { other.words.value.count == 2 }
        guard case .over? = other.words.value.last else { return XCTFail("not over") }
        XCTAssertEqual(other.asked.count, 0, "it may have been made on the first PC already")
    }
}
