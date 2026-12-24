// Owns: KeptDictations – a dictation not sent yet stays, is offered again, and goes only when it was sent or discarded.
import XCTest
@testable import AutarkCore

final class KeptDictationsTests: XCTestCase {
    private var root = FileManager.default.temporaryDirectory.appendingPathComponent("autark-kept", isDirectory: true)
    private var kept: KeptDictations { KeptDictations(folder: root.appendingPathComponent("Dictations", isDirectory: true)) }

    override func setUpWithError() throws {
        root = FileManager.default.temporaryDirectory.appendingPathComponent("autark-kept-" + UUID().uuidString, isDirectory: true)
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
    }

    override func tearDownWithError() throws { try FileManager.default.removeItem(at: root) }

    // The recorder may not have written the final lengths yet.
    private var header: Data {
        var bytes = Data("RIFF".utf8)
        bytes.append(Data(repeating: 0, count: 4))
        bytes.append(Data("WAVEfmt ".utf8))
        bytes.append(Data([16, 0, 0, 0]))
        bytes.append(Data(repeating: 0, count: 16))
        bytes.append(Data("data".utf8))
        bytes.append(Data(repeating: 0, count: 4))
        return bytes
    }

    func testEvenAShortTakeWithAnUnfinishedHeaderStays() throws {
        let file = try kept.file(for: "ios-short")
        try (header + Data([1, 2])).write(to: file)
        kept.dropIfEmpty("ios-short")
        XCTAssertEqual(kept.unsent().map { $0.clientId }, ["ios-short"])
    }

    /// A take of `seconds` as iOS leaves it: the header, then the sound.
    private func record(_ clientId: String, seconds: Int, at: TimeInterval, fill: UInt8 = 0) throws {
        let file = try kept.file(for: clientId)
        try (header + Data(repeating: fill, count: seconds * KeptDictations.bytesPerSecond)).write(to: file)
        try FileManager.default.setAttributes([.modificationDate: Date(timeIntervalSince1970: at)], ofItemAtPath: file.path)
    }

    func testANewDictationLeavesTheUnsentOne() throws {
        XCTAssertEqual(kept.unsent(), [])
        try record("ios-first", seconds: 42, at: 1_000, fill: 1)
        try record("ios-second", seconds: 3, at: 2_000, fill: 2)

        let unsent = kept.unsent() // read from the disk alone, as after a restart
        XCTAssertEqual(unsent.map { $0.clientId }, ["ios-second", "ios-first"], "the newest first, each under its own client id")
        XCTAssertEqual(unsent.map { $0.seconds }, [3, 42])
        XCTAssertEqual(try unsent.map { try Data(contentsOf: $0.file).last }, [2, 1], "each with its own sound")
    }

    func testOnlyTheSentOrDiscardedOneGoes() throws {
        try record("ios-first", seconds: 1, at: 1_000)
        try record("ios-second", seconds: 1, at: 2_000)
        kept.drop("ios-second")
        XCTAssertEqual(kept.unsent().map { $0.clientId }, ["ios-first"], "the older one is offered next")
        kept.drop("ios-second")
        kept.drop("ios-first")
        XCTAssertEqual(kept.unsent(), [])
    }

    func testAFileWithoutSoundIsNoTake() throws {
        try header.write(to: try kept.file(for: "ios-empty"))
        XCTAssertEqual(kept.unsent(), [])
        try record("ios-first", seconds: 1, at: 1_000)
        for clientId in ["ios-empty", "ios-first", "ios-missing"] { kept.dropIfEmpty(clientId) }
        XCTAssertEqual(try FileManager.default.contentsOfDirectory(atPath: kept.folder.path), ["ios-first.wav"], "only the empty one goes")
    }

    func testTheRecordingOfAnEarlierVersionIsTakenOver() throws {
        let old = root.appendingPathComponent("autark-dictation.wav")
        kept.adopt(old) // there is none
        XCTAssertEqual(kept.unsent(), [])
        try Data(repeating: 7, count: 5 * KeptDictations.bytesPerSecond).write(to: old)
        kept.adopt(old)
        XCTAssertFalse(FileManager.default.fileExists(atPath: old.path))
        XCTAssertEqual(kept.unsent().map { $0.seconds }, [5])
        XCTAssertTrue(kept.unsent()[0].clientId.hasPrefix("ios-"), "a client id of its own, so the PC makes one to-do of it")
    }

    /// The sweep at a start takes no unsent dictation, however old, wherever it is pointed.
    func testTheLeftoverSweepTakesNone() throws {
        try record("ios-first", seconds: 1, at: 1_000)
        XCTAssertEqual(TempLeftovers.sweep(root), 0)
        XCTAssertEqual(TempLeftovers.sweep(kept.folder), 0)
        XCTAssertEqual(kept.unsent().count, 1)
    }
}
