// The lines from this device to the person's other ones (My ID), as the desktop's runtime/person/links.ts: one for each it keeps in touch with
// (PersonWhom), opened over whatever way there is (`Way`: the own network, the meeting server) and opened again when it broke.
// - A key that is none of these gets no line, whatever it says: it is refused in the handshake, before a single message, and so is a device
//   this one has not heard of yet. That one is heard of from the device that let it in.
// - One that makes too much work gets no line for a while, whoever would open it (PersonPatience). What is said on the lines, and what is
//   told on them, goes one thing after the other (PersonTurns). Refusing somebody reads nothing from the disk: whom this device knows is
//   kept for a second, and read anew at each change.
// - A device that is out ends all of them, the one with its last word only when the other side has it (`end`).
// Everything runs on the owner's one queue, and nothing here waits: a handshake that takes too long ends by a timer.
// Owns: these lines, and when to try again. Never: what is said on them (PersonLine), how a way finds the other device.
import Foundation

/// How a line came here: over the own network, or over the meeting server.
enum PersonFrom { case near, meeting }

final class PersonLinks {
    /// Opens the way and hands over what the handshake runs on, once; nil: it did not work.
    typealias Dial = (_ then: @escaping (LinkPipe?) -> Void) -> Void
    /// nil: the device cannot be reached this way now.
    typealias Way = (_ fp: String) -> Dial?

    struct Deps {
        let line: PersonLine.Deps
        let ways: [Way]
        let timers: PersonTimers
        /// Signs with the person's key of this device.
        let sign: (Bytes) throws -> Bytes
        /// Others are its pins now though the list is the same (PersonWhom): the meeting server has to hear it.
        let others: () -> Void
        /// It keeps in touch with somebody: said each time it looks whom it has a line with.
        var knows: () -> Void = {}
    }

    private static let first: Int64 = 2_000
    private static let longest: Int64 = 60_000
    /// The longest rest of a device that left: those it still has to tell may be off for weeks.
    private static let longestLeft: Int64 = 3_600_000
    /// Two lines opened at each other at the same moment.
    private static let sameMoment: Int64 = 10_000
    private static let seen: Int64 = 1_000
    static let handshake: Int64 = 10_000
    /// So long the line with a removed device's last word waits for the other side to close it.
    static let last: Int64 = 10_000
    /// Lines others may open here on each way, whoever they are: this many at once, then one each `knockBack`. The own ones do not count. Each
    /// way has its own account, so whoever fills one of them does not close the other.
    static let knocks = 20.0
    private static let knockBack = 50.0
    /// So often a new place on the own network ends its device's rest: this many times at once, then once more each `placeBack`.
    static let places = 3.0
    private static let placeBack = 60_000.0
    /// A message costs one more for each of these. The longest list there can be still fits into what a device has at once.
    static let heavy = 512 * 1024

    private struct Open {
        let line: PersonLine
        let wire: Wire
        let pin: PersonWhom.Pin
        let mine: Bool
        let at: Int64
        /// In the order they began; it also names the line in `due`.
        let number: Int
    }

    private let deps: Deps
    private var lines = [PersonKey: Open]()
    private var numbers = 0
    private var trying = Set<PersonKey>()
    /// `out`: whether the device was out when the rest began. A removal ends the rest, because the device has to hear it.
    private var rests = [PersonKey: (stop: () -> Void, out: Bool)]()
    /// How long the last rest before a try was; a line that stands ends the count.
    private var waited = [PersonKey: Int64]()
    /// What each device's new places may still do (`found`).
    private var moves = [PersonKey: PersonAccount]()
    private let patience: PersonPatience
    private let near: PersonAccount
    private let meeting: PersonAccount
    private let turns: PersonTurns
    /// What waits for its turn already and need not wait twice: the number of a line, 0 for this device itself.
    private var due = Set<Int>()
    private var seen: (whom: PersonWhom, at: Int64)?
    private var next: (() -> Void)?
    private var stopped = false
    /// Called once when the last line is gone (`end`).
    private var done: (() -> Void)?

    init(_ deps: Deps) {
        self.deps = deps
        let now = deps.line.clock
        patience = PersonPatience(now)
        near = PersonAccount(now, calm: PersonLinks.knocks, back: PersonLinks.knockBack)
        meeting = PersonAccount(now, calm: PersonLinks.knocks, back: PersonLinks.knockBack)
        turns = PersonTurns(deps.timers, now: now)
    }

    // MARK: what the others ask

    /// Whom this device keeps in touch with, those that are in first; read anew. After the end whoever still has a line: the meeting server
    /// cuts the way to everybody else.
    func pins() throws -> [PersonWhom.Pin] { stopped ? standing.map(\.pin) : try look().pins }

    /// The fingerprints of those it would open a line with, for whoever asks often: up to a second old.
    func known() -> [String] { stopped ? [] : ((try? whom())?.pins ?? []).map(\.fp) }

    func online(_ key: PersonKey) -> Bool { lines[key] != nil }

    /// Opens what is missing and ends what has no reason any more.
    func reach() {
        seen = nil
        once(nil, 0) { [weak self] in
            guard let self = self else { return }
            do { try self.reaches() } catch { _ = self.deps.timers(PersonLinks.first) { [weak self] in self?.reach() } } // the record cannot be read at the moment
        }
    }

    /// The list is another one now: everybody hears it, and one that is out by it hears that.
    func tell() {
        seen = nil
        for open in standing { tell(open) }
        reach()
    }

    /// Something may have changed on the way to a device: nobody waits out a rest.
    func wake() {
        rested()
        waited = [:]
        reach()
    }

    /// That device is somewhere else on the own network now. A new place wakes its own device, at most so often: for it alone this does what
    /// `wake` does for all. With nothing left in its account every rest stays as it is, and the try at its end finds the new place by itself.
    func found(_ fp: String) {
        guard !stopped, let key = (try? whom())?.pins.first(where: { $0.fp == fp })?.pub else { return }
        let account = moves[key] ?? PersonAccount(deps.line.clock, calm: PersonLinks.places, back: PersonLinks.placeBack)
        moves[key] = account
        if account.left() > 0 {
            if lines[key] == nil, !trying.contains(key) { rest(key) } // without any way to it no rest was running, and then none would end
            return
        }
        account.spend(1)
        rests[key]?.stop()
        rests[key] = nil
        waited[key] = nil
        reach()
    }

    /// A device opened a line to this one. `then` hears true once it has proved a key this one knows.
    func answer(_ pipe: LinkPipe, from: PersonFrom, _ then: @escaping (Bool) -> Void = { _ in }) {
        let account = from == .near ? near : meeting
        guard !stopped, account.left() == 0, let me = try? me() else {
            pipe.close()
            then(false)
            return
        }
        account.spend(1)
        var key: PersonKey?
        let counted = Counted(pipe)
        shakes(counted, { [weak self] hears in
            PeerChannel.answer(counted, as: me, knows: { bytes in
                key = self?.takes(bytes)
                return key != nil
            }, hears)
        }, { [weak self] channel in
            guard let self = self, let channel = channel, let key = key else { then(false); return }
            self.keep(channel, counted, key, mine: false)
            then(true)
        })
    }

    /// This device is out: it tells nothing more, and what it hears counts for nothing. Every line ends but one on which it has just said its
    /// last word; that one the other side closes. `done` comes when no line is left, after `last` at the latest.
    func end(_ done: @escaping () -> Void) {
        if stopped { return }
        silent()
        for open in standing where !open.line.last { open.line.close() }
        self.done = done
        next = deps.timers(PersonLinks.last) { [weak self] in
            guard let self = self else { return }
            for open in self.standing { open.line.close() }
        }
        ended()
    }

    func stop() {
        silent()
        done = nil
        for open in standing { open.line.close() }
        lines = [:]
    }

    private func silent() {
        stopped = true
        turns.stop()
        rested()
        next?()
        next = nil
    }

    private func ended() {
        guard let done = done, lines.isEmpty else { return }
        silent()
        self.done = nil
        done()
    }

    // MARK: whom it knows

    /// In the order they began.
    private var standing: [Open] { lines.values.sorted { $0.number < $1.number } }

    private func look() throws -> PersonWhom {
        let at = deps.line.clock()
        let whom = PersonWhom(try deps.line.look(), deps.line.notes.read(), now: at)
        seen = (whom, at)
        return whom
    }

    private func whom() throws -> PersonWhom {
        if let seen = seen, abs(deps.line.clock() - seen.at) < PersonLinks.seen { return seen.whom }
        return try look()
    }

    private func pin(_ key: PersonKey) -> PersonWhom.Pin? { (try? whom())?.pins.first { $0.pub == key } }

    /// Out by this device's list as it is now.
    private func out(_ key: PersonKey) -> Bool { (try? whom())?.there.contains(key) != true }

    /// Of two lines opened at the same moment the one of the device with the smaller fingerprint stays.
    private func first(_ fp: String) -> Bool { ((try? whom())?.fp ?? "") < fp }

    private func me() throws -> PeerSelf {
        guard let me = try whom().me else { throw AutarkError("No key") }
        return PeerSelf(deviceId: "my-id", pub: me.bytes, sign: deps.sign)
    }

    /// The device behind these bytes, when it gets a line now.
    private func takes(_ bytes: Bytes) -> PersonKey? {
        guard let key = PersonKey(Crypto.b64url(bytes)), pin(key) != nil, patience.left(key, out: out(key)) == 0 else { return nil }
        return key
    }

    // MARK: one thing after the other

    /// When it is that device's turn. What waits already is not added again: it looks at how things are when it comes to it.
    private func once(_ key: PersonKey?, _ what: Int, _ work: @escaping () -> Void) {
        if stopped || due.contains(what) { return }
        due.insert(what)
        turns.add(key) { [weak self] in
            self?.due.remove(what)
            work()
        }
    }

    /// A line on which it fails ends, and the next one begins with the whole list; the others hear it all the same.
    private func tell(_ open: Open) {
        once(open.pin.pub, open.number) { [weak self] in
            guard self?.lines[open.pin.pub]?.number == open.number else { return }
            do { try open.line.tell() } catch { open.line.close() }
        }
    }

    // MARK: opening them

    private func reaches() throws {
        let whom = try look()
        next?()
        next = whom.next.map { at in
            deps.timers(max(PersonLinks.first, at - deps.line.clock())) { [weak self] in
                self?.next = nil
                self?.deps.others()
                self?.reach()
            }
        }
        let wanted = Set(whom.pins.map(\.pub))
        for open in standing where !wanted.contains(open.pin.pub) { open.line.close() }
        for (key, rest) in rests where !wanted.contains(key) || rest.out != out(key) {
            rest.stop()
            rests[key] = nil
        }
        for pin in whom.pins where lines[pin.pub] == nil && !trying.contains(pin.pub) && rests[pin.pub] == nil {
            let may = patience.left(pin.pub, out: out(pin.pub)) == 0
            if may && (first(pin.fp) || waited[pin.pub] != nil) {
                trying.insert(pin.pub)
                open(pin, over: 0, tried: false)
            } else {
                rest(pin.pub) // the other one opens it, unless it cannot
            }
        }
        if !whom.pins.isEmpty { deps.knows() }
    }

    private func rested() {
        for rest in rests.values { rest.stop() }
        rests = [:]
    }

    /// One way after the other.
    private func open(_ pin: PersonWhom.Pin, over at: Int, tried: Bool) {
        guard !stopped, at < deps.ways.count else { opened(pin, tried); return }
        guard let dial = deps.ways[at](pin.fp) else { open(pin, over: at + 1, tried: tried); return }
        dial { [weak self] pipe in
            guard let self = self else { pipe?.close(); return }
            guard let pipe = pipe else { self.open(pin, over: at + 1, tried: true); return }
            guard let me = try? self.me() else { pipe.close(); self.open(pin, over: at + 1, tried: true); return }
            let counted = Counted(pipe)
            self.shakes(counted, { PeerChannel.dial(counted, as: me, to: pin.pub.bytes, $0) }, { [weak self] channel in
                guard let self = self else { channel?.close(); return }
                guard let channel = channel else { self.open(pin, over: at + 1, tried: true); return }
                self.keep(channel, counted, pin.pub, mine: true)
                self.opened(pin, true)
            })
        }
    }

    private func opened(_ pin: PersonWhom.Pin, _ tried: Bool) {
        trying.remove(pin.pub)
        if tried, lines[pin.pub] == nil { rest(pin.pub) } // no way at all: the way itself says when there is one
    }

    private func rest(_ key: PersonKey) {
        if stopped || rests[key] != nil { return }
        let longest = (try? whom())?.isIn == false ? PersonLinks.longestLeft : PersonLinks.longest
        let out = self.out(key), ms = min(longest, (waited[key] ?? PersonLinks.first / 2) * 2)
        waited[key] = ms
        rests[key] = (stop: deps.timers(max(ms, Int64(patience.left(key, out: out).rounded(.up)))) { [weak self] in
            self?.rests[key] = nil
            self?.reach()
        }, out: out)
    }

    /// A handshake under the time it gets; `then` hears once, nil when there is no line and the pipe is closed.
    private func shakes(_ pipe: LinkPipe, _ begin: (@escaping (PeerChannel.Open) -> Void) -> Void, _ then: @escaping (PeerChannel?) -> Void) {
        var open = true
        let stop = deps.timers(PersonLinks.handshake) {
            if !open { return }
            open = false
            pipe.close()
            then(nil)
        }
        begin { result in
            if !open {
                if case .success(let channel) = result { channel.close() }
                return
            }
            open = false
            stop()
            if case .success(let channel) = result { then(channel) } else { pipe.close(); then(nil) }
        }
    }

    private func keep(_ channel: PeerChannel, _ pipe: Counted, _ key: PersonKey, mine: Bool) {
        let purse = patience.purse(key) { [weak self] in self?.out(key) ?? true }
        guard !stopped, !channel.isClosed, let pin = pin(key), purse.spend(PersonCost(messages: PersonPatience.opening)) else { channel.close(); return }
        let now = deps.line.clock(), old = lines[key]
        if let old = old, old.mine != mine, now - old.at < PersonLinks.sameMoment, old.mine == first(pin.fp) { channel.close(); return } // both sides keep the same one of the two
        let wire = Wire(channel, key)
        let line = PersonLine(wire, deps.line, purse) { [weak self] work in self?.turns.add(key, work) }
        numbers += 1
        let open = Open(line: line, wire: wire, pin: pin, mine: mine, at: now, number: numbers)
        lines[key] = open
        waited[key] = nil
        wire.hears = { [weak line] in line?.hears($0) }
        pipe.weighs = { [weak line] length in
            if length >= PersonLinks.heavy, !purse.spend(PersonCost(messages: length / PersonLinks.heavy)) { line?.close() }
        }
        wire.ended = { [weak self] in
            guard let self = self, self.lines[key]?.number == open.number else { return }
            self.lines[key] = nil
            self.rest(key)
            self.deps.line.noted()
            self.ended()
        }
        channel.listen(wire)
        old?.line.close()
        deps.line.noted()
        tell(open)
    }
}

/// The sealed channel as a line has it.
private final class Wire: PersonWire, PeerListener {
    let peer: PersonKey
    private let channel: PeerChannel
    var hears: ((Any?) -> Void)?
    var ended: (() -> Void)?

    init(_ channel: PeerChannel, _ peer: PersonKey) {
        self.channel = channel
        self.peer = peer
    }

    func send(_ message: JSONObject) throws {
        if channel.isClosed { throw AutarkError("closed") }
        channel.send(message)
    }

    func close() { channel.close() }
    func message(_ message: JSONObject) { hears?(message) }
    func odd() { hears?(nil) }

    func closed() {
        let ended = self.ended
        self.ended = nil
        hears = nil
        ended?()
    }
}

/// A pipe that also says how long each message was as it came in.
private final class Counted: LinkPipe, PipeListener {
    private let pipe: LinkPipe
    private weak var listener: PipeListener?
    var weighs: ((Int) -> Void)?

    init(_ pipe: LinkPipe) { self.pipe = pipe }

    func listen(_ listener: PipeListener) {
        self.listener = listener
        pipe.listen(self)
    }

    var isClosed: Bool { pipe.isClosed }
    var direct: Bool { pipe.direct }
    func sendText(_ text: String) { pipe.sendText(text) }
    func sendBinary(_ data: Bytes) { pipe.sendBinary(data) }
    func close() { pipe.close() }
    func close(code: Int) { pipe.close(code: code) }
    func probe() { pipe.probe() }
    func checkAlive() { pipe.checkAlive() }
    func proved() { pipe.proved() }

    func message(_ data: Bytes, text: Bool) {
        listener?.message(data, text: text)
        weighs?(data.count)
    }

    func closed() {
        weighs = nil
        listener?.closed()
    }
}
