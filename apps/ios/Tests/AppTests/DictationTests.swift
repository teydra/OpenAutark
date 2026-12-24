#if !APP_STORE
// Owns: a dictation survives Close, interruption and a late post. Only fixtures in a private folder; no microphone or PC.
import XCTest
import UIKit
import AutarkCore
@testable import Autark

@MainActor
final class DictationTests: XCTestCase {
    // One second of silence, 16 kHz 16-bit mono PCM. Unlike a few arbitrary bytes this must pass the app's WAV reader.
    private var wav: Data {
        var data = Data("RIFF".utf8)
        data.append(contentsOf: [36, 125, 0, 0])
        data.append(Data("WAVEfmt ".utf8))
        data.append(contentsOf: [16, 0, 0, 0, 1, 0, 1, 0, 128, 62, 0, 0, 0, 125, 0, 0, 2, 0, 16, 0])
        data.append(Data("data".utf8))
        data.append(contentsOf: [0, 125, 0, 0])
        data.append(Data(repeating: 0, count: 32_000))
        return data
    }

    private func fixture() throws -> KeptDictations {
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        addTeardownBlock { try FileManager.default.removeItem(at: folder) }
        let kept = KeptDictations(folder: folder)
        try wav.write(to: kept.file(for: "ios-first"))
        _ = try XCTUnwrap(kept.unsent().first)
        return kept
    }

    func testCloseWhileRecordingKeepsBothTakesUntilExplicitDiscard() throws {
        let kept = try fixture()
        let dictation = Dictation(kept: kept)
        dictation.appear()
        dictation.started("ios-second")
        let file = try kept.file(for: "ios-second")
        try wav.write(to: file)
        dictation.disappear() // Close
        dictation.disappear() // onDisappear
        XCTAssertFalse(dictation.recording)
        XCTAssertEqual(kept.unsent().count, 2)
        XCTAssertEqual(try Data(contentsOf: file), wav)
        dictation.appear()
        defer { dictation.disappear() }
        if dictation.take?.clientId != "ios-second" { dictation.nextTake() }
        XCTAssertTrue(dictation.ready)
        dictation.discard()
        XCTAssertEqual(kept.unsent().map(\.clientId), ["ios-first"])
    }

    func testInterruptedBytesStayButCannotBeSentOrHideAnOlderTake() async throws {
        let kept = try fixture()
        let dictation = Dictation(kept: kept)
        dictation.appear()
        defer { dictation.disappear() }
        let file = try kept.file(for: "ios-partial")
        let partial = Data("RIFF".utf8)
        try partial.write(to: file)
        dictation.started("ios-partial")
        dictation.interrupted(file: try kept.file(for: "ios-first")) // stale finish callback
        XCTAssertTrue(dictation.recording)
        dictation.interrupted(file: file)
        XCTAssertFalse(dictation.recording)
        XCTAssertFalse(dictation.ready)
        XCTAssertEqual(dictation.take?.clientId, "ios-partial")
        let sheet = try XCTUnwrap(dictation.sheet)
        let dismiss = await dictation.send(from: sheet) { _, _, _, _ in
            XCTFail("An unreadable recording must not be handed off")
            return true
        }
        XCTAssertFalse(dismiss)
        dictation.nextTake()
        XCTAssertEqual(dictation.take?.clientId, "ios-first")
        XCTAssertTrue(dictation.ready)
        XCTAssertEqual(try Data(contentsOf: file), partial)
    }

    func testLatePostCannotDismissReopenedSheetOrUnlockItsScreen() async throws {
        let kept = try fixture()
        let first = Dictation(kept: kept)
        let reopened = Dictation(kept: kept)
        first.appear()
        defer { first.disappear(); reopened.disappear() }
        let sheet = try XCTUnwrap(first.sheet)
        let dismiss = await first.send(from: sheet) { _, _, id, onKept in
            XCTAssertEqual(id, "ios-first")
            onKept()
            first.disappear()
            try self.wav.write(to: kept.file(for: "ios-second"))
            reopened.appear()
            reopened.started("ios-second")
            return true
        }
        XCTAssertFalse(dismiss)
        XCTAssertTrue(reopened.recording)
        XCTAssertTrue(UIApplication.shared.isIdleTimerDisabled)
        XCTAssertEqual(kept.unsent().map(\.clientId), ["ios-second"])
    }

    func testFailedHandoffAfterReopeningSameObjectDoesNotChangeNewSheet() async throws {
        let kept = try fixture()
        let dictation = Dictation(kept: kept)
        dictation.appear()
        defer { dictation.disappear() }
        let sheet = try XCTUnwrap(dictation.sheet)
        let dismiss = await dictation.send(from: sheet) { _, _, _, _ in
            dictation.disappear()
            dictation.appear()
            dictation.started("ios-second")
            throw CocoaError(.fileWriteOutOfSpace)
        }
        XCTAssertNotEqual(dictation.sheet, sheet)
        XCTAssertFalse(dismiss)
        XCTAssertTrue(dictation.recording)
        XCTAssertEqual(dictation.line, "Listening…")
        XCTAssertEqual(kept.unsent().map(\.clientId), ["ios-first"])
    }
}
#endif
