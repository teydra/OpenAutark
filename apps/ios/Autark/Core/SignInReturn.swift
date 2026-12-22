// Owns: the end of a plan's sign-in in this phone's browser (task 2.1.110, Stanislaus 22.12.2026: "wenn ich im Browser
// bestätige, dass der Token da ist"). The provider sends the browser to localhost:<port> of the device it runs on; the CLI that
// asked waits on the PC. So the phone listens on that port itself, takes the one answer that carries this sign-in's `state`
// and hands its query on; the PC gives it to its CLI. The answer is worthless without the CLI's own secret, which never leaves
// the PC. Ported from relay/SignInReturn.java.
// Never: listens beyond loopback, takes an answer of another sign-in, or writes the query into a log, a file or its own page.
import Foundation

public final class SignInReturn {
    private let listener: LoopbackListener

    /// Listens on 127.0.0.1:`port` (0: any free one, for a test) for `path` with this `state`; `heard` gets the query (without "?")
    /// on a thread of this listener, once per request that carries it. A port another app holds throws, after up to 1.5 s – so
    /// never on the main thread.
    public init(port: Int, path: String, state: String, heard: @escaping (String) -> Void) throws {
        guard path.hasPrefix("/"), state.utf8.count >= 16, (0...65_535).contains(port) else { throw AutarkError("Not a sign-in this phone can take back.") }
        let listener = try LoopbackListener(port: port, fallback: port == 0)
        self.listener = listener
        spawn("autark-signin") {
            while let conn = listener.accept() {
                // a browser opens connections it never uses
                spawn("autark-signin-request") { SignInReturn.serve(conn, path: path, state: state) { if !listener.isClosed { heard($0) } } }
            }
        }
    }

    public var port: Int { listener.port }

    public func close() { listener.close() }

    deinit { listener.close() }

    private static func serve(_ conn: TcpConnection, path: String, state: String, heard: (String) -> Void) {
        var query: String?
        // a browser that tries https first says so with its first byte: it hears "no" at once and comes back with http
        if let first = conn.read(max: 8192, timeoutSeconds: 15), first.first == 71, let head = Entrance.readHead(conn, first: first) {
            let line = (head.components(separatedBy: "\r\n").first ?? "").split(separator: " ", omittingEmptySubsequences: false)
            if line.count == 3, line[0] == "GET" { query = queryFor(String(line[1]), path: path, state: state) }
        }
        if let query = query { conn.write(answer("200 OK", page(allowed: param(query, "error") == nil))) } else { conn.write(answer("404 Not Found", "Not here.")) }
        conn.shutdown()
        if let query = query { heard(query) }
    }

    /// The query of `target` when it is this sign-in's answer, else nil. A provider may append to the state it was given.
    static func queryFor(_ target: String, path: String, state: String) -> String? {
        guard let mark = target.firstIndex(of: "?"), target[..<mark] == path else { return nil }
        let query = String(target[target.index(after: mark)...])
        guard let given = param(query, "state"), given.hasPrefix(state), param(query, "code") != nil || param(query, "error") != nil else { return nil }
        return query
    }

    /// One value of a query, percent-decoded, or nil when it is missing or empty.
    static func param(_ query: String, _ name: String) -> String? {
        for part in query.split(separator: "&") {
            guard let equals = part.firstIndex(of: "="), part[..<equals] == name else { continue }
            let value = part[part.index(after: equals)...].replacingOccurrences(of: "+", with: " ").removingPercentEncoding
            return value.flatMap { $0.isEmpty ? nil : $0 }
        }
        return nil
    }

    /// What the browser shows for the moment until the app closes it.
    static func page(allowed: Bool) -> String {
        let title = allowed ? "Confirmed" : "Not signed in"
        let text = allowed ? "Autark finishes the sign-in." : "The sign-in was not allowed."
        return "<!doctype html><html lang=\"en\"><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"><title>\(title)</title>"
            + "<style>:root{color-scheme:light dark}body{font:17px/1.5 system-ui,sans-serif;margin:0;min-height:100vh;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;padding:24px;box-sizing:border-box}"
            + "h1{font-size:22px;margin:0 0 4px}p{margin:0}</style><h1>\(title)</h1><p>\(text)</p></html>"
    }

    private static func answer(_ status: String, _ body: String) -> Bytes {
        let bytes = Crypto.utf8(body)
        return Crypto.utf8("HTTP/1.1 \(status)\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: \(bytes.count)\r\nCache-Control: no-store\r\nReferrer-Policy: no-referrer\r\nConnection: close\r\n\r\n") + bytes
    }
}
