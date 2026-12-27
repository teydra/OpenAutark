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
            for one in [line, overTheLine(line)] as [Any?] { XCTAssertEqual(PersonEntry(one).map { Json.write($0.json) }, Json.write(line), kind(line)) }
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

    // MARK: odd points and odd signatures

    /// 32 bytes with a small number in the lowest one, or with this lowest byte just under 2^255.
    private func low(_ y: UInt8) -> Bytes { [y] + Bytes(repeating: 0, count: 31) }
    private func high(_ lowest: UInt8) -> Bytes { [lowest] + Bytes(repeating: 0xff, count: 30) + [0x7f] }
    private func mirrored(_ point: Bytes) -> Bytes {
        var point = point
        point[31] ^= 0x80
        return point
    }
    /// The library of another device, whatever it may say.
    private let takesAll: PersonKey.Library = { _, _, _ in true }

    /// The points of small order: a signature that fits one of them anybody can make.
    private var ofSmallOrder: [Bytes] {
        ["26e8958fc2b227b045c3f489f2ef98f0d5dfac05d3c63339b13802886d53fc05", "c7176a703d4dd84fba3c0b760d10670f2a2053fa2c39ccc64ec7fd7792ac037a"].map(hexBytes)
            + [low(0), low(1), high(0xec)]
    }
    /// All of these pass as the spelling of a key, but nothing is signed with one.
    private var outside: [(String, Bytes)] {
        // The key of A with each of the seven others of small order added.
        let mixed = ["90281df965e49bcddc43d7004f6b857b2ff7df699fd2dfc865b470d0fed2feb2", "a51458013800809e061e494c1a0c0739f06462a61afcc952b39b0d4e9f9ddd0c",
                     "72a1a4786a62d11659ed4df1c73eaae503cf06c1f1c7c42359f8d29c12e6292c", "47551cb8acb1996c63f774fd53aed27fd27d890d178b0eb78aaa0519add8ab5e",
                     "5dd7e2069a1b643223bc28ffb0947a84d0082096602d20379a4b8f2f012d014d", "48eba7fec7ff7f61f9e1b6b3e5f3f8c60f9b9d59e50336ad4c64f2b1606222f3",
                     "7b5e5b87959d2ee9a612b20e38c1551afc30f93e0e383bdca6072d63ed19d6d3"].map(hexBytes)
        let numbers: [UInt8] = [3, 4, 5, 6, 9, 10]
        var out = mixed.map { ("a good one with one of small order added", $0) }
        out += numbers.map { ("outside the main group", low($0)) }
        out += [("outside the main group", high(0xe9)), ("outside the main group", high(0xea))]
        out += [("no point", low(2)), ("no point", low(7)), ("no point", low(8)), ("no point", high(0xeb))]
        return out
    }

    func testAPointOfSmallOrderIsNoKeyAndBeginsNoSignature() {
        let rest = Bytes(A.sign("x").bytes.suffix(32))
        let second = (0..<19).map { high(0xed + UInt8($0)) } // 2^255-19 and above: a second spelling of a small number
        for point in ofSmallOrder + second {
            for one in [point, mirrored(point)] {
                XCTAssertNil(PersonKey(Crypto.b64url(one)), Crypto.hex(one))
                XCTAssertNil(PersonSignature(Crypto.b64url(one + rest)), Crypto.hex(one))
            }
        }
        for point in second { XCTAssertFalse(PersonPoint.isInMainGroup(point), Crypto.hex(point)) }
        for one in [Bytes(), Bytes(A.key.bytes.dropLast()), A.key.bytes + [0]] {
            XCTAssertFalse(PersonPoint.isPlain(one))
            XCTAssertFalse(PersonPoint.isInMainGroup(one))
        }
        for near in ["c5176a703d4dd84fba3c0b760d10670f2a2053fa2c39ccc64ec7fd7792ac037a", "26e8958fc2b227b045c3f489f2ef98f0d5dfac05d3c63339b13802886d53fc04"] {
            XCTAssertNotNil(PersonKey(Crypto.b64url(hexBytes(near))), "one bit beside such a point")
        }
    }

    func testNothingIsSignedWithAPointOutsideTheMainGroup() throws {
        let text = PersonEntry.leaveText(R.key, by: A.key), good = A.sign(text)
        XCTAssertTrue(A.key.signed(text, good, library: takesAll))
        for (why, point) in outside {
            for one in [point, mirrored(point)] {
                XCTAssertFalse(PersonPoint.isInMainGroup(one), "\(why): \(Crypto.hex(one))")
                let key = try XCTUnwrap(PersonKey(Crypto.b64url(one)), "a spelling it is, as on the PC")
                for _ in 0..<2 { XCTAssertFalse(key.signed(text, good, library: takesAll), "\(why), as the key: \(Crypto.hex(one))") }
                let signature = try XCTUnwrap(PersonSignature(Crypto.b64url(one + good.bytes.suffix(32))))
                XCTAssertFalse(A.key.signed(text, signature, library: takesAll), "\(why), in the signature: \(Crypto.hex(one))")
            }
        }
    }

    /// The PC looks at the point of a key when the key signs. A phone that refused such a key while reading would miss a removal the PC keeps.
    func testAKeyThatIsOnlyNamedMayLieOutsideTheMainGroup() throws {
        for (why, point) in outside {
            let key = try XCTUnwrap(PersonKey(Crypto.b64url(point)))
            XCTAssertNotNil(PersonEntry(removeLine(R, A, [B.key, key].sorted())), why)
            XCTAssertNotNil(PersonEntry(removeLine(R, A, [B.key], [key])), why)
            let first: JSONObject = ["pub": key.text, "sig": R.sign(PersonEntry.openText(R.key, key)).text]
            let proof: JSONObject = ["root": R.text, "links": [first]]
            XCTAssertNotNil(PersonProof(proof, for: key), why)
        }
    }

    func testNoOrdinaryKeyAndNoOrdinarySignatureIsRefused() {
        for i in 0..<150 {
            let one = person("ordinary \(i)"), signature = one.sign("text \(i)")
            XCTAssertTrue(PersonPoint.isInMainGroup(one.key.bytes), one.text)
            XCTAssertTrue(one.key.signed("text \(i)", signature), one.text)
            XCTAssertFalse(one.key.signed("text \(i + 1)", signature), one.text)
        }
    }

    /// Half of all numbers are no point, and of the points one in eight has no small part.
    func testAPointAndItsMirrorImageShareTheAnswer() {
        var inside = 0
        for y in 2..<402 {
            var point = low(UInt8(y & 255))
            point[1] = UInt8(y >> 8)
            let holds = PersonPoint.isInMainGroup(point)
            XCTAssertEqual(PersonPoint.isInMainGroup(mirrored(point)), holds, "\(y)")
            if holds { inside += 1 }
        }
        XCTAssertTrue((10...45).contains(inside), "\(inside) of 400, about 25 are expected")
        XCTAssertTrue(PersonPoint.isInMainGroup(low(1)), "the neutral point, which is no key all the same")
    }

    /// L is the order of the group: s and s + L are two spellings of one signature.
    func testTheSecondHalfOfASignatureIsBelowTheGroupOrder() throws {
        let order = hexBytes("edd3f55c1a631258d69cf7a2def9de1400000000000000000000000000000010")
        let text = PersonEntry.leaveText(R.key, by: C.key), good = C.sign(text).bytes
        func holds(_ s: Bytes) -> Bool { PersonSignature(Crypto.b64url(Bytes(good.prefix(32)) + s)).map { C.key.signed(text, $0, library: takesAll) } == true }
        var below = order, above = order
        below[0] -= 1
        above[0] += 1
        XCTAssertTrue(holds(below))
        XCTAssertTrue(holds(low(0)))
        XCTAssertFalse(holds(order))
        XCTAssertFalse(holds(above))
        XCTAssertFalse(holds(Bytes(repeating: 0xff, count: 32)))
        for at in 0..<32 { // each byte counts, the higher ones more
            if order[at] > 0 {
                var s = order
                s[at] -= 1
                for lower in 0..<at { s[lower] = 0xff }
                XCTAssertTrue(holds(s), "byte \(at) smaller")
            }
            var s = order
            s[at] += 1
            for lower in 0..<at { s[lower] = 0 }
            XCTAssertFalse(holds(s), "byte \(at) bigger")
        }
        XCTAssertFalse(PersonPoint.isBelowOrder(Bytes(order.dropLast())))
        var twice = good, carry = 0 // the group order added to a real one
        for i in 0..<32 {
            let sum = Int(twice[32 + i]) + Int(order[i]) + carry
            twice[32 + i] = UInt8(sum & 255)
            carry = sum >> 8
        }
        let signature = try XCTUnwrap(PersonSignature(Crypto.b64url(twice)), "a spelling it is, as on the PC")
        XCTAssertFalse(C.key.signed(text, signature, library: takesAll))
        let line = but(leaveLine(R, C), "sig", signature.text)
        XCTAssertNil(PersonEntry(line))
        XCTAssertEqual(listOf("R:A A+B A+C").take([line], me: B.key, from: A.key)?.refused, 1)
        let held = listOf("R:A A+B A+C C!"), taken = held.take([line], me: B.key, from: A.key)
        XCTAssertEqual(taken?.list, held)
        XCTAssertEqual(taken?.refused, 0, "a known entry is not looked at again, so nothing is refused")
    }

    // MARK: the proof for the meeting server

    /// A lets in "row 0", that one "row 1" and so on: `count` devices in a row.
    private func inARow(_ count: Int) -> [Named] { [A] + (0..<count - 1).map { person("row \($0)") } }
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
        let row = inARow(PersonProof.maxLinks + 1), list = chain(row)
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
        func holds(_ links: [JSONObject], _ key: PersonKey) -> Bool { PersonProof(["root": R.text, "links": links] as JSONObject, for: key) != nil }
        XCTAssertTrue(holds(Array(links.dropLast()), last), "this way of writing it is right")
        XCTAssertFalse(holds(links, row[PersonProof.maxLinks].key))
    }

    func testAProofThatIsChangedInAnyPlaceIsRefused() throws {
        let proof = try XCTUnwrap(PersonProof(of: C.key, in: chain([A, B, C]))).json
        let links = try XCTUnwrap(proof["links"] as? [JSONObject])
        func holds(_ links: Any?, root: Any? = nil) -> Bool { PersonProof(but(but(proof, "links", links), "root", root ?? R.text), for: C.key) != nil }
        XCTAssertTrue(holds(links))
        let bySelf: JSONObject = ["pub": C.text, "sig": C.sign(PersonEntry.openText(R.key, C.key)).text]
        let byStranger = but(links[2], "sig", X.sign(PersonEntry.addText(R.key, by: B.key, key: C.key, join: joinOf("B C"))).text)
        let wrongSteps: [(String, [Any])] = [
            ("another device's", [links[0], links[1]]), ("a step left out", [links[0], links[2]]), ("the first step left out", [links[1], links[2]]),
            ("steps the other way round", [links[1], links[0], links[2]]), ("no steps", []), ("a step that is nothing", [NSNull(), links[0], links[1], links[2]]),
            ("the last one is nothing", [links[0], links[1], links[2], NSNull()]), ("a signature by the device itself", [bySelf]),
            ("a signature by a stranger", [links[0], links[1], byStranger]),
        ]
        for (why, one) in wrongSteps { XCTAssertFalse(holds(one), why) }
        XCTAssertFalse(holds(["0": links[0]]), "links is no list")
        XCTAssertFalse(holds(nil), "no links")
        XCTAssertFalse(holds(links, root: X.text), "another person")
        XCTAssertFalse(holds(links, root: NSNull()))
        XCTAssertNil(PersonProof(["links": links], for: C.key), "no person")
        for (at, link) in links.enumerated() {
            for (field, value) in link {
                let text = try XCTUnwrap(value as? String)
                let (first, rest, shorter) = (text.hasPrefix("A") ? "B" : "A", String(text.dropFirst()), String(text.dropLast()))
                let wrong: [Any?] = [nil, NSNull(), 5.0, "", shorter, "\(text)A", "\(text)=", "\(first)\(rest)", String(repeating: "A", count: 500), [text], " "]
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
            return PersonProof(["root": R.text, "links": [links[0], last]] as JSONObject, for: B.key)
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
