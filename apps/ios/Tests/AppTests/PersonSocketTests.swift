// Owns: the bound of the system's own socket (URLSessionSocket) before and after the other side has proved its key: a long message ends it before,
// the longest one arrives right afterwards on the same socket, and a company's socket has the one bound it always had. The server is Apple's own, on
// this simulator's loopback. The sizes keep away from the bound itself, because Apple says of it only that a receive fails "once the task reaches"
// it; the exact number is PeerChannel's, tested with everything above the socket in PersonSmallTests.
import Network
import XCTest
@testable import Autark
@testable import AutarkCore

/// Says the messages of these lengths on every socket as soon as it stands, one right after the other.
private final class SocketServer {
    private let queue = DispatchQueue(label: "autark.tests.socket-server")
    private let listener: NWListener
    private let says: [Int]
    private var open = [NWConnection]()

    init(_ says: [Int]) throws {
        let web = NWProtocolWebSocket.Options()
        web.maximumMessageSize = 16 * 1024 * 1024
        let over = NWParameters.tcp
        over.requiredInterfaceType = .loopback
        over.defaultProtocolStack.applicationProtocols.insert(web, at: 0)
        self.says = says
        listener = try NWListener(using: over)
    }

    /// Its address, once it listens.
    func start() throws -> String {
        let ready = DispatchSemaphore(value: 0)
        listener.stateUpdateHandler = { state in if case .ready = state { ready.signal() } }
        listener.newConnectionHandler = { [weak self] connection in self?.take(connection) }
        listener.start(queue: queue)
        guard ready.wait(timeout: .now() + 10) == .success, let port = listener.port else { throw AutarkError("The test's server does not listen.") }
        return "ws://127.0.0.1:\(port.rawValue)/"
    }

    func stop() {
        listener.cancel()
        queue.sync {
            open.forEach { $0.cancel() }
            open = []
        }
    }

    private func take(_ connection: NWConnection) {
        open.append(connection)
        connection.stateUpdateHandler = { [weak self, weak connection] state in
            guard case .ready = state, let self = self, let connection = connection else { return }
            for count in self.says {
                let context = NWConnection.ContentContext(identifier: "message", metadata: [NWProtocolWebSocket.Metadata(opcode: .binary)])
                connection.send(content: Data(count: count), contentContext: context, isComplete: true, completion: .contentProcessed { _ in })
            }
        }
        connection.start(queue: queue)
    }
}

/// Writes down how long the messages were. The first one counts as the proof if `proves`.
private final class SocketEars: WebSocketListener {
    var link: WebSocketLink?
    private let proves: Bool
    private let wanted: Int
    private let lock = NSLock()
    private let enough = DispatchSemaphore(value: 0)
    private var counts = [Int]()
    private var over = false

    init(proves: Bool, wanted: Int) {
        self.proves = proves
        self.wanted = wanted
    }

    func text(_ text: String) {}

    func binary(_ data: Bytes) {
        lock.lock()
        counts.append(data.count)
        let so = counts.count
        lock.unlock()
        if so == 1 && proves { link?.proved() }
        if so == wanted { enough.signal() }
    }

    func closed(_ reason: String) {
        lock.lock(); over = true; lock.unlock()
        enough.signal()
    }

    /// What it heard until it had `wanted` messages or the socket ended.
    func heard() -> (counts: [Int], ended: Bool) {
        XCTAssertEqual(enough.wait(timeout: .now() + 30), .success, "neither the messages nor an end")
        lock.lock(); defer { lock.unlock() }
        return (counts, over)
    }
}

final class PersonSocketTests: XCTestCase {
    private let mega = 1024 * 1024
    private let own = PersonNear.options

    private func hear(_ says: [Int], _ options: WebSocketOptions, proves: Bool) throws -> (counts: [Int], ended: Bool) {
        let server = try SocketServer(says), ears = SocketEars(proves: proves, wanted: says.count)
        defer { server.stop() }
        let link = try URLSessionConnector().connect(url: try server.start(), listener: ears, options: options)
        ears.link = link
        link.start()
        let heard = ears.heard()
        link.close()
        ears.link = nil
        return heard
    }

    func testALongMessageBeforeTheProofEndsTheSystemsSocket() throws {
        let heard = try hear([2_048, 64 * 1024], own, proves: false)
        XCTAssertEqual(heard.counts, [2_048])
        XCTAssertTrue(heard.ended)
        XCTAssertFalse(URLSessionSocket.keeps, "that says nothing about the second bound")
    }

    /// Apple's documentation does not say that the bound may change on a socket that runs. If this is red, a list that is too long for the first
    /// bound ends the first socket of an app's run, and the next one takes it (URLSessionSocket.keeps).
    func testTheLongestMessageRightAfterTheProofArrivesOnTheSameSocket() throws {
        let longest = 8 * mega - 64 * 1024
        let heard = try hear([512, longest], own, proves: true)
        XCTAssertEqual(heard.counts, [512, longest])
        XCTAssertFalse(heard.ended)
        XCTAssertFalse(URLSessionSocket.keeps, "the second bound held on the same socket")
    }

    func testACompanysSocketHasOneBoundAllAlong() throws {
        let heard = try hear([512, mega, 3 * mega], .relay, proves: true)
        XCTAssertEqual(heard.counts, [512, mega])
        XCTAssertTrue(heard.ended)
        XCTAssertFalse(URLSessionSocket.keeps)
    }
}
