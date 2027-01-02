// Owns: pairing in the home network, also without internet, as the PC's shared/link/typed/home.ts and Android's Home.java: every open
// socket to a device here (ws://<ip>:<port>/pair) stands beside the relays as one more of them. One text frame is the sealed content of
// one event, with the same roots, messages and words; there is no topic and no signature, and the clocks of the two are not compared.
// Also a limit for each socket: how many frames, how long it stands. On Due's thread, but for the sockets themselves.
// What is sent goes to the sockets a root was heard from; until then to all of them, as a relay would pass it on.
// Never: finding or dialing a device, how many sockets there are (Asking).
import Foundation

extension Find {
    final class Home: FindGround {
        /// The longest frame; the listener of the socket takes no longer one either.
        static let maxFrame = Roots.chars.last!
        /// No socket stands longer than the request it is for.
        private static let standsFor = Rules.requestFor + 60_000
        private static let minute = 60_000
        /// Frames a socket may send in a minute; a long word is 20. As many may wait to go out.
        private static let perMinute = 300

        private let due: Due
        /// The number of this run: a frame with it is our own.
        private let run = Words.doc()
        private var wires: [Wire] = []
        private var stands: [Stand] = []

        init(_ due: Due) { self.due = due }

        /// A socket that was dialed with `wire` as its listener. `gone` runs once when it is closed, on any thread.
        func join(_ wire: Wire, _ link: WebSocketLink, _ gone: @escaping () -> Void) {
            wires.append(wire)
            wire.until = due.after(Home.standsFor) { [weak wire] in wire?.end() }
            wire.opened(link, gone)
            // Whoever asks need not wait for the next time: the socket may stand seconds after the first `ask`.
            for one in stands {
                if let asked = one.asked, due.time.elapsed() - one.askedAt < Rules.askEvery, let frame = one.sealed(asked) { wire.say(frame) }
            }
        }

        func open(_ at: Roots.Meeting, known: Bool, takes: [String], _ heard: @escaping (Fields) -> Void) -> FindWay {
            let stand = Stand(self, Roots.derive(at.root, "seal"), takes, heard)
            stands.append(stand)
            return stand
        }

        /// One root.
        private final class Stand: FindWay {
            private weak var home: Home?
            private let due: Due
            let key: Bytes
            let takes: [String]
            let heard: (Fields) -> Void
            var from: [Wire] = []
            let seen: Seen
            var asked: Fields?
            var askedAt = 0

            init(_ home: Home, _ key: Bytes, _ takes: [String], _ heard: @escaping (Fields) -> Void) {
                self.home = home
                due = home.due
                self.key = key
                self.takes = takes
                self.heard = heard
                seen = Seen(home.due)
            }

            func send(_ body: Fields) {
                guard let home = home, home.stands.contains(where: { $0 === self }) else { return }
                if body["t"] == "ask" {
                    asked = body
                    askedAt = due.time.elapsed()
                }
                let to = from.isEmpty ? home.wires : from
                if to.isEmpty { return }
                guard let frame = sealed(body) else { return }
                for wire in to { wire.say(frame) }
            }

            func sealed(_ body: Fields) -> String? {
                guard let home = home else { return nil }
                let message = Fields(("v", .whole(Messages.version)), ("m", .text(Words.doc())), ("f", .text(home.run)), ("ts", .whole(due.time.wall() / 1000))).with(body)
                return try? Roots.seal(key, Messages.write(message), Crypto.random(Roots.ivBytes))
            }

            func close() { home?.stands.removeAll { $0 === self } }
        }

        /// A frame belongs to the first root whose key opens it; what no key opens is nobody's here.
        private func heard(_ wire: Wire, _ content: String) {
            guard wires.contains(where: { $0 === wire }) else { return }
            for one in stands {
                guard let json = Roots.open(one.key, content) else { continue }
                guard let message = Messages.read(json, now: nil).message, let t = message["t"]?.text, one.takes.contains(t),
                      message["f"] != .text(run), one.seen.isNew(message["m"]?.text ?? "") else { return }
                if !one.from.contains(where: { $0 === wire }) { one.from.append(wire) }
                one.heard(message)
                return
            }
        }

        /// One socket. What it says is counted on the thread that reads it, what goes out waits for a thread that may block.
        final class Wire: WebSocketListener {
            private weak var home: Home?
            private let due: Due
            private let lock = NSLock()
            // Under the lock:
            private var link: WebSocketLink?
            private var gone: (() -> Void)?
            private var told = false
            private var out: [String] = []
            private var writing = false
            private var since: Int
            private var count = 0
            // On Due's thread:
            fileprivate var until: Due.Timer?

            init(_ home: Home) {
                self.home = home
                due = home.due
                since = home.due.time.elapsed()
            }

            fileprivate func opened(_ link: WebSocketLink, _ gone: @escaping () -> Void) {
                let over: Bool = lock.guarded {
                    if told { return true } // before anybody listened
                    self.link = link
                    self.gone = gone
                    return false
                }
                if over {
                    due.post { self.leave() }
                    return gone()
                }
                link.start()
                if link.isClosed { closed("") }
            }

            func text(_ text: String) {
                let now = due.time.elapsed()
                let fits: Bool = lock.guarded {
                    if now - since >= Home.minute { since = now; count = 0 }
                    count += 1
                    return count <= Home.perMinute && text.utf8.count <= Home.maxFrame
                }
                if !fits { return hangUp() }
                due.post { self.home?.heard(self, text) }
            }

            func binary(_ data: Bytes) { hangUp() }

            func closed(_ reason: String) {
                let first: (() -> Void)? = lock.guarded {
                    let first = told ? nil : gone
                    told = true
                    gone = nil
                    link = nil
                    out = []
                    return first
                }
                due.post { self.leave() }
                first?()
            }

            private func leave() {
                due.off(until)
                until = nil
                home?.wires.removeAll { $0 === self }
                for one in home?.stands ?? [] { one.from.removeAll { $0 === self } }
            }

            private func hangUp() {
                guard let link = lock.guarded({ self.link }) else { return }
                spawn("pair-close") { link.close() }
            }

            /// Closes it; `gone` follows.
            func end() {
                leave()
                hangUp()
            }

            fileprivate func say(_ frame: String) {
                let (full, start): (Bool, Bool) = lock.guarded {
                    if link == nil { return (false, false) }
                    if out.count >= Home.perMinute { return (true, false) }
                    out.append(frame)
                    if writing { return (false, false) }
                    writing = true
                    return (false, true)
                }
                if full { end() }
                if start { spawn("pair-write") { self.write() } }
            }

            private func write() {
                while true {
                    let next: (WebSocketLink, String)? = lock.guarded {
                        guard let link = link, !out.isEmpty else { writing = false; return nil }
                        return (link, out.removeFirst())
                    }
                    guard let (link, frame) = next else { return }
                    do { try link.sendText(frame) } catch { link.kill() }
                }
            }
        }
    }
}
