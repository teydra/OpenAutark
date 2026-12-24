// Owns: what a person's device list (My ID) lets in as a key, a signature, a join value, an entry and a proof (PersonKeys, PersonPoint,
// PersonEntries, PersonProof): everything in them comes from other devices, so it is taken as made by somebody who wants to get in. The
// cases of the desktop's test/unit/person/entries.test.ts and proof.test.ts that person-v1.json does not hold. Never: a network test.
import Foundation
import XCTest
@testable import AutarkCore

final class PersonEntryTests: XCTestCase {
    private let R = person("R"), A = person("A"), B = person("B"), C = person("C"), X = person("X")

    /// One entry of each kind as another device sends it, the removal once with somebody who stays and once without.
    private var good: [JSONObject] { [openLine(R, A), addLine(R, A, B), removeLine(R, A, [B.key], [C.key]), removeLine(R, A, [B.key, C.key].sorted()), leaveLine(R, A)] }

    /// The same with another value in one field; nil takes the field out.
    private func but(_ line: JSONObject, _ field: String, _ value: Any?) -> JSONObject {
        var line = line
        line[field] = value
        return line
    }
    private func kind(_ line: JSONObject) -> String { Json.str(line, "t") ?? "?" }

    // MARK: the shape of an entry

    func testTheFourEntriesHoldAsTheyAre() {
        for line in good {
            for one in [line, overTheLine(line)] { XCTAssertEqual(PersonEntry(one).map { Json.write($0.json) }, Json.write(line), kind(line)) }
        }
    }

    func testAnEntryHasItsFieldsAndNoOther() {
        for line in good {
            for name in ["at", "date", "time", "addedAt", "name", "number", "__proto__"] { XCTAssertNil(PersonEntry(but(line, name, 1_790_000_000_000.0)), "\(kind(line)) with \(name)") }
            XCTAssertNil(PersonEntry(but(line, "at", NSNull())), "also when there is nothing in it")
            for name in line.keys {
                XCTAssertNil(PersonEntry(but(line, name, nil)), "\(kind(line)) without \(name)")
                XCTAssertNil(PersonEntry(but(but(line, name, nil), "extra", line[name])), "\(kind(line)) with another name for \(name)")
            }
        }
    }

    func testOneChangedFieldAndNoSignatureFits() {
        for line in good {
            for (name, value) in line where name != "t" {
                let other = ["join": joinOf("other"), "yes": X.sign("something").text, "sig": X.sign("something").text][name] ?? X.text
                XCTAssertNil(PersonEntry(but(line, name, value is [String] ? [other] : other as Any)), "\(kind(line)).\(name)")
            }
        }
    }

    func testTheSignatureOfAnotherJoinLetsNobodyIn() {
        let real = addLine(R, A, B), join = joinOf("A B"), other = person("R2")
        func evil(_ root: Named, _ by: Named, _ key: Named, _ join: String, by signer: Named? = nil) -> PersonEntry? {
            var line = real
            line["root"] = root.text
            line["by"] = by.text
            line["key"] = key.text
            line["join"] = join
            line["sig"] = (signer ?? key).sign(PersonEntry.joinText(root.key, by: by.key, key: key.key, join: join)).text
            return PersonEntry(line)
        }
        XCTAssertNotNil(evil(R, A, B, join), "the real one")
        XCTAssertNil(evil(R, A, X, join), "the yes for B, used by X")
        XCTAssertNil(evil(R, A, B, joinOf("new")), "the yes of an old join in a new one")
        XCTAssertNil(evil(other, A, B, join), "the yes for another person")
        XCTAssertNil(evil(R, C, B, join), "the yes of A as one of C")
        XCTAssertNil(evil(R, A, B, join, by: X), "the device that comes in did not sign")
        XCTAssertNil(PersonEntry(but(real, "sig", real["yes"])))
        XCTAssertNil(PersonEntry(but(real, "yes", real["sig"])))
        XCTAssertNil(PersonEntry(but(real, "sig", B.sign(PersonEntry.addText(R.key, by: A.key, key: B.key, join: join)).text)), "it signed the other text")
        XCTAssertNil(PersonEntry(but(openLine(R, A), "yes", A.sign(PersonEntry.openText(R.key, A.key)).text)), "the first device lets itself in")
        XCTAssertNil(PersonEntry(but(openLine(R, A), "sig", R.sign(PersonEntry.firstText(R.key, A.key)).text)), "and R signs for no device")
    }

    func testNobodyLetsItselfInAndThePersonIsNoDevice() {
        for (why, line) in [
            ("by itself", addLine(R, A, A)), ("R lets nobody in after the first", addLine(R, R, A)), ("R comes in", addLine(R, A, R)), ("R is the first device", openLine(R, R)),
            ("R leaves", leaveLine(R, R)), ("R removes", removeLine(R, R, [A.key])),
        ] { XCTAssertNil(PersonEntry(line), why) }
    }

    func testARemovalHasOneSpelling() {
        let two = [B.key, C.key].sorted(), one = [two[0]], other = [two[1]]
        func holds(_ out: [PersonKey], _ stay: [PersonKey] = []) -> Bool { PersonEntry(removeLine(R, A, out, stay)) != nil }
        XCTAssertTrue(holds(two))
        XCTAssertTrue(holds(one, other))
        XCTAssertFalse(holds(two.reversed()), "not sorted")
        XCTAssertFalse(holds([X.key], two.reversed()), "not sorted")
        XCTAssertFalse(holds(one + one), "twice")
        XCTAssertFalse(holds(one, other + other), "twice")
        XCTAssertFalse(holds(one, one), "out and stay")
        XCTAssertFalse(holds([], one), "nobody is out")
        XCTAssertFalse(holds([A.key]), "to go oneself is leave")
        XCTAssertFalse(holds(one, [A.key]))
        XCTAssertNil(PersonEntry(but(removeLine(R, A, two), "out", [two.map(\.text).joined(separator: ",")])), "two in one: the signed text is the same")
        let many = (0..<202).map { person("many \($0)").key }.sorted()
        XCTAssertTrue(holds(Array(many[..<201])))
        XCTAssertTrue(holds(Array(many[..<101]), Array(many[101..<201])))
        XCTAssertFalse(holds(many), "more than a list can hold")
        XCTAssertFalse(holds(Array(many[..<101]), Array(many[101...])), "also when they are split")
        XCTAssertFalse(holds([X.key], many))
    }

    func testKeysAreSortedByTheirBytes() {
        let keys = (0..<200).map { person("many \($0)").key }.sorted()
        for (a, b) in zip(keys, keys.dropFirst()) { XCTAssertTrue(Bytes(a.text.utf8).lexicographicallyPrecedes(Bytes(b.text.utf8))) }
        // "-" comes first, then the digits, the big letters, "_" and the small ones.
        XCTAssertEqual(Set(keys.compactMap { $0.text.first }.map { "-0123456789".contains($0) ? 0 : $0.isUppercase ? 1 : $0 == "_" ? 2 : 3 }).count, 4, "keys of each kind")
    }

    func testOddValuesAreRefusedAndNeverCrash() {
        let add = addLine(R, A, B), remove = removeLine(R, A, [B.key])
        let odd: [Any?] = [nil, NSNull(), 0.0, 1.0, 1, true, "", "add", [Any](), [add], JSONObject(), ["t": "add"], ["t": "toString"], ["t": ["add"]], ["t": 1.0], ["t": NSNull()], Date()]
        for value in odd { XCTAssertNil(PersonEntry(value), "\(String(describing: value))") }
        let wrong: [Any] = [NSNull(), 0.0, 5.0, true, JSONObject(), [Any](), [NSNull()], [5.0], [A.text], "", " ", String(repeating: "x", count: 100_000), "\(B.text)\n", "\n\(B.text)", "\(B.text)\0", "é"]
        for value in wrong {
            for field in ["t", "root", "by", "key", "join", "yes", "sig"] { XCTAssertNil(PersonEntry(but(add, field, value)), field) }
            XCTAssertNil(PersonEntry(but(remove, "out", value)))
            if (value as? [Any])?.isEmpty != true { XCTAssertNil(PersonEntry(but(remove, "stay", value))) }
        }
        XCTAssertNil(PersonEntry(but(remove, "out", [NSNull(), B.text] as [Any])))
        XCTAssertNil(PersonEntry(but(remove, "out", B.text)), "one key is no list")
        XCTAssertNil(PersonEntry(but(remove, "out", ["0": B.text])))
    }

    func testTheValueOfAJoin() {
        for text in [String(repeating: "A", count: 22), String(repeating: "a_-9", count: 16)] { XCTAssertEqual(PersonEntry.join(text), text) }
        let least = String(repeating: "A", count: 22)
        for value in [String(repeating: "A", count: 21), String(repeating: "A", count: 65), "\(least)=", "\(least)|", "\(least)\n", "\(least)é", "\(least),", 5.0, NSNull()] as [Any] { XCTAssertNil(PersonEntry.join(value)) }
        XCTAssertNil(PersonEntry.join(nil))
        XCTAssertNil(PersonEntry(addLine(R, A, B, join: "short")), "signed by both, and too short all the same")
    }

    // MARK: one key, one spelling

    private let letters = Array("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_")
    /// The same bytes with another last letter: its unused bits are not zero.
    private func loose(_ text: String, _ by: Int = 1) throws -> String {
        let at = try XCTUnwrap(letters.firstIndex(of: try XCTUnwrap(text.last)))
        return String(text.dropLast()) + String(letters[at + by])
    }

    func testAKeyAndASignatureHaveOneSpelling() throws {
        let key = A.text, signature = A.sign("x").text
        for by in 1...3 {
            XCTAssertEqual(Crypto.fromB64url(try loose(key, by)), Crypto.fromB64url(key), "the same bytes")
            XCTAssertNil(PersonKey(try loose(key, by)), "but not the same name")
        }
        for by in [1, 15] { XCTAssertNil(PersonSignature(try loose(signature, by))) }
        for text in ["\(key)=", "\(key.dropLast())+", "\(key.dropLast())/", " \(key)", "\(key)\n", String(key.dropFirst()), String(key.dropLast()), "\(key)A", ""] { XCTAssertNil(PersonKey(text), text) }
        for text in ["\(signature)==", "\(signature)=", "\(signature)\n", String(signature.dropLast()), "\(signature)A", ""] { XCTAssertNil(PersonSignature(text), text) }
        XCTAssertNil(PersonKey(signature))
        XCTAssertNil(PersonSignature(key))
        XCTAssertEqual(PersonKey(key)?.bytes, Crypto.fromB64url(key))
        XCTAssertEqual(PersonSignature(signature)?.bytes, Crypto.fromB64url(signature))
        // A letter that Swift takes for the same one: U+212A, the Kelvin sign, equals K.
        let name = try XCTUnwrap((0..<200).map { person("many \($0)").text }.first { $0.contains("K") })
        let twin = name.replacingOccurrences(of: "K", with: "\u{212A}")
        XCTAssertEqual(twin, name, "Swift calls them equal")
        XCTAssertNotNil(PersonKey(name))
        XCTAssertNil(PersonKey(twin))
        XCTAssertNil(PersonEntry.join(String(repeating: "\u{212A}", count: 22)))
    }

    /// 32 bytes with a small number in the lowest one, or that much below 2^255 (`from: 256`: 2^255 - 1 is `255`, 31 times 0xff, 0x7f).
    private func low(_ y: UInt8) -> Bytes { [y] + Bytes(repeating: 0, count: 31) }
    private func high(_ lowest: UInt8) -> Bytes { [lowest] + Bytes(repeating: 0xff, count: 30) + [0x7f] }
    private func mirrored(_ point: Bytes) -> Bytes { point.dropLast() + [point[31] ^ 0x80] }

    /// Every one of these fits a signature that anybody can make, or is judged differently by the libraries of two devices.
    private var oddPoints: [(String, Bytes)] {
        let ofSmallOrder = ["0100000000000000000000000000000000000000000000000000000000000000", "26e8958fc2b227b045c3f489f2ef98f0d5dfac05d3c63339b13802886d53fc05",
                            "0000000000000000000000000000000000000000000000000000000000000000", "c7176a703d4dd84fba3c0b760d10670f2a2053fa2c39ccc64ec7fd7792ac037a"].map(hexBytes) + [high(0xec)]
        // The key of A with each of the seven other points of small order added.
        let mixed = ["90281df965e49bcddc43d7004f6b857b2ff7df699fd2dfc865b470d0fed2feb2", "a51458013800809e061e494c1a0c0739f06462a61afcc952b39b0d4e9f9ddd0c",
                     "72a1a4786a62d11659ed4df1c73eaae503cf06c1f1c7c42359f8d29c12e6292c", "47551cb8acb1996c63f774fd53aed27fd27d890d178b0eb78aaa0519add8ab5e",
                     "5dd7e2069a1b643223bc28ffb0947a84d0082096602d20379a4b8f2f012d014d", "48eba7fec7ff7f61f9e1b6b3e5f3f8c60f9b9d59e50336ad4c64f2b1606222f3",
                     "7b5e5b87959d2ee9a612b20e38c1551afc30f93e0e383bdca6072d63ed19d6d3"].map(hexBytes)
        return ofSmallOrder.map { ("of small order", $0) } + (0..<19).map { ("a second spelling: 2^255-19+\($0)", high(0xed + UInt8($0))) }
            + mixed.map { ("a good one with one of small order added", $0) } + [3, 4, 5, 6, 9, 10].map { ("outside the main group", low($0)) }
            + [0xe9, 0xea].map { ("outside the main group", high($0)) } + [2, 7, 8].map { ("no point", low($0)) } + [("no point", high(0xeb))]
    }

    func testAnOddPointIsNoKeyAndBeginsNoSignature() {
        let rest = Bytes(A.sign("x").bytes[32...])
        for (why, point) in oddPoints {
            for one in [point, mirrored(point)] {
                XCTAssertFalse(PersonPoint.isPlain(one), "\(why): \(Crypto.hex(one))")
                XCTAssertNil(PersonKey(Crypto.b64url(one)), "\(why): \(Crypto.hex(one))")
                XCTAssertNil(PersonSignature(Crypto.b64url(one + rest)), "\(why): \(Crypto.hex(one))")
            }
        }
        let neighbour = hexBytes("c5176a703d4dd84fba3c0b760d10670f2a2053fa2c39ccc64ec7fd7792ac037a")
        for point in [A.key.bytes, mirrored(A.key.bytes), neighbour, mirrored(neighbour)] {
            XCTAssertNotNil(PersonKey(Crypto.b64url(point)))
            XCTAssertNotNil(PersonSignature(Crypto.b64url(point + rest)))
        }
        for i in 0..<100 { XCTAssertNotNil(PersonSignature(Crypto.b64url(Crypto.sign(seed: A.seed, message: Crypto.utf8("plain \(i)"))))) }
        XCTAssertFalse(PersonPoint.isPlain(Bytes(A.key.bytes.dropLast())))
        XCTAssertFalse(PersonPoint.isPlain([]))
    }

    /// L is the order of the group: s and s + L are two spellings of one signature.
    func testTheSecondHalfOfASignatureIsBelowTheGroupOrder() {
        let order = hexBytes("edd3f55c1a631258d69cf7a2def9de1400000000000000000000000000000010")
        let start = Bytes(A.sign("x").bytes[..<32])
        func holds(_ s: Bytes) -> Bool { PersonSignature(Crypto.b64url(start + s)) != nil }
        var below = order, above = order
        below[0] -= 1
        above[0] += 1
        XCTAssertTrue(holds(below))
        XCTAssertTrue(holds(low(0)))
        XCTAssertFalse(holds(order))
        XCTAssertFalse(holds(above))
        XCTAssertFalse(holds(Bytes(repeating: 0xff, count: 32)))
        for at in 0..<32 { // each byte counts, the higher ones more
            var s = order
            if s[at] > 0 {
                s[at] -= 1
                XCTAssertTrue(holds(Bytes(repeating: 0xff, count: at) + s[at...]), "byte \(at) smaller")
            }
            s = order
            s[at] += 1
            XCTAssertFalse(holds(Bytes(repeating: 0, count: at) + s[at...]), "byte \(at) bigger")
        }
        var real = A.sign(PersonEntry.leaveText(R.key, by: A.key)).bytes
        var carry = 0
        for i in 0..<32 {
            let sum = Int(real[32 + i]) + Int(order[i]) + carry
            real[32 + i] = UInt8(sum & 255)
            carry = sum >> 8
        }
        XCTAssertNil(PersonEntry(but(leaveLine(R, A), "sig", Crypto.b64url(real))), "the group order added to a real one")
    }

    // MARK: the proof for the meeting server

    /// A lets in "row 0", that one "row 1" and so on: `count` devices in a row.
    private func row(_ count: Int) -> [Named] { [A] + (0..<count - 1).map { person("row \($0)") } }
    private func chain(_ row: [Named]) -> PersonList { listOf([opens(R, row[0])] + zip(row, row.dropFirst()).map { lets(R, $0, $1) }) }

    func testEveryDeviceOfAListHasAProof() throws {
        let list = listOf("R:A A+B A+C B+D D+E")
        for name in ["A", "B", "C", "D", "E"] {
            let own = person(name).key, proof = try XCTUnwrap(PersonProof(of: own, in: list), name)
            XCTAssertEqual(PersonProof(proof.json, for: own), proof, name)
            XCTAssertEqual(PersonProof(overTheLine(proof.json), for: own), proof, name)
        }
        XCTAssertNil(PersonProof(of: X.key, in: list))
        XCTAssertEqual(PersonProof(of: person("E").key, in: list)?.links.count, 4)
        XCTAssertNotNil(PersonProof(of: B.key, in: listOf("R:A A+B A-B")), "it shows that the device was in once, not that it is")
    }

    func testThirtyTwoDevicesInARowAndNoMore() throws {
        let row = row(PersonProof.maxLinks + 1), list = chain(row)
        let last = row[PersonProof.maxLinks - 1].key
        XCTAssertNotNil(PersonProof(try XCTUnwrap(PersonProof(of: last, in: list)).json, for: last))
        XCTAssertNil(PersonProof(of: row[PersonProof.maxLinks].key, in: list))
        let links = list.entries.compactMap { entry -> JSONObject? in
            switch entry {
            case .open(let e): return ["pub": e.key.text, "sig": e.yes.text]
            case .add(let e): return ["pub": e.key.text, "sig": e.yes.text, "join": e.join]
            case .remove, .leave: return nil
            }
        }
        XCTAssertNotNil(PersonProof(["root": R.text, "links": Array(links.dropLast())], for: last), "this way of writing it is right")
        XCTAssertNil(PersonProof(["root": R.text, "links": links], for: row[PersonProof.maxLinks].key))
    }

    func testAProofThatIsChangedInAnyPlaceIsRefused() throws {
        let proof = try XCTUnwrap(PersonProof(of: C.key, in: chain([A, B, C]))).json
        let links = try XCTUnwrap(proof["links"] as? [JSONObject])
        func holds(_ links: Any?, root: Any? = nil) -> Bool { PersonProof(but(but(proof, "links", links), "root", root ?? R.text), for: C.key) != nil }
        XCTAssertTrue(holds(links))
        for (why, one) in [
            ("another device's", Array(links[..<2])), ("a step left out", [links[0], links[2]]), ("the first step left out", Array(links[1...])),
            ("steps the other way round", [links[1], links[0], links[2]]), ("no steps", []), ("a step that is nothing", [NSNull()] + links), ("the last one is nothing", links + [NSNull()]),
            ("a signature by the device itself", [["pub": C.text, "sig": C.sign(PersonEntry.openText(R.key, C.key)).text]]),
            ("a signature by a stranger", links[..<2] + [but(links[2], "sig", X.sign(PersonEntry.addText(R.key, by: B.key, key: C.key, join: joinOf("B C"))).text)]),
        ] as [(String, [Any])] { XCTAssertFalse(holds(one), why) }
        XCTAssertFalse(holds(["0": links[0]]), "links is no list")
        XCTAssertFalse(holds(nil), "no links")
        XCTAssertFalse(holds(links, root: X.text), "another person")
        XCTAssertFalse(holds(links, root: NSNull()))
        XCTAssertNil(PersonProof(["links": links], for: C.key), "no person")
        for (at, link) in links.enumerated() {
            for (field, value) in link {
                let text = try XCTUnwrap(value as? String)
                let wrong: [Any?] = [nil, NSNull(), 5.0, "", String(text.dropLast()), text + "A", text + "=", (text.hasPrefix("A") ? "B" : "A") + text.dropFirst(), String(repeating: "A", count: 500), [text], " "]
                for (i, other) in wrong.enumerated() {
                    var steps = links
                    steps[at] = but(link, field, other)
                    XCTAssertFalse(holds(steps), "links[\(at)].\(field), change \(i)")
                }
            }
        }
        for value in [nil, NSNull(), 0.0, "", "proof", [Any](), [proof], JSONObject()] as [Any?] { XCTAssertNil(PersonProof(value, for: C.key)) }
    }

    func testAProofIsJudgedByTheOneSpelling() throws {
        let proof = try XCTUnwrap(PersonProof(of: B.key, in: chain([A, B]))).json
        let links = try XCTUnwrap(proof["links"] as? [JSONObject]), signature = try XCTUnwrap(links[1]["sig"] as? String)
        XCTAssertNil(PersonProof(but(proof, "root", try loose(R.text)), for: B.key), "another spelling of the root")
        XCTAssertNil(PersonProof(but(proof, "links", [but(links[0], "pub", try loose(A.text)), links[1]]), for: B.key), "another spelling of a key")
        XCTAssertNil(PersonProof(but(proof, "links", [links[0], but(links[1], "pub", try loose(B.text))]), for: B.key), "also of the last one")
        XCTAssertNil(PersonProof(but(proof, "links", [links[0], but(links[1], "sig", try loose(signature))]), for: B.key), "another spelling of a signature")
        XCTAssertNil(PersonProof(but(proof, "root", Crypto.b64url(low(1))), for: B.key), "a root of small order")
    }

    func testAProofTakesAShorterJoinValueAndLeavesOutWhatDoesNotBelong() throws {
        let proof = try XCTUnwrap(PersonProof(of: B.key, in: chain([A, B]))), json = proof.json
        let links = try XCTUnwrap(json["links"] as? [JSONObject])
        func signed(_ join: String) -> PersonProof? {
            let last: JSONObject = ["pub": B.text, "join": join, "sig": A.sign(PersonEntry.addText(R.key, by: A.key, key: B.key, join: join)).text]
            return PersonProof(["root": R.text, "links": [links[0], last]], for: B.key)
        }
        XCTAssertNotNil(signed("x"), "the server takes it, the list does not")
        XCTAssertNotNil(signed(String(repeating: "x", count: 64)))
        for join in ["", String(repeating: "x", count: 65), "x y", "x|y", "x=", "x\n", "é"] { XCTAssertNil(signed(join), "signed, but no join value: \(join)") }
        XCTAssertEqual(PersonProof(but(but(json, "more", 1.0), "links", links.map { but($0, "more", 1.0) }), for: B.key), proof)
        XCTAssertEqual(PersonProof(but(json, "links", [but(links[0], "join", "first has none"), links[1]]), for: B.key), proof)
    }

    func testTheNineDigits() {
        for i in 0..<40 {
            let long = PersonNumber.long(person("person \(i)").key), number = PersonNumber.digits(long)
            XCTAssertTrue(PersonNumber.isNumber(number))
            XCTAssertFalse(Crypto.codeOk(number), "an older kind of ID never looks like it")
            for end in 0..<10 { XCTAssertEqual(PersonNumber.isNumber("\(number.prefix(8))\(end)"), "\(number.prefix(8))\(end)" == number) }
        }
        let number = PersonNumber.digits(PersonNumber.long(R.key))
        for digits in ["", String(number.dropLast()), "\(number)0", "\(number.dropLast())x", " \(number.dropFirst())", "\(number)\n", "٣\(number.dropFirst())"] { XCTAssertFalse(PersonNumber.isNumber(digits), digits) }
    }
}
