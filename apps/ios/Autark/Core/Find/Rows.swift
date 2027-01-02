// Owns: what the word `row` may bring in at a first meeting over public relays (29.12.2026), as the PC's shared/link/find/row.ts, ported
// from apps/android/.../relay/find/Rows.java: which entry of the chain counts, who may add a device for whom, the reader's own My ID list,
// and a friend's note with their chain. All or nothing: one entry that fails, and nothing is taken.
// Vectors: apps/desktop/test/link-vectors/row-v1.json.
// Never: storing anything, or the messages (Messages).

extension Find {
    enum Rows {
        static let most = 20
        private static let refPattern = Pattern("dev_[0-9a-z]{10,40}")
        private static let tokenPattern = Pattern("[0-9a-f]{64}")

        /// What is taken, or the one word why nothing is.
        enum Verdict {
            case no(String)
            case rows([Fields])
            case list(PersonList)
            case friend(PersonKey)
        }

        static func signed(_ key: Value?, _ text: String, _ sig: Value?) -> Bool {
            guard let key = PersonKey(key?.text), let sig = PersonSignature(sig?.text) else { return false }
            return key.signed(text, sig)
        }

        /// By bytes: for Swift, two texts that only mean the same are equal too.
        private static func same(_ a: String?, _ b: String?) -> Bool {
            guard let a = a, let b = b else { return false }
            return a.utf8.elementsEqual(b.utf8)
        }

        // MARK: rows of a company

        /// A company's list as the reader holds it. `out`: the keys taken out, for good.
        struct Company {
            struct User {
                let n: Int
                let ref: String?
                let kind, role, status: String
                var leads: Bool { role == "ceo" && status != "removed" }
            }

            struct Device {
                let key: String
                let ref: String?
                let user: Int
                let removed: Bool
            }

            /// The reader's own user number.
            let me: Int
            var users: [User] = []
            var devices: [Device] = []
            var out: Set<String> = []

            init(me: Int) { self.me = me }

            func live(_ key: String?) -> Device? {
                guard let key = key, !out.contains(key) else { return nil }
                return devices.first { same($0.key, key) && !$0.removed }
            }

            private func user(_ n: Int) -> User? { users.first { $0.n == n } }

            private func knows(_ key: String, _ ref: String?) -> Bool { devices.contains { same($0.key, key) || same($0.ref, ref) } }

            /// Whom the row is about: the person whose record it brings, by its id and not by the number; one unknown here gets the next number.
            private func about(_ record: Fields?, _ n: Int) -> User? {
                guard let record = record else { return user(n) }
                let ref = record["ref"]?.text
                if let known = users.first(where: { same($0.ref, ref) }) { return known }
                let last = users.map(\.n).max() ?? 0
                return User(n: max(last, 0) + 1, ref: ref, kind: record["kind"]?.text ?? "", role: record["role"]?.text ?? "", status: "active")
            }

            private func mayAdd(_ by: User, _ about: User) -> Bool {
                if by.n == about.n { return true }
                if by.leads { return !(about.leads && about.n == me) }
                if about.kind != "human" || about.status != "active" || about.leads { return false }
                return !devices.contains { $0.user == about.n }
            }

            /// Takes one well-formed row into this list, or says why not.
            fileprivate mutating func take(_ row: Fields) -> String? {
                guard let device = row["device"]?.object, let key = device["key"]?.text, let signedBy = row["by"]?.text, let n = device["user"]?.whole else { return "rows" }
                let record = row["user"]?.object
                let ref = device["ref"]?.text
                if same(signedBy, key) { return "self" }
                guard let signer = live(signedBy), let by = user(signer.user) else { return "signer" }
                if device["kind"] != "pc", device["kind"] != "phone" { return "kind" }
                if out.contains(key) { return "out" }
                if knows(key, ref) { return "known" }
                if let record = record, record["role"] == "ceo", !by.leads { return "role" }
                guard let about = about(record, n), mayAdd(by, about) else { return "person" }
                if user(about.n) == nil { users.append(about) }
                devices.append(Device(key: key, ref: ref, user: about.n, removed: false))
                return nil
            }
        }

        /// `key`: the device that knocked, whose row must be the last. The rows count from the last one that a live device of `held` signed.
        static func company(_ held: Company, _ key: String, _ given: [Value]) -> Verdict {
            guard !given.isEmpty, given.count <= most else { return .no("rows") }
            let rows = given.compactMap { $0.object }
            guard rows.count == given.count, rows.allSatisfy(isRow) else { return .no("rows") }
            guard let from = rows.lastIndex(where: { held.live($0["by"]?.text) != nil }) else { return .no("signer") }
            var after = held
            for row in rows[from...] { if let no = after.take(row) { return .no(no) } }
            return same(rows.last?["device"]?.object?["key"]?.text, key) ? .rows(Array(rows[from...])) : .no("key")
        }

        /// A well-formed row that `by` signed. The signed text is built from the fields we know, so any other field there breaks the signature.
        static func isRow(_ row: Fields) -> Bool {
            guard let given = row["device"]?.object, let device = device(of: given), let by = row["by"]?.text else { return false }
            var person: Value = .null
            if let value = row["user"], value != .null {
                guard let record = value.object, let user = user(of: record), user["n"] == device["user"] else { return false }
                person = .object(user)
            }
            guard let text = try? Strict.stable(.object(Fields(("device", .object(device)), ("user", person)))) else { return false }
            return signed(row["by"], "wf-row-v1|\(text)|\(by)", row["sig"])
        }

        private static func device(of d: Fields) -> Fields? {
            guard isNumber(d["n"]), isNumber(d["user"]), ["pc", "phone", "web"].contains(d["kind"]), isText(d["name"], 60), PersonKey(d["key"]?.text) != nil,
                  let ref = d["ref"]?.text, refPattern.fits(ref), isTime(d["addedAt"]), d["addedBy"] == nil || isNumber(d["addedBy"]),
                  d["token"] == nil || d["token"]?.text.map(tokenPattern.fits) == true else { return nil }
            return Fields(("n", d["n"]), ("user", d["user"]), ("kind", d["kind"]), ("name", d["name"]), ("key", d["key"]), ("ref", d["ref"]), ("addedAt", d["addedAt"]),
                ("addedBy", d["addedBy"]), ("commOnly", d["commOnly"] == true ? true : nil), ("token", d["token"]))
        }

        private static func user(of u: Fields) -> Fields? {
            guard isNumber(u["n"]), ["human", "ai"].contains(u["kind"]), isText(u["name"], 80), ["ceo", "member"].contains(u["role"]), isText(u["ref"], 128),
                  u["manager"] == nil || isNumber(u["manager"]), u["title"] == nil || u["title"]?.text != nil else { return nil }
            // 80 as the PC counts, in UTF-16; a sign cut in half there cannot be held here, and then the signature does not fit
            let title = u["title"]?.text.map { String(decoding: $0.utf16.prefix(80), as: UTF16.self) } ?? ""
            return Fields(("n", u["n"]), ("kind", u["kind"]), ("name", u["name"]), ("role", u["role"]), ("ref", u["ref"]), ("manager", u["manager"]),
                ("title", title.isEmpty ? nil : .text(title)), ("addedAt", isTime(u["addedAt"]) ? u["addedAt"] : nil))
        }

        private static func isNumber(_ value: Value?) -> Bool { value?.whole.map { (1...999_999_999).contains($0) } ?? false }
        private static func isTime(_ value: Value?) -> Bool { value?.whole.map { (0...9_007_199_254_740_991).contains($0) } ?? false }
        private static func isText(_ value: Value?, _ most: Int) -> Bool { value?.text.map { !$0.isEmpty && $0.utf16.count <= most } ?? false }

        // MARK: the reader's own My ID list, and a friend

        static func own(_ held: PersonList, _ key: String, _ given: [Value]) -> Verdict {
            guard !given.isEmpty, given.count <= most else { return .no("rows") }
            var entries: [PersonEntry] = []
            for value in given {
                guard let entry = PersonEntry(value.any), case .add = entry else { return .no("rows") }
                entries.append(entry)
            }
            guard let key = PersonKey(key) else { return .no("list") }
            if held.standing.ever.contains(key) { return .no("known") }
            if entries.contains(where: { $0.root != held.open.root }) { return .no("list") }
            let after = held.joined(entries)
            let standing = after.standing
            return standing.finished == nil && standing.now.contains(key) ? .list(after) : .no("list")
        }

        static func noteText(_ me: String, _ them: String, _ by: String) -> String { "wf-friend-v1|\(me)|\(them)|\(by)" }

        /// The first entry is the note a device of the reader's side signed, the rest leads from the friend's person key to `key`.
        static func friend(_ held: PersonList, _ key: String, _ given: [Value]) -> Verdict {
            guard given.count >= 2, given.count <= most, let note = given[0].object, given[1].object != nil else { return .no("rows") }
            let mine = held.standing
            guard mine.finished == nil, let me = note["me"]?.text, same(me, held.open.root.text), let them = PersonKey(note["them"]?.text), let by = PersonKey(note["by"]?.text),
                  mine.now.contains(by), signed(note["by"], noteText(me, them.text, by.text), note["signed"]) else { return .no("note") }
            return leads(given.dropFirst(), them, key) ? .friend(them) : .no("list")
        }

        /// True when the entries lead from the person `id` to the device `key`, each signed by the device before it.
        private static func leads(_ chain: ArraySlice<Value>, _ id: PersonKey, _ key: String) -> Bool {
            var last: PersonKey?
            for value in chain {
                guard let entry = PersonEntry(value.any), entry.root == id else { return false }
                switch entry {
                case .open(let open) where last == nil: last = open.key
                case .add(let add) where add.by == last: last = add.key
                default: return false
                }
            }
            return same(last?.text, key)
        }
    }
}
