// Owns: the channels whose place a better one took (before, a call that was running when the phone moved from a device's tunnel to a
// direct way ended with "not reachable", in both directions). Such a channel takes nothing new – the page, the app and the device use the
// newest one – and stays only for what still belongs to it: at least `graceMs`, because until the device has checked this phone's proof
// on the new way it goes on sending on the old one, and what it sent is still on its way; then until no call runs on it any more, either
// way (PageLink.whenQuiet); at most `limitMs`. When the new channel ends while an old one is held here, the page does not go back to it:
// the device answers on its newest channel, and that is the dead one until it notices. A tunnel opened anew is its newest at once.
// A held channel costs nothing by itself: no pings, nothing in the loop. One that owes an answer (PhoneConnection.standIns) ends after its
// time as any other (Probe). Ported from relay/Leaving.java (on iOS that name is the leave of a company).
// Never: chooses the page's channel (PcLinks) or opens one (PhoneConnection).
import Foundation

final class Replaced {
    /// The least a replaced channel stays: as long as a device keeps its own end of one (desktop mesh-direct.ts GRACE_MS). The longest it
    /// stays for a call: so long a device waits for a phone's slowest answer, a recording (input-sequence.ts RECORD_WAIT_MS). Tests
    /// shorten them.
    struct Times { var graceMs = 15_000, limitMs = 200_000 }

    private let calls: PageLink
    private let times: Times
    private let lock = NSLock()
    /// Each held channel with the device it goes to.
    private var held = [ObjectIdentifier: (channel: PeerChannel, fp: String)]()

    init(calls: PageLink, times: Times) { self.calls = calls; self.times = times }

    /// A newer channel to `fp` took the place of `old`.
    func hold(_ fp: String, _ old: PeerChannel) {
        lock.guarded { held[ObjectIdentifier(old)] = (old, fp) }
        if old.isClosed { return ended(old) } // it ended just before: ended() did not find it
        later(milliseconds: times.graceMs) { [weak self, weak old] in
            guard let self, let old, self.lock.guarded({ self.held[ObjectIdentifier(old)] != nil }) else { return }
            self.calls.whenQuiet(old) { [weak self] in self?.close(old) }
        }
        later(milliseconds: times.limitMs) { [weak self, weak old] in
            guard let self, let old else { return }
            self.calls.afterWrites { [weak self] in self?.close(old) }
        }
    }

    /// `channel` ended, whoever ended it.
    func ended(_ channel: PeerChannel) { lock.guarded { held[ObjectIdentifier(channel)] = nil } }

    /// Channels to devices that are not `wanted` any more end now, as the ones in use do (PcLinks.prune).
    func prune(_ wanted: [String]) { for each in all where !wanted.contains(each.fp) { close(each.channel) } }

    /// These devices are let go: what is held to them ends now.
    func end(_ gone: Set<String>) { for each in all where gone.contains(each.fp) { close(each.channel) } }

    /// The connection ends: every held channel with it.
    func closeAll() { for each in all { close(each.channel) } }

    private var all: [(channel: PeerChannel, fp: String)] { lock.guarded { Array(held.values) } }

    private func close(_ old: PeerChannel) {
        if lock.guarded({ held.removeValue(forKey: ObjectIdentifier(old)) }) != nil { old.close() } // outside the lock: its end calls ended()
    }
}
