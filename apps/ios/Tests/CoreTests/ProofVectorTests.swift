// Owns: the proof that the iPhone's two-digit proof ("My ID", 23.12.2026: Elligator, Cpace, DigitProof) is byte-exact with the desktop's
// and keeps its rules, as Android's ProofVectorsTest. It reads the desktop's proof-v1.json (embedded, ProofVectors.swift): the published
// values of draft-irtf-cfrg-cpace-21, the map at the edges of the field, whole exchanges typed and scanned, and all 100 pairs of digits;
// then somebody between the two devices who changes, repeats and mixes the messages. Never: a network test.
import Foundation
import XCTest
@testable import AutarkCore

/// The fixed inputs of one exchange.
private struct Fixed {
    var digits: String, root: String, newKey: String, oldKey: String
    var request: Bytes, newScalar: Bytes, oldScalar: Bytes, scanned: Bytes?

    init(_ input: JSONObject) {
        func text(_ key: String) -> String { Json.str(input, key) ?? "" }
        digits = text("digits"); root = text("root"); newKey = text("newKey"); oldKey = text("oldKey")
        request = hexBytes(text("request")); newScalar = hexBytes(text("newScalar")); oldScalar = hexBytes(text("oldScalar"))
        scanned = Json.str(input, "scanned").map(hexBytes)
    }

    func with(_ change: (inout Fixed) -> Void) -> Fixed { var copy = self; change(&copy); return copy }

    func asks() throws -> DigitProof.Request {
        let own = self
        return try DigitProof.Request(digits: digits, root: root, key: newKey, scanned: scanned, fresh: .init(scalar: { own.newScalar }, bytes: { _ in own.request }))
    }

    func hear(_ ask: JSONObject) throws -> DigitProof.Heard? {
        let own = self
        return try DigitProof.hear(ask, root: root, key: oldKey, scanned: scanned, fresh: .init(scalar: { own.oldScalar }, bytes: { _ in [] }))
    }
}

/// One whole exchange.
private struct Exchange {
    let ask: JSONObject, answer: JSONObject, end: JSONObject
    let atNew: DigitProof.Proven, atOld: DigitProof.Proven

    init(_ input: Fixed) throws {
        let asked = try input.asks().to(input.oldKey)
        let heard = try XCTUnwrap(try input.hear(asked.ask))
        ask = asked.ask
        answer = try heard.answer(input.digits)
        let checked = try asked.check(answer)
        end = checked.end
        atNew = checked.proven
        atOld = try heard.finish(end)
    }
}

final class ProofVectorTests: XCTestCase {
    private let noMatch = "no match", over = "this request is over", got = "in"
    private let other = Crypto.b64url(Crypto.sha256(Crypto.utf8("another")))
    private var v: JSONObject { (try? Json.object(ProofVectors.json)) ?? [:] }
    private func ours(_ index: Int) throws -> Fixed {
        let rows = try XCTUnwrap(v["ours"] as? [JSONObject])
        return Fixed(try XCTUnwrap(rows[index]["in"] as? JSONObject))
    }
    private func typed() throws -> Fixed { try ours(0) }
    private func scan() throws -> Fixed { try ours(2) }
    private func pairs() -> [String] { (0..<100).map { ($0 < 10 ? "0" : "") + String($0) } }

    /// What came of it: "in", "no match", or the words of a wrong use.
    private func what(_ step: () throws -> Any?) -> String {
        do { _ = try step(); return got } catch is DigitProof.NoMatch { return noMatch } catch { return "\(error)" }
    }

    // MARK: the draft and our own values

    func testTheDraftsOwnValues() throws {
        let draft = try XCTUnwrap(v["draft"] as? JSONObject)
        let g = try XCTUnwrap(draft["generator"] as? JSONObject), x = try XCTUnwrap(draft["exchange"] as? JSONObject), low = try XCTUnwrap(draft["lowOrder"] as? JSONObject)
        func of(_ map: JSONObject, _ key: String) throws -> Bytes { hexBytes(try XCTUnwrap(Json.str(map, key), key)) }

        let prs = try of(g, "PRS"), ci = try of(g, "CI"), sid = try of(g, "sid"), generator = try of(g, "generator g")
        let text = Cpace.generatorString(prs: prs, ci: ci, sid: sid)
        XCTAssertEqual(text, try of(g, "generator_string(G.DSI,PRS,CI,sid,H.s_in_bytes)"))
        let hashed = Bytes(Crypto.sha512(text).prefix(32))
        XCTAssertEqual(hashed, try of(g, "hash generator string"))
        XCTAssertEqual(try Elligator.map(hashed), generator)
        XCTAssertEqual(try Elligator.map(try of(g, "decoded field element of 255 bits")), generator)
        XCTAssertEqual(try Cpace.generator(prs: prs, ci: ci, sid: sid), generator)

        let ya = try of(x, "ya"), yb = try of(x, "yb"), pointA = try of(x, "Ya"), pointB = try of(x, "Yb"), session = try of(x, "sid")
        let base = try Cpace.generator(prs: try of(x, "PRS"), ci: try of(x, "CI"), sid: session)
        XCTAssertEqual(base, try of(x, "g"))
        XCTAssertEqual(try Crypto.x25519(secret: ya, peerPublic: base), pointA)
        XCTAssertEqual(try Crypto.x25519(secret: yb, peerPublic: base), pointB)
        XCTAssertEqual(try Crypto.x25519(secret: ya, peerPublic: pointB), try of(x, "K"))
        let a = Cpace.Said(y: pointA, ad: try of(x, "ADa")), b = Cpace.Said(y: pointB, ad: try of(x, "ADb"))
        XCTAssertEqual(try Cpace.sessionKey(scalar: ya, other: pointB, sid: session, first: a, second: b), try of(x, "ISK_IR"))
        XCTAssertEqual(try Cpace.sessionKey(scalar: yb, other: pointA, sid: session, first: a, second: b), try of(x, "ISK_IR"))

        let s = try of(low, "s"), points = try XCTUnwrap(low["points"] as? [JSONObject])
        var refused = 0
        for row in points {
            let u = try of(row, "u"), result = try of(row, "result")
            if result.allSatisfy({ $0 == 0 }) {
                refused += 1
                XCTAssertEqual(what { try Cpace.sessionKey(scalar: s, other: u, sid: sid, first: a, second: b) }, "weak key", Json.str(row, "name") ?? "")
            } else {
                XCTAssertEqual(try Crypto.x25519(secret: s, peerPublic: u), result, Json.str(row, "name") ?? "")
            }
        }
        XCTAssertEqual(refused, 7, "seven points end the exchange")
        for (length, start) in [(127, [0x7f, 0] as Bytes), (128, [0x80, 1]), (300, [0xac, 2])] {
            XCTAssertEqual(Bytes(Cpace.lvCat(Bytes(repeating: 0, count: length)).prefix(2)), start)
        }
    }

    func testTheMapIsTheDesktops() throws {
        let rows = try XCTUnwrap(v["map"] as? [JSONObject])
        XCTAssertGreaterThan(rows.count, 30)
        for row in rows { XCTAssertEqual(Crypto.hex(try Elligator.map(hexBytes(Json.str(row, "in") ?? ""))), Json.str(row, "out")) }
        for length in [0, 31, 33] { XCTAssertEqual(what { try Elligator.map(Bytes(repeating: 0, count: length)) }, "bad input") }
    }

    func testOurExchangesAreTheDesktops() throws {
        let rows = try XCTUnwrap(v["ours"] as? [JSONObject])
        XCTAssertEqual(rows.count, 3)
        for row in rows {
            let input = Fixed(try XCTUnwrap(row["in"] as? JSONObject)), done = try Exchange(input)
            XCTAssertEqual(Json.write(done.ask), Json.write(row["ask"]))
            XCTAssertEqual(Json.write(done.answer), Json.write(row["answer"]))
            XCTAssertEqual(Json.write(done.end), Json.write(row["end"]))
            XCTAssertEqual([Crypto.hex(done.atNew.send), Crypto.hex(done.atNew.receive), done.atNew.join], [Json.str(row, "toOld"), Json.str(row, "toNew"), Json.str(row, "join")])
            XCTAssertEqual([Crypto.hex(done.atOld.receive), Crypto.hex(done.atOld.send), done.atOld.join], [Json.str(row, "toOld"), Json.str(row, "toNew"), Json.str(row, "join")])
            XCTAssertEqual([done.atNew.peer, done.atOld.peer], [input.oldKey, input.newKey])
        }
    }

    func testAll100PairsAreTheDesktops() throws {
        let typed = try self.typed()
        var all = Bytes()
        for digits in pairs() {
            let answer = try Exchange(typed.with { $0.digits = digits }).answer
            for name in ["y", "proof"] { all += try XCTUnwrap(Crypto.fromB64url(Json.str(answer, name) ?? "")) }
        }
        XCTAssertEqual(Crypto.hex(Crypto.sha256(all)), Json.str(v, "allDigits"))
    }

    // MARK: somebody in between

    /// Of the 100 pairs exactly the right one gets in, on both sides, and a wrong one closes the new device's request.
    func testOneOf100PairsGetsIn() throws {
        let typed = try self.typed()
        for guess in pairs() {
            let right = guess == typed.digits
            let request = try typed.asks(), asked = try request.to(typed.oldKey)
            let answer = try XCTUnwrap(try typed.hear(asked.ask)).answer(guess)
            XCTAssertEqual(what { try asked.check(answer) }, right ? got : noMatch, guess)
            XCTAssertEqual(request.closed, !right, guess)
            // the old device: a cheat who made the ask himself with a guess and gets the answer to the right digits
            let cheat = try typed.with { $0.digits = guess }.asks().to(typed.oldKey)
            let heard = try XCTUnwrap(try typed.hear(cheat.ask)), told = try heard.answer(typed.digits)
            let end = (try? cheat.check(told))?.end ?? ["proof": told["proof"] ?? ""]
            XCTAssertEqual(what { try heard.finish(end) }, right ? got : noMatch, guess)
        }
    }

    /// Another root key, device key, request, point or scanned value on one side: neither side is content.
    func testEverythingIsBoundIn() throws {
        let typed = try self.typed(), scan = try self.scan(), other = self.other
        var high = try XCTUnwrap(Crypto.fromB64url(Json.str(try Exchange(typed).ask, "y") ?? ""))
        high[31] |= 0x80 // X25519 does not look at this bit: both sides still calculate the same
        let cases: [(String, Fixed, (inout JSONObject) -> Void, Fixed)] = [
            ("the root key", typed, { _ in }, typed.with { $0.root = other }),
            ("the old device's key", typed, { _ in }, typed.with { $0.oldKey = other }),
            ("the new device's key", typed, { $0["key"] = other }, typed),
            ("the request", typed, { $0["request"] = Crypto.b64url(Bytes(repeating: 0, count: 16)) }, typed),
            ("the point's bytes", typed, { $0["y"] = Crypto.b64url(high) }, typed),
            ("the sign that it was scanned, taken away", scan, { $0["mark"] = nil }, scan),
        ]
        for (name, at, change, old) in cases {
            let asked = try at.asks().to(at.oldKey)
            var ask = asked.ask
            change(&ask)
            let heard = try XCTUnwrap(try old.hear(ask), name), answer = try heard.answer(at.digits)
            XCTAssertEqual(what { try asked.check(answer) }, noMatch, name)
            let right = try Exchange(at).end
            XCTAssertEqual(what { try heard.finish(right) }, noMatch, name)
        }
        var answer = try Exchange(typed).answer
        var back = try XCTUnwrap(Crypto.fromB64url(Json.str(answer, "y") ?? ""))
        back[31] |= 0x80
        answer["y"] = Crypto.b64url(back)
        let asked = try typed.asks().to(typed.oldKey)
        XCTAssertEqual(what { try asked.check(answer) }, noMatch)
    }

    /// A scanned request that does not prove the value on this screen is dropped before it rings.
    func testAWrongScanIsDropped() throws {
        let typed = try self.typed(), scan = try self.scan(), other = self.other
        let ask = try scan.asks().to(scan.oldKey).ask, plain = try typed.asks().to(typed.oldKey).ask
        XCTAssertEqual(try scan.hear(ask)?.scanned, true)
        XCTAssertEqual(try typed.hear(plain)?.scanned, false)
        XCTAssertEqual(try typed.with { $0.scanned = scan.scanned }.hear(plain)?.scanned, false, "typed, on a device that shows a code")
        XCTAssertNil(try scan.with { $0.scanned = Bytes(repeating: 0, count: 16) }.hear(ask), "another code")
        XCTAssertNil(try scan.with { $0.scanned = nil }.hear(ask), "a device that shows no code")
        XCTAssertNil(try scan.with { $0.oldKey = other }.hear(ask), "another old device")
        XCTAssertNil(try scan.with { $0.root = other }.hear(ask), "another person")
        let zeros = Crypto.b64url(Bytes(repeating: 0, count: 32))
        for (name, value) in [("request", Crypto.b64url(Bytes(repeating: 0, count: 16))), ("y", Json.str(plain, "y") ?? ""), ("key", other), ("mark", zeros)] {
            var changed = ask
            changed[name] = value
            XCTAssertNil(try scan.hear(changed), "another \(name)")
        }
    }

    /// A message sent back to its sender is no proof, also when both sides have the same point.
    func testAMessageSentBackIsNoProof() throws {
        let typed = try self.typed(), equal = typed.with { $0.oldScalar = typed.newScalar }
        let right = try Exchange(equal)
        XCTAssertEqual(Json.str(right.ask, "y"), Json.str(right.answer, "y"))
        let asked = try equal.asks().to(equal.oldKey), heard = try XCTUnwrap(try equal.hear(asked.ask)), answer = try heard.answer(equal.digits)
        XCTAssertEqual(what { try heard.finish(["proof": answer["proof"] ?? ""]) }, noMatch)
        XCTAssertEqual(what { try asked.check(["y": asked.ask["y"] ?? "", "proof": right.end["proof"] ?? ""]) }, noMatch)
    }

    func testPointsThatGiveEverybodyTheSameAreRefused() throws {
        let typed = try self.typed(), low = try XCTUnwrap((v["draft"] as? JSONObject)?["lowOrder"] as? JSONObject)
        for row in try XCTUnwrap(low["points"] as? [JSONObject]) where hexBytes(Json.str(row, "result") ?? "").allSatisfy({ $0 == 0 }) {
            let y = Crypto.b64url(hexBytes(Json.str(row, "u") ?? "")), asked = try typed.asks().to(typed.oldKey)
            XCTAssertEqual(what { try asked.check(["y": y, "proof": y]) }, noMatch)
            var ask = asked.ask
            ask["y"] = y
            let heard = try XCTUnwrap(try typed.hear(ask))
            XCTAssertEqual(what { try heard.answer(typed.digits) }, noMatch)
        }
    }

    /// However many devices a cheat plays and however fast he answers: the first wrong proof was the only guess.
    func testACheatHasOneGuess() throws {
        let typed = try self.typed(), peers = (0..<8).map { Crypto.b64url(Crypto.sha256(Crypto.utf8("peer \($0)"))) }
        for _ in 0..<10 {
            let request = try DigitProof.Request(digits: "47", root: typed.root, key: typed.newKey, scanned: nil)
            var tries: [(DigitProof.Asked, JSONObject)] = []
            for (i, peer) in peers.enumerated() {
                let asked = try request.to(peer)
                tries.append((asked, try XCTUnwrap(try DigitProof.hear(asked.ask, root: typed.root, key: peer, scanned: nil)).answer("1\(i)")))
            }
            let lock = NSLock(), all = tries
            var results: [String] = []
            DispatchQueue.concurrentPerform(iterations: all.count) { i in
                let result = what { try all[i].0.check(all[i].1) }
                lock.lock()
                results.append(result)
                lock.unlock()
            }
            XCTAssertEqual(results.filter { $0 == noMatch }.count, 1)
            XCTAssertEqual(results.filter { $0 == over }.count, peers.count - 1)
            XCTAssertEqual(what { try request.to(peers[0]) }, over)
        }
        // two devices that both know the digits are both given back, so that the caller can take none
        let request = try DigitProof.Request(digits: "47", root: typed.root, key: typed.newKey, scanned: nil)
        let asked = try peers.prefix(2).map { try request.to($0) }
        let joins = try asked.enumerated().map { i, one in
            try one.check(try XCTUnwrap(try DigitProof.hear(one.ask, root: typed.root, key: peers[i], scanned: nil)).answer("47")).proven.join
        }
        XCTAssertEqual(Set(joins).count, 2, "each has a join of its own")
    }

    func testEverythingCountsOnce() throws {
        let typed = try self.typed()
        let asked = try typed.asks().to(typed.oldKey), heard = try XCTUnwrap(try typed.hear(asked.ask)), answer = try heard.answer("47")
        XCTAssertEqual(what { try heard.answer("47") }, over)
        let end = try asked.check(answer).end
        XCTAssertEqual(what { try asked.check(answer) }, over)
        XCTAssertEqual(what { try heard.finish(["proof": Crypto.b64url(Bytes(repeating: 0, count: 32))]) }, noMatch)
        XCTAssertEqual(what { try heard.finish(end) }, over)

        let request = try typed.asks(), late = try request.to(typed.oldKey)
        request.close()
        XCTAssertEqual(what { try late.check(answer) }, over)
        let closing = try XCTUnwrap(try typed.hear(asked.ask))
        _ = try closing.answer("47")
        closing.close()
        XCTAssertEqual(what { try closing.finish(end) }, over)
        let shut = try XCTUnwrap(try typed.hear(asked.ask))
        shut.close()
        XCTAssertEqual(what { try shut.answer("47") }, over)
    }

    /// Messages of any other shape: no request, or no match, and nothing about why.
    func testMessagesOfAnotherShape() throws {
        let typed = try self.typed(), code = try self.scan().scanned
        let ask = try typed.asks().to(typed.oldKey).ask
        let key = try XCTUnwrap(Json.str(ask, "key")), y = try XCTUnwrap(Json.str(ask, "y"))
        var spelled = Crypto.utf8(key)
        spelled[42] += 1 // the same 32 bytes, spelled in another way
        let other = Crypto.string(spelled)
        XCTAssertEqual(Crypto.fromB64url(key), Crypto.fromB64url(other))
        XCTAssertNil(try DigitProof.hear([:], root: typed.root, key: typed.oldKey, scanned: nil))
        let bad: [(String, Any?)] = [("key", nil), ("key", "x"), ("key", other), ("key", key + "="), ("key", 7.0), ("y", nil), ("y", y + " "), ("y", "*" + y.dropFirst()),
                                     ("y", ask["request"]), ("request", y), ("request", 5.0), ("mark", ""), ("mark", 1.0), ("mark", NSNull())]
        for (name, value) in bad {
            var changed = ask
            changed[name] = value
            XCTAssertNil(try DigitProof.hear(changed, root: typed.root, key: typed.oldKey, scanned: code), "\(name) \(String(describing: value))")
        }
        let right = try Exchange(typed).answer
        for (name, value) in [("y", nil), ("proof", nil), ("proof", ""), ("proof", 1.0), ("proof", Crypto.b64url(Bytes(repeating: 0, count: 31)))] as [(String, Any?)] {
            var answer = right
            answer[name] = value
            let request = try typed.asks(), asked = try request.to(typed.oldKey)
            XCTAssertEqual(what { try asked.check(answer) }, noMatch)
            XCTAssertTrue(request.closed, "and that was it")
        }
        let heard = try XCTUnwrap(try typed.hear(ask))
        for digits in ["", "4", "047", "4a", " 7", "\u{664}\u{667}", "\u{664}", "47\n"] {
            XCTAssertEqual(what { try DigitProof.Request(digits: digits, root: typed.root, key: typed.newKey, scanned: nil) }, "two digits are needed")
            XCTAssertEqual(what { try heard.answer(digits) }, "two digits are needed")
        }
        XCTAssertEqual(what { try DigitProof.Request(digits: "47", root: "x", key: typed.newKey, scanned: nil) }, "bad key")
        XCTAssertEqual(what { try typed.asks().to(other) }, "bad key")
        XCTAssertEqual(what { try DigitProof.Request(digits: "47", root: typed.root, key: typed.newKey, scanned: Bytes(repeating: 0, count: 15)) }, "bad scanned value")
        XCTAssertEqual(what { try DigitProof.hear(ask, root: typed.root, key: typed.oldKey, scanned: []) }, "bad scanned value")
    }

    func testNewDigitsAreEquallyLikely() {
        var count: [String: Int] = [:]
        for value in 0..<256 {
            var next: Bytes = [UInt8(value), 7]
            let digits = DigitProof.newDigits(.init(scalar: { [] }, bytes: { _ in [next.removeFirst()] }))
            if value >= 200 { XCTAssertEqual(digits, "07") } else { count[digits, default: 0] += 1 }
        }
        XCTAssertEqual(count.count, 100)
        XCTAssertTrue(count.values.allSatisfy { $0 == 2 })
        for _ in 0..<50 { XCTAssertEqual(DigitProof.newDigits().utf8.count, 2) }
    }
}
