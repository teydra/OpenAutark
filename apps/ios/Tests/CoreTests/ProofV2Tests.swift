// Owns: the proof that the iPhone's pairing without a server (ProofV2) is byte-exact with the PC's and refuses what the PC refuses, as
// Android's PairingVectorsTest. It reads the desktop's proof-v2.json (embedded, ProofV2Vectors.swift): a whole ceremony for a new device,
// a friend and a company, the words that must not be taken, each with the check that says so first, and wrong digits.
// Never: the network, messages or tries.
import Foundation
import XCTest
@testable import AutarkCore

private typealias Fields = Find.Fields

private extension Find.Fields {
    func at(_ name: String) -> Find.Fields { self[name]?.object ?? Find.Fields() }
    func all(_ name: String) -> [Find.Fields] { (self[name]?.list ?? []).compactMap { $0.object } }
    func text(_ name: String) -> String { self[name]?.text ?? "" }
    func bytes(_ name: String) -> Bytes { hexBytes(text(name)) }

    /// The word `w` of a ceremony, said by this side.
    func word(_ from: String, _ w: String) -> Find.Fields { all("words").first { $0.text("from") == from && $0.at("word").text("w") == w }?.at("word") ?? Find.Fields() }
}

final class ProofV2Tests: XCTestCase {
    private static let file = Find.Strict.object(ProofV2Vectors.json) ?? Fields()
    private var ceremonies: [Fields] { ProofV2Tests.file.all("ceremonies") }
    private func ceremony(_ want: String) -> Fields { ceremonies.first { $0.text("want") == want } ?? Fields() }

    private func talk(_ on: Fields) throws -> ProofV2.Talk {
        let asks = on.at("asks")
        return try ProofV2.Talk(q: asks.bytes("q"), rk: try XCTUnwrap(ProofV2.bytes32(asks.text("rk"))), ak: try XCTUnwrap(ProofV2.bytes32(on.at("takes").text("ak"))),
                                kind: on.text("kind"), want: on.text("want"), place: on.at("began").text("place"))
    }

    private func session(_ on: Fields, asker: Bool) throws -> ProofV2.Session {
        let steps = on.at("steps"), who = on.word("taker", "who")
        return try ProofV2.conclude(try talk(on), scalar: steps.bytes(asker ? "askerScalar" : "takerScalar"), askerY: steps.bytes("askerY"), takerY: steps.bytes("takerY"),
                                    asker: asker, takerId: who.text("id"), takerKey: who.text("key"))
    }

    private func sought(_ on: Fields, _ other: Fields? = nil) -> ProofV2.Sought {
        let began = on.at("began"), at = other ?? began.at("sought")
        if other == nil && began.text("place") == "qr" { return .fingerprint(at.bytes("fingerprint")) }
        if other == nil && began.text("place") == "code" { return .bind(at.bytes("bind")) }
        return .number(at.text("number"))
    }

    /// What the side that gets `word` says to it; nil: it holds.
    private func check(_ on: Fields, _ word: Fields, _ other: Fields? = nil) throws -> String? {
        let q = on.at("asks").text("q"), rk = on.at("asks").text("rk"), ak = on.at("takes").text("ak"), want = on.text("want")
        let who = on.word("taker", "who"), mine = on.word("asker", "mine"), id = who.text("id"), key = who.text("key")
        switch word.text("w") {
        case "who": return ProofV2.checkWho(word, q: q, rk: rk, ak: ak, want: want, sought: sought(on, other))
        case "mine":
            return ProofV2.checkMine(word, q: q, rk: rk, ak: ak, want: want, y: on.word("asker", "point").text("y"), takerId: id, takerKey: key, try session(on, asker: false))
        case "done": return ProofV2.checkDone(word, want: want, takerId: id, takerKey: key, me: mine.text("key"), myId: mine["id"]?.text, join: on.at("steps").text("join"))
        default: return "no such word"
        }
    }

    /// The text is the one that was signed, it was that key, our signature over it holds too, and the vector's is the one that was sent.
    private func signs(_ row: Fields, _ text: String, sent: String?, _ what: String) {
        let seed = ProofV2Tests.file.all("keys").first { $0.text("name") == row.text("by") }?.bytes("seed") ?? []
        let message = Crypto.utf8(text), key = Crypto.ed25519Public(seed: seed), ours = Crypto.sign(seed: seed, message: message)
        XCTAssertEqual(row.text("text"), text, what)
        #if !canImport(CryptoKit) // Apple's CryptoKit puts chance into each signature, so its bytes differ every time
        XCTAssertEqual(row.text("signature"), Crypto.b64url(ours), what)
        #endif
        XCTAssertTrue(Crypto.verify(publicKey: key, message: message, signature: ours), what)
        XCTAssertTrue(Crypto.verify(publicKey: key, message: message, signature: Crypto.fromB64url(row.text("signature")) ?? []), what)
        if let sent = sent { XCTAssertEqual(row.text("signature"), sent, what) }
    }

    /// The public key of an X25519 secret: the secret times the base point 9.
    private func publicOf(_ secret: Bytes) throws -> String { Crypto.b64url(try Crypto.x25519(secret: secret, peerPublic: [9] + Bytes(repeating: 0, count: 31))) }

    // MARK: whole ceremonies

    func testWholeCeremonies() throws {
        XCTAssertEqual(ceremonies.map { $0.text("want") }, ["device", "person", "company"])
        for on in ceremonies {
            let want = on.text("want"), steps = on.at("steps"), secret = steps.bytes("secret"), talk = try talk(on), began = on.at("began")
            XCTAssertEqual(on.at("asks").text("rk"), try publicOf(on.at("reply").bytes("asker")), want)
            XCTAssertEqual(on.at("takes").text("ak"), try publicOf(on.at("reply").bytes("taker")), want)
            if want == "device" { XCTAssertEqual(secret, try ProofV2.secret(began.text("digits"))) }
            if want == "company" {
                let parts = try XCTUnwrap(ProofV2.codeParts(began.text("last43")))
                XCTAssertEqual(secret, parts.secret)
                XCTAssertEqual(began.at("sought").bytes("bind"), parts.bind)
            }
            XCTAssertEqual(steps.text("channel"), Crypto.hex(ProofV2.channel(talk)), want)
            XCTAssertEqual(steps.text("generator"), Crypto.hex(try Cpace.generator(prs: secret, ci: ProofV2.channel(talk), sid: talk.q)), want)
            XCTAssertEqual(steps.text("askerY"), Crypto.hex(try ProofV2.point(secret, talk, steps.bytes("askerScalar"))), want)
            XCTAssertEqual(steps.text("takerY"), Crypto.hex(try ProofV2.point(secret, talk, steps.bytes("takerScalar"))), want)
            for asker in [true, false] {
                let session = try session(on, asker: asker)
                XCTAssertEqual(steps.text("session"), Crypto.hex(session.session), want)
                XCTAssertEqual(steps.text("askerProof"), Crypto.hex(session.askerProof), want)
                XCTAssertEqual(steps.text("takerProof"), Crypto.hex(session.takerProof), want)
                XCTAssertEqual(steps.text("join"), session.join, want)
            }
        }
    }

    func testWhatIsSigned() throws {
        var joins = 0, notes = 0
        for on in ceremonies {
            let signed = on.at("signed"), q = on.at("asks").text("q"), rk = on.at("asks").text("rk"), ak = on.at("takes").text("ak")
            let who = on.word("taker", "who"), mine = on.word("asker", "mine"), id = who.text("id"), key = who.text("key"), me = mine.text("key")
            signs(signed.at("who"), ProofV2.signedText("who", q: q, rk: rk, ak: ak, y: who.text("y")), sent: who.text("sig"), "who")
            signs(signed.at("mine"), ProofV2.signedText("mine", q: q, rk: rk, ak: ak, y: on.word("asker", "point").text("y")), sent: mine.text("sig"), "mine")
            if signed["join"] != nil {
                joins += 1
                let root = try XCTUnwrap(PersonKey(id)), by = try XCTUnwrap(PersonKey(key)), new = try XCTUnwrap(PersonKey(me)), join = on.at("steps").text("join")
                signs(signed.at("join"), PersonEntry.joinText(root, by: by, key: new, join: join), sent: mine.text("joinSig"), "join")
                signs(signed.at("add"), PersonEntry.addText(root, by: by, key: new, join: join), sent: nil, "add")
                let add = ProofV2.add(takerId: id, takerKey: key, key: me, join: join, yes: signed.at("add").text("signature"), joinSig: mine.text("joinSig"))
                XCTAssertTrue(on.word("taker", "done").all("list").contains(add), "the entry of this pairing stands in the list")
            }
            if signed["note"] != nil {
                notes += 1
                let back = on.word("asker", "done")["note"], myId = mine.text("id")
                signs(signed.at("note"), Find.Rows.noteText(id, myId, key), sent: on.word("taker", "done").at("note").text("signed"), "note")
                signs(signed.at("noteBack"), Find.Rows.noteText(myId, id, me), sent: back?.object?.text("signed"), "note back")
                XCTAssertTrue(ProofV2.noteHolds(back, me: myId, them: id, by: me))
                XCTAssertFalse(ProofV2.noteHolds(back, me: id, them: myId, by: me), "the wrong way round")
            }
        }
        XCTAssertEqual([joins, notes], [1, 1])
    }

    func testTheWordsOfAWholeCeremonyHold() throws {
        for on in ceremonies {
            let want = on.text("want"), who = on.word("taker", "who")
            for (from, w) in [("taker", "who"), ("asker", "mine"), ("taker", "done")] { XCTAssertNil(try check(on, on.word(from, w)), "\(want): \(w)") }
            // the same word read for another purpose holds nothing
            for other in ["device", "person", "company"] where other != want && (other == "company" || want == "company") {
                XCTAssertEqual(ProofV2.checkWho(who, q: on.at("asks").text("q"), rk: on.at("asks").text("rk"), ak: on.at("takes").text("ak"), want: other, sought: sought(on)), "chain")
            }
        }
    }

    // MARK: what must not be taken

    func testWrongWordsAreRefusedByTheirFirstCheck() throws {
        let wrong = ProofV2Tests.file.all("wrong")
        XCTAssertEqual(wrong.count, 25)
        for row in wrong { XCTAssertEqual(try check(ceremony(row.text("in")), row.at("word"), row["sought"]?.object), row.text("no"), row.text("why")) }
    }

    func testWrongDigits() throws {
        let rows = ProofV2Tests.file.all("digits")
        XCTAssertEqual(rows.count, 2)
        for row in rows {
            let on = ceremony(row.text("in")), steps = on.at("steps"), who = on.word("taker", "who"), talk = try talk(on), scalar = steps.bytes("askerScalar")
            let askerY = try ProofV2.point(try ProofV2.secret(row.text("digits")), talk, scalar), takerY = row.bytes("takerY")
            XCTAssertEqual(row.text("askerY"), Crypto.hex(askerY))
            guard let mine = try? ProofV2.conclude(talk, scalar: scalar, askerY: askerY, takerY: takerY, asker: true, takerId: who.text("id"), takerKey: who.text("key")) else {
                XCTAssertEqual(row.text("no"), "point")
                continue
            }
            let theirs = try ProofV2.conclude(talk, scalar: steps.bytes("takerScalar"), askerY: askerY, takerY: takerY, asker: false, takerId: who.text("id"), takerKey: who.text("key"))
            XCTAssertEqual(row.text("takerProofExpected"), Crypto.hex(mine.takerProof))
            XCTAssertEqual(row.text("takerProofSent"), Crypto.hex(theirs.takerProof))
            XCTAssertFalse(ProofV2.proofHolds(mine.takerProof, .text(Crypto.b64url(theirs.takerProof))))
            XCTAssertEqual(row.text("no"), "proof")
        }
    }

    func testSecretsInTheirOneSpelling() {
        for digits in [nil, "", "123", "12345", "12a4", "１２３４"] as [String?] { XCTAssertFalse(ProofV2.isDigits(digits), digits ?? "nil") }
        XCTAssertTrue(ProofV2.isDigits("0000"))
        let code = ceremony("company").at("began").text("last43"), none = Bytes(repeating: 0, count: 32), spelled = Crypto.b64url(none)
        XCTAssertNotNil(ProofV2.codeParts(code))
        for bad in [nil, String(code.dropFirst()), code + "A"] as [String?] { XCTAssertNil(ProofV2.codeParts(bad)?.secret) }
        XCTAssertFalse(ProofV2.proofHolds(none, nil))
        XCTAssertTrue(ProofV2.proofHolds(none, .text(spelled)))
        XCTAssertFalse(ProofV2.proofHolds(none, .text(String(spelled.dropLast()) + "B")), "the same bytes in another spelling")
    }
}
