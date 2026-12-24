// Owns: TempLeftovers – what goes from the temporary folder at a start, and what stays.
import XCTest
@testable import AutarkCore

final class TempLeftoversTests: XCTestCase {
    func testAShareOpenedAfterLaunchSurvivesALateSweep() throws {
        let files = FileManager.default
        let root = files.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        let launch = Date(timeIntervalSince1970: 100_000)
        let sweep = TempLeftovers.atLaunch(root, now: launch)
        let active = root.appendingPathComponent("autark-save-active", isDirectory: true)
        try files.createDirectory(at: active, withIntermediateDirectories: true)
        defer { try? files.removeItem(at: root) }
        try files.setAttributes([.modificationDate: launch.addingTimeInterval(1)], ofItemAtPath: active.path)
        sweep()
        XCTAssertTrue(files.fileExists(atPath: active.path))
    }

    func testOnlyOldCopiesOfTheAppGo() throws {
        let files = FileManager.default
        let root = files.temporaryDirectory.appendingPathComponent("autark-leftovers-" + UUID().uuidString, isDirectory: true)
        try files.createDirectory(at: root, withIntermediateDirectories: true)
        defer { try? files.removeItem(at: root) }
        let now = Date(), old = now.addingTimeInterval(-25 * 60 * 60)

        let shared = root.appendingPathComponent("autark-save-1", isDirectory: true)
        try files.createDirectory(at: shared, withIntermediateDirectories: true)
        try Data("a".utf8).write(to: shared.appendingPathComponent("report.pdf"))
        for name in ["autark-ui-1", "autark-ui-2", "autark-dictation.wav", "other"] { try Data("a".utf8).write(to: root.appendingPathComponent(name)) }
        for name in ["autark-save-1", "autark-ui-1", "autark-dictation.wav", "other"] {
            try files.setAttributes([.modificationDate: old], ofItemAtPath: root.appendingPathComponent(name).path)
        }

        XCTAssertEqual(TempLeftovers.sweep(root, now: now), 2)
        XCTAssertEqual(try files.contentsOfDirectory(atPath: root.path).sorted(), ["autark-dictation.wav", "autark-ui-2", "other"])
        XCTAssertEqual(TempLeftovers.sweep(root.appendingPathComponent("missing"), now: now), 0)
    }
}
