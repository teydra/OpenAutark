// Owns: the company's local entrance – a listener on 127.0.0.1:<the company's port> only the app's own WKWebView passes (its requests
// carry the app's private gate cookie), the page's one origin, a secure context like https. Owner 27.11.2026: the interface is
// answered here from the app's own copy (UiFiles), with no channel. identity-sync P8: nothing else goes through here any more – the
// page's data travels as frames over its port and the app's channel (PageLink), so no request is proxied to a device: an ```app
// frame the page fetched over the link (blocks.sandboxDoc) is kept here for a moment and served at /sandbox/frame/<key> with its
// sandbox policy; any other path is a 404. The port never changes (the page's storage lives on its origin): when it stays taken the
// entrance says so (the app shows its "entrance taken" level and tries again). Ported from relay/Entrance.java.
// Never: listens beyond loopback, lets another app's connection through, proxies anything, or keeps more than `frames` frames.
import Foundation

public final class Entrance {
    public static let gateCookie = "autark_gate"
    /// ```app frames kept at once (the newest stay).
    static let frames = 16
    private static let framePath = "/sandbox/frame/"

    private let listener: LoopbackListener
    private let gate: String
    private let ui: UiFiles
    /// The mark of the pairing this entrance is open for; index.html carries it (UiFiles).
    private let pairing: String?
    private let lock = NSLock()
    /// key → (html, policy), the newest last.
    private var kept = [(key: String, html: String, policy: String)]()
    /// Accepted and not answered yet: WebKit opens connections ahead and sends a later request of the same origin over one of them.
    private var open = [TcpConnection]()
    private var closed = false

    /// Listens on 127.0.0.1:`port` (0: any free one, for a test); a port that stays taken throws.
    public init(port: Int, gate: String, ui: UiFiles, pairing: String? = nil) throws {
        self.gate = gate
        self.ui = ui
        self.pairing = pairing
        do { listener = try LoopbackListener(port: port, fallback: port == 0) }
        catch { throw AutarkError("Port \(port) on this phone is taken by another app.") }
        let listener = self.listener
        spawn("autark-entrance") { [weak self] in
            while let conn = listener.accept() {
                guard let me = self else { return }
                spawn("autark-entrance-request") { me.serve(conn) }
            }
        }
    }

    public var port: Int { listener.port }

    public var origin: String { Entrance.originOf(port) }

    /// The origin of the entrance on `port` (Forget knows a company's origin while its entrance is closed).
    public static func originOf(_ port: Int) -> String { "http://127.0.0.1:\(port)" }

    /// Ends listening and every connection still open: the next entrance on this port answers what is asked from now on, never this one.
    public func close() {
        listener.close()
        lock.lock(); closed = true; let left = open; lock.unlock()
        for conn in left { conn.shutdown() }
    }

    /// An ```app frame the page fetched over the link (`key`: letters, digits, '.', '-' and '_'); its address here, or nil when refused.
    public func frame(key: String?, html: String?, policy: String?) -> String? {
        guard let key = key, let html = html, let policy = policy, (1...80).contains(key.utf8.count),
              key.utf8.allSatisfy({ ($0 >= 48 && $0 <= 57) || ($0 >= 65 && $0 <= 90) || ($0 >= 97 && $0 <= 122) || $0 == 45 || $0 == 46 || $0 == 95 }) else { return nil }
        lock.lock()
        kept.removeAll { $0.key == key }
        kept.append((key, html, policy))
        if kept.count > Entrance.frames { kept.removeFirst(kept.count - Entrance.frames) }
        lock.unlock()
        return Entrance.framePath + key
    }

    private func serve(_ conn: TcpConnection) {
        lock.lock(); let late = closed; if !late { open.append(conn) }; lock.unlock()
        defer { conn.shutdown(); lock.lock(); open.removeAll { $0 === conn }; lock.unlock() }
        if late { return }
        guard let head = Entrance.readHead(conn), hasGate(head) else {
            conn.write(Crypto.utf8("HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"))
            return
        }
        if UiFiles.ours(head) { conn.write(ui.answer(head, pairing: pairing)); return } // the app's own interface
        var found: (key: String, html: String, policy: String)?
        if let path = Entrance.pathOf(head), path.hasPrefix(Entrance.framePath) {
            let key = String(path.dropFirst(Entrance.framePath.count))
            lock.lock(); found = kept.last { $0.key == key }; lock.unlock()
        }
        if let frame = found { conn.write(Entrance.answer("200 OK", type: "text/html; charset=utf-8", policy: frame.policy, body: frame.html)); return }
        conn.write(Entrance.answer("404 Not Found", type: "text/plain; charset=utf-8", policy: nil, body: "Not here."))
    }

    static func answer(_ status: String, type: String, policy: String?, body: String) -> Bytes {
        let bytes = Crypto.utf8(body)
        var head = "HTTP/1.1 \(status)\r\nContent-Type: \(type)\r\nContent-Length: \(bytes.count)\r\nCache-Control: no-store\r\n"
        if let policy = policy { head += "Content-Security-Policy: " + policy.replacingOccurrences(of: "\r", with: " ").replacingOccurrences(of: "\n", with: " ") + "\r\n" }
        return Crypto.utf8(head + "Connection: close\r\n\r\n") + bytes
    }

    /// The request's path (no query), or nil.
    static func pathOf(_ head: String) -> String? {
        let line = (head.components(separatedBy: "\r\n").first ?? "").split(separator: " ", omittingEmptySubsequences: false)
        guard line.count == 3 else { return nil }
        let target = String(line[1])
        return target.firstIndex(of: "?").map { String(target[..<$0]) } ?? target
    }

    private func hasGate(_ head: String) -> Bool {
        for line in head.components(separatedBy: "\r\n") {
            guard let colon = line.firstIndex(of: ":"), colon != line.startIndex else { continue }
            if line[line.startIndex..<colon].trimmingCharacters(in: .whitespaces).lowercased() != "cookie" { continue }
            for part in line[line.index(after: colon)...].split(separator: ";") {
                let pair = part.trimmingCharacters(in: .whitespaces).split(separator: "=", maxSplits: 1, omittingEmptySubsequences: false)
                if pair.count == 2, pair[0] == Entrance.gateCookie,
                   Crypto.constantEquals(Crypto.sha256(Crypto.utf8(String(pair[1]))), Crypto.sha256(Crypto.utf8(gate))) { return true }
            }
        }
        return false
    }

    /// The first request head (through the empty line) as ISO-8859-1 text, or nil when it is not one; `first`: what was read of it already.
    static func readHead(_ conn: TcpConnection, first: Bytes = Bytes()) -> String? {
        var all = first
        var at = 0
        let end: Bytes = [13, 10, 13, 10]
        while true {
            while at + 4 <= all.count {
                if Array(all[at..<(at + 4)]) == end { return String(bytes: all[0..<(at + 4)], encoding: .isoLatin1) }
                at += 1
            }
            guard all.count <= 32 * 1024, let part = conn.read(max: 8192, timeoutSeconds: 15) else { return nil }
            all.append(contentsOf: part)
        }
    }
}
