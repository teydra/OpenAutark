// Owns: keeping an encrypted channel to EVERY PC of the company that is online (at most PcLinks.cap), each a direct
// data channel or a direct socket – the phone belongs to the company, not to one PC: it pins every PC it knows (the list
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
// its newest channel) and the old one takes nothing new and closes once the calls running on it are answered (Replaced). A phone paired before P5 asks for its certificate once (Enrol); onEnrolled hears the
// pairing that gives. The direct way: a channel goes straight to the PC whenever one of its addresses answers (Route races them and
// then tries direct WebRTC, the same pinned handshake either way), and it needs no meeting server: the server link is made on a thread of
// its own, and the known PCs are dialed beside it, also those the server does not list or while it cannot be reached (Known, openDirect);
// a channel or server link that owes an answer (Probe) ends only once what takes its place stands, or after its full time.
// The PCs are found over the public relays first (FoundPcs, openFound): a link that came about there, or an address told there, is taken in
// every turn of the loop, also while the meeting server cannot be reached. The meeting server gets its turn for a PC never heard on the
// relays (its app may be older) or without a link for Found.serverMs (serverHas).
// Both production ways are direct. Door/DirectAgain cover legacy lower-priority pipes only. Wake uses a one-shot direct channel.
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
    /// Even an unchanged list from phoneUse.attach is current. Read and set under state in update().
    private var attachedPcs = false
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
    /// Something is new since the last pause (nudge()): a long dial is given up for it (openChannel, `patient`).
    private var changed = false
    private var attempt = 0
    private var probeNow = false
    /// When a page on the tunnel tries its PC directly again.
    private let directAgain: DirectAgain
    /// Which PCs are dialed without the meeting server's word, and when.
    private let knownPcs: Known
    /// The channels a better one took the place of, until their calls are answered.
    private let replaced: Replaced
    /// Direct channels that owe an answer and whose place was dialed once since the question (standIns, loop thread).
    private var doubted = [PeerChannel]()
    private let log: (String) -> Void
    /// Asks a device without an address for a port (another phone that holds Autark).
    private let door: Door
    /// The PCs on the public relays; nil: this process has none (Finding.here). Set once, at the end of init.
    private var relays: FoundPcs?
    /// What the relays brought, for this turn (loop thread).
    private var found: Found?
    private var linkedHandler: (() -> Void)?
    private var enrolledHandler: ((Paired) -> Void)?
    private var leftHandler: ((_ answer: () -> Void) -> Void)?
    private var leftKept = false
    private var turnedAwayHandler: ((_ pc: String) -> Void)?
    private var channelHandlers = [(String, PeerChannel) -> Void]()
    /// What the answer {t:'leftHeard'} gets to go out before its channel may end.
    public static let leftFlushMs = 500
    /// P5: unpinned devices of the company whose channel failed on this server connection (another phone never answers one).
    private var unwilling = Set<String>()
    /// PCs the company's list no longer names (update): no channel to one stays or is opened and nothing it says is heard, until a new link
    /// to the meeting server says which devices the company has.
    private var letGo = Set<String>()
    private var lastStatus = ""
    private var lastConnected = false
    /// When the meeting server's daily limit was seen (0: not, or a full tunnel since) – kept across its links.
    private var limitSeen: Int64 = 0

    public convenience init(paired: Paired, connector: WebSocketConnector, status: @escaping StatusHandler) {
        self.init(paired: paired, connector: connector, again: DirectAgain(), door: Door(), finding: Finding.here, status: status)
    }

    /// With the steps to the direct way, the door, the time after which a direct channel had a good way given, and how long a replaced
    /// channel `stays` (tests shorten them).
    init(paired: Paired, connector: WebSocketConnector, again: DirectAgain, door: Door, stoodMs: Int64 = 60_000, stays: Replaced.Times = Replaced.Times(),
         finding: Finding? = nil, log: @escaping (String) -> Void = LinkLog.write,
         status: @escaping StatusHandler) {
        self.directAgain = again
        self.door = door
        self.knownPcs = Known(door: door, stoodMs: stoodMs)
        self.log = log
        self.pairedValue = paired
        self.seed = Crypto.fromB64url(paired.seed) ?? Bytes(repeating: 0, count: 32)
        let channels = PcLinks<PeerChannel>(closed: { $0.isClosed })
        self.links = channels
        let frames = PageLink(channels: { channels.usedChannel() })
        self.pageLink = frames
        self.replaced = Replaced(calls: frames, times: stays)
        self.enrol = Enrol(seed: seed)
        self.connector = connector
        self.status = status
        door.connect(calls: { channel, method, params, answer in frames.appCall(method, params, on: channel, answer) }, wake: { [weak self] in self?.nudge() })
        knownPcs.addresses = { [weak self] in self?.addressesOf($0) ?? [] }
        again.likely = { [weak self] in self.map { $0.knownPcs.likely($0.links.usedPc()) } ?? false }
        relays = finding.map { FoundPcs($0, nudge: { [weak self] in self?.nudge() }, gone: { [weak self] in self?.heardGone($0, $1, $2) }) }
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
        relays?.close()
        current?.close() // first: it ends the tunnels too and never waits for a stuck send
        for open in links.all() { open.close() }
        replaced.closeAll()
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

    /// The page answers a ring of the PC `deviceId`: for a minute it belongs there. True once its frames go there; asked again until then.
    public func pageTo(deviceId: String) -> Bool {
        guard !deviceId.isEmpty, let fp = paired.pcs.first(where: { $0.deviceId == deviceId })?.fingerprint else { return false }
        links.want(fp, until: Clock.nowMs() + 60_000)
        if links.usedPc() == fp, state.guarded({ shownPc }) == fp { return true }
        nudge()
        return false
    }

    /// Try now instead of after the pause.
    public func nudge() { turn(news: true) }

    private func turn(news: Bool) { condition.lock(); wake = true; if news { changed = true }; condition.broadcast(); condition.unlock() }

    /// The try to reach the server is over: a pause that waits for it ends. That is no news, so the pause after a failed try stays whole.
    private func reached() { condition.lock(); condition.broadcast(); condition.unlock() }

    /// The app came to the front or the network changed: the backoff starts over, every link proves itself (Probe: what takes the place
    /// of a silent one is made after 2 s, a silent one ends after 5 s), the known PCs are due, and a page on the tunnel tries its PC
    /// directly at once and then on DirectAgain's steps from the first.
    public func check() {
        state.lock(); attempt = 0; state.unlock()
        directAgain.now()
        knownPcs.startOver()
        links.retryNow()
        probe()
    }

    /// The link and every channel are probed on the connection's own thread (a stuck send never blocks the caller).
    public func probe() { state.lock(); probeNow = true; state.unlock(); nudge() }

    /// The app came to the front (true) or went behind (false): the pauses between tries stay short in front.
    public func front(_ isFront: Bool) {
        state.lock(); inFront = isFront; state.unlock()
        relays?.front(isFront)
    }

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

    /// Runs on the connection's threads for every channel that opens, to each PC and each time it links again (the ring's token and search).
    public func onChannel(_ listener: @escaping (_ pc: String, _ channel: PeerChannel) -> Void) { state.guarded { channelHandlers.append(listener) } }

    /// The open channels with their PCs' fingerprints.
    public var openChannels: [(pc: String, channel: PeerChannel)] { links.kept().compactMap { pc in links.open(pc).map { (pc: pc, channel: $0) } } }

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

    /// A PC said over the relays that a device is out. `stored` ends its saying so. This phone left with its person: as heardLeft. Taken out
    /// by another device: the PCs end its handshakes from now on, as they did before, and nothing is deleted here for it.
    private func heardGone(_ fp: String, _ entry: JSONObject, _ stored: @escaping () -> Void) {
        let info = paired
        guard !isStopped, info.pcs.contains(where: { $0.fingerprint == fp }) else { return }
        if FoundPcs.removes(entry, own: Crypto.b64url(Crypto.ed25519Public(seed: seed))) {
            log("taken out of the company, said over the relays")
            state.guarded { turnedAwayHandler }?(fp)
            return stored()
        }
        guard Proofs.leaves(entry, own: Leaving.key(info), pins: info.pcs.map { $0.publicKey }) else { return }
        let listener: ((() -> Void) -> Void)? = state.guarded { defer { leftHandler = nil }; return leftHandler }
        let answer = { [self] in state.guarded { leftKept = true }; stored() }
        if let listener = listener { listener(answer) } else if state.guarded({ leftKept }) { answer() }
    }

    /// The company's PCs changed (phoneUse.attach's answer); returns the pairing to store, or nil when nothing changed.
    @discardableResult
    public func updatePcs(_ pcs: [Pc]) -> Paired? {
        guard !pcs.isEmpty else { return nil }
        return update {
            attachedPcs = true
            return $0.withPcs(pcs)
        }
    }

    /// One change of the kept pairing at a time (phoneUse.attach's PCs, a re-enrolment): a new or removed pin, or a new certificate,
    /// registers again at the server (its tunnels end and come back), a new order only is kept. The channels to a PC whose pin went end
    /// here, whatever the server link does; a PC that stays keeps its own.
    private func update(_ change: (Paired) -> Paired?) -> Paired? {
        state.lock()
        let before = pairedValue
        guard let next = change(before), next.company != before.company || before.pcsJson != next.pcsJson else { state.unlock(); return nil }
        pairedValue = next
        let kept = Set(next.pcs.map { $0.fingerprint }), gone = Set(before.pcs.map { $0.fingerprint }).subtracting(kept)
        letGo = letGo.union(gone).subtracting(kept)
        let current = link
        state.unlock()
        if let current = current, !PhonePairing.samePins(before.pcs, next.pcs) || next.company != before.company { current.close() }
        for fp in gone { links.open(fp)?.close() } // one that is just being made ends in take()
        replaced.end(gone)
        nudge()
        return next
    }

    public var paired: Paired { state.lock(); defer { state.unlock() }; return pairedValue }

    /// The pinned PCs in the phone's order.
    public var pcs: [Pc] { paired.pcs }

    /// Wakes a PC of mine whose app is closed (its helper key `wakePub`) through this connection's meeting-server link (Wake), and where
    /// that does not reach it, over the public relays – no PC needs to be online. Any thread but the main one (network).
    public func wakePc(wakePub: String?, name: String) throws {
        do {
            guard let current = currentLink(), current.isUp else {
                nudge()
                throw AutarkError("This phone can't reach the meeting server right now – try again in a moment.")
            }
            try Wake.send(link: current, seed: seed, wakePub: wakePub, name: name, now: Clock.nowMs())
        } catch {
            guard let relays = relays, error as? AutarkError != Wake.refused(name) else { throw error }
            try relays.wake(wakePub, name: name, seed: seed, before: error)
        }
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

    public func down(reason: String) {
        log("meeting-server link ended " + reason)
        nudge()
    }

    /// The limit seen or ended: the last line goes out once more, so the page's status learns the new end. A page that a direct channel
    /// carries has none: nothing of it goes through the server.
    public func limit(at: Int64) {
        if at > 0 { log("the meeting server's daily limit was seen") }
        let before = limitUntil, seen = links.usedChannel()?.direct == true ? 0 : at
        state.lock(); limitSeen = seen; let line = lastStatus; let up = lastConnected; state.unlock()
        if limitUntil != before && !isStopped && !line.isEmpty { status(line, up) }
    }

    // MARK: the loop

    private func run() {
        while !isStopped {
            do {
                watch()
                openFound()
                try ensureLink()
                guard let current = currentLink() else { continue }
                let wanted = order()
                for gone in links.prune(pinned: wanted) { gone.close() }
                replaced.prune(wanted)
                if links.usedChannel() == nil && links.live() > 0 { settle(wanted, current, nil) } // the page's device dropped: move now
                var failure: Error? = nil
                let held = wanted.contains { door.keeps($0) } // the page waits for that device: no other one holds the loop meanwhile
                for fp in links.toOpen(order: held ? [] : wanted, online: { serverHas(current, $0) }, now: Clock.nowMs()) {
                    if isStopped { break }
                    if links.usedChannel() == nil { say("Connecting to \(nameOf(fp))…", false, trying: true) }
                    do { try openChannel(fp) } catch {
                        links.failed(fp, now: Clock.nowMs(), front: isFront)
                        if !paired.pcs.contains(where: { $0.fingerprint == fp }) { state.guarded { _ = unwilling.insert(fp) } } // an unpinned device: once per server connection
                        else if error as? AutarkError == PeerChannel.turnedAway, current.isUp, current.online(fp) { state.guarded { turnedAwayHandler }?(fp) }
                        if failure.map(RelayLink.needsUpdate) != true { failure = error }
                        continue
                    }
                    if door.keeps(fp) { break } // the others after it (upgrade)
                    if links.usedChannel() == nil { settle(wanted, current, nil); askForPort(due: false) } // the first channel up takes the page now
                }
                if !held, !wanted.contains(where: { door.keeps($0) }) { openDirect(late: false) } // the known PCs the server does not list
                settle(wanted, current, failure?.localizedDescription)
                if !isStopped { upgrade(wanted, current) }
                let now = Clock.nowMs()
                let unlisted = links.toOpen(order: wanted, online: { !addressesOf($0).isEmpty && !serverHas(current, $0) }, now: now)
                pause(min(PhoneConnection.checkMs, links.nextRetry(now: now), directAgain.waitMs(door.now()), door.waitMs(), max(1_000, knownPcs.waitMs(unlisted)),
                          found?.serverWaitMs() ?? Int64.max))
            } catch {
                if isStopped { break } // stop() ended what was being made: its doing, nothing to say
                if !pageCarried() && !openDirect(late: true) { say((error as? AutarkError)?.message ?? "Connection failed.", false) }
                state.lock(); let n = attempt; attempt += 1; state.unlock()
                pause(PhoneConnection.backoff(n, front: isFront))
            }
        }
        let current = currentLink() // stop() may have come while a link or channel was being made: what I made last ends here
        for open in links.all() { open.close() }
        replaced.closeAll()
        current?.close()
    }

    /// First in every turn of the loop, also while the server cannot be reached: the watchdogs of the server link and of every channel,
    /// and a probe asked for (check(), probe()).
    private func watch() {
        // A PC can answer on its direct channel while the meeting server is still silent or off.
        if let enrolled = update({ enrol.apply($0, keepingPcs: attachedPcs) }) { state.guarded { enrolledHandler }?(enrolled) }
        let asked = state.guarded { () -> Bool in defer { probeNow = false }; return probeNow }
        let current = currentLink(), open = links.all()
        if asked {
            current?.probe()
            for channel in open { channel.probe() }
            doubted.removeAll()
            later(milliseconds: Int(Probe.lateMs) + 50) { [weak self] in self?.turn(news: false) } // one without an answer is late by then
        }
        current?.checkAlive()
        for channel in open { channel.checkAlive() }
    }

    private func currentLink() -> RelayLink? { state.lock(); defer { state.unlock() }; return link }

    /// The page's device after this round. A move to another device, or its own device back after its channel ended, tells the page's
    /// frames (PageLink: the page reconnects) and the listener. A better way to the same device only moves the frames.
    private func settle(_ wanted: [String], _ current: RelayLink?, _ failure: String?) {
        condition.lock(); let next = links.pick(order: wanted); let pc = links.usedPc(); condition.unlock()
        if isStopped { return } // the next connection has the page
        let served = current?.isUp ?? false
        if let next = next, let pc = pc {
            if served { state.guarded { attempt = 0 } } // a channel that needs no meeting server leaves the pauses towards it as they are
            let listener = state.guarded { linkedHandler }
            let otherPc = pc != shownPc
            let back = next !== shown && (shown.map { $0.isClosed || $0.late } ?? true) // late: what the PC said on it may be lost, as on one that ended
            let moved = next !== shown
            shown = next
            let others = links.live() - 1
            let line = "Connected to \(nameOf(pc))" + (next.direct ? " directly" : "") + (others > 0 ? " (+\(others))" : "") + "."
            if next.direct { // the page's status carries both: a new line takes the end of the limit along, the same one goes out again for it
                if state.guarded({ lastStatus == line }) { limit(at: 0) } else { state.guarded { limitSeen = 0 } }
            }
            say(line, true)
            if moved || otherPc { pageLink.linked(next, pc: nameOf(pc), otherPc: otherPc || back) }
            state.guarded { shownPc = pc } // after the page's frames moved: pageTo's answer means they go there
            if (otherPc || back) && !isStopped { listener?() }
            return
        }
        unlink()
        if served, !wanted.contains(where: { current?.online($0) ?? false }) { say("No device of the company is online. Autark has to be running on at least one of them.", false) }
        else if let failure = failure { say(failure, false) } // else: an online device waits its retry, the last line stays
    }

    /// The pinned PCs' fingerprints in the phone's order, then (P5) the company's unpinned devices as the fallback; without a server link
    /// that shows them, those a channel stands to.
    private func order() -> [String] {
        let relay = currentLink()
        let shows = relay?.isUp ?? false
        let failed = state.guarded { unwilling }
        return PhonePairing.order(pins: paired.pcs, online: { relay?.online($0) ?? false }, mates: shows ? relay?.mates.map { $0.0 } ?? [] : links.kept(),
                                  live: { self.links.live($0) }, failed: failed)
    }

    /// No server link: true when a channel to a device still stands, and the page goes on over it; else the page hears that there is none.
    private func pageCarried() -> Bool {
        if isStopped { return true }
        if links.live() > 0 { settle(order(), currentLink(), nil); return true }
        unlink()
        return false
    }

    private func unlink() {
        if shown != nil { pageLink.unlinked() }
        shown = nil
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

    /// The company's list no longer names `fp`, and no server link since then says otherwise.
    private func isLetGo(_ fp: String) -> Bool { state.guarded { letGo.contains(fp) } }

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
    /// device answers on its newest channel), then the tunnel closes once no call runs on it (Replaced) – the page hears nothing. False: it
    /// stays on the tunnel. `by`: an asked port has only until then.
    private func tryDirect(_ fp: String, at addresses: [String], by: Int64?, instead used: PeerChannel, _ wanted: [String], _ current: RelayLink) -> Bool {
        if addresses.isEmpty { return false }
        do { try openChannel(fp, at: addresses, by: by) } catch { return false }
        if addressesOf(fp).isEmpty { door.linked() }
        settle(wanted, current, nil)
        hold(fp, used)
        return true
    }

    /// A newer channel to `fp` took the place of `old`. Put in first, then looked at, as in take().
    private func hold(_ fp: String, _ old: PeerChannel) {
        replaced.hold(fp, old)
        if isLetGo(fp) { replaced.end([fp]) }
    }

    /// The link to the meeting server: the one that stands, or a new one. One that owes an answer (Probe) stays until the new one took its
    /// place, or it answers after all.
    private func ensureLink() throws {
        let old = currentLink()
        if let old, old.serves { return }
        let info = paired
        let pins: [(String, Bytes)] = info.pcs.compactMap { pc in Crypto.fromB64url(pc.publicKey).map { (pc.fingerprint, $0) } }
        let next = RelayLink(seed: seed, pins: pins, company: info.company, connector: connector, events: self) // P5: protocol 2 where offered
        if links.usedChannel() == nil { say("Reaching the meeting server…", false, trying: true) }
        guard try reach(next, old, info.relay) else { return }
        let stale = state.guarded { () -> Bool in
            link = next
            unwilling.removeAll()
            let stale = pairedValue.company != info.company || !PhonePairing.samePins(pairedValue.pcs, info.pcs)
            if !stale { letGo.removeAll() } // from here on the server says who else belongs to the company
            return stale
        }
        old?.kill()
        knownPcs.linked()
        if stale { next.close() } // update() closed the old one: this one registered without the new pin or certificate
    }

    /// Connects `next` on a thread of its own; the channels are watched and the known PCs dialed meanwhile. False: `old` answered after
    /// all and stays.
    private func reach(_ next: RelayLink, _ old: RelayLink?, _ url: String) throws -> Bool {
        next.beside(old)
        let done = Future<Bool>()
        spawn("autark-server") { [weak self] in
            do { try next.connect(url: url); done.complete(true) } catch { done.fail(error) }
            self?.reached()
        }
        let since = door.now()
        while !done.isDone {
            watch()
            if isStopped { next.close(); throw AutarkError("Stopped.") }
            if let old, old.serves, next.takeBack() { return false }
            let left = state.guarded { attempt } > 0 ? 0 : max(0, since + Known.serverMs - door.now())
            openFound()
            openDirect(late: left == 0)
            if isStopped || done.isDone { continue }
            let look: Int64 = old?.isUp ?? false ? 250 : left > 0 ? left : PhoneConnection.checkMs
            pause(min(look, links.nextRetry(now: Clock.nowMs())), unless: { done.isDone })
        }
        do { return try done.get(timeout: 0) } catch {
            if old?.serves ?? false { return false }
            throw error
        }
    }

    /// The links that came about over the public relays, and the addresses told there. One that fails costs the PC nothing: the relays go on
    /// looking for it, and its other ways keep their own pauses.
    private func openFound() {
        found = relays?.now(paired)
        guard let way = found else { return }
        for fp in order() where !isStopped {
            guard paired.pcs.contains(where: { $0.fingerprint == fp }) else { continue }
            let old = links.open(fp)
            let stands = old.map { $0.direct && !$0.late && !$0.isClosed } ?? false
            way.linked(fp, stands)
            let addresses = way.addresses(fp), pipe = way.take(fp)
            if stands || (pipe == nil && addresses.isEmpty) { pipe?.close(); continue }
            let ways: [Route.Opener] = pipe.map { one in [{ one }] } ?? DirectPipe.openers(addresses, connector: connector, withinMs: DirectPipe.connectMs)
            do {
                try openChannel(fp, ways, windowMs: Route.directMs, patient: false, tunnel: false, row: paired.company?.row, welcome: { PeerChannel.welcomeSeconds })
            } catch {
                pipe?.close()
                continue
            }
            way.linked(fp, true)
            settle(order(), currentLink(), nil)
            if let old = old { hold(fp, old) }
        }
    }

    /// Whether `fp` is to be reached over the meeting server now: it is online there, and the relays had their time.
    private func serverHas(_ current: RelayLink?, _ fp: String) -> Bool { (current?.online(fp) ?? false) && (found?.server(fp) ?? true) }

    /// The known PCs that are due (Known) at their kept addresses, without the server's word: a dial that nobody answers costs its window,
    /// never the page. True when a channel stands afterwards.
    @discardableResult
    private func openDirect(late: Bool) -> Bool {
        if isStopped { return true }
        let current = currentLink()
        let up = current?.serves ?? false
        if !up, links.live() == 0 { unlink() }
        let wanted = order()
        standIns(wanted, current, up)
        let due = links.toOpen(order: wanted, online: { fp in
            knownPcs.due(fp, addressesOf(fp), up: up, listed: up && serverHas(current, fp), late: late)
        }, now: Clock.nowMs())
        var silent = due.filter { fp in
            if !up, links.usedChannel() == nil, knownPcs.near(addressesOf(fp)) { say("Connecting to \(nameOf(fp))…", false, trying: true) }
            knownPcs.begin(fp)
            return !knock(fp, patient: false)
        }
        // A PC with much to do answers later than the short dial waits. Only once every PC had that one, and where nothing better waits:
        // here one time limit covers the connection and its upgrade, so a PC that is switched off would cost all of it each time.
        if links.live() == 0, up || late { silent = silent.filter { links.live() > 0 || !knock($0, patient: true) } }
        for fp in silent {
            knownPcs.failed(fp)
            if !up { links.failed(fp, now: Clock.nowMs(), front: isFront) }
        }
        if links.live() == 0 { return false }
        settle(wanted, currentLink(), nil)
        return true
    }

    /// One direct dial of a known PC. No company row goes with it: at an address nobody vouched for, a stranger learns nothing of it.
    private func knock(_ fp: String, patient: Bool) -> Bool {
        if isStopped { return false }
        let ways = DirectPipe.openers(addressesOf(fp), connector: connector, withinMs: patient ? DirectPipe.patientMs : DirectPipe.connectMs)
        do {
            try openChannel(fp, ways, windowMs: Route.directMs, patient: patient, tunnel: false, row: nil, welcome: { PeerChannel.welcomeSeconds })
        } catch { return false }
        if links.usedChannel() == nil { settle(order(), currentLink(), nil) } // the first channel up takes the page now
        return true
    }

    /// A direct channel that owes an answer (Probe): what may take its place is made beside it, once for each question, and the old one
    /// stays only for what still runs on it (Replaced), or ends by itself (Probe). In its own Wi-Fi the PC is dialed again; elsewhere the
    /// way that surely works, the tunnel, may follow.
    private func standIns(_ wanted: [String], _ current: RelayLink?, _ up: Bool) {
        doubted.removeAll { !$0.late }
        for fp in wanted where !isStopped {
            guard let old = links.open(fp), old.direct, old.late, !doubted.contains(where: { $0 === old }) else { continue }
            let addresses = addressesOf(fp)
            if addresses.isEmpty { continue }
            let near = knownPcs.near(addresses)
            if !near && !(up && serverHas(current, fp)) { continue }
            doubted.append(old)
            do { try standIn(fp, old, addresses, tunnel: !near) } catch {
                if old.late || old.isClosed { knownPcs.failed(fp) }
                continue
            }
            settle(wanted, currentLink(), nil)
            hold(fp, old)
        }
    }

    private func standIn(_ fp: String, _ old: PeerChannel, _ addresses: [String], tunnel: Bool) throws {
        let window = tunnel ? Route.directMs : Int(Probe.deadMs - Probe.lateMs)
        let by = door.now() + Int64(window)
        let ways = DirectPipe.openers(addresses, connector: connector, withinMs: window).map { open -> Route.Opener in
            return {
                let pipe = try open()
                if old.isClosed || Probe.stillLate({ old.late }) { return pipe }
                pipe.close() // before a word went out: the PC keeps answering on the old one
                throw AutarkError("The channel answers again.")
            }
        }
        do {
            try openChannel(fp, ways, windowMs: window, patient: false, tunnel: false, row: nil, welcome: { max(1, Double(by - door.now()) / 1000) })
        } catch {
            guard tunnel, old.late || old.isClosed else { throw error }
            try openChannel(fp, [], windowMs: 0, patient: false, tunnel: true, row: paired.company?.row, welcome: { PeerChannel.welcomeSeconds })
        }
    }

    /// What the device `fp` sent on `channel`: enrolment answers go to Enrol, everything else to the page's frames. Of a PC that was let go
    /// (letGo) nothing is heard, also not what waited for bind, and the channel ends: none goes on with a word missing.
    private func heard(_ channel: PeerChannel, _ fp: String, _ message: JSONObject) {
        if isLetGo(fp) { channel.close(); return }
        if enrol.heard(channel, fp, message) { nudge(); return }
        if !heardLeft(channel, fp, message) { pageLink.fromPc(channel, message) }
    }

    private func ended(_ channel: PeerChannel, _ fp: String, _ openedAt: Int64) {
        let ms = max(0, door.now() - openedAt)
        let place = paired.pcs.firstIndex(where: { $0.fingerprint == fp }).map { "PC \($0 + 1)" } ?? "a device of the company"
        log("channel to \(place) ended \(ms) ms after its handshake, \(channel.direct ? "direct" : "tunnel"): \(channel.why)")
        links.ended(fp, channel, now: Clock.nowMs()) // one that dies within 5 s of opening waits (PcLinks)
        pageLink.channelClosed(channel)
        replaced.ended(channel)
        if knownPcs.ended(fp, direct: channel.direct, ms: ms) { directAgain.stood() }
        nudge()
    }

    /// Nothing new since the last pause: a long dial may go on.
    private var undisturbed: Bool { condition.lock(); defer { condition.unlock() }; return !changed && !isStopped }

    /// A channel to `fp`: straight to one of its addresses when one answers, else by an introduced direct channel; `direct`: at these only, and
    /// with `by` (Door's clock) only until then – the loop stands still meanwhile. Without `by` a page on the tunnel misses nothing, so a
    /// busy PC gets longer. A PC just dialed in vain is not dialed again before its tunnel.
    private func openChannel(_ fp: String, at direct: [String]? = nil, by: Int64? = nil) throws {
        let patient = direct != nil && by == nil
        let addresses = direct ?? (knownPcs.missed(fp) ? [] : addressesOf(fp))
        let ways = DirectPipe.openers(addresses, connector: connector, withinMs: patient ? DirectPipe.patientMs : DirectPipe.connectMs)
        let window = by.map { door.left($0, most: Route.directMs) } ?? Route.directMs
        try openChannel(fp, ways, windowMs: window, patient: patient, tunnel: direct == nil, row: paired.company?.row,
                        welcome: { by.map { Double(door.left($0, most: Door.welcomeMs)) / 1000 } ?? PeerChannel.welcomeSeconds })
    }

    /// The same over these `ways`, `patient` ones for longer while nothing else is new, then through the `tunnel` where that is wanted.
    private func openChannel(_ fp: String, _ ways: [Route.Opener], windowMs: Int, patient: Bool, tunnel: Bool, row: JSONObject?, welcome: () -> TimeInterval) throws {
        guard !isLetGo(fp), let pcPub = keyOf(fp) else { throw AutarkError("That device is not one of the company's.") }
        let relay = currentLink()
        var overServer = false
        let through: Route.Opener? = !tunnel ? nil : {
            overServer = true
            guard let relay = relay else { throw AutarkError("The meeting server is not connected.") }
            return try relay.open(fp)
        }
        let deviceId = paired.deviceId
        var made: ChannelListener?
        var openedAt: Int64 = 0
        let next = try Route.open(direct: ways, windowMs: windowMs, patientMs: patient ? DirectPipe.patientMs : 0, patient: { undisturbed }, tunnel: through) { pipe in
            let attempt = ChannelListener(heard: { [weak self] in self?.heard($0, fp, $1) }, ended: { [weak self] in self?.ended($0, fp, openedAt) })
            let channel = try PeerChannel.connect(tunnel: pipe, seed: seed, deviceId: deviceId, pcPublicKey: pcPub, listener: attempt, row: row, welcomeSeconds: welcome())
            made = attempt
            return channel
        }
        openedAt = door.now() // before bind: only from there on its end is heard
        if overServer, let without = found?.without(fp) { log("server-used, " + without) }
        if next.isClosed { made?.bind(next); throw AutarkError("\(nameOf(fp)) closed the connection.") } // what it said last is heard; then its backoff, never a tight loop
        if next.peerProtocol < PeerHandshake.linkProtocol { next.close(); throw AutarkError("Update Autark on \(nameOf(fp)) – it is older than this app.") }
        if next.small, links.usedChannel() == nil, addressesOf(fp).isEmpty, door.keep(fp, next) { // the question goes first
            made?.bind(next)
            if isLetGo(fp) { next.close() }
            if next.isClosed { pageLink.channelClosed(next) } // it ended before anybody listened: so did its question
            return
        }
        take(fp, next, made)
    }

    /// `channel` serves `fp` from now on – unless its pin went while the channel was made. It is put in first and looked at then, and
    /// update() stores the pins first and closes then: one of the two always sees it.
    private func take(_ fp: String, _ channel: PeerChannel, _ listener: ChannelListener?) {
        condition.lock(); links.put(fp, channel); condition.unlock()
        listener?.bind(channel)
        if isLetGo(fp) { channel.close() }
        if channel.isClosed { return pageLink.channelClosed(channel) }
        enrol.opened(channel, member: paired.company != nil)
        for heard in state.guarded({ channelHandlers }) { heard(fp, channel) }
    }

    private func pause(_ ms: Int64, unless over: () -> Bool = { false }) {
        condition.lock()
        if !wake && !isStopped && !over() { _ = condition.wait(until: Date().addingTimeInterval(Double(ms) / 1000)) }
        wake = false
        changed = false
        condition.unlock()
    }

    private func say(_ text: String, _ connected: Bool, trying: Bool = false) {
        if isStopped { return } // a stopped link (company switch, forget) never speaks over the next one
        state.lock()
        // Keep the update instruction through the next attempt, not through its outcome.
        if text == lastStatus || (trying && RelayLink.connectionHint(lastStatus) != nil) { state.unlock(); return }
        lastStatus = text
        lastConnected = connected
        state.unlock()
        status(text, connected)
    }
}
