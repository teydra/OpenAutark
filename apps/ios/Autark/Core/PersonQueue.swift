// The one queue everything of My ID runs on, so nothing in it needs a lock and nothing happens in the middle of something else. It is never the
// main thread. What comes from outside gets onto it here: a timer, a call of the page, and the words of a socket (PersonSockets), which a socket
// says on a thread of its own.
// Owns: that queue, and the way onto it. Never: work that waits for somebody (connecting to a server runs beside it, `beside`).
import Foundation

final class PersonQueue {
    private let queue = DispatchQueue(label: "autark.person")
    private let mark = DispatchSpecificKey<Bool>()
    /// A longer wait than this is none: a timer this late runs then and looks again.
    private static let longest: Int64 = 24 * 3_600_000

    init() { queue.setSpecific(key: mark, value: true) }

    /// Whether this is it.
    var here: Bool { DispatchQueue.getSpecific(key: mark) == true }

    /// PersonTimers. What is returned stops it; once stopped it does not run, if it is stopped on this queue.
    func later(_ milliseconds: Int64, _ work: @escaping () -> Void) -> () -> Void {
        let item = DispatchWorkItem(block: work)
        queue.asyncAfter(deadline: .now() + .milliseconds(Int(min(max(milliseconds, 0), PersonQueue.longest))), execute: item)
        return { item.cancel() }
    }

    /// Comes to it and does not wait.
    func go(_ work: @escaping () -> Void) { queue.async(execute: work) }

    /// Something happened outside. The thread that says so waits until it was heard, so whoever talks faster than this device listens is slowed
    /// down instead of filling its memory. Said by this queue itself, it is heard right after the present work and never in the middle of it.
    func hears(_ work: @escaping () -> Void) {
        if here { queue.async(execute: work) } else { queue.sync(execute: work) }
    }

    /// There is something to read on this socket: `work` runs here each time. What is returned ends that; `closed` runs once nobody looks at the
    /// socket any more.
    func reads(_ socket: Int32, _ work: @escaping () -> Void, _ closed: @escaping () -> Void) -> () -> Void {
        let source = DispatchSource.makeReadSource(fileDescriptor: socket, queue: queue)
        source.setEventHandler(handler: work)
        source.setCancelHandler(handler: closed)
        source.resume()
        return { source.cancel() }
    }

    /// An answer for a caller on another thread.
    func ask<T>(_ work: () throws -> T) rethrows -> T {
        if here { return try work() }
        return try queue.sync(execute: work)
    }

    /// Work that waits for somebody.
    static func beside(_ work: @escaping () -> Void) { spawn("autark-person", work) }
}

/// The app's own sockets, whose words arrive on the queue. RelayLink, Tunnel, DirectPipe and PeerChannel stand above it and stay as they are.
struct PersonSockets: WebSocketConnector {
    let inner: WebSocketConnector
    /// PersonQueue.hears.
    let hears: (@escaping () -> Void) -> Void

    func connect(url: String, listener: WebSocketListener) throws -> WebSocketLink {
        try connect(url: url, listener: listener, options: .relay)
    }

    func connect(url: String, listener: WebSocketListener, options: WebSocketOptions) throws -> WebSocketLink {
        try connect(url: url, listener: listener, options: options, gone: {})
    }

    /// `gone`: it stood and is over, whoever ended it.
    func connect(url: String, listener: WebSocketListener, options: WebSocketOptions, gone: @escaping () -> Void) throws -> WebSocketLink {
        let ears = PersonEars(listener, hears, gone)
        return PersonHeld(try inner.connect(url: url, listener: ears, options: options), ears)
    }
}

/// Hears a socket on its thread and says it on the queue; after its end nothing more.
final class PersonEars: WebSocketListener {
    private weak var listener: WebSocketListener?
    private let hears: (@escaping () -> Void) -> Void
    private let gone: () -> Void
    private var over = false

    init(_ listener: WebSocketListener, _ hears: @escaping (@escaping () -> Void) -> Void, _ gone: @escaping () -> Void = {}) {
        self.listener = listener
        self.hears = hears
        self.gone = gone
    }

    func text(_ text: String) { hears { if !self.over { self.listener?.text(text) } } }
    func binary(_ data: Bytes) { hears { if !self.over { self.listener?.binary(data) } } }
    func closed(_ reason: String) {
        hears {
            if self.over { return }
            self.over = true
            self.listener?.closed(reason)
            self.gone()
        }
    }
}

/// The socket itself. It holds the ears, because a socket holds its listener weakly.
final class PersonHeld: WebSocketLink {
    private let link: WebSocketLink
    private let ears: PersonEars

    init(_ link: WebSocketLink, _ ears: PersonEars) {
        self.link = link
        self.ears = ears
    }

    func start() { link.start() }
    func sendText(_ text: String) throws { try link.sendText(text) }
    func sendBinary(_ data: Bytes) throws { try link.sendBinary(data) }
    func ping() throws { try link.ping() }
    func close() { link.close() }
    func close(code: Int) { link.close(code: code) }
    func kill() { link.kill() }
    var isClosed: Bool { link.isClosed }
    var lastFrameAt: TimeInterval { link.lastFrameAt }
    var frames: Int { link.frames }
    func proved() { link.proved() }
}
