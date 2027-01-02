// Owns: the side that wants in, as the PC's shared/link/typed/asker.ts and Android's Asker.java: one request (`q`, `rk`) from its first
// `ask` to `done`. It answers every `take` with a point of its own, and the first one that proves it knows the digits is the one it goes
// on with. Three wrong proofs end it. On Due's thread.
// Never: which way a message goes, what is stored on this phone, a word for a person.

/// What the app does with what the request brings. Called on Due's thread; the answers may come from any thread.
protocol FindAsks: AnyObject {
    /// That device was taken out of who it speaks for, as far as this phone knows.
    func removed(_ id: String, _ key: String) -> Bool
    /// Somebody proved that they know the digits.
    func found(_ taker: Find.Rules.Met)
    /// A wrong proof; so many are left.
    func wrong(_ left: Int)
    /// This device's word that it joins that person, signed for the add entry there. nil: it does not.
    func join(_ taker: Find.Rules.Met, _ me: Find.Rules.Me, _ sig: @escaping (String?) -> Void)
    /// `done` holds. Store what it brings, then answer.
    func keep(_ done: Find.Fields, _ taker: Find.Rules.Met, _ kept: Find.Asker.Kept)
    /// The request is over. nil: paired; else silent, late, wrong, declined, busy, ended, broken or stopped.
    func end(_ why: String?)
}

extension FindAsks {
    func removed(_ id: String, _ key: String) -> Bool { false }
    func found(_ taker: Find.Rules.Met) {}
    func wrong(_ left: Int) {}
    func join(_ taker: Find.Rules.Met, _ me: Find.Rules.Me, _ sig: @escaping (String?) -> Void) {
        guard let root = PersonKey(taker.id), let by = PersonKey(taker.key), let key = PersonKey(me.key) else { return sig(nil) }
        sig(try? me.sign(PersonEntry.joinText(root, by: by, key: key, join: taker.join)))
    }
}

extension Find {
    final class Asker {
        /// The app's answer to `done`: `yes` with a word to send back, or none; the first answer counts.
        struct Kept {
            let yes: (_ back: Fields?) -> Void
            let no: () -> Void
        }

        /// One `take` that is being looked at.
        private final class One {
            let talk: ProofV2.Talk
            let ak: String
            let scalar: Bytes, y: Bytes
            var line: FindLine?
            /// Its `who` is still to come.
            var open = true
            var over = false
            var waits: Due.Timer?

            init(_ talk: ProofV2.Talk, _ ak: String, _ scalar: Bytes, _ y: Bytes) { self.talk = talk; self.ak = ak; self.scalar = scalar; self.y = y }
        }

        /// The request's own names: both together are this one request.
        let q: String, rk: String

        private let due: Due
        private let carrier: FindCarrier
        private let want: String, place: String
        private let began: Roots.Meeting
        private let secret: Bytes
        private let sought: ProofV2.Sought
        private let me: Rules.Me
        private let about: Fields
        /// Let go at the end: whoever asks holds this.
        private var app: FindAsks?
        private var ended: (() -> Void)?
        private let reply = Crypto.x25519Pair()
        private let number = Crypto.random(16)
        private let timers: Timers
        private var takes: [String: One] = [:]
        private var won: One?
        private var taker: Rules.Met?
        private var session: ProofV2.Session?
        private var wrongs = 0
        private var keeping = false, over = false

        /// `about`: what goes along in `mine` (`dev`, `id`, `name`). `ended`: nobody new has to be heard any more.
        init(_ due: Due, _ carrier: FindCarrier, want: String, place: String, began: Roots.Meeting, secret: Bytes, sought: ProofV2.Sought, me: Rules.Me, about: Fields, app: FindAsks, ended: @escaping () -> Void) {
            self.due = due
            self.carrier = carrier
            self.want = want
            self.place = place
            self.began = began
            self.secret = secret
            self.sought = sought
            self.me = me
            self.about = about
            self.app = app
            self.ended = ended
            timers = Timers(due)
            q = Crypto.hex(number)
            rk = Crypto.b64url(reply.pub)
        }

        /// From here on its timers hold it, until it is over.
        func start() {
            if over { return }
            timers.after(Rules.requestFor) { self.finish(self.won != nil ? "late" : "silent") }
            ask()
            for ms in Rules.askSoon { timers.after(ms) { if self.won == nil && self.takes.isEmpty { self.sendAsk() } } }
        }

        private func ask() {
            if won != nil { return }
            sendAsk()
            timers.after(Rules.askEvery) { self.ask() }
        }

        private func sendAsk() { carrier.send(Fields(("t", "ask"), ("q", .text(q)), ("rk", .text(rk)), ("kind", "phone"), ("want", .text(want)))) }

        func stop() {
            if let won = won, !over { won.line?.say(Fields(("w", "no"), ("why", "ended")), nil) }
            finish("stopped")
        }

        /// A `take` under the root it began on.
        func heard(_ take: Fields) {
            guard !over, won == nil, take["q"] == .text(q), let ak = take["ak"]?.text, takes[ak] == nil,
                  takes.values.filter({ !$0.over }).count < Rules.mostTakes, let theirs = Strict.b64url(take["ak"], 32, 32),
                  let talk = try? ProofV2.Talk(q: number, rk: reply.pub, ak: theirs, kind: "phone", want: want, place: place) else { return }
            let scalar = Crypto.random(32)
            guard let y = try? ProofV2.point(secret, talk, scalar), let at = try? Roots.talk(reply.secret, theirs, number, began) else { return }
            let one = One(talk, ak, scalar, y)
            takes[ak] = one
            waitFor(one)
            one.line = carrier.talk(at, Rules.Ear(word: { [weak self, weak one] word, stored in
                if let self = self, let one = one { self.word(one, word, stored) } else { stored() }
            }, sign: { [weak self, weak one] in
                if let self = self, let one = one { self.waitFor(one) }
            }))
            one.line?.say(Fields(("w", "point"), ("y", .text(Crypto.b64url(y)))), nil)
        }

        private func word(_ one: One, _ word: Fields, _ stored: @escaping () -> Void) {
            if !over && !one.over {
                switch word["w"]?.text {
                case "done" where won === one:
                    if !keeping { done(word, stored) }
                    return // its `got` comes once it is stored
                case "who" where one.open:
                    one.open = false
                    timers.off(one.waits)
                    who(one, word)
                case "no" where won === one:
                    let why = word["why"]?.text ?? "ended"
                    finish(why == "wrong" ? "broken" : why)
                case "no" where one.open:
                    drop(one)
                default: break
                }
            }
            stored()
        }

        private func who(_ one: One, _ who: Fields) {
            guard let id = who["id"]?.text, let key = who["key"]?.text, let theirY = Strict.b64url(who["y"], 32, 32),
                  ProofV2.checkWho(who, q: q, rk: rk, ak: one.ak, want: want, sought: sought) == nil, app?.removed(id, key) == false else { return drop(one) }
            guard let session = try? ProofV2.conclude(one.talk, scalar: one.scalar, askerY: one.y, takerY: theirY, asker: true, takerId: id, takerKey: key),
                  ProofV2.proofHolds(session.takerProof, who["proof"]) else { return miss(one) }
            let taker = Rules.Met(id: id, key: key, session: session.session, join: session.join, q: number)
            won = one
            self.taker = taker
            self.session = session
            for other in Array(takes.values) where other !== one { drop(other) }
            app?.found(taker)
            if !over { mine() }
        }

        private func miss(_ one: One) {
            wrongs += 1
            one.over = true
            let line = one.line
            line?.say(Fields(("w", "no"), ("why", "wrong"))) { _ in line?.close() }
            if wrongs >= Rules.tries { finish("wrong") } else { app?.wrong(Rules.tries - wrongs) }
        }

        private func mine() {
            guard want == ProofV2.device, let taker = taker, let app = app else { return mine(nil) }
            var told = false // on Due's thread
            app.join(taker, me) { [due] sig in
                due.post {
                    if told || self.over { return }
                    told = true
                    if let sig = sig { self.mine(sig) } else { self.finish("broken") }
                }
            }
        }

        private func mine(_ joinSig: String?) {
            guard let won = won, let session = session,
                  let sig = try? me.sign(ProofV2.signedText("mine", q: q, rk: rk, ak: won.ak, y: Crypto.b64url(won.y))) else { return finish("broken") }
            let word = Fields(("w", "mine"), ("proof", .text(Crypto.b64url(session.askerProof))), ("key", .text(me.key)), ("sig", .text(sig)), ("joinSig", joinSig.map { .text($0) })).with(about)
            // A word that cannot go out as it is would else be said again until the request is over.
            if (try? Messages.writeWord(word)) == nil { return finish("broken") }
            say(word)
        }

        /// Until `done` is there, it is said again: the other side may have been away.
        private func say(_ mine: Fields) {
            if over || keeping { return }
            won?.line?.say(mine) { [weak self] _ in
                guard let self = self, !self.over else { return }
                self.timers.after(2 * Rules.pieceWithin) { self.say(mine) }
            }
        }

        private func done(_ done: Fields, _ stored: @escaping () -> Void) {
            keeping = true
            guard let taker = taker, let session = session, let app = app,
                  ProofV2.checkDone(done, want: want, takerId: taker.id, takerKey: taker.key, me: me.key, myId: about["id"]?.text, join: session.join) == nil else {
                stored()
                return finish("broken")
            }
            var told = false // on Due's thread
            let answer = { [due] (work: @escaping () -> Void) in
                due.post {
                    if told || self.over { return }
                    told = true
                    stored()
                    work()
                }
            }
            app.keep(done, taker, Kept(yes: { back in
                answer {
                    if let back = back { self.won?.line?.say(back, nil) }
                    self.finish(nil)
                }
            }, no: { answer { self.finish("broken") } }))
        }

        private func waitFor(_ one: One) {
            if over || !one.open || one.over { return }
            timers.off(one.waits)
            one.waits = timers.after(Rules.pieceWithin) { self.drop(one) }
        }

        private func drop(_ one: One) {
            if one.over || won === one { return }
            one.over = true
            timers.off(one.waits)
            one.line?.close()
        }

        private func finish(_ why: String?) {
            if over { return }
            over = true
            timers.clear()
            for one in Array(takes.values) { drop(one) }
            if let line = won?.line { due.after(Rules.linger) { line.close() } }
            let app = self.app, ended = self.ended
            self.app = nil
            self.ended = nil
            app?.end(why)
            ended?()
        }
    }
}
