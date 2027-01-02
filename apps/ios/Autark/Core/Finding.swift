// Owns: what the whole app shares for finding devices over the public relays, as on Android (Finding): one thread, one clock, one set of
// connections to the relays and the memory of who was heard there. Every connection to a company takes its own Found from here. Two at
// once under the same device key would take each other's answers, so the newer one goes on and the older one leaves the relays.
// Nothing connects before the first Found follows somebody.
// Never: knows a company, makes a WebRTC link itself (FindMeets does), or asks our own meeting server.
import Foundation
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif

/// The login at a company PC that passes a link on, for the time of one link.
public struct FindTurn: Equatable {
    public let urls: [String]
    public let user: String, word: String
}

/// Makes the direct link (WebRTC). The app has it; the core does not know WebRTC.
public protocol FindMeets: AnyObject {
    /// Makes an offer and gives its SDP to `exchange`, whose `answer` hears the other's once, or nil when none comes. `then` hears the open
    /// link once, or nil. Returns at once.
    func offer(turn: FindTurn?, exchange: @escaping (_ sdp: String, _ answer: @escaping (String?) -> Void) -> Void, then: @escaping (LinkPipe?) -> Void)
}

/// What stays between two starts of the app. From any thread.
public protocol FindMemory: AnyObject {
    /// Whether the two devices of this pair (a hash) ever heard each other over the relays.
    func has(_ pair: String) -> Bool
    func add(_ pair: String)
    /// Keeps the number of this run and returns those of earlier ones.
    func runs(_ run: String) -> [String]
}

/// In the app's own settings: hashes and random numbers, no key and no name.
public final class FindKept: FindMemory {
    private static let heardKey = "find.heard", runsKey = "find.runs", mostRuns = 32
    private let kept: UserDefaults
    private let lock = NSLock()

    public init(_ kept: UserDefaults = .standard) { self.kept = kept }

    public func has(_ pair: String) -> Bool { lock.guarded { (kept.stringArray(forKey: FindKept.heardKey) ?? []).contains(pair) } }

    public func add(_ pair: String) {
        lock.guarded {
            let all = kept.stringArray(forKey: FindKept.heardKey) ?? []
            if !all.contains(pair) { kept.set(all + [pair], forKey: FindKept.heardKey) }
        }
    }

    public func runs(_ run: String) -> [String] {
        lock.guarded {
            let all = kept.stringArray(forKey: FindKept.runsKey) ?? []
            kept.set(Array((all + [run]).suffix(FindKept.mostRuns)), forKey: FindKept.runsKey)
            return all
        }
    }
}

public final class Finding {
    /// The one of this process; nil: this process has no relays (tests, an extension).
    private static let current = Locked<Finding?>(nil)
    /// How long a relay may take to say the time.
    private static let dateWithin: TimeInterval = 5

    let due: Find.Due
    let clock: Find.Clock
    let lines: Find.Lines
    let memory: FindMemory
    let meets: FindMeets
    let connector: WebSocketConnector
    private let state = NSLock()
    private var all: [Found] = []

    /// Over the public relays of the built-in list.
    public convenience init(connector: WebSocketConnector, memory: FindMemory, meets: FindMeets) {
        self.init(connector, memory, meets, hosts: Find.RelayList.hosts, date: Finding.date)
    }

    init(_ connector: WebSocketConnector, _ memory: FindMemory, _ meets: FindMeets, hosts: [String], date: @escaping Find.Clock.Ask, time: Find.Due.Time = .device) {
        due = Find.Due(time)
        clock = Find.Clock(due, hosts, date)
        lines = Find.Lines(due, clock, hosts, connector)
        self.memory = memory
        self.meets = meets
        self.connector = connector
    }

    /// From here on every new connection looks for its devices with this one.
    public static func use(_ finding: Finding?) {
        let old = current.with { (now: inout Finding?) -> Finding? in
            let old = now
            now = finding
            return old
        }
        if old !== finding { old?.stop() }
    }

    public static var here: Finding? { current.value }

    /// How this phone asks a company to let it in, over these relays and in the home network (PairLanes).
    var door: PairLanes.Door {
        { [due, clock, lines, connector] to, at, me, about, app in
            try Find.Asking(due, internet: Find.OnRelays(due, clock, lines), connector: connector, want: ProofV2.company, to: to, places: at, me: me, about: about, app: app)
        }
    }

    func stop() {
        for found in state.guarded({ all }) { found.close() }
        due.post { [lines, due] in
            lines.close()
            due.stop()
        }
    }

    /// The finder of one device key. An older Found of the same key leaves. `found` counts here only from joined() on, when it holds its finder.
    func finder(_ found: Found, _ key: Bytes, _ root: @escaping (Bytes) -> Bytes?) -> Find.Finder {
        state.guarded { all.filter { $0.key == found.key } }.forEach { $0.close() }
        let finder = Find.Finder(due, clock, lines, devicePub: key, root: root, app: found, open: false)
        finder.ran { [memory] in memory.runs($0) }
        return finder
    }

    func joined(_ found: Found) {
        let old = state.guarded { () -> [Found] in
            let old = all.filter { $0.key == found.key } // one made at the same moment
            all.append(found)
            return old
        }
        old.forEach { $0.close() }
    }

    /// Whether another connection looks for its devices under this device key now.
    func follows(_ key: String) -> Bool { state.guarded { all.contains { $0.key == key } } }

    func gone(_ found: Found) { state.guarded { all.removeAll { $0 === found } } }

    /// The network changed.
    public func moved() {
        due.post { [lines] in lines.moved() }
        for found in state.guarded({ all }) { found.moved() }
    }

    /// The app is in front again: iOS may have ended its sockets meanwhile.
    public func beat() { due.post { [lines] in lines.check() } }

    /// Milliseconds since 1970, by the relays' time.
    func wall() -> Int64 { Int64(clock.seconds()) * 1000 }

    // MARK: the time of a relay

    /// Follows nowhere: another host's time is not this one's.
    private final class Stays: NSObject, URLSessionTaskDelegate {
        func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest,
                        completionHandler: @escaping (URLRequest?) -> Void) { completionHandler(nil) }
    }

    private static let session: URLSession = {
        let config = URLSessionConfiguration.ephemeral
        config.timeoutIntervalForRequest = dateWithin
        config.timeoutIntervalForResource = dateWithin
        config.httpShouldSetCookies = false
        return URLSession(configuration: config, delegate: Stays(), delegateQueue: nil)
    }()

    private static func date(_ host: String, _ answer: @escaping (Int?) -> Void) {
        guard let url = URL(string: "https://\(host)/") else { return answer(nil) }
        var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: dateWithin)
        request.httpMethod = "HEAD"
        session.dataTask(with: request) { _, response, _ in
            answer((response as? HTTPURLResponse)?.value(forHTTPHeaderField: "Date").flatMap(Finding.milliseconds))
        }.resume()
    }

    /// An HTTP date ("Sat, 02 Jan 2027 12:00:00 GMT") in milliseconds since 1970.
    static func milliseconds(_ date: String) -> Int? {
        let format = DateFormatter()
        format.locale = Locale(identifier: "en_US_POSIX")
        format.timeZone = TimeZone(secondsFromGMT: 0)
        format.dateFormat = "EEE, dd MMM yyyy HH:mm:ss 'GMT'"
        return format.date(from: date).map { Int($0.timeIntervalSince1970) * 1000 }
    }
}
