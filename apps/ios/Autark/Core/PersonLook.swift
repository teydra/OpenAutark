// What this phone is right now in its person's My ID, read off the record, as the desktop's runtime/person/look.ts: without the key.
// Owns: that answer. Never: the file (PersonRecord), the rule (PersonList), whether the key still opens (PersonOwn).
import Foundation

struct PersonLook {
    /// `none`: never had a My ID. `in`: one of its devices. `left`: it went itself. `out`: another device removed it. `finished`: this My ID reached
    /// a limit and nobody trusts by it any more. The rest: the record itself.
    enum Is: String { case none, `in`, left, out, finished, lost, damaged, newer }

    /// A join that is not through. With `by`, that device may already have let `key` in: ask it for the list again.
    struct Joining: Equatable {
        let key: PersonKey
        let root: PersonKey?
        let by: PersonKey?
    }

    let `is`: Is
    /// This device's key, the person it is of, and that person's list as last known here.
    let me: PersonKey?
    let root: PersonKey?
    let list: PersonList?
    /// By the id of an entry: when this device first saw it, never a date somebody else named.
    let days: [String: PersonRecord.Seen]
    let joining: Joining?

    init(_ looked: PersonRecord.Looked) {
        switch looked {
        case .none: self.init(as: .none)
        case .unusable(.lost): self.init(as: .lost)
        case .unusable(.damaged): self.init(as: .damaged)
        case .unusable(.newer): self.init(as: .newer)
        case .here(let snapshot):
            let joining = snapshot.next.map { Joining(key: $0.key, root: $0.root, by: $0.by) }
            // PersonRecord: a key that is in stands beside its list.
            guard let now = snapshot.now, let root = now.root, let kept = snapshot.lists[root] else { self.init(as: .none, joining: joining); return }
            let standing = kept.list.standing
            let left = kept.list.entries.contains { if case .leave(let leave) = $0 { return leave.by == now.key } else { return false } }
            let here: Is = standing.finished != nil ? .finished : standing.now.contains(now.key) ? .in : left ? .left : .out
            self.init(as: here, me: now.key, root: root, list: kept.list, days: kept.days, joining: joining)
        }
    }

    private init(as here: Is, me: PersonKey? = nil, root: PersonKey? = nil, list: PersonList? = nil, days: [String: PersonRecord.Seen] = [:], joining: Joining? = nil) {
        self.is = here
        self.me = me
        self.root = root
        self.list = list
        self.days = days
        self.joining = joining
    }
}
