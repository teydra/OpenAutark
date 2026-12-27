// Owns: wrong last four digits are typed again on the other device (RemotePair's `again` and `try`, the desktop's typed-again.test.ts and
// Android's TypedAgainTest): this phone keeps its request and says which try was wrong; only the right digits open the way, also after a
// wrong try; three wrong ones at most by its own count, whatever numbers that device sends; an answer that comes twice costs none; a
// device that numbers no tries has one; and a new try gets time of its own.
// Never: the first four digits or the count the person sees (the other device keeps both), or a real device.
import XCTest
@testable import AutarkCore

final class TypedAgainTests: XCTestCase {
    private let company = FakeCompany()

    /// What a test does to the answer of one wait before the proof: (the device, its answer, which wait from 1 on) to the answer this phone gets.
    private typealias Change = (FakePcRemote, JSONObject, Int) throws -> JSONObject

    /// One device that numbers the tries, this phone's request there and everything this phone sent.
    private struct Side {
        let remote: FakePcRemote
        let pair: RemotePair
        let asked: RemotePair.Asked
        let sent: Locked<[JSONObject]>

        var waits: [JSONObject] { sent.value.filter { Json.str($0, "kind") == "remote3" } }
    }

    /// `wrong` wrong ones are typed there, and then the right ones if `right`.
    private func side(wrong: Int, right: Bool, limitMs: Int64 = RemotePair.requestMs, change: @escaping Change = { _, answer, _ in answer }) throws -> Side {
        let remote = FakePcRemote(seed: Bytes(repeating: 0x22, count: 32), company: company), sent = Locked([JSONObject]()), waits = Locked(0)
        remote.types = true
        remote.hold = 0.01
        let pair = RemotePair(transport: { body, _ in
            sent.with { $0.append(body) }
            let answer = remote.handle(body)
            guard Json.str(body, "kind") == "remote3", body["proved"] == nil else { return answer }
            waits.with { $0 += 1 }
            return try change(remote, answer, waits.value)
        }, seed: Bytes(repeating: 0x11, count: 32), deviceId: "dev_phone00000000000001", name: "Test iPhone", digitsAlone: true, have: ["company-key"], mark: "", back: ["key": "k"], limitMs: limitMs)
        pair.earlyPause = 0.02
        let found = RelayLink.Found(fingerprint: Crypto.fingerprint(remote.publicKey), publicKey: remote.publicKey, box: "", cert: Proofs.cert(remote.cert, key: remote.pubText))
        let asked = try pair.ask(code: company.companyId, found: found)
        let last = try XCTUnwrap(asked.last)
        remote.typedEach = Array(repeating: last == "0000" ? "0001" : "0000", count: wrong) + (right ? [last] : [])
        return Side(remote: remote, pair: pair, asked: asked, sent: sent)
    }

    /// Why nothing was accepted; nil: this phone is in. The person here goes back after `most` waits.
    private func reason(_ s: Side, most: Int = 400) -> String? {
        do {
            let accepted = try s.pair.awaitAccept(s.asked, cancelled: { s.waits.count >= most })
            XCTAssertEqual(accepted.company.companyPub, company.pub)
            return nil
        } catch { return (error as? AutarkError)?.message ?? "\(error)" }
    }

    /// The request ended there, once, and that device learned nothing about this phone.
    private func assertEnded(_ s: Side, _ what: String, line: UInt = #line) {
        XCTAssertEqual(s.remote.cancels, 1, what, line: line)
        XCTAssertTrue(s.waits.allSatisfy { $0["proved"] == nil && $0["about"] == nil }, what, line: line)
    }

    func testWrongOnceOrTwiceAndThenRight() throws {
        for wrong in 0..<RemotePair.codeTries {
            let s = try side(wrong: wrong, right: true)
            XCTAssertNil(reason(s), "\(wrong) wrong ones first")
            let waits = s.waits
            XCTAssertEqual(waits.count, wrong + 2, "one wait for each try, one with the proof")
            for (i, wait) in waits.dropLast().enumerated() {
                XCTAssertEqual(Json.str(wait, "again"), i == 0 ? nil : s.remote.againMac(i), "wait \(i) says that try \(i) was wrong")
                XCTAssertNil(wait["about"])
                XCTAssertNil(wait["proved"])
            }
            let last = try XCTUnwrap(waits.last)
            XCTAssertEqual(last["proved"] as? Bool, true)
            XCTAssertNotNil(last["about"])
            XCTAssertNil(last["again"])
            XCTAssertEqual(s.remote.cancels, 0)
            XCTAssertFalse(s.sent.value.contains { step in step.values.contains { ($0 as? String) == s.asked.last || ($0 as? String) == s.asked.shown } }, "its own digits never travel")
        }
    }

    func testTheThirdWrongOneEndsTheRequest() throws {
        let s = try side(wrong: 3, right: true) // the right ones would come fourth
        XCTAssertEqual(reason(s), RemotePair.notThese)
        XCTAssertEqual(s.waits.count, 3)
        assertEnded(s, "three wrong ones")
    }

    /// The other device's numbers never give it more than three wrong answers.
    func testThisPhoneKeepsItsOwnCount() throws {
        let counts = try side(wrong: 9, right: false) { _, answer, wait in
            var answer = answer
            answer["try"] = wait
            return answer
        }
        XCTAssertEqual(reason(counts), RemotePair.notThese)
        XCTAssertEqual(counts.waits.count, 3)
        assertEnded(counts, "wrong again and again")

        for number in [0, 1, 2, "1", 1.5] as [Any] {
            let same = try side(wrong: 9, right: false) { _, answer, _ in
                var answer = answer
                answer["try"] = number
                return answer
            }
            XCTAssertEqual(reason(same, most: 8), "Cancelled.", "always try \(number): looked at once at most")
            assertEnded(same, "try \(number)")
        }

        let none = try side(wrong: 1, right: true) { _, answer, _ in // an Autark that knows no second try
            var answer = answer
            answer["try"] = nil
            return answer
        }
        XCTAssertEqual(reason(none), RemotePair.notThese)
        XCTAssertEqual(none.waits.count, 1, "it ends as before")
        assertEnded(none, "no number")
    }

    /// The answer to a try that comes a second time, in place of the next one, costs none.
    func testAnAnswerThatComesTwiceCostsNothing() throws {
        let before = Locked([JSONObject]())
        let s = try side(wrong: 2, right: true) { _, answer, wait in
            before.with { $0.append(answer) }
            // the device has moved on to the next try meanwhile, and answers with it when it is asked again
            return wait % 2 == 1 ? answer : before.value[wait - 2]
        }
        XCTAssertNil(reason(s))
        XCTAssertEqual(s.waits.count, 6, "two waits more, each after an old answer")
    }

    /// From the second try on the number is in the proof: one worked out for another try proves nothing.
    func testTheProofOfAnotherTryProvesNothing() throws {
        for other in [1, 3] {
            let s = try side(wrong: 1, right: true) { remote, answer, wait in
                guard wait == 2, let right = remote.typedEach?.last else { return answer }
                var answer = answer
                answer["typed"] = remote.proof(right, other)
                return answer
            }
            XCTAssertEqual(reason(s, most: 4), "Cancelled.", "the right digits with the proof of try \(other)")
            XCTAssertEqual(Json.str(s.waits[2], "again"), s.remote.againMac(2), "it counts as a wrong one")
            assertEnded(s, "the proof of try \(other)")
        }
    }

    /// After a wrong try the company's answer without the proof ends the request at once.
    func testAfterAWrongTryNothingButTheProofOpensTheWay() throws {
        for wrong in 0..<2 {
            let s = try side(wrong: wrong, right: true) { remote, answer, wait in
                if wait == wrong { remote.slip = .grantFirst } // from the next wait on
                return answer
            }
            if wrong == 0 { s.remote.slip = .grantFirst }
            XCTAssertEqual(reason(s), RemotePair.notThese, "accepted after \(wrong) wrong ones, with no proof")
            XCTAssertEqual(s.waits.count, wrong + 1)
            assertEnded(s, "accepted without the proof")
        }
    }

    /// A wrong try near the end of the request gives the next one time of its own.
    func testAWrongTryGivesTheNextOneTime() throws {
        let began = Clock.steadyMs()
        let s = try side(wrong: 1, right: true, limitMs: 2_000) { _, answer, wait in
            wait > 1 && Clock.steadyMs() - began < 2_800 ? ["ok": true, "status": "pending"] as JSONObject : answer
        }
        XCTAssertNil(reason(s), "typed again after the first time was over")
        XCTAssertGreaterThanOrEqual(Clock.steadyMs() - began, 2_800)
    }
}
