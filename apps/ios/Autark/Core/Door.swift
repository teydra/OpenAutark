// 24.12.2026: a person may own only two phones. The one that holds Autark keeps no port open, so the other had only the way over the
// meeting server. Now it asks: `direct.open` with this phone's own networks, over the tunnel; the other opens one port there for a
// moment and names it, and this phone dials it. Whatever goes wrong, the page stays on the tunnel and hears nothing of it.
// Owns: that question on a tunnel to a device without an address – once when the tunnel stands, then on DirectAgain's steps, at most
// `tries` times in the same networks (a hotel Wi-Fi that keeps its guests apart would see a port every 5 minutes) –, which of the
// answered addresses may be dialed, and the small tunnel (LinkPipe.small) kept from the page until the answer is in or its time is up.
// Never: holds the connection's thread for an answer (it comes on the channel's thread and wakes the loop), dials (PhoneConnection
// does), decides trust (the pinned handshake does), or keeps, sends on or logs an address: they live in memory, for one dial.
import Foundation

final class Door {
    /// One of the app's own calls on this channel (PageLink.appCall).
    typealias Calls = (_ on: PeerChannel, _ method: String, _ params: JSONObject, _ answer: @escaping (Result<Any?, LinkRefusal>) -> Void) -> Void

    static let method = "direct.open"
    /// Questions without a link in the same networks, empty answers and silence included; then only other networks or a new tunnel ask.
    static let tries = 3
    /// Addresses of one answer that are dialed.
    static let maxAddresses = 4
    /// The other phone's port is open at most this long, whatever the answer says.
    static let openMs: Int64 = 20_000

    /// What was asked on one tunnel and what came back.
    private final class Asked {
        let channel: PeerChannel
        /// The question of a new tunnel is still to be asked.
        var first: Bool
        /// This runtime does not know the question (an older Autark).
        var unknown = false
        var nets = [String]()
        var tries = 0
        /// The number of the last question: an answer to an earlier one is passed over.
        var question = 0
        /// Its answer is waited for until then; 0: it came, or nothing was asked.
        var until: Int64 = 0
        var open = [String]()
        var openUntil: Int64 = 0
        init(_ channel: PeerChannel, first: Bool) { self.channel = channel; self.first = first }
    }

    private let nets: () -> [Net]
    private let answerMs: Int64
    private let calmMs: Int64
    private let lock = NSLock()
    private var calls: Calls = { _, _, _, _ in }
    private var wake: () -> Void = {}
    private var asked = [Asked]()
    /// The small tunnels the page does not have yet.
    private var kept = [(fp: String, tunnel: PeerChannel)]()
    private var linkedAt: Int64 = 0

    /// `nets`: this phone's networks now. `answerMs`: how long an answer is waited for (the other phone reads its networks first, which
    /// may take a second). `calmMs`: a link that ended sooner than this is asked for on the steps, not at once – a Wi-Fi that drops each
    /// link must not move the page back and forth. Tests give their own.
    init(nets: @escaping () -> [Net] = OwnNets.now, answerMs: Int64 = 5_000, calmMs: Int64 = 60_000) {
        self.nets = nets; self.answerMs = answerMs; self.calmMs = calmMs
    }

    /// The connection's side: how a call goes out, and what makes its loop look again.
    func connect(calls: @escaping Calls, wake: @escaping () -> Void) { lock.guarded { self.calls = calls; self.wake = wake } }

    /// Asks on the tunnel `on` when it is time: a new tunnel, or `due`, a step of DirectAgain. False: nothing went out.
    @discardableResult
    func ask(_ on: PeerChannel, due: Bool) -> Bool {
        guard lock.guarded({ let state = of(on); return !state.unknown && (due || state.first) }) else { return false }
        let own = nets()
        let names = Set(own.map { $0.text }).sorted()
        let now = Clock.nowMs()
        let next: (state: Asked, question: Int, calls: Calls)? = lock.guarded {
            let state = of(on)
            state.first = false
            let moved = names != state.nets
            if moved { state.nets = names; state.tries = 0 }
            if names.isEmpty || state.tries >= Door.tries || (!moved && now < state.until) { return nil }
            state.tries += 1
            state.question += 1
            state.until = now + answerMs
            return (state, state.question, calls)
        }
        guard let (state, question, calls) = next else { return false }
        calls(on, Door.method, ["nets": names as [Any]]) { [weak self] result in
            switch result {
            case .success(let value): self?.answered(state, question, Door.addresses(value, in: own), Door.forMs(value), unknown: false)
            case .failure(let refusal): self?.answered(state, question, [], 0, unknown: refusal.code == "not_found")
            }
        }
        return true
    }

    private func answered(_ state: Asked, _ question: Int, _ open: [String], _ forMs: Int64, unknown: Bool) {
        let wake: (() -> Void)? = lock.guarded {
            guard state.question == question else { return nil } // asked again in other networks since
            state.until = 0
            state.unknown = state.unknown || unknown
            state.open = open
            state.openUntil = Clock.nowMs() + forMs
            return self.wake
        }
        wake?()
    }

    /// The addresses the device just named on `on`, once, while its port is still open.
    func open(_ on: PeerChannel) -> [String] {
        lock.guarded {
            let state = of(on)
            defer { state.open = [] }
            return Clock.nowMs() < state.openUntil ? state.open : []
        }
    }

    /// A port that was asked for gave the direct way.
    func linked() { lock.guarded { linkedAt = Clock.nowMs() } }

    /// (Under the lock.) What is known of `on`; ended tunnels are forgotten.
    private func of(_ on: PeerChannel) -> Asked {
        if let state = asked.first(where: { $0.channel === on }) { return state }
        asked.removeAll { $0.channel.isClosed }
        let state = Asked(on, first: Clock.nowMs() - linkedAt >= calmMs)
        asked.append(state)
        return state
    }

    // MARK: the small tunnel

    /// The page would take the small tunnel up before the question is through: true when Door asked on it and keeps it from the page.
    func keep(_ fp: String, _ tunnel: PeerChannel) -> Bool {
        lock.guarded { kept.append((fp, tunnel)) } // before the question: its answer may come at once
        if ask(tunnel, due: true) { return true }
        lock.guarded { kept.removeAll { $0.tunnel === tunnel } }
        return false
    }

    func keeps(_ fp: String) -> Bool { lock.guarded { kept.contains { $0.fp == fp } } }

    /// Lets go of the kept tunnels whose question is over: answered, out of time, or the tunnel ended.
    func through() -> [(fp: String, tunnel: PeerChannel)] {
        lock.guarded {
            let now = Clock.nowMs()
            let over = kept.filter { $0.tunnel.isClosed || now >= of($0.tunnel).until }
            kept.removeAll { one in over.contains { $0.tunnel === one.tunnel } }
            return over
        }
    }

    /// Milliseconds until the page gets a kept tunnel although no answer came (Int64.max: none is kept).
    func waitMs(_ now: Int64) -> Int64 { lock.guarded { kept.map { max(0, of($0.tunnel).until - now) }.min() ?? Int64.max } }

    // MARK: the answer

    /// What may be dialed of `{addresses, forMs}`: plain http, an IPv4 address inside one of the networks asked with, a port and nothing more.
    static func addresses(_ result: Any?, in nets: [Net]) -> [String] {
        var out = [String]()
        for case let address as String in (result as? JSONObject)?["addresses"] as? [Any] ?? [] {
            guard out.count < maxAddresses, address.count <= 64, address.hasPrefix("http://") else { continue }
            let parts = address.dropFirst(7).split(separator: ":", omittingEmptySubsequences: false)
            guard parts.count == 2, let ip = Net.ipv4(parts[0]), nets.contains(where: { $0.contains(ip) }),
                  let port = UInt16(parts[1]), port > 0, String(port) == parts[1], !out.contains(address) else { continue }
            out.append(address)
        }
        return out
    }

    private static func forMs(_ result: Any?) -> Int64 { max(0, min(openMs, PageLink.id((result as? JSONObject)?["forMs"]) ?? openMs)) }
}
