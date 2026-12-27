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
        dictation.discard(try XCTUnwrap(dictation.target))
        XCTAssertEqual(kept.unsent().map(\.clientId), ["ios-first"])
    }

    func testEmptyTakeInterruptedBeforeSendRunsNeverPostsTheOlderOne() async throws {
        let kept = try fixture()
        let dictation = Dictation(kept: kept)
        dictation.appear()
        defer { dictation.disappear() }
        dictation.started("ios-empty")
        let target = try XCTUnwrap(dictation.target)
        XCTAssertEqual(target.clientId, "ios-empty")
        dictation.interrupted() // the callback wins the race against the button's Task
        XCTAssertEqual(dictation.take?.clientId, "ios-first")
        XCTAssertTrue(dictation.ready)
        let dismiss = await dictation.send(target) { _, _, _, _ in
            XCTFail("Send must not fall back to a previous recording")
            return true
        }
        XCTAssertFalse(dismiss)
        XCTAssertEqual(kept.unsent().map(\.clientId), ["ios-first"])
    }

    func testSendStoppingAnEmptyTakeNeverPostsTheOlderOne() async throws {
        let kept = try fixture()
        let dictation = Dictation(kept: kept)
        dictation.appear()
        defer { dictation.disappear() }
        dictation.started("ios-empty")
        let target = try XCTUnwrap(dictation.target)
        let dismiss = await dictation.send(target) { _, _, _, _ in
            XCTFail("Stopping an empty take must not send its replacement")
            return true
        }
        XCTAssertFalse(dismiss)
        XCTAssertFalse(dictation.recording)
        XCTAssertEqual(dictation.take?.clientId, "ios-first")
        XCTAssertEqual(kept.unsent().map(\.clientId), ["ios-first"])
    }

    func testStaleButtonsCannotActOnTheNextEqualLengthTakeOrAReopenedSheet() async throws {
        let kept = try fixture()
        let first = try kept.file(for: "ios-first")
        let date = Date(timeIntervalSince1970: 1_700_000_000)
        try FileManager.default.setAttributes([.modificationDate: date], ofItemAtPath: first.path)
        try wav.write(to: kept.file(for: "ios-second"))
        let dictation = Dictation(kept: kept)
        dictation.appear()
        defer { dictation.disappear() }
        let target = try XCTUnwrap(dictation.target)
        let label = dictation.takeLabel
        XCTAssertTrue(label.contains("1 of 2"))
        XCTAssertTrue(label.contains(String(target.clientId.suffix(5))))
        dictation.nextTake()
        let other = try XCTUnwrap(dictation.target)
        XCTAssertNotEqual(target.clientId, other.clientId)
        XCTAssertTrue(dictation.takeLabel.contains("2 of 2"))
        XCTAssertTrue(dictation.takeLabel.contains(String(other.clientId.suffix(5))))
        XCTAssertTrue(dictation.takeLabel.contains(date.formatted(date: .abbreviated, time: .standard)))
        dictation.discard(target)
        XCTAssertEqual(dictation.target, other)
        let dismiss = await dictation.send(target) { _, _, _, _ in
            XCTFail("Send must not follow Next")
            return true
        }
        XCTAssertFalse(dismiss)
        dictation.disappear()
        dictation.appear()
        XCTAssertEqual(dictation.takeLabel, label)
        dictation.discard(target) // same take, different sheet
        XCTAssertEqual(kept.unsent().count, 2)
    }

    func testSendStopsOnlyTheRenderedTakeAndKeepsItUntilTheInboxHasIt() async throws {
        let kept = try fixture()
        let dictation = Dictation(kept: kept)
        dictation.appear()
        defer { dictation.disappear() }
        let stale = try XCTUnwrap(dictation.target)
        dictation.started("ios-second")
        try wav.write(to: kept.file(for: "ios-second"))
        let target = try XCTUnwrap(dictation.target)
        let staleDismiss = await dictation.send(stale) { _, _, _, _ in
            XCTFail("An old tap must not stop or post the new take")
            return true
        }
        XCTAssertFalse(staleDismiss)
        XCTAssertTrue(dictation.recording)
        let dismiss = await dictation.send(target) { _, _, id, onKept in
            XCTAssertFalse(dictation.recording)
            XCTAssertEqual(id, "ios-second")
            XCTAssertEqual(kept.unsent().count, 2)
            onKept()
            return false // offline, but stored in the inbox
        }
        XCTAssertTrue(dismiss)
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
        let target = try XCTUnwrap(dictation.target)
        XCTAssertTrue(dictation.takeLabel.contains(String(target.clientId.suffix(5))))
        XCTAssertTrue(dictation.takeLabel.contains("of 2"))
        let dismiss = await dictation.send(target) { _, _, _, _ in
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
        let target = try XCTUnwrap(first.target)
        let dismiss = await first.send(target) { _, _, id, onKept in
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
        let target = try XCTUnwrap(dictation.target)
        let dismiss = await dictation.send(target) { _, _, _, _ in
            dictation.disappear()
            dictation.appear()
            dictation.started("ios-second")
            throw CocoaError(.fileWriteOutOfSpace)
        }
        XCTAssertNotEqual(dictation.sheet, target.sheet)
        XCTAssertFalse(dismiss)
        XCTAssertTrue(dictation.recording)
        XCTAssertEqual(dictation.line, "Listening…")
        XCTAssertEqual(kept.unsent().map(\.clientId), ["ios-first"])
    }
}
#endif
