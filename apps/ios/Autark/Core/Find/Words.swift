// Owns: words between two devices without a link, as on Android (Words): cut into pieces, sent until the other side has them (after 4,
// 12 and 30 s, and again whenever it is heard), and put together here, each one told once however often it comes. And Pass: one login to
// a company PC that passes sealed packets on, for two devices whose networks block each other.
// Never: what a word means, or what outlives the app: who gave a word still has it.
import Foundation

extension Find {
    final class Words {
        static let again = [4_000, 8_000, 18_000]
        /// Words being put together at once, words remembered as told, and how long an unfinished one is kept.
        private static let joining = 8, toldMost = 200
        private static let kept = 10 * 60_000, storing = 30_000, heardFor = 30_000, gotEvery = 2_000

        /// A whole word. `stored` when it is kept: only then the other side stops sending it. Not run, it comes again.
        typealias Reader = (_ word: Fields, _ stored: @escaping () -> Void) -> Void

        private final class Out {
            let doc: String
            let pieces: [Fields]
            let got: (() -> Void)?
            var step = 0
            var sentAt = 0
            /// The next time it goes out by itself; nil: not before the other side is heard.
            var next: Due.Timer?
            init(_ doc: String, _ pieces: [Fields], _ got: (() -> Void)?) { self.doc = doc; self.pieces = pieces; self.got = got }
        }

        private struct In {
            let doc: String
            var parts: [Bytes?]
            let at: Int
        }

        private let due: Due
        private let send: (Fields) -> Void
        private let reader: Reader
        private var out: [Out] = []
        private var joined: [In] = []
        /// When a word's `got` went last, or 0 while it is being stored; the oldest first.
        private var told: [(doc: String, at: Int)] = []

        /// `send` takes a message's body (t and its own fields).
        init(_ due: Due, send: @escaping (Fields) -> Void, reader: @escaping Reader) {
            self.due = due
            self.send = send
            self.reader = reader
        }

        static func doc() -> String { Crypto.hex(Crypto.random(8)) }

        /// Says `word` until the other side has it, then runs `got`. The same `doc` once more changes nothing. Throws for a word no device reads.
        func say(_ doc: String, _ word: Fields, got: (() -> Void)? = nil) throws {
            if saying(doc) { return }
            let one = Out(doc, try Messages.cut(try Messages.writeWord(word), doc), got)
            out.append(one)
            put(one)
        }

        func saying(_ doc: String) -> Bool { out.contains { $0.doc == doc } }

        @discardableResult
        private func take(_ doc: String) -> Out? {
            guard let at = out.firstIndex(where: { $0.doc == doc }) else { return nil }
            let one = out.remove(at: at)
            due.off(one.next)
            return one
        }

        func drop(_ doc: String) { take(doc) }

        /// The other side was heard, so it listens now. What went out a moment ago may have met a closed app: that goes once more when
        /// its time is over.
        func heard() {
            let now = due.time.elapsed()
            for one in out {
                let left = one.sentAt + Words.heardFor - now
                if left <= 0 { anew(one) } else if one.next == nil { one.next = due.after(left) { [weak self] in self?.anew(one) } }
            }
        }

        private func anew(_ one: Out) {
            due.off(one.next)
            one.step = 0
            put(one)
        }

        private func put(_ one: Out) {
            one.sentAt = due.time.elapsed()
            for piece in one.pieces { send(piece) }
            guard one.step < Words.again.count else { one.next = nil; return }
            // A relay takes one a second, so a long word is on its way for as many seconds.
            let wait = Words.again[one.step] + (one.pieces.count - 1) * Relays.every
            one.step += 1
            one.next = due.after(wait) { [weak self] in self?.put(one) }
        }

        func got(_ doc: String) { take(doc)?.got?() }

        func piece(_ say: Fields) {
            guard let doc = say["doc"]?.text, let k = say["k"]?.whole, let of = say["of"]?.whole, of > 0, of <= Messages.maxPieces, let part = Strict.b64url(say["b"], 1, Messages.piece) else { return }
            let now = due.time.elapsed()
            if let before = told.first(where: { $0.doc == doc }) {
                if before.at != 0 && now - before.at >= Words.gotEvery { tell(doc) }
                return
            }
            joined.removeAll { now - $0.at > Words.kept }
            if !joined.contains(where: { $0.doc == doc }) {
                if joined.count >= Words.joining { joined.removeFirst() }
                joined.append(In(doc: doc, parts: Array(repeating: nil, count: of), at: now))
            }
            guard let at = joined.firstIndex(where: { $0.doc == doc }), joined[at].parts.count == of, k >= 0, k < of, joined[at].parts[k] == nil else { return }
            joined[at].parts[k] = part
            if joined[at].parts.contains(where: { $0 == nil }) { return }
            let whole = joined.remove(at: at).parts.flatMap { $0 ?? [] }
            if told.count >= Words.toldMost { told.removeFirst() }
            guard let word = Messages.readWord(whole) else { tell(doc); return }
            told.append((doc, 0))
            due.after(Words.storing) { [weak self] in self?.told.removeAll { $0.doc == doc && $0.at == 0 } }
            let due = self.due
            reader(word) { [weak self] in due.post { self?.tell(doc) } }
        }

        private func tell(_ doc: String) {
            let now = max(1, due.time.elapsed())
            if let at = told.firstIndex(where: { $0.doc == doc }) { told[at].at = now } else { told.append((doc, now)) }
            send(Fields(("t", "got"), ("doc", .text(doc))))
        }

        func close() {
            for one in out { due.off(one.next) }
            out = []
            joined = []
        }
    }

    /// As it travels in the `pass` of a hello or an offer: where the PC is, the two words and until when. Never a log line.
    struct Pass: Equatable {
        /// turn:ip:port?transport=udp or tcp.
        let urls: [String]
        let user: String, word: String
        /// Seconds since 1970.
        private let until: Int

        /// From a message or a PC's answer; nil when it is none or no good.
        init?(_ value: Value?) {
            guard let from = value?.object else { return nil }
            let pass = Fields(("urls", from["urls"]), ("user", from["user"]), ("word", from["word"]), ("until", from["until"]))
            guard Messages.isPass(.object(pass)), let user = pass["user"]?.text, let word = pass["word"]?.text, let until = pass["until"]?.whole else { return nil }
            urls = (pass["urls"]?.list ?? []).compactMap { $0.text }
            self.user = user
            self.word = word
            self.until = until
        }

        var fields: Fields { Fields(("urls", .list(urls.map { .text($0) })), ("user", .text(user)), ("word", .text(word)), ("until", .whole(until))) }
    }
}
