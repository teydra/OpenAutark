// Owns: the proof that the phone's port of identity-sync P5 and P8 is byte-exact with the desktop (as Android's CompanyVectorsTest
// and FrameVectorsTest): it reads the desktop's company-v1.json and frames-v1.json (embedded, CompanyVectors.swift) and checks the
// real types against them – the keys, the Company ID and the Personal IDs of users 1, 2 and 42 (Crypto), the certificate's text and
// signature (Proofs.cert; a changed byte, key or number fails), the sealed grant (it opens to exactly the plain text with the session
// key and transcript, seals back to the same bytes, and opens with no other key), the role texts, what a grant gives the phone
// (Membership: checked, stored without the private key, read back), and the one frame set: the phone's frames sealed under the
// session keys are the desktop's bytes, the PC's frames open to its JSON. And that neither a certificate nor a leave counts with a
// signature on which libraries do not all agree (odd).
// Never: a network test.
import Foundation
import XCTest
@testable import AutarkCore

func companyVectors() -> JSONObject { (try? Json.object(CompanyVectors.company)) ?? [:] }
func frameVectors() -> JSONObject { (try? Json.object(CompanyVectors.frames)) ?? [:] }

final class CompanyVectorTests: XCTestCase {
    private var v: JSONObject { companyVectors() }
    private func part(_ name: String) -> JSONObject { v[name] as? JSONObject ?? [:] }

    func testKeysAndCodes() {
        let inputs = part("inputs"), keys = part("keys"), codes = part("codes")
        let company = Json.str(keys, "company")!
        XCTAssertEqual(company, Crypto.b64url(Crypto.ed25519Public(seed: hexBytes(Json.str(inputs, "companySeed")!))))
        XCTAssertEqual(Json.str(keys, "phone"), Crypto.b64url(Crypto.ed25519Public(seed: hexBytes(Json.str(inputs, "phoneSeed")!))))
        XCTAssertEqual(Json.str(codes, "companyId"), Crypto.companyId(company))
        let personal = codes["personal"] as! JSONObject
        for n in [1, 2, 42] { XCTAssertEqual(Json.str(personal, String(n)), Crypto.personalId(company, n)) }
        XCTAssertTrue(Crypto.codeOk(Json.str(codes, "companyId")!) && Crypto.codeOk(Json.str(personal, "42")!), "the codes carry their check digit")
        XCTAssertFalse(Crypto.codeOk("147902986"), "one wrong digit is a typo")
        XCTAssertFalse(Crypto.codeOk("14790298"), "eight digits are no code")
        XCTAssertNotEqual(Crypto.personalId(company, 2), Crypto.personalId(Json.str(keys, "pc")!, 2), "a Personal ID belongs to one company key")
    }

    func testTheCertificateIsTheDesktops() {
        let keys = part("keys"), certV = part("cert"), inputs = part("inputs")
        let cert = certV["value"] as! JSONObject
        let phone = Json.str(keys, "phone")!
        XCTAssertEqual(Proofs.certText(company: Json.str(cert, "company")!, device: 3, user: 2, key: phone), Json.str(certV, "text"))
        let checked = Proofs.cert(cert, key: phone)
        XCTAssertEqual(checked?.device, 3)
        XCTAssertEqual(checked?.user, 2)
        XCTAssertEqual(checked.map { Json.write($0.json) }, Json.write(cert), "it travels as it came")
        XCTAssertNil(Proofs.cert(cert, key: Json.str(keys, "pc")), "for another key: no")
        var other = cert; other["device"] = 4.0
        XCTAssertNil(Proofs.cert(other, key: phone), "another number: the signature fails")
        var forged = cert; forged["sig"] = "A" + String(Json.str(cert, "sig")!.dropFirst())
        XCTAssertNil(Proofs.cert(forged, key: phone), "a changed signature fails")
        var zero = cert; zero["user"] = 0.0
        XCTAssertNil(Proofs.cert(zero, key: phone), "numbers start at 1")
        #if !canImport(CryptoKit)
        // swift-crypto signs deterministically (RFC 8032) like node: the company key's signature is the desktop's byte for byte
        let sig = Crypto.sign(seed: hexBytes(Json.str(inputs, "companySeed")!), message: Crypto.utf8(Json.str(certV, "text")!))
        XCTAssertEqual(Crypto.b64url(sig), Json.str(cert, "sig"))
        #else
        _ = inputs
        #endif
    }

    /// Signatures on which the libraries do not all agree: no check takes one, whichever library this phone has.
    func testNoCheckTakesASignatureTheLibrariesDoNotAgreeOn() throws {
        let keys = part("keys"), phone = try XCTUnwrap(Json.str(keys, "phone")), pc = try XCTUnwrap(Json.str(keys, "pc"))
        let leave = try XCTUnwrap(part("leave")["value"] as? JSONObject)
        XCTAssertTrue(Proofs.leaves(leave, own: phone, pins: [pc]), "a PC's leave that names this phone counts")
        let certs = try XCTUnwrap(part("odd")["certs"] as? [Any]), leaves = try XCTUnwrap(part("odd")["leaves"] as? [Any])
        XCTAssertFalse(certs.isEmpty || leaves.isEmpty)
        for one in certs {
            let made = try XCTUnwrap(one as? JSONObject)
            XCTAssertNil(Proofs.cert(made["value"], key: phone), Json.str(made, "why") ?? "")
        }
        for one in leaves {
            let made = try XCTUnwrap(one as? JSONObject), value = try XCTUnwrap(made["value"] as? JSONObject)
            let by = try XCTUnwrap(Json.str(value, "by"))
            XCTAssertFalse(Proofs.leaves(value, own: phone, pins: [by]), Json.str(made, "why") ?? "")
        }
    }

    func testTheTextsThisPhoneSignsAreTheDesktops() throws {
        let inputs = part("inputs"), goneV = part("gone"), addV = part("add"), backV = part("back")
        let gone = try XCTUnwrap(goneV["value"] as? JSONObject), at = Int64(try XCTUnwrap(gone["at"] as? Double)), ref = Json.str(gone, "ref")!, old = Json.str(gone, "key")!
        let goneText = Proofs.goneText(ref: ref, key: old, at: at), addText = Proofs.addText(company: Json.str(part("keys"), "company")!, pub: Json.str(addV, "pub")!)
        let backText = Proofs.backText(ref: ref, key: old, at: at, pub: Json.str(backV, "pub")!)
        XCTAssertEqual([goneText, addText, backText], [goneV, addV, backV].map { Json.str($0, "text") })
        XCTAssertEqual(Json.str(addV, "pub"), Crypto.b64url(Crypto.ed25519Public(seed: hexBytes(Json.str(inputs, "againSeed")!))))
        for (text, sig) in [(goneText, gone["sig"]), (addText, addV["sig"]), (backText, (backV["value"] as? JSONObject)?["sig"])] {
            XCTAssertTrue(Crypto.verify(publicKey: Crypto.fromB64url(old), message: Crypto.utf8(text), signature: Crypto.fromB64url(sig as? String ?? "")), text)
        }
    }

    func testTheSealedGrantOpensOnlyWithItsSession() {
        let inputs = part("inputs"), grant = part("grant")
        let key = hexBytes(Json.str(inputs, "sessionKey")!), t = hexBytes(Json.str(inputs, "transcript")!)
        XCTAssertEqual(Proofs.openGrantText(sessionKey: key, transcript: t, sealed: grant["sealed"]), Json.str(grant, "plain"))
        XCTAssertEqual(Proofs.sealGrant(sessionKey: key, transcript: t, json: Json.str(grant, "plain")!), Json.str(grant, "sealed"))
        XCTAssertNil(Proofs.openGrant(sessionKey: t, transcript: key, sealed: grant["sealed"]), "another key opens nothing")
        XCTAssertNil(Proofs.openGrant(sessionKey: key, transcript: t, sealed: 42.0))
        let roles = part("roles")
        XCTAssertEqual(Proofs.role(kind: "company", user: 0), Json.str(roles, "company"))
        XCTAssertEqual(Proofs.role(kind: "personal", user: 2), Json.str(roles, "personal2"))
    }

    func testWhatThePhoneSaysAboutItselfIsTheDesktops() throws {
        let inputs = part("inputs"), about = part("about")
        let marks = try XCTUnwrap(part("marks")["ios"] as? JSONObject)
        XCTAssertEqual(AboutPhone.mark(of: Json.str(marks, "value")!), Json.str(marks, "mark"))
        let key = hexBytes(Json.str(inputs, "sessionKey")!), t = hexBytes(Json.str(inputs, "transcript")!)
        let plain = try Json.object(Json.str(about, "plain")!)
        XCTAssertEqual(AboutPhone.seal(sessionKey: key, transcript: t, have: plain["have"] as? [String] ?? [], mark: Json.str(plain, "mark")), Json.str(about, "sealed"))
        XCTAssertNil(AboutPhone.seal(sessionKey: key, transcript: t, have: [], mark: nil), "nothing to say, nothing sealed")
    }

    /// The mark's value is made once and stays in the store; a store that does not keep it gives no mark.
    func testTheMarkStaysTheSameInOneStore() {
        final class Forgetful: StringStore { func get(_ key: String) -> String? { nil }; func put(_ key: String, _ value: String?) {} }
        let store = MemoryStore()
        let mark = AboutPhone.mark(store: store)
        XCTAssertEqual(mark?.count, 43)
        XCTAssertEqual(AboutPhone.mark(store: store), mark)
        XCTAssertNotEqual(AboutPhone.mark(store: MemoryStore()), mark, "another iPhone has another")
        XCTAssertNil(AboutPhone.mark(store: Forgetful()))
    }

    func testWhatAGrantGivesThePhone() throws {
        let keys = part("keys"), inputs = part("inputs")
        let plain = try Json.object(Json.str(part("grant"), "plain")!)
        let company = Json.str(keys, "company")!, phone = Json.str(keys, "phone")!
        var grant = plain
        grant["company"] = ["key": ["pub": company, "pkcs8": "MC4CAQAwBQYDK2VwBCIEIMHBwcHB"] as JSONObject, "name": " Teydra\u{7} Lab "] as JSONObject
        grant["devices"] = [["kind": "pc", "key": Json.str(keys, "pc")!, "name": "Studio", "ref": "dev_pc", "addresses": ["http://192.168.1.5:47911", "ftp://x"]] as JSONObject,
                            ["kind": "phone", "key": phone, "ref": "dev_0123456789abcdefghij"] as JSONObject,
                            ["kind": "pc", "key": Crypto.b64url(Crypto.ed25519Public(seed: Bytes(repeating: 9, count: 32))), "ref": "dev_gone"] as JSONObject] as [Any]
        grant["removed"] = [["key": Crypto.b64url(Crypto.ed25519Public(seed: Bytes(repeating: 9, count: 32)))] as JSONObject] as [Any]
        let member = try XCTUnwrap(Membership.of(grant, myPub: phone))
        XCTAssertEqual(member.companyId, Json.str(part("codes"), "companyId"))
        XCTAssertEqual(member.companyName, "Teydra Lab", "control characters and outer spaces go")
        XCTAssertEqual(member.user, 2)
        XCTAssertEqual(member.device, 3)
        XCTAssertEqual(member.privateKey, "MC4CAQAwBQYDK2VwBCIEIMHBwcHB")
        let pcs = Membership.pcs(grant)
        XCTAssertEqual(pcs.map { $0.deviceId }, ["dev_pc"], "only PCs no removal names")
        XCTAssertEqual(pcs.first?.addresses, ["http://192.168.1.5:47911"], "only addresses the direct way can dial")
        XCTAssertEqual(pcs.first?.fingerprint, Crypto.fingerprint(Crypto.fromB64url(Json.str(keys, "pc")!)!))
        XCTAssertNil(Membership.of(grant, myPub: Json.str(keys, "pc")!), "a grant for another phone is no grant")
        var numbers = grant; numbers["me"] = ["user": 2, "device": 4] as JSONObject
        XCTAssertNil(Membership.of(numbers, myPub: phone), "me must be the certificate's")
        var row = grant; row["row"] = ["device": ["key": Json.str(keys, "pc")!] as JSONObject, "by": "x", "sig": "y"] as JSONObject
        XCTAssertNil(Membership.of(row, myPub: phone), "the row must be this phone's")
        var otherCompany = grant; otherCompany["company"] = ["key": ["pub": Json.str(keys, "pc")!] as JSONObject] as JSONObject
        XCTAssertNil(Membership.of(otherCompany, myPub: phone), "the certificate must be by the company key named")
        let stored = member.json
        XCTAssertNil(stored["pkcs8"]); XCTAssertFalse(Json.write(stored).contains("MC4CAQ"), "the private key never goes into the stored JSON")
        let back = try XCTUnwrap(Membership.read(try Json.object(Json.write(stored)), privateKey: member.privateKey))
        XCTAssertEqual(back, member)
        XCTAssertNil(Membership.read(["pub": company] as JSONObject, privateKey: nil))
        _ = inputs
    }

    func testTheOneFrameSetIsTheDesktops() throws {
        let f = frameVectors()
        let toPc = hexBytes(Json.str(f, "clientToServerKey")!), toPhone = hexBytes(Json.str(f, "serverToClientKey")!)
        let fromPhone = f["fromPhone"] as! [Any], fromPc = f["fromPc"] as! [Any]
        XCTAssertEqual(fromPhone.count, 7)
        for (i, item) in fromPhone.enumerated() {
            let row = item as! JSONObject
            let plain = Json.str(row, "plain")!
            var frame = Bytes()
            for k in 0..<8 { frame.append(UInt8((UInt64(i) >> UInt64(56 - 8 * k)) & 0xff)) }
            frame += try Crypto.seal(key: toPc, counter: UInt64(i), plain: Crypto.utf8(plain))
            XCTAssertEqual(Crypto.hex(frame), Json.str(row, "hex"), "phone frame \(i) (\(Json.str(row, "kind")!))")
            XCTAssertEqual(Json.write(try Json.object(plain)), Json.write(try Json.object(Json.write(try Json.object(plain)))), "it reads and writes back")
        }
        for (i, item) in fromPc.enumerated() {
            let row = item as! JSONObject
            let raw = hexBytes(Json.str(row, "hex")!)
            let opened = Crypto.open(key: toPhone, counter: UInt64(i), sealed: raw, offset: 8, length: raw.count - 8)
            XCTAssertEqual(opened.map(Crypto.string), Json.str(row, "plain"), "PC frame \(i) (\(Json.str(row, "kind")!))")
        }
    }
}
