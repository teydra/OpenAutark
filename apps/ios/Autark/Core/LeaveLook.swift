// What it is: a short quiet look at the companies that are not in front. Only the company in front has a connection, so without it one the
// person left on another device would stay in the list until they open it.
// Owns: one connection without an entrance or a page per such company, at most every againMs, and its end: hearMs after a device of the
// company linked (a device that knows of a leave says so right after the handshake), or linkMs without one.
// Never: decides whose word counts (PhoneConnection), removes a company (the app does), asks a device anything, or stays connected.
import Foundation

public final class LeaveLook {
    static let againMs: Int64 = 60_000

    private let connector: WebSocketConnector
    private let linkMs: Int
    private let hearMs: Int
    private let lock = NSLock()
    private var open = [String: PhoneConnection]()
    private var last = [String: Int64]()

    public init(connector: WebSocketConnector, linkMs: Int = 20_000, hearMs: Int = 3_000) {
        self.connector = connector
        self.linkMs = linkMs
        self.hearMs = hearMs
    }

    /// How many looks run now.
    var running: Int { lock.guarded { open.count } }

    /// Looks at `paired`; `hear` sets on the connection what a leave does. A phone paired before companies had a key joins with a new
    /// certificate at its next own connection, which is not this one's work.
    public func look(_ paired: Paired, now: Int64, hear: (PhoneConnection) -> Void) {
        let key = Leaving.key(paired)
        guard paired.company != nil else { return }
        let link = PhoneConnection(paired: paired, connector: connector, status: { _, _ in })
        let due: Bool = lock.guarded {
            if open[key] != nil || now - (last[key] ?? 0) < LeaveLook.againMs { return false }
            last[key] = now
            open[key] = link
            return true
        }
        guard due else { return }
        hear(link)
        link.pageLink.onLinked { [weak self, weak link, hearMs] in later(milliseconds: hearMs) { self?.end(key, link) } }
        link.startQuiet()
        later(milliseconds: linkMs) { [weak self, weak link] in self?.end(key, link) }
    }

    /// The company of `paired` comes to the front: it gets its own connection.
    public func stop(_ paired: Paired) { let key = Leaving.key(paired); end(key, lock.guarded { open[key] }) }

    private func end(_ key: String, _ link: PhoneConnection?) {
        guard let link = link, lock.guarded({ if open[key] === link { open[key] = nil; return true }; return false }) else { return }
        spawn("autark-look-stop") { link.stop() } // never on the connection's own threads
    }
}
