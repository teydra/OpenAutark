// Owns: this device and one other over the public relays, as on Android (Pair): knocking until a link stands (at 0, 4, 12 and 30 s, then
// every minute while a person looks, else every half hour as far as the app runs at all), who offers, the one try at a time with its 10
// seconds, the second way through a company PC when the straight one failed (a PC asks for that itself and brings it in its hello), and
// the first meeting (`meet` at the other's door, then this device's rows) until the other was heard once. On Due's thread.
// Never: the data channel and its handshake (FindApp), which prove who is there: what stands here only introduces.

extension Find {
    final class Pair {
        private static let looking = 60_000, resting = 29 * 60_000, tryFor = 10_000, gatherFor = 6_000, series = 10_000
        /// Tries of one device in a minute.
        private static let tries = 12
        /// How long a passage nobody came through is kept: the knocks at 0, 4, 12 and 30 s and the last one's try.
        private static let passageFor = 40_000
        private static let helloFor = 20_000, wordFor = 60_000, minute = 60_000
        private static let never = Int.min / 2

        private unowned let finder: Finder
        var other: Finder.Other
        let way: Lines.Way
        private let door: Lines.Way
        private let place: Bytes
        private(set) var words: Words!
        private let rowDoc = Words.doc()

        /// The number of the try these knocks are for; every message of it carries it.
        private var n: String?
        private var step = 0
        private var next: Due.Timer?
        private var seriesAt = Pair.never, oldAt = Pair.never, castAt = Pair.never, renewedAt = Pair.never
        /// A knock is due and no line of ours stands yet to hear the answer.
        private var waits = false
        private(set) var linked = false
        /// Heard on the relays, now or in an earlier run.
        private var known: Bool, told = false
        private var now: Try?
        /// When the last tries began: the other device may be in wrong hands, and each one costs both a while awake.
        private var began: [Int] = []
        /// The other side's number of the try that led to a link: its knocks still on their way over slow relays begin nothing.
        private var done: String?
        /// Of a device whose kind is not known: its offer was due and did not come, so it may be a PC, which waits for this phone's.
        private var missed = false
        /// Our own room at a company PC: every knock brings the other side's login while it stands.
        private var passage: Finder.Passage?
        private var passageEnd: Due.Timer?
        private var passageUntil = 0
        private var askedAt = Pair.never

        private final class Try {
            /// The other side's run, and its number for this try.
            let f: String, theirs: String
            let offers: Bool
            var answered = false
            var end: Due.Timer?
            /// This side's login to the PC that passes on; nil: the straight way. `own`: from our passage, not the other side's.
            var pass: Pass?
            var own: Bool
            /// Who made the offer waits here for the other's answer; told once, nil when none comes any more.
            private var waiting: ((String?) -> Void)?
            private var answer: String??

            init(_ f: String, _ theirs: String, offers: Bool, _ ours: Finder.Passage?, _ brought: Pass?) {
                self.f = f
                self.theirs = theirs
                self.offers = offers
                own = ours != nil
                pass = ours?.mine ?? brought
            }

            /// 2 lets the addresses of a PC that passes on through SdpCheck.
            var attempt: Int { pass == nil ? 1 : 2 }

            func wait(_ then: @escaping (String?) -> Void) { if let answer = answer { then(answer) } else { waiting = then } }

            /// False: it was told before.
            @discardableResult
            func tell(_ sdp: String?) -> Bool {
                if answer != nil { return false }
                answer = .some(sdp)
                waiting?(sdp)
                waiting = nil
                return true
            }
        }

        init(_ finder: Finder, _ other: Finder.Other, _ root: Bytes, key: Bytes) {
            self.finder = finder
            self.other = other
            way = Lines.Way(root, open: false)
            place = Roots.place(key)
            door = Lines.Way(Roots.door(key), open: true)
            known = other.known
            words = Words(finder.due, send: { [weak self] in self?.send($0, Pair.wordFor) }, reader: { [weak self] in self?.word($0, $1) })
        }

        private var due: Due { finder.due }

        private func after(_ ms: Int, _ work: @escaping (Pair) -> Void) -> Due.Timer { due.after(ms) { [weak self] in if let self = self { work(self) } } }

        // MARK: knocking

        /// From the start: at once, and by the times of the design.
        func knock() {
            if other.removed { return }
            let at = due.time.elapsed()
            due.off(next)
            if other.texts { greet(at); return }
            if at - seriesAt < Pair.series { next = after(seriesAt + Pair.series - at) { $0.knock() }; return }
            if !finder.stands() { waits = true; return }
            waits = false
            seriesAt = at
            step = 0
            if now == nil { n = nil }
            cast()
        }

        /// Where only texts go nobody waits for a link: one hello, so that a device with texts for this one says them now; and what waits
        /// here once more, as nobody answers a hello there.
        private func greet(_ at: Int) {
            if at - castAt < Pair.minute { next = after(castAt + Pair.minute - at) { $0.knock() }; return }
            waits = !finder.stands()
            if waits { return }
            castAt = at
            n = Pair.nonce()
            hello()
            words.heard()
            pace()
        }

        /// This device can be heard from now on. A knock from before may have had its answer sent to lines that were gone already, so one
        /// more goes out.
        func stands() { if waits { knock() } else { again(castAt + Pair.series) } }

        private func again(_ at: Int) {
            if linked || other.removed || now != nil || step <= Words.again.count { return }
            due.off(next)
            next = after(at - due.time.elapsed()) { $0.paced() }
        }

        /// The same when dead lines are found out one after the other, so that there was always one that seemed to stand. A relay that ends
        /// its lines again and again brings a knock a minute at most.
        func renewed(_ sure: Int) {
            if waits || castAt < sure { return }
            if other.texts { knock(); return }
            let time = due.time.elapsed()
            // One that is still to come keeps its time: each further line would else put it off by another minute.
            let at = max(time, castAt + Pair.series, renewedAt > time ? renewedAt : renewedAt + Pair.looking)
            renewedAt = at
            again(at)
        }

        /// The time was wrong until now, so nobody could read what was sent.
        func timed() { if !linked { knock() } }

        /// The person looks, or no longer: the pace changes, and one who starts looking gets a knock now.
        func looks(_ looking: Bool) {
            if linked || other.removed || waits { return }
            if looking { knock() } else if step > Words.again.count { pace() }
        }

        func linked(_ stands: Bool) {
            if stands {
                linked = true
                if let now = now { done = now.theirs }
                waits = false
                due.off(next)
                due.off(passageEnd)
                if !(now?.own ?? false) { giveBack() } // else the link may run through it
                end()
            } else if linked {
                linked = false
                giveBack()
                end()
                knock()
            }
        }

        private func cast() {
            if now == nil {
                castAt = due.time.elapsed()
                if n == nil || step == 0 || step > Words.again.count { n = Pair.nonce() }
                if !known && other.row != nil { meet() }
                hello()
            }
            if step < Words.again.count {
                let wait = Words.again[step]
                step += 1
                next = after(wait) { $0.cast() }
            } else {
                step = Words.again.count + 1
                pace()
            }
        }

        private func pace() {
            due.off(next)
            next = after(finder.looking ? Pair.looking : Pair.resting) { $0.paced() }
        }

        private func paced() {
            if other.texts { knock() } else if finder.stands() { cast() } else { waits = true }
        }

        private static func nonce() -> String { Crypto.hex(Crypto.random(16)) }

        private func hello() {
            guard let n = n else { return }
            send(Fields(("t", "hello"), ("n", .text(n)), ("relays", .whole(Relays.list)), ("pass", theirPass)), Pair.helloFor)
        }

        private var theirPass: Value? { passage.map { .object($0.theirs.fields) } }

        // MARK: through a company PC

        /// The straight way failed between two phones: with a passage the knocks begin anew and bring the other side's login.
        private func ask() {
            let at = due.time.elapsed()
            if !other.phone || passage != nil || at - askedAt < Pair.minute { return }
            askedAt = at
            let due = self.due
            finder.app?.passage { [weak self] got in
                guard let got = got else { return }
                due.post { if let self = self { self.through(got) } else { got.end() } }
            }
        }

        private func through(_ got: Finder.Passage) {
            if linked || way.closed || passage != nil || now?.pass != nil { got.end(); return }
            end()
            passage = got
            passageUntil = due.time.elapsed() + Pair.passageFor
            passageEnd = after(Pair.passageFor) { if $0.now == nil { $0.giveBack() } }
            seriesAt = Pair.never
            knock()
        }

        private func giveBack() {
            due.off(passageEnd)
            let mine = passage
            passage = nil
            mine?.end()
        }

        /// The other side may not have this device in its list yet: the key at its door, then the rows that show who added it.
        private func meet() {
            let meet = Fields(("v", .whole(Messages.version)), ("t", "meet"), ("m", .text(Words.doc())), ("f", .text(Words.doc())), ("key", .text(finder.key)))
            finder.lines.send(place, door, ttl: Pair.helloFor, { _ in meet })
            if words.saying(rowDoc) { words.heard() } else if let row = other.row {
                try? words.say(rowDoc, Fields(("w", "row"), ("rows", .list(row.map { .object($0) }))))
            }
        }

        private func send(_ body: Fields, _ ttl: Int) {
            let message = finder.message(body)
            finder.lines.send(place, way, ttl: ttl, { _ in message })
        }

        // MARK: what the other side says

        func message(_ message: Fields) {
            guard let t = message["t"]?.text else { return }
            let doc = message["doc"]?.text ?? ""
            if other.removed {
                if t == "hello", let gone = other.gone, !words.saying(rowDoc) {
                    let key = other.key
                    try? words.say(rowDoc, gone) { [weak self] in self?.finder.app?.told(key) }
                } else if t == "hello" { words.heard() } else if t == "got" { words.got(doc) }
                return
            }
            if t == "old" { finder.app?.old(other.key, thisOne: (message["v"]?.whole ?? 0) > Messages.version); return }
            if !told {
                known = true
                told = true
                words.drop(rowDoc)
                finder.app?.heard(other.key)
            }
            switch t {
            case "hello": if !other.texts { hello(message) }
            case "offer": if !other.texts { offer(message) }
            case "answer": answer(message)
            case "say": words.piece(message)
            case "got": words.got(doc)
            default: break // the kinds of other roots say nothing here
            }
            words.heard()
        }

        /// Its version is not ours.
        func otherVersion() {
            let at = due.time.elapsed()
            if other.removed || at - oldAt < Pair.minute { return }
            oldAt = at
            send(Fields(("t", "old")), Pair.helloFor)
        }

        private func hello(_ hello: Fields) {
            guard let f = hello["f"]?.text, let theirs = hello["n"]?.text else { return }
            let pass = Pass(hello["pass"])
            if let now = now, now.f == f, pass == nil || now.pass != nil { return }
            if theirs == done || often() { return }
            // Its offer may be on its way to the number it knows already: a login in its next hello takes nothing from that.
            var kept: String?
            if let now = now, now.f == f, !now.offers, !now.answered { kept = n }
            end()
            if kept != nil { n = kept }
            let mine = Try(f, theirs, offers: !other.phone || other.unsure && missed || Pair.before(finder.run, f), passage, pass)
            now = mine
            if n == nil { n = Pair.nonce() }
            if let at = hello["a"]?.list { finder.app?.addresses(other.key, at.compactMap { $0.text }.filter(Places.elsewhere)) }
            if !mine.offers {
                self.hello()
                until(mine, Pair.tryFor)
                return
            }
            until(mine, Pair.gatherFor)
            let due = self.due
            guard let app = finder.app else { return }
            app.offer(other.key, mine.pass) { [weak self] sdp, answer in
                due.post {
                    mine.wait(answer)
                    guard let self = self, mine === self.now, let n = self.n, let own = SdpCheck.own(sdp, offer: true, attempt: mine.attempt) else { mine.tell(nil); return }
                    self.send(Fields(("t", "offer"), ("to", .text(mine.f)), ("re", .text(mine.theirs)), ("n", .text(n)), ("sdp", .text(own)), ("pass", mine.own ? self.theirPass : nil)), Pair.tryFor)
                    self.until(mine, Pair.tryFor)
                }
            }
        }

        private func offer(_ offer: Fields) {
            guard let f = offer["f"]?.text, let re = offer["n"]?.text, offer["to"]?.text == finder.run, n != nil, offer["re"]?.text == n,
                  other.phone, !Pair.before(finder.run, f) else { return }
            if now?.f != f { // it heard our knock and its own hello did not reach us
                if often() { return }
                let kept = n
                end()
                n = kept
                let new = Try(f, re, offers: false, passage, nil)
                now = new
                until(new, Pair.tryFor) // also when what it offers is no good
            }
            guard let mine = now else { return }
            let pass = Pass(offer["pass"])
            if pass == nil && mine.pass != nil && !mine.own { return } // from before its login: the one that goes with it follows
            if let pass = pass, !mine.answered { // the one who offers decides whose PC it is
                mine.pass = pass
                mine.own = false
            }
            guard !mine.answered, let sdp = offer["sdp"]?.text.flatMap({ SdpCheck.check($0, offer: true, attempt: mine.attempt) }) else { return }
            mine.answered = true
            until(mine, Pair.gatherFor)
            let due = self.due
            finder.app?.answer(other.key, sdp, mine.pass) { [weak self] answer in
                due.post {
                    guard let self = self, mine === self.now, let own = SdpCheck.own(answer, offer: false, attempt: mine.attempt) else { return }
                    self.send(Fields(("t", "answer"), ("to", .text(mine.f)), ("re", .text(re)), ("sdp", .text(own))), Pair.tryFor)
                    self.until(mine, Pair.tryFor)
                }
            }
        }

        private func answer(_ answer: Fields) {
            guard let now = now, now.offers, answer["f"]?.text == now.f, answer["to"]?.text == finder.run, n != nil, answer["re"]?.text == n,
                  let sdp = answer["sdp"]?.text.flatMap({ SdpCheck.check($0, offer: false, attempt: now.attempt) }) else { return }
            if now.tell(sdp) { until(now, Pair.tryFor) } // the connection itself gets its whole time from here
        }

        /// By their bytes, as the other side compares them.
        private static func before(_ a: String, _ b: String) -> Bool { a.utf8.lexicographicallyPrecedes(b.utf8) }

        private func often() -> Bool {
            let at = due.time.elapsed()
            began.removeAll { at - $0 >= Pair.minute }
            if began.count >= Pair.tries { return true }
            began.append(at)
            return false
        }

        private func until(_ mine: Try, _ ms: Int) {
            due.off(mine.end)
            mine.end = after(ms) { pair in
                if mine !== pair.now { return }
                pair.missed = !mine.offers && !mine.answered
                pair.end()
                if mine.pass == nil { pair.ask() } else if pair.due.time.elapsed() >= pair.passageUntil { pair.giveBack() } // until then the next knock brings the login again
            }
        }

        /// Forgets the try. A link that comes about a moment later still counts: the app has it, not this.
        private func end() {
            guard let mine = now else { return }
            now = nil
            due.off(mine.end)
            mine.tell(nil)
            n = nil
        }

        private func word(_ word: Fields, _ stored: @escaping () -> Void) {
            let w = word["w"]?.text
            if w == "row" || other.texts && w != "text" { stored(); return } // it is in the list already, or has no say in one
            finder.app?.word(other.key, word, stored)
        }

        func close() {
            way.closed = true
            door.closed = true
            due.off(next)
            giveBack()
            end()
            words.close()
        }
    }
}
