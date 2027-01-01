// What it is: leaving a company on this phone – the "Delete …" of the company's three-dot menu (this device, or all the person's
// devices) and a PC's word that the person left it.
// Owns: the order of it. This phone alone: the company goes at once, with or without a device there; its signed goodbye is kept and
// LeaveTeller brings it (phone.forget {gone}), and the company is offered again (AppOffers). All devices: the wish is kept with its time (Leaving) before anything else happens, a PC of the company is
// asked (phone.leave), then the company goes from this phone whatever the answer was; without a yes the wish stays and LeaveTeller goes
// on telling it – no refusal ends it. A PC's word: kept first, answered, then the same deletion, once; the companies behind the one in front hear it by a
// short look (LeaveLook). A deletion the app did not live to end is finished at its next start, before a company opens. Only the company
// that goes loses its page's data. Also the lines the person reads about it.
// Never: deletes a company because a link ended, or runs two leaves at once.
import Foundation
import AutarkCore

extension AppModel {
    /// How long a leave waits for a PC of the company to answer the link, and then for its yes (together Android's 20 seconds).
    static let leaveLinkMs = 5_000
    static let leaveOnPcMs = 15_000

    /// The page's 'leave' {id, all}: also for a company that is not in front – it opens first when its PC is asked over its link.
    func leave(_ id: String, all: Bool) {
        guard leavingId == nil, let pairing = companies.pairing(id) else { return }
        let now = Clock.nowMs()
        if !all, let gone = Leaving.gone(pairing, at: now) {
            leaving.keep(pairing, at: now, port: companies.port(of: id), alone: true)
            offerAgain(id, pairing, gone)
            drop(id, note: "\(companyName(id)) is gone from this phone.")
            return
        }
        if id != companies.currentId { switchCompany(id) }
        guard id == companies.currentId, let paired = companies.currentPaired else { return }
        leavingId = id
        let name = companyName(id), use = useLink
        if !all { // a phone from before the certificates has no goodbye to sign: a PC takes it off the list now, or the person does
            quickNote = "Removing \(name) from this phone…"
            spawn("autark-leave") { [weak self] in
                let revoked = use.map { $0.waitLinked(timeoutMs: AppModel.leaveLinkMs) && $0.forgetHere(timeoutMs: AppModel.forgetOnPcMs) } ?? false
                onMain { if self?.leavingId == id { self?.drop(id, note: revoked ? "\(name) is gone from this phone." : AppModel.forgetNotOnPc) } }
            }
            return
        }
        leaving.keep(paired, at: Clock.nowMs(), port: companies.port)
        quickNote = "Taking you out of \(name) on all your devices…"
        spawn("autark-leave") { [weak self] in
            let told = use.map { $0.waitLinked(timeoutMs: AppModel.leaveLinkMs) && $0.leaveHere(timeoutMs: AppModel.leaveOnPcMs) } ?? false
            onMain { self?.leaveAnswered(id, paired, name, told) }
        }
    }

    private func leaveAnswered(_ id: String, _ paired: Paired, _ name: String, _ told: Bool) {
        guard leavingId == id else { return } // a PC's word came first: the company is gone already
        if told { leaving.heard(paired, port: companies.port(of: id)) }
        drop(id, note: told ? "You left \(name) on all your devices."
            : "\(name) is gone from this phone. Your other devices follow as soon as one of your PCs can be reached.")
    }

    /// `link` says that the person left the company on all their devices (PhoneConnection decides whose word counts).
    func hearLeft(_ link: PhoneConnection, _ paired: Paired, company id: String?) {
        guard let id = id else { return }
        let port = companies.port(of: id)
        link.onLeft { [weak self, leaving] answer in
            leaving.heard(paired, port: port)
            answer()
            later(milliseconds: PhoneConnection.leftFlushMs) { onMain { self?.leftHeard(id) } }
        }
    }

    private func leftHeard(_ id: String) {
        guard companies.pairing(id) != nil else { return }
        let name = companyName(id)
        drop(id, note: leavingId == id ? "You left \(name) on all your devices." : "You left \(name) on another device, so it is removed from this phone too.")
    }

    private func drop(_ id: String, note: String) {
        if leavingId == id { leavingId = nil }
        if id == companies.currentId { forgetLocally(id, note: note); return }
        let key = companies.pairing(id).map { Leaving.key($0) }, port = companies.port(of: id) // another company is in front and stays there
        #if APP_STORE
        if let company = storeDraftCompany(id) { StoreDraftApproval.clearApprovals(company: company) }
        #endif
        companies.remove(id)
        TalkCenter.shared.forget(company: id)
        quickNote = note
        pushCompanies()
        pushOffers()
        clearPage(key, port)
    }

    /// The company of `key` is off the list: a kept wish is told at once, and its page's data goes – WebKit may take many seconds for that
    /// or never answer, so nothing waits for it; without its yes the next start tries again. The other companies keep theirs.
    func clearPage(_ key: String?, _ port: Int) {
        if let key = key { leaving.offList(key) }
        teller.tryNow()
        bridge.forgetWebData(port: port, last: companies.ids.isEmpty) { [leaving] gone in
            if gone, let key = key { leaving.removed(key) }
        }
    }

    /// The companies behind the one in front have no connection: a short look hears whether the person left one of them,
    /// and tells their devices where Apple reaches this phone for a ring.
    func lookBehind() {
        guard leavingId == nil, RingPhone.shared?.busy != true else { return } // a ring is looked for on these connections now
        for id in companies.ids where id != companies.currentId {
            if let paired = companies.pairing(id) {
                look.look(paired, now: Clock.nowMs()) { hearLeft($0, paired, company: id); RingPhone.shared?.tell($0) }
            }
        }
    }

    /// At the start, before a company opens: ends a deletion the app did not live to end, and goes on telling the kept wishes.
    func finishLeaving() {
        let half = leaving.unfinished
        for id in companies.ids {
            guard let paired = companies.pairing(id) else { continue }
            if half.contains(where: { $0.key == Leaving.key(paired) }) { companies.remove(id); TalkCenter.shared.forget(company: id) } else { leaving.joined(paired) }
        }
        if half.isEmpty { teller.tryNow() }
        for gone in half { clearPage(gone.key, gone.port) }
    }

    /// The person paired with a company (again): an older wish to leave it is withdrawn, and nothing is offered again.
    func joinedAgain(_ paired: Paired) {
        for key in leaving.joined(paired) { teller.stop(key) }
        if let company = paired.company?.companyPub { deleted.forget(company) }
    }

    /// The company deleted from this phone alone can come back with one tap.
    private func offerAgain(_ id: String, _ paired: Paired, _ gone: JSONObject) {
        deleted.keep(paired, name: companyName(id), icon: companies.card(id).logo, person: companies.person(id), gone: gone)
    }

    private func companyName(_ id: String) -> String {
        let rows = (try? Json.parse(companies.listJson(pcName: nil))) as? [Any] ?? []
        let row = rows.compactMap { $0 as? JSONObject }.first { Json.str($0, "id") == id }
        return row.flatMap { Json.str($0, "name") }.flatMap { $0.isEmpty ? nil : $0 } ?? "the company"
    }
}
