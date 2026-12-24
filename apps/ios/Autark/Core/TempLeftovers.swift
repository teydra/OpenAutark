// Owns: what an ended app left in its temporary folder (24.12.2026): the copy for a share sheet that was open when the app
// ended (autark-save-…, PageBridge) and an interface file on its way (autark-ui-…, PhoneUi). They go a day later, at a start.
// Never: anything else there – above all no dictation not sent yet: KeptDictations keeps those in a folder of their own, and one an
// earlier version left here (autark-dictation.wav) stays until the dictation sheet takes it over.
import Foundation

public enum TempLeftovers {
    static let prefixes = ["autark-save-", "autark-ui-"]
    static let keep: TimeInterval = 24 * 60 * 60

    /// Take the cutoff at launch, not when the queue finally runs: the app may sleep for days with a share sheet open.
    public static func atLaunch(_ folder: URL = FileManager.default.temporaryDirectory, now: Date = Date()) -> @Sendable () -> Void {
        { _ = sweep(folder, now: now) }
    }

    /// Removes the old ones right in `folder`; how many went. Reads the disk: not on the main thread.
    @discardableResult
    public static func sweep(_ folder: URL = FileManager.default.temporaryDirectory, now: Date = Date()) -> Int {
        let entries = (try? FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: [.contentModificationDateKey])) ?? []
        var gone = 0
        for entry in entries where prefixes.contains(where: { entry.lastPathComponent.hasPrefix($0) }) {
            guard let changed = (try? entry.resourceValues(forKeys: [.contentModificationDateKey]))?.contentModificationDate,
                  now.timeIntervalSince(changed) > keep else { continue }
            if (try? FileManager.default.removeItem(at: entry)) != nil { gone += 1 }
        }
        return gone
    }
}
