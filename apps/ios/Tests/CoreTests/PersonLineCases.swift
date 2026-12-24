// Owns: the committed cases of how a person's own devices talk with each other (apps/desktop/test/link-vectors/person-line-v1.json) as the
// tests here read them: keys by name, entries by number, "#12" put back into a message, and one spelling for two JSON texts that say the
// same. What the fields mean stands in apps/desktop/test/link-vectors/person-line.ts. Never: a test, a case changed or left out.
import Foundation
import XCTest
@testable import AutarkCore

/// One case: its fields, and what to say when it does not hold.
struct LineCase {
    let group: String
    let it: JSONObject

    var name: String { "\(group): \(it["name"] as? String ?? "?")" }
    func text(_ field: String) -> String { it[field] as? String ?? "" }
    func names(_ field: String) -> [String] { it[field] as? [String] ?? [] }
    func numbers(_ field: String) -> [Int] { (it[field] as? [Any] ?? []).compactMap(LineCases.whole) }
    func rows(_ field: String) -> [JSONObject] { it[field] as? [JSONObject] ?? [] }
    func object(_ field: String) -> JSONObject { it[field] as? JSONObject ?? [:] }
}

enum LineCases {
    static let file: JSONObject = (try? Json.object(PersonLineVectors.json)) ?? [:]
    static let begin: Int64 = moment(file["begin"]) ?? 0
    /// The entries as they stand in the file, and as this app reads them.
    static let lines: [JSONObject] = (file["entries"] as? [JSONObject] ?? []).compactMap { $0["entry"] as? JSONObject }
    static let ids: [String] = (file["entries"] as? [JSONObject] ?? []).compactMap { $0["id"] as? String }
    static let entries: [PersonEntry?] = lines.map { PersonEntry($0) }
    private static let places: [String: Int] = Dictionary(uniqueKeysWithValues: ids.enumerated().map { ($1, $0) })

    /// Every case of a group. Fewer than the group had when these tests were written means that some were lost on the way here.
    static func of(_ group: String, atLeast count: Int, file: StaticString = #filePath, line: UInt = #line) -> [LineCase] {
        let cases = (LineCases.file[group] as? [JSONObject] ?? []).map { LineCase(group: group, it: $0) }
        XCTAssertGreaterThanOrEqual(cases.count, count, "cases of \(group)", file: file, line: line)
        return cases
    }

    // MARK: numbers

    static func whole(_ value: Any?) -> Int? { moment(value).map { Int($0) } }
    static func moment(_ value: Any?) -> Int64? {
        switch value {
        case let double as Double: return Int64(double)
        case let int as Int: return Int64(int)
        case let long as Int64: return long
        default: return nil
        }
    }

    // MARK: entries by number

    static func list(_ numbers: [Int]) throws -> [PersonEntry] { try numbers.map { try found(entries[$0]) } }
    /// The numbers of these entries; -1 for one that is not in the file.
    static func numbers(_ list: [PersonEntry]) -> [Int] { list.map { places[$0.mark] ?? -1 } }

    // MARK: messages

    /// Any JSON text, also one that is no object.
    static func read(_ text: String) throws -> Any? { (try Json.parse("[\(text)]") as? [Any])?.first }
    /// A message with the entries themselves in the place of "#12".
    static func message(_ text: String) throws -> Any? { try read(text).map(long) }
    private static func long(_ value: Any) -> Any {
        if let text = value as? String {
            guard text.hasPrefix("#"), let number = Int(text.dropFirst()), lines.indices.contains(number) else { return text }
            return lines[number]
        }
        if let list = value as? [Any] { return list.map(long) }
        if let object = value as? JSONObject { return object.mapValues(long) }
        return value
    }

    /// The same text for the same JSON, whatever the order of its fields and whatever a number was read as.
    static func same(_ value: Any?) -> String {
        guard let value = value else { return "nothing" }
        if let object = value as? JSONObject { return "{" + object.keys.sorted().map { "\($0): \(same(object[$0]))" }.joined(separator: ", ") + "}" }
        if let list = value as? [Any] { return "[" + list.map { same($0) }.joined(separator: ", ") + "]" }
        return Json.write((overTheLine(["it": value]) as? JSONObject)?["it"])
    }

    // MARK: names for keys

    /// A field whose rows stand under names, with the keys in their place.
    static func byKey<T>(_ rows: Any?, _ read: (Any) -> T?) -> [PersonKey: T] {
        var out = [PersonKey: T]()
        for (name, value) in rows as? JSONObject ?? [:] { if let one = read(value) { out[person(name).key] = one } }
        return out
    }
    static func byName<T>(_ rows: [PersonKey: T], _ write: (T) -> Any) -> JSONObject {
        var out = JSONObject()
        for (key, value) in rows { out[nameList([key])[0]] = write(value) }
        return out
    }

    /// What a device has noted (`beside`).
    static func kept(_ beside: JSONObject) -> PersonNotes.Kept {
        var kept = PersonNotes.Kept()
        kept.cards = byKey(beside["cards"]) { value in
            guard let card = PersonNotes.Card(value) else { return nil }
            return PersonNotes.Card(name: card.name, kind: card.kind, own: (value as? JSONObject)?["own"] as? Bool ?? false)
        }
        kept.agents = beside["agents"] as? [String: String] ?? [:]
        kept.heard = byKey(beside["heard"], moment)
        kept.told = byKey(beside["told"], moment)
        for (id, names) in beside["knows"] as? JSONObject ?? [:] { kept.knows[id] = (names as? [String] ?? []).map { person($0).key } }
        return kept
    }

    /// The same as the file writes it.
    static func written(_ kept: PersonNotes.Kept) -> JSONObject {
        ["cards": byName(kept.cards) { card in card.own ? ["name": card.name, "kind": card.kind.rawValue, "own": true] as JSONObject : card.json },
         "agents": kept.agents, "heard": byName(kept.heard) { $0 }, "told": byName(kept.told) { $0 },
         "knows": kept.knows.mapValues { keys in keys.map { nameList([$0])[0] } }]
    }

    /// An entry of `sketches`: "R:A", "A+B", "A-B,C/D", "A!", with names of any length.
    static func sketch(_ number: Int) throws -> PersonEntry {
        let text = try found((file["sketches"] as? [String])?[number]), root = person("R")
        if text.hasPrefix("R:") { return opens(root, person(String(text.dropFirst(2)))) }
        if text.hasSuffix("!") { return leaves(root, person(String(text.dropLast()))) }
        if let plus = text.firstIndex(of: "+") { return lets(root, person(String(text[..<plus])), person(String(text[text.index(after: plus)...]))) }
        let minus = try found(text.firstIndex(of: "-"))
        let sides = text[text.index(after: minus)...].split(separator: "/", omittingEmptySubsequences: false).map { side in
            side.split(separator: ",").map { person(String($0)).key }
        }
        return removes(root, person(String(text[..<minus])), sides[0], sides.count > 1 ? sides[1] : [])
    }
}
