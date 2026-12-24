// Owns: the bound of the system's own socket (URLSessionSocket): the longest message a channel may have arrives on a socket of My ID in the own
// network, a longer one ends it, and a company's socket has the bound it always had. The server is Apple's own, on this simulator's loopback.
// A running socket does not take another bound: raised from 4096 bytes after the first message, it still ended at a list of 8 MiB with EMSGSIZE
// (24 Dec 2026). So PeerChannel alone is small until the other side has proved its key, tested with everything above the socket in PersonSmallTests.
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

/// Writes down how long the messages were.
private final class SocketEars: WebSocketListener {
    private let wanted: Int
    private let lock = NSLock()
    private let enough = DispatchSemaphore(value: 0)
    private var counts = [Int]()
    private var over = false

    init(wanted: Int) { self.wanted = wanted }

    func text(_ text: String) {}

    func binary(_ data: Bytes) {
        lock.lock()
        counts.append(data.count)
        let so = counts.count
        lock.unlock()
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

    private func hear(_ says: [Int], _ options: WebSocketOptions) throws -> (counts: [Int], ended: Bool) {
        let server = try SocketServer(says), ears = SocketEars(wanted: says.count)
        defer { server.stop() }
        let link = try URLSessionConnector().connect(url: try server.start(), listener: ears, options: options)
        link.start()
        let heard = ears.heard()
        link.close()
        return heard
    }

    func testTheLongestMessageOfAChannelArrivesOnASocketOfMyId() throws {
        let heard = try hear([512, 8 * mega], PersonNear.options)
        XCTAssertEqual(heard.counts, [512, 8 * mega])
        XCTAssertFalse(heard.ended)
    }

    func testALongerMessageEndsASocketOfMyId() throws {
        let heard = try hear([512, 9 * mega], PersonNear.options)
        XCTAssertEqual(heard.counts, [512])
        XCTAssertTrue(heard.ended)
    }

    func testACompanysSocketHasTheBoundItAlwaysHad() throws {
        let heard = try hear([512, mega, 3 * mega], .relay)
        XCTAssertEqual(heard.counts, [512, mega])
        XCTAssertTrue(heard.ended)
    }
}
