// Owns: keeping an encrypted channel to EVERY PC of the company that is online (at most PcLinks.cap), each a tunnel through the one
// meeting-server connection or a direct socket – the phone belongs to the company, not to one PC: it pins every PC it knows (the list
// grows with phoneUse.attach's answer, UseLink), registers with its company certificate (protocol 2) so the company's unpinned devices
// serve as the fallback while no pinned PC is online (PhonePairing.order), reconnects at once after the server or a device went away
// and, when a try fails, with backoff per device – the one waiting rule (Again): the FRONT pace while the app is in front (0.5 s … 2 s,
// front()), the LINK pace behind (1 s … 30 s); a device that comes online is tried at once unless its channels keep dying
// (PcLinks.cameOnline) – and hands the page's frames (PageLink, identity-sync P8: the one frame set, no streams) the channel the page
// uses (PcLinks: the first one up – owner 27.11.2026, no PC picker); when that device drops, the page moves to another channel at
// once. A device below link protocol 3 (an older Autark) gives no channel: "Update Autark on <name>". check() (the app came to the
// front, the network changed) resets the backoff and probes the link at once; onLinked hears the page reach another device, or its
// device again after its channel ended (the page then hears 'resume'); refused() moves the page to a device that has not refused while
// this connection lives. A better way to the same device never cuts the page: its frames move to the new way (the device answers on
// its newest channel) and the old one closes. A phone paired before P5 asks for its certificate once (Enrol); onEnrolled hears the
// pairing that gives. The direct way: a channel goes straight to the PC whenever one of its addresses answers (Route races them and
// falls back to the tunnel, the same pinned handshake either way); a page on the tunnel tries it again on DirectAgain's steps, after
// check() at once, and asks a device that has no address (another phone) for a port (Door); while the page waits for that answer on a
// small tunnel, no other device is opened: a silent one would hold the loop, and the page, far longer. Those are the only two ways – no
// WebRTC on phones (identity-sync §6 answer 4). wakePc() sends a closed PC's wake over the same meeting-server link (Wake).
// onLeft hears that this phone's person left the company on all their devices: from a pinned
// PC its bare word, from any other device of the company only a leave a pinned PC signed for this phone's key (Proofs.leaves); a closed
// link never means that. startQuiet() is a connection without entrance and page (LeaveTeller). Ported from relay/PhoneConnection.java.
// Never: stores anything itself (the caller keeps Paired), polls a device, or talks to a device it does not pin or its company did not certify.
import Foundation

public typealias StatusHandler = (_ text: String, _ connected: Bool) -> Void

public final class PhoneConnection: RelayEvents {
    /// The loop looks at its links at least this often (a link silent too long ends, RelayLink.checkAlive): a check, not a try again.
    private static let checkMs: Int64 = 15_000

    /// The pause after `attempt` failed tries in a row – the one waiting rule (Again, as Android's PhoneConnection.backoff): the FRONT
    /// pace (0.5 s doubling to 2 s) while the app is in front, the LINK pace (1 s doubling to 30 s) behind.
    public static func backoff(_ attempt: Int, front: Bool) -> Int64 {
        Again.againIn(max(0, attempt) + 1, front ? Again.front : Again.link)
    }

    /// P8: the page's and the app's frames on the page's channel (made in init: the loop, the channels' threads and the app reach
    /// it at once – a lazy one could be made twice).
    public let pageLink: PageLink
    private let seed: Bytes
    private let status: StatusHandler
    private let connector: WebSocketConnector
    private let condition = NSCondition()
    private let state = NSLock()
    private var pairedValue: Paired
    private var entrance: Entrance?
    private var link: RelayLink?
    private let links: PcLinks<PeerChannel>
    private let enrol: Enrol
    /// The page's channel and device the loop announced last (loop thread).
    private var shown: PeerChannel?
    private var shownPc: String?
    private var inFront = true
    private var stopped = false
    private var wake = false
    private var attempt = 0
    private var probeNow = false
    /// When a page on the tunnel tries its PC directly again.
    private let directAgain: DirectAgain
    /// Asks a device without an address for a port (another phone that holds Autark).
    private let door: Door
    private var linkedHandler: (() -> Void)?
    private var enrolledHandler: ((Paired) -> Void)?
    private var leftHandler: ((_ answer: () -> Void) -> Void)?
    private var leftKept = false
    private var turnedAwayHandler: ((_ pc: String) -> Void)?
    /// What the answer {t:'leftHeard'} gets to go out before its channel may end.
    public static let leftFlushMs = 500
    /// P5: unpinned devices of the company whose channel failed on this server connection (another phone never answers one).
    private var unwilling = Set<String>()
    private var lastStatus = ""
    private var lastConnected = false
    /// When the meeting server's daily limit was seen (0: not, or a full tunnel since) – kept across its links.
    private var limitSeen: Int64 = 0

    public convenience init(paired: Paired, connector: WebSocketConnector, status: @escaping StatusHandler) {
        self.init(paired: paired, connector: connector, again: DirectAgain(), door: Door(), status: status)
    }

    /// With the steps to the direct way and the door given (tests shorten them).
    init(paired: Paired, connector: WebSocketConnector, again: DirectAgain, door: Door, status: @escaping StatusHandler) {
        self.directAgain = again
        self.door = door
        self.pairedValue = paired
        self.seed = Crypto.fromB64url(paired.seed) ?? Bytes(repeating: 0, count: 32)
        let channels = PcLinks<PeerChannel>(closed: { $0.isClosed })
        self.links = channels
        let frames = PageLink(channels: { channels.usedChannel() })
        self.pageLink = frames
        self.enrol = Enrol(seed: seed)
        self.connector = connector
        self.status = status
        door.connect(calls: { channel, method, params, answer in frames.appCall(method, params, on: channel, answer) }, wake: { [weak self] in self?.nudge() })
    }

    /// Opens the local entrance (127.0.0.1:`port` – the company's port never changes, a taken one is an error; 0: any free one) with
    /// the app's own interface `ui`, and starts connecting; returns its origin.
    public func start(port: Int, gate: String, ui: UiFiles) throws -> String {
        let door = try Entrance(port: port, gate: gate, ui: ui, pairing: mark)
        state.lock(); entrance = door; state.unlock()
        spawn("autark-connection") { [self] in self.run() }
        return door.origin
    }

    /// Connects without an entrance and a page: only the app's own frames (pageLink.appCall).
    public func startQuiet() { spawn("autark-leaving") { [self] in self.run() } }

    public func stop() {
        state.lock(); stopped = true; let current = link; state.unlock()
        nudge()
        current?.close() // first: it ends the tunnels too and never waits for a stuck send
        for open in links.all() { open.close() }
        closeEntrance()
    }

    /// Frees the local entrance's port now (a loopback listener: no network write).
    public func closeEntrance() { state.lock(); let door = entrance; state.unlock(); door?.close() }

    /// P8: an ```app frame the page fetched over the link, served by the entrance; its path there (nil: refused).
    public func frame(key: String?, html: String?, policy: String?) -> String? {
        state.lock(); let door = entrance; state.unlock()
        return door?.frame(key: key, html: html, policy: policy)
    }

    private var isStopped: Bool { state.lock(); defer { state.unlock() }; return stopped }

    /// The page's device refused the page (the page's 'refused'): the page moves to the next device of the company that has not
    /// refused in this connection; when every linked one refused, the page stays where it is.
    public func refused() { if links.refuse(links.usedPc()) { nudge() } }

    /// Try now instead of after the pause.
    public func nudge() { condition.lock(); wake = true; condition.broadcast(); condition.unlock() }

    /// The app came to the front or the network changed: the backoff starts over, the link proves itself within 2 s, and a page on the
    /// tunnel tries its PC directly at once and then on DirectAgain's steps from the first.
    public func check() {
        state.lock(); attempt = 0; state.unlock()
        directAgain.now()
        links.retryNow()
        probe()
    }

    /// The link and every channel are probed on the connection's own thread (a stuck send never blocks the caller).
    public func probe() { state.lock(); probeNow = true; state.unlock(); nudge() }

    /// The app came to the front (true) or went behind (false): the pauses between tries stay short in front.
    public func front(_ isFront: Bool) { state.lock(); inFront = isFront; state.unlock() }

    private var isFront: Bool { state.lock(); defer { state.unlock() }; return inFront }

    /// Runs on the connection's thread whenever the page moves to a new channel – another device, or its device again after a drop
    /// (the page then hears `resume`).
    public func onLinked(_ listener: @escaping () -> Void) { state.lock(); linkedHandler = listener; state.unlock() }

    /// Runs on the connection's thread when a re-enrolment gave this phone its certificate, row, company and pins: the caller stores it.
    public func onEnrolled(_ listener: @escaping (Paired) -> Void) { state.lock(); enrolledHandler = listener; state.unlock() }

    /// Runs once, on a channel's thread, when this phone's person left the company on all their devices: the caller first keeps that it
    /// has to go, then calls `answer` (whoever brought the word stops carrying it), then removes it.
    public func onLeft(_ listener: @escaping (_ answer: () -> Void) -> Void) { state.guarded { leftHandler = listener } }

    /// Runs on the connection's thread when a pinned PC (its fingerprint) that is online ended this phone's handshake.
    public func onTurnedAway(_ listener: @escaping (_ pc: String) -> Void) { state.guarded { turnedAwayHandler = listener } }

    /// {t:'left'}: true when it was one (nobody else reads it).
    private func heardLeft(_ channel: PeerChannel, _ fp: String, _ message: JSONObject) -> Bool {
        guard message["t"] as? String == "left" else { return false }
        let info = paired
        guard info.pcs.contains(where: { $0.fingerprint == fp })
                || Proofs.leaves(message["left"], own: Leaving.key(info), pins: info.pcs.map { $0.publicKey }) else { return true }
        let listener: ((() -> Void) -> Void)? = state.guarded { defer { leftHandler = nil }; return leftHandler }
        let answer = { [self] in state.guarded { leftKept = true }; channel.send(["t": "leftHeard"]) }
        if let listener = listener { listener(answer) } else if state.guarded({ leftKept }) { answer() } // a second device says it: it may stop too
        return true
    }

    /// The company's PCs changed (phoneUse.attach's answer); returns the pairing to store, or nil when nothing changed.
    @discardableResult
    public func updatePcs(_ pcs: [Pc]) -> Paired? { pcs.isEmpty ? nil : update { $0.withPcs(pcs) } }

    /// One change of the kept pairing at a time (phoneUse.attach's PCs, a re-enrolment): a new or removed pin, or a new certificate,
    /// registers again at the server (its tunnels end and come back), a new order only is kept.
    private func update(_ change: (Paired) -> Paired?) -> Paired? {
        state.lock()
        let before = pairedValue
        guard let next = change(before), next.company != before.company || before.pcsJson != next.pcsJson else { state.unlock(); return nil }
        pairedValue = next
        let current = link
        state.unlock()
        if let current = current, !PhonePairing.samePins(before.pcs, next.pcs) || next.company != before.company { current.close() }
        nudge()
        return next
    }

    public var paired: Paired { state.lock(); defer { state.unlock() }; return pairedValue }

    /// The pinned PCs in the phone's order.
    public var pcs: [Pc] { paired.pcs }

    /// Wakes a PC of mine whose app is closed (its helper key `wakePub`) through this connection's meeting-server link (Wake) – no PC
    /// needs to be online. Any thread but the main one (network).
    public func wakePc(wakePub: String?, name: String) throws {
        guard let current = currentLink(), current.isUp else {
            nudge()
            throw AutarkError("This phone can't reach the meeting server right now – try again in a moment.")
        }
        try Wake.send(link: current, seed: seed, wakePub: wakePub, name: name, now: Clock.nowMs())
    }

    /// True when the meeting server reports the device `fingerprint` online now.
    public func online(_ fingerprint: String) -> Bool {
        guard let relay = currentLink() else { return false }
        return relay.isUp && relay.online(fingerprint)
    }

    /// The name of the device the page uses now, or nil while there is none.
    public var pcName: String? { links.usedPc().map { nameOf($0) } }

    /// Open channels to devices of the company (the page's one included).
    public var linkedCount: Int { links.live() }

    /// The device the page uses now (for the status line and tests), or nil.
    public var pc: String? { links.usedPc() }

    /// The channel the page's frames take now (PageLink): its device's; nil while there is none. Never waits.
    public func usedChannel() -> PeerChannel? { links.usedChannel() }

    /// This phone's own fingerprint.
    public var selfFingerprint: String { Crypto.fingerprint(Crypto.ed25519Public(seed: seed)) }

    /// The mark of this pairing for the page (24.12.2026, UiFiles): every pairing makes a new device key, so another pairing has
    /// another mark. One way from the key's public half under a name of its own – no name, no fingerprint, no key can be read from it.
    var mark: String { PhoneConnection.mark(Crypto.ed25519Public(seed: seed)) }

    static func mark(_ devicePublic: Bytes) -> String {
        String(Crypto.hex(Crypto.sha256(Crypto.utf8("autark-pairing|" + Crypto.b64url(devicePublic)))).prefix(32))
    }

    /// While the meeting server's daily limit holds for this phone, when it ends at the latest (the next 00:00 UTC after it was seen);
    /// 0 otherwise. The page's 'status' carries it.
    public var limitUntil: Int64 { PhoneConnection.limitUntil(state.guarded { limitSeen }, now: Clock.nowMs()) }

    static func limitUntil(_ seenAt: Int64, now: Int64) -> Int64 {
        if seenAt <= 0 { return 0 }
        let until = RelayLink.limitEnds(seenAt)
        return until > now ? until : 0
    }

    // MARK: RelayEvents

    public func presence(online: Bool) {
        if online { links.cameOnline() } // a failed device is tried now; one whose channels keep dying keeps its pause
        nudge()
    }

    public func down(reason: String) { nudge() }

    /// The limit seen or ended: the last line goes out once more, so the page's status learns the new end.
    public func limit(at: Int64) {
        let before = limitUntil
        state.lock(); limitSeen = at; let line = lastStatus; let up = lastConnected; state.unlock()
        if limitUntil != before && !isStopped && !line.isEmpty { status(line, up) }
    }

    // MARK: the loop

    private func run() {
        while !isStopped {
            do {
                try ensureLink()
                guard let current = currentLink() else { continue }
                state.lock(); let doProbe = probeNow; probeNow = false; state.unlock()
                if doProbe { current.probe(); for open in links.all() { open.probe() } }
                let wanted = order()
                for gone in links.prune(pinned: wanted) { gone.close() }
                if links.usedChannel() == nil && links.live() > 0 { settle(wanted, current, nil) } // the page's device dropped: move now
                var failure: String? = nil
                let held = wanted.contains { door.keeps($0) } // the page waits for that device: no other one holds the loop meanwhile
                for fp in links.toOpen(order: held ? [] : wanted, online: { current.online($0) }, now: Clock.nowMs()) {
                    if isStopped { break }
                    if links.usedChannel() == nil { say("Connecting to \(nameOf(fp))…", false) }
                    do { try openChannel(fp) } catch {
                        links.failed(fp, now: Clock.nowMs(), front: isFront)
                        if !paired.pcs.contains(where: { $0.fingerprint == fp }) { state.guarded { _ = unwilling.insert(fp) } } // an unpinned device: once per server connection
                        else if error as? AutarkError == PeerChannel.turnedAway, current.isUp, current.online(fp) { state.guarded { turnedAwayHandler }?(fp) }
                        failure = (error as? AutarkError)?.message ?? error.localizedDescription
                        continue
                    }
                    if door.keeps(fp) { break } // the others after it (upgrade)
                    if links.usedChannel() == nil { settle(wanted, current, nil); askForPort(due: false) } // the first channel up takes the page now
                }
                settle(wanted, current, failure)
                if let enrolled = update({ enrol.apply($0) }) { state.guarded { enrolledHandler }?(enrolled) } // P5: a re-enrolment's answer
                if !isStopped { upgrade(wanted, current) }
                pause(Int(min(PhoneConnection.checkMs, links.nextRetry(now: Clock.nowMs()), directAgain.waitMs(door.now()), door.waitMs())))
                current.checkAlive()
                for open in links.all() { open.checkAlive() }
            } catch {
                say((error as? AutarkError)?.message ?? "Connection failed.", false)
                state.lock(); let n = attempt; attempt += 1; state.unlock()
                pause(Int(PhoneConnection.backoff(n, front: isFront)))
            }
        }
        let current = currentLink() // stop() may have come while a link or channel was being made: what I made last ends here
        for open in links.all() { open.close() }
        current?.close()
    }

    private func currentLink() -> RelayLink? { state.lock(); defer { state.unlock() }; return link }

    /// The page's device after this round. A move to another device, or its own device back after its channel ended, tells the page's
    /// frames (PageLink: the page reconnects) and the listener. A better way to the same device only moves the frames.
    private func settle(_ wanted: [String], _ current: RelayLink, _ failure: String?) {
        condition.lock(); let next = links.pick(order: wanted); let pc = links.usedPc(); condition.unlock()
        if let next = next, let pc = pc {
            state.lock(); attempt = 0; let listener = linkedHandler; state.unlock()
            let otherPc = pc != shownPc
            let back = next !== shown && (shown?.isClosed ?? true)
            let moved = next !== shown
            shown = next
            shownPc = pc
            let others = links.live() - 1
            say("Connected to \(nameOf(pc))" + (next.direct ? " directly" : "") + (others > 0 ? " (+\(others))" : "") + ".", true)
            if moved || otherPc { pageLink.linked(next, pc: nameOf(pc), otherPc: otherPc) }
            if (otherPc || back) && !isStopped { listener?() }
            return
        }
        if shown != nil { pageLink.unlinked() }
        shown = nil
        if !wanted.contains(where: { current.online($0) }) { say("No device of the company is online. Autark has to be running on at least one of them.", false) }
        else if let failure = failure { say(failure, false) } // else: an online device waits its retry, the last line stays
    }

    /// The pinned PCs' fingerprints in the phone's order, then (P5) the company's unpinned devices as the fallback.
    private func order() -> [String] {
        let relay = currentLink()
        let failed = state.guarded { unwilling }
        return PhonePairing.order(pins: paired.pcs, online: { relay?.online($0) ?? false }, mates: relay?.mates.map { $0.0 } ?? [],
                                  live: { self.links.live($0) }, failed: failed)
    }

    private func nameOf(_ fp: String?) -> String {
        guard let fp = fp else { return "a device of the company" }
        return paired.pcs.first(where: { $0.fingerprint == fp })?.name ?? "a device of the company"
    }

    /// A pinned PC's key, else (P5) the key the server showed for a device of the company (checked there: Presence).
    private func keyOf(_ fp: String) -> Bytes? {
        if let pc = paired.pcs.first(where: { $0.fingerprint == fp }) { return Crypto.fromB64url(pc.publicKey) }
        return currentLink()?.mates.first(where: { $0.0 == fp })?.1
    }

    private func addressesOf(_ fp: String) -> [String] { paired.pcs.first(where: { $0.fingerprint == fp })?.addresses ?? [] }

    /// A page on the tunnel tries the direct way when a step is due: at the device's addresses, or at the port it was asked for (Door).
    /// Nothing is planned while the page has the direct way or no page is up.
    private func upgrade(_ wanted: [String], _ current: RelayLink) {
        for (fp, tunnel, by) in door.through() { // a small tunnel kept until its question was over: the direct way, else the page takes it
            nudge() // the devices held back for it are opened in the next round
            if !wanted.contains(fp) { tunnel.close(); continue } // left the order meanwhile: what links.prune does to a taken one
            if !tunnel.isClosed, door.canDial(by), tryDirect(fp, at: door.open(tunnel), by: by, instead: tunnel, wanted, current) { continue }
            if tunnel.isClosed { links.failed(fp, now: Clock.nowMs(), front: isFront) } // also one that ended during the dial: its backoff
            else { take(fp, tunnel, nil); settle(wanted, current, nil) } // a port named too late for that is dialed below, with its full time
        }
        guard let fp = links.usedPc(), let used = links.usedChannel(), !used.direct else { return directAgain.reset() }
        let known = addressesOf(fp)
        let now = door.now()
        directAgain.onTunnel(now)
        let due = directAgain.begin(now)
        let ask = known.isEmpty
        if tryDirect(fp, at: ask ? door.open(used) : due ? known : [], by: ask ? door.dialBy() : nil, instead: used, wanted, current) { return directAgain.reset() }
        askForPort(due: due)
        if due { directAgain.failed(door.now()) }
    }

    /// A page on the tunnel to a device without an address asks it for a port: a new tunnel at once, later when a step is `due`.
    private func askForPort(due: Bool) {
        if let fp = links.usedPc(), let used = links.usedChannel(), !used.direct, addressesOf(fp).isEmpty { door.ask(used, due: due) }
    }

    /// The device `fp`, reached through the tunnel `used`, dialed at these addresses: a direct channel takes the page's frames (the
    /// device answers on its newest channel) before the tunnel closes – the page hears nothing. False: it stays on the tunnel. `by`: an
    /// asked port has only until then.
    private func tryDirect(_ fp: String, at addresses: [String], by: Int64?, instead used: PeerChannel, _ wanted: [String], _ current: RelayLink) -> Bool {
        if addresses.isEmpty { return false }
        do { try openChannel(fp, at: addresses, by: by) } catch { return false }
        if addressesOf(fp).isEmpty { door.linked() }
        settle(wanted, current, nil)
        used.close()
        return true
    }

    private func ensureLink() throws {
        if let existing = currentLink(), existing.isUp { return }
        let info = paired
        let pins: [(String, Bytes)] = info.pcs.compactMap { pc in Crypto.fromB64url(pc.publicKey).map { (pc.fingerprint, $0) } }
        state.guarded { unwilling.removeAll() }
        let next = RelayLink(seed: seed, pins: pins, company: info.company, connector: connector, events: self) // P5: protocol 2 where offered
        say("Reaching the meeting server…", false)
        try next.connect(url: info.relay)
        state.lock(); link = next; state.unlock()
    }

    /// What the device `fp` sent on `channel`: enrolment answers go to Enrol, everything else to the page's frames.
    private func heard(_ channel: PeerChannel, _ fp: String, _ message: JSONObject) {
        if enrol.heard(channel, message) { nudge(); return }
        if !heardLeft(channel, fp, message) { pageLink.fromPc(channel, message) }
    }

    private func ended(_ channel: PeerChannel, _ fp: String) {
        links.ended(fp, channel, now: Clock.nowMs()) // one that dies within 5 s of opening waits (PcLinks)
        pageLink.channelClosed(channel)
        nudge()
    }

    /// A channel to `fp`: straight to one of its addresses when one answers, else through the meeting server; `direct`: at these only, and
    /// with `by` (Door's clock) only until then – the loop stands still meanwhile.
    private func openChannel(_ fp: String, at direct: [String]? = nil, by: Int64? = nil) throws {
        guard let pcPub = keyOf(fp) else { throw AutarkError("That device is not one of the company's.") }
        let relay = currentLink()
        let tunnel: Route.Opener? = direct != nil ? nil : {
            guard let relay = relay else { throw AutarkError("The meeting server is not connected.") }
            return try relay.open(fp)
        }
        let info = paired
        var made: ChannelListener?
        let window = by.map { door.left($0, most: Route.directMs) } ?? Route.directMs
        let next = try Route.open(direct: DirectPipe.openers(direct ?? addressesOf(fp), connector: connector), windowMs: window, tunnel: tunnel) { pipe in
            let attempt = ChannelListener(heard: { [weak self] in self?.heard($0, fp, $1) }, ended: { [weak self] in self?.ended($0, fp) })
            let answer = by.map { Double(door.left($0, most: Door.welcomeMs)) / 1000 } ?? PeerChannel.welcomeSeconds
            let channel = try PeerChannel.connect(tunnel: pipe, seed: seed, deviceId: info.deviceId, pcPublicKey: pcPub, listener: attempt, row: info.company?.row, welcomeSeconds: answer)
            made = attempt
            return channel
        }
        if next.isClosed { made?.bind(next); throw AutarkError("\(nameOf(fp)) closed the connection.") } // what it said last is heard; then its backoff, never a tight loop
        if next.peerProtocol < PeerHandshake.linkProtocol { next.close(); throw AutarkError("Update Autark on \(nameOf(fp)) – it is older than this app.") }
        if next.small, links.usedChannel() == nil, addressesOf(fp).isEmpty, door.keep(fp, next) { // the question goes first
            made?.bind(next)
            if next.isClosed { pageLink.channelClosed(next) } // it ended before anybody listened: so did its question
            return
        }
        take(fp, next, made)
    }

    /// `channel` serves `fp` from now on.
    private func take(_ fp: String, _ channel: PeerChannel, _ listener: ChannelListener?) {
        condition.lock(); links.put(fp, channel); condition.unlock()
        listener?.bind(channel)
        if channel.isClosed { pageLink.channelClosed(channel) } else { enrol.opened(channel, member: paired.company != nil) }
    }

    private func pause(_ ms: Int) {
        condition.lock()
        if !wake && !isStopped { _ = condition.wait(until: Date().addingTimeInterval(Double(ms) / 1000)) }
        wake = false
        condition.unlock()
    }

    private func say(_ text: String, _ connected: Bool) {
        if isStopped { return } // a stopped link (company switch, forget) never speaks over the next one
        state.lock()
        if text == lastStatus { state.unlock(); return }
        lastStatus = text
        lastConnected = connected
        state.unlock()
        status(text, connected)
    }
}
