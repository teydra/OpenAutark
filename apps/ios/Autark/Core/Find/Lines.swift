// Owns: the app's lines to the public relays, one per relay for everything in it, as on Android (Lines): where an inbox stands (the
// first 3 of its order that answer, and back up when an earlier one returns), what is heard there, and sending to the first 5 of the
// other's order that answer, as slowly as these free servers want it (Relays). A line that died shows only when nobody answers on it, so
// one that was silent is asked with a ping, at the latest when the app comes to the front or its network changes.
// A flood cannot keep the iPhone busy for long: a door is no longer listened at there for half an hour, and for any other topic an inbox
// leaves a flooded relay for the next one, as long as two remain where it is looked for.
// Never: what a message means (Finder), or the socket itself (URLSessionSocket).
import Foundation

/// One place where messages are waited for. Asked on Due's thread.
protocol FindInbox: AnyObject {
    /// The SHA-256 that puts the relays into this inbox's order.
    var place: Bytes { get }
    var ways: [Find.Lines.Way] { get }
    /// Something for `way`, opened; from a stranger as well as from the other side.
    func heard(_ way: Find.Lines.Way, _ json: Bytes)
    /// The first line stands, or the last one is gone.
    func stands(_ stands: Bool)
    /// Another line stands beside those there were, and of those none has shown since `sure` that it still brings anything. One or two
    /// lines alone make nothing sure: the other side may not reach just those relays, and its answer goes past them.
    func renewed(_ sure: Int)
    /// The time was moved: what was said until now nobody could read.
    func timed()
}

extension FindInbox {
    func renewed(_ sure: Int) {}
    func timed() {}
}

extension Find {
    final class Lines {
        /// A whole dial, however busily the other end answers.
        private static let dial = 12_000, answer = 8_000, largest = 64 * 1024
        /// Some relays never say that a subscription stands: after this long without a no it does.
        private static let standsAfter = 1_500
        private static let pingAnswer = 10_000, silent = 150_000, lookEvery = 60_000, idle = 60_000
        private static let cool = 30_000, coolMost = 30 * 60_000, refusedFor = 10 * 60_000
        /// So many dials in a row without one that stood: the iPhone itself has no way out, and the rest of the list can wait.
        private static let lostAfter = 6
        private static let lostFor = 15_000, lostMost = 5 * 60_000
        /// Minutes in a row above Relays.flood before an inbox leaves that relay.
        private static let flooded = 3
        /// Characters a minute that nobody asked for before a relay is left alone; and characters a minute of any kind.
        private static let junkMost = 512 * 1024, allMost = 8 * 1024 * 1024
        /// Characters of one connection that may wait for Due's thread before no more is read from it, and what a small message counts as.
        fileprivate static let waiting = 256 * 1024, small = 1024
        /// Characters an hour for one way at one relay, below any flood of a minute: at an open one (its door), and at one that only a
        /// pair and who watches a relay know. An event counts at least `event`.
        private static let openHour = 1024 * 1024, pairHour = 4 * 1024 * 1024, event = 2 * 1024, hour = 60 * 60_000
        fileprivate static let never = Int.min / 2

        /// One root as one of the two sides uses it.
        final class Way: Hashable {
            let topic: Bytes, seal: Bytes
            /// Whoever knows the device's public key has this root too (its door), so it is the first to go in a flood.
            let open: Bool
            /// Its other side is no longer one of ours: what still waits for its turn stays here.
            var closed = false
            private var hour = Int.min
            private var three: [String] = []

            init(_ root: Bytes, open: Bool) {
                self.open = open
                topic = Roots.derive(root, "topic")
                seal = Roots.derive(root, "seal")
            }

            /// The last, the current and the next hour's, for who listens.
            fileprivate func topics(_ now: Int) -> [String] {
                if now != hour {
                    three = (now - 1...now + 1).map { Roots.topic(topic, $0) }
                    hour = now
                }
                return three
            }

            static func == (a: Way, b: Way) -> Bool { a === b }
            func hash(into hasher: inout Hasher) { hasher.combine(ObjectIdentifier(self)) }
        }

        private final class Box {
            let inbox: FindInbox
            let order: [String]
            var stood = false
            /// The lines that stood when it was last looked at: relay -> its connection.
            var lines: [String: Int] = [:]
            /// When one of them last brought anything.
            var sure = Lines.never
            init(_ inbox: FindInbox, _ order: [String]) { self.inbox = inbox; self.order = order }
        }

        private let due: Due
        private let clock: Clock
        private let hosts: [String]
        private let url: (String) -> String
        private let connector: WebSocketConnector
        /// Dials wait for a network, each on a thread of its own.
        private let dials = DispatchQueue(label: "autark-find-dial", qos: .userInitiated, attributes: .concurrent)
        private var inboxes: [Box] = []
        private var lines: [String: Line] = [:]
        /// Topic -> the inboxes and ways it is for, of this hour.
        private var heardBy: [String: [(inbox: FindInbox, way: Way)]] = [:]
        private var lost = 0
        private var waitUntil = 0
        private var checkedAt = Lines.never
        private var arranging = false
        /// The time was moved, and who listens has not been told yet.
        private var timed = false
        private var closed = false

        /// `url`: the address of a relay by its host; the app gives "wss://" + host.
        init(_ due: Due, _ clock: Clock, _ hosts: [String], _ connector: WebSocketConnector, url: @escaping (String) -> String = { "wss://" + $0 }) {
            self.due = due
            self.clock = clock
            self.hosts = hosts
            self.connector = connector
            self.url = url
            clock.moved = { [weak self] in
                guard let self = self else { return }
                self.timed = true
                for line in self.lines.values { line.refusesUntil = 0 } // they may have refused the wrong date
                self.arrange()
            }
            due.after(Lines.lookEvery) { [weak self] in self?.look() }
        }

        // MARK: what others ask of the lines (Due's thread)

        /// Adds the inbox, or reads its ways again.
        func stand(_ inbox: FindInbox) {
            if !inboxes.contains(where: { $0.inbox === inbox }) { inboxes.append(Box(inbox, Roots.order(inbox.place, hosts))) }
            arrange()
        }

        func leave(_ inbox: FindInbox) {
            inboxes.removeAll { $0.inbox === inbox }
            arrange()
        }

        func stands(_ inbox: FindInbox) -> Bool { inboxes.first { $0.inbox === inbox }?.stood ?? false }

        /// Sends to who listens at `place`; `message` is asked for each copy as it leaves, with the topic it leaves under. `end` is told,
        /// once, how many relays took it before `ttl` ms were over.
        func send(_ place: Bytes, _ way: Way, ttl: Int, _ message: @escaping (String) -> Fields, end: ((Int) -> Void)? = nil) {
            if closed { return }
            let sending = Sending(self, Roots.order(place, hosts), way, message, due.time.elapsed() + ttl, end)
            for _ in 0..<Relays.send { sending.next() }
            arrange()
            due.after(ttl) { sending.over() }
        }

        /// The app came to the front: every line that was silent proves itself.
        func check() {
            let now = due.time.elapsed()
            if now - checkedAt < Lines.pingAnswer { return }
            checkedAt = now
            lost = 0
            waitUntil = 0
            for line in Array(lines.values) { line.prove(Lines.pingAnswer) }
            arrange()
        }

        /// The iPhone's network changed: what stood on the old one is gone, whether the sockets know it or not.
        func moved() {
            lost = 0
            waitUntil = 0
            for line in Array(lines.values) {
                line.coolUntil = 0
                line.cooled = 0
                line.drop()
                line.keep()
            }
            clock.check()
            arrange()
        }

        func close() {
            closed = true
            inboxes.removeAll()
            for line in lines.values { line.drop() }
            lines.removeAll()
            heardBy.removeAll()
        }

        // MARK: which lines there are

        private func look() {
            for line in Array(lines.values) { line.prove(Lines.silent) }
            arrange()
            if !closed { due.after(Lines.lookEvery) { [weak self] in self?.look() } }
        }

        private func line(_ host: String) -> Line {
            if let line = lines[host] { return line }
            let line = Line(self, host)
            lines[host] = line
            return line
        }

        /// Once after everything that happens now.
        private func arrange() {
            if arranging || closed { return }
            arranging = true
            due.post { [weak self] in
                self?.arranging = false
                self?.arranged()
            }
        }

        private func arranged() {
            if closed { return }
            let now = due.time.elapsed(), hour = Roots.hour(clock.seconds())
            var heard: [String: [(inbox: FindInbox, way: Way)]] = [:]
            var wanted: [String: Set<String>] = [:]
            for box in inboxes {
                let ways = box.inbox.ways
                for way in ways { for topic in way.topics(hour) { heard[topic, default: []].append((box.inbox, way)) } }
                for host in places(box.order, now) {
                    let line = self.line(host)
                    var topics = wanted[host] ?? []
                    for way in ways where (line.muted[way] ?? 0) <= now { topics.formUnion(way.topics(hour)) }
                    wanted[host] = topics
                }
            }
            heardBy = heard
            for line in Array(lines.values) {
                line.topics = wanted[line.host] ?? []
                line.go(now)
            }
            if timed {
                timed = false
                for box in inboxes { box.inbox.timed() }
            }
            for box in inboxes {
                var standing: [String: Int] = [:]
                var fresh = false
                var sure = Lines.never, kept = 0
                for host in box.order {
                    guard let line = lines[host], line.stands, wanted[host] != nil else { continue }
                    standing[host] = line.run
                    if box.lines[host] == line.run {
                        kept += 1
                        sure = max(sure, line.heardAt)
                    } else { fresh = true }
                }
                if kept >= Relays.stand { box.sure = max(box.sure, sure) }
                box.lines = standing
                let stands = !standing.isEmpty
                if stands != box.stood {
                    box.stood = stands
                    box.inbox.stands(stands)
                } else if fresh { box.inbox.renewed(box.sure) }
            }
        }

        /// Where an inbox of this order should be: down the list until 3 stand. One that is tried again does not take the place of one
        /// that stands.
        private func places(_ order: [String], _ now: Int) -> [String] {
            var out: [String] = []
            var standing = 0
            let spare = order.prefix(Relays.send).filter { host in lines[host].map { $0.coolUntil <= now && $0.leftUntil <= now } ?? true }.count
            for host in order {
                let line = lines[host]
                if let line = line, line.coolUntil > now || line.leftUntil > now && spare >= 2 { continue }
                let stands = line?.stands ?? false
                if !stands && out.count >= Relays.stand { continue }
                out.append(host)
                if stands {
                    standing += 1
                    if standing == Relays.stand { break }
                }
            }
            return out
        }

        // MARK: one message on its way out

        private final class Sending {
            private unowned let on: Lines
            private let order: [String]
            let way: Way
            private let message: (String) -> Fields
            let until: Int
            private let end: ((Int) -> Void)?
            private var at = 0, open = 0, taken = 0
            private(set) var told = false

            init(_ on: Lines, _ order: [String], _ way: Way, _ message: @escaping (String) -> Fields, _ until: Int, _ end: ((Int) -> Void)?) {
                self.on = on
                self.order = order
                self.way = way
                self.message = message
                self.until = until
                self.end = end
            }

            /// Gives it to the next relay that is not known to be away.
            func next() {
                let now = on.due.time.elapsed()
                while !told && at < order.count {
                    let line = on.line(order[at])
                    at += 1
                    if line.coolUntil > now || line.refusesUntil > now { continue }
                    open += 1
                    line.queue.append(self)
                    line.go(now)
                    return
                }
                if open == 0 { over() }
            }

            /// The time and the topic are those of the moment it leaves, so waiting makes nothing stale.
            func event() throws -> Event {
                let now = on.clock.seconds(), topic = Roots.topic(way.topic, Roots.hour(now))
                var dated = message(topic)
                dated["ts"] = .whole(now)
                // What the relay reads as the time is up to 10 s early: a clock that is always 7 s off would else mark this iPhone on every topic.
                return Event(topic: topic, content: try Roots.seal(way.seal, try Messages.write(dated), Crypto.random(12)), at: now - Int.random(in: 0...10))
            }

            func took() {
                open -= 1
                taken += 1
                if open == 0 { over() }
            }

            func failed() {
                open -= 1
                next()
            }

            func over() {
                if told { return }
                told = true
                end?(taken)
            }
        }

        // MARK: one relay

        private final class Line {
            private unowned let on: Lines
            let host: String
            var topics: Set<String> = []
            var queue: [Sending] = []
            /// Sent and not answered yet, by the event's id, in the order they left.
            private var unanswered: [(id: String, sending: Sending)] = []
            private var sentAt: [Int] = []
            private var socket: WebSocketLink?
            private var ears: Ears?
            /// Counts the connections: what an old one still says is not heard.
            private(set) var run = 0
            private var dialing = false, pumping = false
            private(set) var stands = false
            private var subscribed = ""
            /// Said no to what was asked, on this connection; `complained`: said something else before it answered.
            private var refused = false, complained = false
            /// Characters of this minute that nobody here asked for, and all of them.
            private var junk = 0, all = 0
            private var openedAt = 0, usedAt: Int
            private(set) var heardAt = 0
            /// `leftUntil`: flooded, so an inbox stands elsewhere until then.
            var coolUntil = 0, refusesUntil = 0
            private(set) var leftUntil = 0
            var cooled = 0
            private var counts: [String: Int] = [:]
            private var minute = 0
            /// Ways above Relays.flood in this minute, and for how many minutes in a row.
            private var flooding: Set<Way> = []
            private var floods: [Way: Int] = [:]
            /// Open ways this relay is not asked for, until then.
            private(set) var muted: [Way: Int] = [:]
            /// What came for a way: since when, and how much of its hour.
            private var hours: [Way: (since: Int, size: Int)] = [:]
            private var cooling: Due.Timer?

            init(_ on: Lines, _ host: String) {
                self.on = on
                self.host = host
                usedAt = on.due.time.elapsed()
            }

            private var due: Due { on.due }

            /// Later, if the lines are still there.
            private func after(_ ms: Int, _ work: @escaping (Line) -> Void) {
                due.after(ms) { [weak self, weak on = self.on] in if let self = self, on != nil { work(self) } }
            }

            /// Does what is due here: dial, subscribe, send, or close.
            func go(_ now: Int) {
                if on.closed { return }
                let wanted = !topics.isEmpty || !queue.isEmpty || !unanswered.isEmpty
                if wanted { usedAt = now }
                if socket == nil {
                    if wanted && !dialing { dial(now) }
                    return
                }
                if !wanted && now - usedAt >= Lines.idle { drop(); return }
                subscribe()
                pump()
            }

            private func dial(_ now: Int) {
                if coolUntil > now || on.waitUntil > now { return } // arrange() is due again when either is over
                dialing = true
                run += 1
                let mine = run, url = on.url(host), connector = on.connector, due = self.due
                let ears = Ears(due) { [weak self] what in
                    guard let self = self else { return }
                    if case .closed = what { self.ended(mine); return }
                    if self.run != mine { return }
                    switch what {
                    case .text(let text): self.heard(text)
                    case .other(let size): self.heardAt = due.time.elapsed(); self.waste(size)
                    case .closed: break
                    }
                }
                on.dials.async { [weak self] in
                    let opened = try? connector.connect(url: url, listener: ears, options: .init(connectTimeoutMs: Lines.dial, maxMessage: Lines.largest))
                    due.post {
                        guard let self = self else { opened?.kill(); return }
                        self.dialed(mine, opened, ears)
                    }
                }
                // A connector that hangs longer than it was told: what it opens later is closed at once.
                after(Lines.dial + 1_000) { line in
                    if mine != line.run || !line.dialing { return }
                    line.run += 1
                    line.dialing = false
                    line.fell()
                }
            }

            private func dialed(_ mine: Int, _ opened: WebSocketLink?, _ ears: Ears) {
                if mine != run || on.closed { opened?.kill(); return }
                dialing = false
                guard let opened = opened, !opened.isClosed else { fell(); return }
                socket = opened
                self.ears = ears
                openedAt = due.time.elapsed()
                heardAt = openedAt
                subscribed = ""
                refused = false
                complained = false
                opened.start()
                on.arrange()
            }

            private func subscribe() {
                if topics.isEmpty {
                    if !subscribed.isEmpty { say("[\"CLOSE\",\"f\"]") }
                    subscribed = ""
                    stands = false
                    return
                }
                let sorted = topics.sorted()
                var next = "[\"REQ\",\"f\""
                for start in stride(from: 0, to: sorted.count, by: Relays.topicsPerFilter) {
                    let some = sorted[start..<min(start + Relays.topicsPerFilter, sorted.count)].map { "\"\($0)\"" }.joined(separator: ",")
                    next += ",{\"kinds\":[\(Event.kind)],\"#p\":[\(some)],\"limit\":0}"
                }
                next += "]"
                if next == subscribed { return }
                subscribed = next
                complained = false
                say(next)
                let mine = run
                if !stands {
                    after(Lines.standsAfter) { line in
                        if mine != line.run || next != line.subscribed || line.stands { return }
                        if line.complained { line.refuse() } else { line.standing() }
                    }
                }
            }

            private func standing() {
                if stands || socket == nil || subscribed.isEmpty { return }
                stands = true
                on.lost = 0
                on.arrange()
            }

            private func pump() {
                while !pumping, let by = socket, !queue.isEmpty {
                    let now = due.time.elapsed()
                    sentAt.removeAll { now - $0 >= Relays.minute }
                    var wait = 0
                    if let last = sentAt.last, let first = sentAt.first {
                        wait = max(last + Relays.every, sentAt.count < Relays.perMinute ? 0 : first + Relays.minute) - now
                    }
                    if wait > 0 {
                        pumping = true
                        after(wait) { line in
                            line.pumping = false
                            line.pump()
                        }
                        return
                    }
                    let next = queue.removeFirst()
                    if next.told || next.way.closed || next.until <= now { continue }
                    guard let event = try? next.event() else { next.over(); continue } // too long to be sent anywhere
                    sentAt.append(now)
                    unanswered.append((event.id, next))
                    let before = by.frames
                    say(event.text)
                    // Many a relay says nothing. If anything came from it since, its line stood until here; else the line has to show it first.
                    after(Lines.answer) { line in
                        guard line.socket === by, line.unanswered.contains(where: { $0.id == event.id }) else { return }
                        let took: (Line) -> Void = { line in if line.socket === by { line.answered(event.id)?.took() } }
                        if by.frames == before { line.ask(took) } else { took(line) }
                    }
                }
            }

            private func answered(_ id: String) -> Sending? {
                guard let at = unanswered.firstIndex(where: { $0.id == id }) else { return nil }
                return unanswered.remove(at: at).sending
            }

            private func say(_ text: String) {
                guard let socket = socket else { return }
                do { try socket.sendText(text) } catch { socket.kill() }
            }

            /// A line silent for `ms` is asked, and one that does not answer within 10 s is over.
            func prove(_ ms: Int) {
                if socket != nil && due.time.elapsed() - heardAt >= ms { ask(nil) }
            }

            private func ask(_ lives: ((Line) -> Void)?) {
                guard let asked = socket else { return }
                let before = asked.frames, at = due.time.elapsed()
                do { try asked.ping() } catch { asked.kill() }
                after(Lines.pingAnswer) { line in
                    guard line.socket === asked else { return }
                    if asked.frames != before {
                        line.heardAt = line.due.time.elapsed()
                        lives?(line)
                    } else if line.due.time.elapsed() - at >= 2 * Lines.pingAnswer { line.ask(lives) // the app slept meanwhile: its answer may lie unread
                    } else { line.ended(line.run) }
                }
            }

            private func heard(_ text: String) {
                let size = text.utf8.count
                heardAt = due.time.elapsed()
                turn(heardAt)
                all += size
                if all > Lines.allMost { leave(); return }
                guard let said = (try? Strict.read(text))?.list, said.count >= 2, let what = said[0].text else { waste(size); return }
                switch what {
                case "EVENT" where said.count > 2:
                    if !event(said[2].object, size) { waste(size) }
                case "EOSE":
                    if stands { waste(size) } else { standing() }
                case "CLOSED":
                    if subscribed.isEmpty { waste(size) } else { refuse() } // empty: of what was closed here, or once more
                case "NOTICE":
                    complained = !stands // a greeting, or its no: what answers what was asked decides
                    waste(size)
                case "OK" where said.count > 2:
                    guard let sending = said[1].text.flatMap(answered) else { waste(size); return }
                    if said[2].flag != false { sending.took(); return }
                    let why = (said.count > 3 ? said[3].text ?? "" : "").lowercased()
                    if why.hasPrefix("duplicate") { sending.took(); return }
                    if ["created", "timestamp", "future", "too old", "clock"].contains(where: { why.contains($0) }) { on.clock.check() }
                    refusesUntil = due.time.elapsed() + Lines.refusedFor
                    sending.failed()
                    let waiting = queue
                    queue = []
                    for other in waiting { other.failed() }
                default: waste(size)
                }
            }

            /// Refused here: the inbox goes to the next one, and comes back later each time. The line itself stays for what is sent.
            private func refuse() {
                refused = true
                cool()
                subscribed = ""
                stands = false
                topics = []
                on.arrange()
            }

            /// A relay that keeps sending what nobody asked for costs a phone's data: it is left alone for as long as one can be.
            private func waste(_ size: Int) {
                turn(due.time.elapsed())
                junk += size
                if junk >= Lines.junkMost { leave() }
            }

            private func leave() {
                drop()
                cooled = 10
                cool()
                again()
                on.arrange()
            }

            /// False: not for this iPhone.
            private func event(_ event: Fields?, _ size: Int) -> Bool {
                guard let event = event, let content = event["content"]?.text else { return false }
                var found: (topic: String, by: [(inbox: FindInbox, way: Way)])?
                for value in event["tags"]?.list ?? [] {
                    if let tag = value.list, tag.count > 1, tag[0].text == "p", let topic = tag[1].text, let by = on.heardBy[topic] { found = (topic, by); break }
                }
                guard let (topic, by) = found else { return false }
                let heavy = self.heavy(by[0].way, size), flood = self.flood(topic, by[0].way)
                if heavy || flood { return true }
                if content.utf8.count > Roots.chars[Roots.chars.count - 1] { return true } // no junk: whoever knows a topic could end the line with it
                for one in by { if let json = Roots.open(one.way.seal, content) { one.inbox.heard(one.way, json) } }
                return true
            }

            private func turn(_ now: Int) {
                if now - minute < Relays.minute { return }
                junk = 0
                all = 0
                if now - minute >= 2 * Relays.minute { floods = [:] } else { floods = floods.filter { flooding.contains($0.key) } }
                minute = now
                counts = [:]
                flooding = []
            }

            /// More than an hour's share for this way: whoever stays below a flood all night costs data and battery too.
            private func heavy(_ way: Way, _ size: Int) -> Bool {
                let now = due.time.elapsed(), most = way.open ? Lines.openHour : Lines.pairHour
                hours = hours.filter { now - $0.value.since < Lines.hour }
                var hour = hours[way] ?? (now, 0)
                let was = hour.size > most
                hour.size += max(Lines.event, size)
                hours[way] = hour
                if !was && hour.size > most { away(way, hour.since + Lines.hour) }
                return hour.size > most
            }

            /// An open way is not asked for here until then; for any other the inbox goes to another relay.
            private func away(_ way: Way, _ until: Int) {
                let now = due.time.elapsed(), least = max(until, now + Lines.coolMost)
                if way.open { muted[way] = least } else { leftUntil = least }
                after(least - now) { $0.on.arrange() }
                on.arrange()
            }

            private func flood(_ topic: String, _ way: Way) -> Bool {
                let now = due.time.elapsed()
                turn(now)
                let count = (counts[topic] ?? 0) + 1
                counts[topic] = count
                if count == Relays.flood + 1, flooding.insert(way).inserted {
                    floods[way, default: 0] += 1
                    if floods[way, default: 0] >= Lines.flooded {
                        floods[way] = nil
                        away(way, now)
                    }
                }
                return count > Relays.opened
            }

            /// The connection `which` is over, or did not come about.
            private func ended(_ which: Int) {
                if which != run || dialing { return }
                let good = !refused && due.time.elapsed() - openedAt >= Relays.minute
                drop()
                if good { // at once again, once
                    cooled = 0
                    keep()
                } else {
                    cool()
                    again()
                }
                on.arrange()
            }

            private func fell() {
                if !any() {
                    on.lost += 1
                    if on.lost >= Lines.lostAfter {
                        let ms = min(Lines.lostMost, Lines.lostFor * (on.lost / Lines.lostAfter))
                        on.waitUntil = due.time.elapsed() + ms
                        after(ms) { $0.on.arrange() }
                    }
                }
                cool()
                again()
                on.arrange()
            }

            /// Sent and not answered: again on this relay's next line. Who has it already knows its `m`.
            func keep() {
                queue = unanswered.map { $0.sending } + queue
                unanswered = []
            }

            /// What waited here goes to the next relay of its order.
            private func again() {
                let all = unanswered.map { $0.sending } + queue
                unanswered = []
                queue = []
                for sending in all { sending.failed() }
            }

            private func cool() {
                let ms = min(Lines.coolMost, Lines.cool << min(cooled, 10))
                // Without any line that stands the iPhone may be offline itself, which says nothing about this relay.
                if any() { cooled += 1 }
                coolUntil = due.time.elapsed() + ms
                due.off(cooling)
                cooling = due.after(ms) { [weak on = self.on] in on?.arrange() }
            }

            private func any() -> Bool { on.lines.values.contains { $0.stands } }

            func drop() {
                for box in on.inboxes where box.lines.count >= Relays.stand && box.lines[host] == run { box.sure = max(box.sure, heardAt) }
                run += 1
                let old = socket
                socket = nil
                ears = nil
                dialing = false
                stands = false
                subscribed = ""
                old?.close()
            }
        }

        /// What one connection says, brought to Due's thread.
        private final class Ears: WebSocketListener {
            enum Said { case text(String), other(Int), closed }

            private let due: Due
            private let said: (Said) -> Void
            private let room = NSCondition()
            private var free = Lines.waiting

            init(_ due: Due, _ said: @escaping (Said) -> Void) { self.due = due; self.said = said }

            func text(_ text: String) { bring(text.utf8.count, .text(text)) }
            func binary(_ data: Bytes) { bring(data.count, .other(data.count)) } // no relay sends any
            func closed(_ reason: String) { due.post { [said = self.said] in said(.closed) } }

            /// On the thread that reads: whoever sends faster than this iPhone can look has to wait, and nothing piles up here.
            private func bring(_ length: Int, _ what: Said) {
                let size = min(Lines.waiting, max(Lines.small, length)), until = Date(timeIntervalSinceNow: Double(Lines.answer) / 1000)
                room.lock()
                while free < size { if !room.wait(until: until) { room.unlock(); return } }
                free -= size
                room.unlock()
                due.post { [self] in
                    room.lock()
                    free += size
                    room.signal()
                    room.unlock()
                    said(what)
                }
            }
        }
    }
}
