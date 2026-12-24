// Owns: that My ID and the companies stand apart in this app, read from its source: as long as My ID is off nothing outside its own files
// names anything of it, so no company's connection can wait for it, carry its key or end with it; its key and record know no place of a
// company; and none of its files writes a log. Whoever connects it to the app adds the names that may be used, with their tests.
import XCTest

final class PersonApartTests: XCTestCase {
    /// What the rest of the app may name of My ID. Nothing yet: PersonSwitch is off.
    private static let mayBeNamed: Set<String> = []

    /// Every Swift file of the app by its path, without the lines that are only a comment.
    private func sources() throws -> [(name: String, code: String)] {
        let root = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().appendingPathComponent("Autark")
        guard let walker = FileManager.default.enumerator(at: root, includingPropertiesForKeys: nil) else { throw XCTSkip("no source folder at \(root.path)") }
        var found: [(name: String, code: String)] = []
        for case let file as URL in walker where file.pathExtension == "swift" {
            let lines = try String(contentsOf: file, encoding: .utf8).split(whereSeparator: \.isNewline)
            found.append((file.lastPathComponent, lines.filter { !$0.trimmingCharacters(in: .whitespaces).hasPrefix("//") }.joined(separator: "\n")))
        }
        return found
    }

    private func matches(_ pattern: String, in text: String) throws -> [String] {
        let whole = NSRange(text.startIndex..., in: text)
        return try NSRegularExpression(pattern: pattern).matches(in: text, range: whole).compactMap { Range($0.range(at: 1), in: text).map { String(text[$0]) } }
    }

    private func own(_ name: String) -> Bool { name.hasPrefix("Person") }

    func testNothingElseInTheAppNamesMyId() throws {
        let all = try sources()
        let types = Set(try all.filter { own($0.name) }.flatMap { try matches(#"\b(?:struct|class|enum|protocol|typealias)\s+(Person\w+)"#, in: $0.code) })
        XCTAssertTrue(types.isSuperset(of: ["PersonSwitch", "PersonStore", "PersonSpeaker", "PersonRecord", "PersonMeeting"]), "the source was not read")
        XCTAssertGreaterThan(all.filter { !own($0.name) }.count, 50, "the source was not read")
        for file in all where !own(file.name) {
            let named = Set(try matches(#"\b(Person\w+)\b"#, in: file.code)).intersection(types).subtracting(Self.mayBeNamed)
            XCTAssertEqual(named.sorted(), [], file.name)
            XCTAssertFalse(file.code.contains("autark.my-id"), file.name)
        }
    }

    func testItsKeyAndRecordKnowNoPlaceOfACompany() throws {
        let own = try sources().filter { ["PersonVault.swift", "PersonFiles.swift", "PersonOwn.swift", "PersonRecord.swift", "PersonStore.swift", "PersonPlace.swift"].contains($0.name) }
        XCTAssertEqual(own.count, 6)
        for file in own {
            XCTAssertEqual(try matches(#"\b(KeychainStore|StringStore|PairKeys|UserDefaults|kSecAttrAccessGroup)\b"#, in: file.code), [], file.name)
        }
        let place = try XCTUnwrap(own.first { $0.name == "PersonPlace.swift" }).code
        XCTAssertTrue(place.contains("\"com.teydralab.autark.my-id\""), "a keychain service of its own")
        XCTAssertTrue(place.contains("kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly"), "for this device only")
    }

    /// The build for a phone has nothing that could put the private key into a file.
    func testWhatStandsInForTheKeychainIsBuiltForTheSimulatorOnly() throws {
        let parts = try XCTUnwrap(try sources().first { $0.name == "PersonPlace.swift" }).code.components(separatedBy: "#if targetEnvironment(simulator)")
        XCTAssertEqual(parts.count, 2)
        let split = try XCTUnwrap(parts.last).components(separatedBy: "#else")
        XCTAssertEqual(split.count, 2)
        XCTAssertTrue(split[0].contains("StandIn: PersonVault") && !split[0].contains("#endif"), "the simulator's part")
        let phone = parts[0] + (split.last ?? "")
        XCTAssertTrue(phone.contains("simulator = false") && phone.contains("-> PersonVault? { nil }"))
        XCTAssertEqual(try matches(#"(\bStandIn\b|contentsOfDirectory|"keys"|\.write\()"#, in: phone), [])
        XCTAssertEqual(try matches(#"(PersonFolder\()"#, in: phone).count, 1, "the folder of the record, which holds no private key")
    }

    func testNoneOfItsFilesWritesALog() throws {
        for file in try sources() where own(file.name) {
            XCTAssertEqual(try matches(#"\b(print|debugPrint|dump|NSLog|os_log|Logger|OSLog|FileHandle\.standardError)\b"#, in: file.code), [], file.name)
        }
    }
}
