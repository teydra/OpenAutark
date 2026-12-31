// What it is: the decisions of an agent's call on this phone, as plain values: what Apple's call screen (CallKit) is told in which state. Apple's
// push only says "a ring is coming"; which company, who rings and how the ring ends come from the devices (RingSearch) as lists of live rings.
// Owns: one ring on the screen at a time and its way: ringing > answered > given to the page; the reason it goes away with; a decline said
// before the ring is known (it goes out as soon as a device names the ring); a second push while one rings; a push while the app is in front.
// The hand-over to the page (`handOver`) is the one place an answer ends the CallKit call: web pages get no microphone under one. Sound
// in the app itself (WebRTC is linked) would keep the call there instead of `.end` + `.open`; nothing else here would change.
// Never: imports CallKit or PushKit, connects, reads a clock (every event brings `now`), or leaves a push without a `.report` as its first step.
import Foundation

/// A ring one device of `company` (this phone's own id of the company, Companies) says is live for this phone.
public struct LiveRing: Equatable {
    public let company: String
    public let callId: String
    public let chat: String
    public let name: String
    /// When it stops on the ringing device's clock (ms). That clock and this phone's may differ: it words an end, it never makes one.
    public let until: Int64

    public init(company: String, callId: String, chat: String, name: String, until: Int64) {
        self.company = company
        self.callId = callId
        self.chat = chat
        self.name = name
        self.until = until
    }

    /// The page's route that answers the call (Android's CallRingPlan.acceptRoute).
    public var route: String { "/#/chat/" + chat + "?answer=" + callId + "&autoAudio=1" }
}

/// What one device (`pc`: its fingerprint) answered to calls.live, read for this phone.
public struct RingList: Equatable {
    public let company: String
    public let pc: String
    public let rings: [LiveRing]
    /// The calls somebody is in: a ring found here was answered.
    public let running: Set<String>

    public init(company: String, pc: String, rings: [LiveRing], running: Set<String> = []) {
        self.company = company
        self.pc = pc
        self.rings = rings
        self.running = running
    }

    /// `result`: {calls: [LiveCall]} (the desktop's shared/model/call.ts); `device`: this phone's id in the company. The device leaves out
    /// rings that are not for this phone; one that names its devices all the same is checked, as on Android (CallRingPlan.parse).
    public init(company: String, pc: String, result: Any?, device: String) {
        let calls = (result as? JSONObject)?["calls"] as? [Any] ?? []
        var rings = [LiveRing](), running = Set<String>()
        for each in calls {
            guard let call = each as? JSONObject, let id = RingList.id(Json.str(call, "callId")) else { continue }
            if Json.str(call, "state") == "running" { running.insert(id); continue }
            guard Json.str(call, "state") == "ringing", let chat = RingList.id(Json.str(call, "conversationId")) else { continue }
            let plan = call["phoneRing"] as? JSONObject
            if !device.isEmpty, let devices = plan?["devices"] as? [Any], !devices.contains(where: { ($0 as? JSONObject).flatMap { Json.str($0, "device") } == device }) { continue }
            let caller = (plan?["caller"] as? JSONObject).flatMap { Json.str($0, "name") }
            let name = [Json.str(call, "agentName"), caller].compactMap { $0?.trimmingCharacters(in: .whitespacesAndNewlines) }.first { !$0.isEmpty }
            let until = Json.num(call, "until", plan.map { Json.num($0, "until", 0) } ?? 0)
            rings.append(LiveRing(company: company, callId: id, chat: chat, name: name ?? "Agent", until: Int64(until)))
        }
        self.init(company: company, pc: pc, rings: rings, running: running)
    }

    /// Ids go into a route: only the characters the PC's ids have, and short enough that the route is one (NoticeRoute).
    private static func id(_ text: String?) -> String? {
        guard let text = text, (1...80).contains(text.utf8.count) else { return nil }
        return text.utf8.allSatisfy { c in
            (48...57).contains(c) || (65...90).contains(c) || (97...122).contains(c) || c == 45 || c == 46 || c == 95 || c == 126
        } ? text : nil
    }
}

public struct RingDesk {
    /// How long a ring lasts (RING_MS on the PC).
    public static let ringMs: Int64 = 45_000
    /// The app did not come to the front so long after an answer: a notice says the call waits.
    public static let frontMs: Int64 = 5_000
    /// Every company answered and none has a ring for so long: it was over before this phone was connected. A device that has not heard of
    /// the ring yet hears it in that time.
    public static let emptyMs: Int64 = 8_000
    /// The page of a company in front rings itself; the call screen stays until that page had the time to come up.
    public static let pageMs: Int64 = 2_000
    /// The microphone is the page's once CallKit gave the sound back; so long without that word is long enough.
    public static let soundMs: Int64 = 1_500
    /// Shown until a device has said who rings.
    public static let unknownCaller = "Autark"

    public enum End: Equatable { case missed, answeredElsewhere, declinedElsewhere, over }

    public enum Step: Equatable {
        case report(UUID, String)
        case rename(UUID, String)
        case end(UUID, End)
        case decline(LiveRing)
        case open(LiveRing)
        case notice(LiveRing)
        case clearNotice(LiveRing)
    }

    private enum Phase: Equatable { case ringing, answered(at: Int64), handedOver(at: Int64) }

    private struct Call {
        let id: UUID
        let since: Int64
        var phase = Phase.ringing
        var ring: LiveRing?
        /// The devices that listed the ring: only one of these can say it is gone, another may not have heard of it yet.
        var seenBy = Set<String>()
        var noticed = false

        var ends: Int64 { since + RingDesk.ringMs }
    }

    private struct Owed { let ring: LiveRing; let until: Int64; var sent = false }

    private var call: Call?
    private var owed = [Owed]()
    /// A decline of a ring no device has named yet holds until then.
    private var blindUntil: Int64?
    /// A push that got no screen of its own (another rings, or the app is in front): rings nobody showed yet are looked for until then.
    private var lookUntil: Int64 = 0
    /// Rings this phone has shown, by company and call.
    private var known = Set<String>()
    /// Notices of rings of companies that are not in front: a tap opens one.
    private var offered = [LiveRing]()
    private var emptyCompanies = Set<String>()
    private var emptySince: Int64?
    private var activeSince: Int64?
    private var front: String?
    private let makeId: () -> UUID

    public init(makeId: @escaping () -> UUID = { UUID() }) { self.makeId = makeId }

    /// The devices are still asked.
    public func busy(_ now: Int64) -> Bool { call != nil || !owed.isEmpty || blindUntil != nil || now < lookUntil }

    /// Apple's push. The report comes first, always: an app that owes it is ended by iOS and gets no pushes any more.
    public mutating func push(_ now: Int64) -> [Step] {
        let id = makeId()
        emptyCompanies = []
        emptySince = nil
        blindUntil = nil // this push may be another ring: a "no" never goes to one the person has not seen
        if call != nil || activeSince != nil {
            lookUntil = now + RingDesk.ringMs
            return [.report(id, RingDesk.unknownCaller), .end(id, .over)]
        }
        call = Call(id: id, since: now)
        return [.report(id, RingDesk.unknownCaller)]
    }

    /// iOS did not show the call (a Focus, a blocked caller): the other devices ring on.
    public mutating func notShown(_ id: UUID) -> [Step] { if call?.id == id { return drop() }; return [] }

    /// Whether the app is in front, and the company whose page is.
    public mutating func seen(active: Bool, front: String?, _ now: Int64) -> [Step] {
        self.front = front
        if !active { activeSince = nil; return [] }
        if activeSince == nil { activeSince = now }
        if case .answered = call?.phase { return handOver(now) }
        return []
    }

    public mutating func answered(_ id: UUID, _ now: Int64) -> [Step] {
        guard call?.id == id, call?.phase == .ringing else { return [] }
        call?.phase = .answered(at: now)
        return activeSince == nil ? [] : handOver(now)
    }

    public mutating func declined(_ id: UUID, _ now: Int64) -> [Step] {
        guard let gone = call, gone.id == id else { return [] }
        if case .handedOver = gone.phase { return [] }
        let steps = drop()
        guard let ring = gone.ring else { blindUntil = gone.ends; return steps }
        return steps + owe(ring, now)
    }

    /// CallKit gave the sound back.
    public mutating func soundFree(_ now: Int64) -> [Step] {
        guard case .handedOver = call?.phase, let ring = call?.ring else { return [] }
        call = nil
        return [.open(ring)]
    }

    /// A notice of this phone was tapped.
    public mutating func tapped(company: String, callId: String) -> [Step] {
        guard let ring = offered.first(where: { $0.company == company && $0.callId == callId }) else { return [] } // an answered one goes on as the app comes to the front
        offered.removeAll { $0 == ring }
        return [.open(ring)]
    }

    /// The device took the decline (or had nothing left to decline); `taken` false: it did not reach one, the next list tries again.
    public mutating func declineEnded(_ ring: LiveRing, taken: Bool) {
        if taken { owed.removeAll { $0.ring == ring } } else { for i in owed.indices where owed[i].ring == ring { owed[i].sent = false } }
    }

    public mutating func heard(_ list: RingList, _ now: Int64) -> [Step] {
        var steps = [Step]()
        for i in owed.indices where owed[i].ring.company == list.company && !owed[i].sent {
            owed[i].sent = true
            steps.append(.decline(owed[i].ring))
        }
        var fresh = list.rings.filter { !known.contains(RingDesk.key($0)) }
        if blindUntil != nil, let ring = fresh.first {
            blindUntil = nil
            fresh.removeFirst()
            steps += owe(ring, now)
        }
        for ring in offered where ring.company == list.company && list.running.contains(ring.callId) { steps += withdraw(ring) }
        if let ring = call?.ring {
            if ring.company == list.company { steps += follow(ring, list, now) }
        } else if call != nil, let ring = fresh.first {
            fresh.removeFirst()
            steps += found(ring, by: list.pc)
        }
        if call == nil, now < lookUntil, let ring = fresh.first(where: { activeSince == nil || $0.company != front }) {
            known.insert(RingDesk.key(ring))
            if activeSince == nil {
                let id = makeId()
                call = Call(id: id, since: now, ring: ring, seenBy: [list.pc])
                steps.append(.report(id, ring.name))
            } else { // the page in front rings only for its own company
                offered.append(ring)
                steps.append(.notice(ring))
            }
        }
        if list.rings.isEmpty { emptyCompanies.insert(list.company) } else { emptyCompanies.remove(list.company); emptySince = nil }
        return steps
    }

    /// Time went by; `companies`: those this phone is in, nil while it cannot read them (before the first unlock after a restart).
    public mutating func tick(companies: Set<String>?, _ now: Int64) -> [Step] {
        var steps = [Step]()
        owed.removeAll { now >= $0.until }
        if let until = blindUntil, now >= until { blindUntil = nil }
        if let companies = companies, companies.isSubset(of: emptyCompanies) { emptySince = emptySince ?? now } else { emptySince = nil }
        for ring in offered where now >= lookUntil { steps += withdraw(ring) }
        guard let current = call else { return steps }
        if case .handedOver(let at) = current.phase, let ring = current.ring { // answered: its time is over only for a ring
            if now - at >= RingDesk.soundMs { call = nil; steps.append(.open(ring)) }
            return steps
        }
        if now >= current.ends { return steps + finish(.missed) }
        if current.ring == nil, let since = emptySince, companies?.isEmpty == true || now - since >= RingDesk.emptyMs { return steps + finish(.over) }
        switch current.phase {
        case .ringing:
            if let since = activeSince, now - since >= RingDesk.pageMs, let ring = current.ring, ring.company == front { return steps + finish(.over) }
        case .answered(let at):
            if !current.noticed, let ring = current.ring, now - at >= RingDesk.frontMs { call?.noticed = true; steps.append(.notice(ring)) }
        case .handedOver: break
        }
        return steps
    }

    /// iOS ends the app's time in the background: a call screen must not stay without anybody behind it.
    public mutating func outOfTime() -> [Step] {
        owed = []
        blindUntil = nil
        lookUntil = 0
        return finish(.missed)
    }

    // MARK: the steps between

    private static func key(_ ring: LiveRing) -> String { ring.company + "|" + ring.callId }

    private mutating func found(_ ring: LiveRing, by pc: String) -> [Step] {
        guard let id = call?.id else { return [] }
        known.insert(RingDesk.key(ring))
        call?.ring = ring
        call?.seenBy = [pc]
        if case .handedOver = call?.phase { call = nil; return [.open(ring)] } // answered before its name was known; the call screen is long gone
        return [.rename(id, ring.name)]
    }

    /// The ring on the screen in a new list of its company.
    private mutating func follow(_ ring: LiveRing, _ list: RingList, _ now: Int64) -> [Step] {
        if case .handedOver = call?.phase { return [] } // the page answers it now and says itself when it is over
        if list.running.contains(ring.callId) { return finish(.answeredElsewhere) }
        if list.rings.contains(where: { $0.callId == ring.callId }) { call?.seenBy.insert(list.pc); return [] }
        // before its time a ring stops by a "no" on another device; the list has no word for it
        return call?.seenBy.contains(list.pc) == true ? finish(ring.until > 0 && now >= ring.until ? .missed : .declinedElsewhere) : []
    }

    private mutating func handOver(_ now: Int64) -> [Step] {
        guard let current = call else { return [] }
        call?.phase = .handedOver(at: now)
        return notice(gone: current) + [.end(current.id, .over)]
    }

    private mutating func owe(_ ring: LiveRing, _ now: Int64) -> [Step] {
        known.insert(RingDesk.key(ring))
        owed.append(Owed(ring: ring, until: now + RingDesk.ringMs, sent: true))
        return [.decline(ring)]
    }

    private mutating func withdraw(_ ring: LiveRing) -> [Step] { offered.removeAll { $0 == ring }; return [.clearNotice(ring)] }

    /// The call leaves this phone, and the screen when it still shows it.
    private mutating func finish(_ end: End) -> [Step] {
        guard let gone = call else { return [] }
        let steps = drop()
        if case .handedOver = gone.phase { return steps }
        return steps + [.end(gone.id, end)]
    }

    private mutating func drop() -> [Step] {
        guard let gone = call else { return [] }
        call = nil
        return notice(gone: gone)
    }

    private func notice(gone: Call) -> [Step] { gone.noticed ? gone.ring.map { [.clearNotice($0)] } ?? [] : [] }
}
