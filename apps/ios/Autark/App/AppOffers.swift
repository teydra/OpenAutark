// What it is: the companies this phone can add with one tap – those on the person's other devices, and those deleted from this phone.
// Owns: the list for the page ('offers'), its tap ('offerAdd') and every answer to it ('offerAdded'): added over the open link
// (CompanyOffers), or by a request a person accepts on a device of that company (PairRun, behind the page; its code stands in the app's
// own sheet, OfferCode, whose Cancel withdraws it); the same request from the connect level when no company is left; and that an added
// company opens only when it is the only one.
// Never: adds a company by itself, runs two adds at once, takes another company than the one asked for, or gives the page a key or a code.
import Foundation
import AutarkCore

extension AppModel {
    /// The connect level's rows: with a company on the phone they stand in the page's list instead.
    var offeredAgain: [DeletedCompanies.Row] { companies.ids.isEmpty ? Array(deleted.rows().prefix(3)) : [] }

    private var offered: [Offer] { Offer.list(offers?.list ?? [], deleted: deleted.rows(), held: companies.keys) }

    /// The company in front opens its link: its devices are asked what they have.
    func openOffers(_ link: PhoneConnection, _ paired: Paired) {
        offers = CompanyOffers(link: link.pageLink, paired: paired, name: deviceName, mark: AboutPhone.mark(store: store), onList: { [weak self] in
            onMain { self?.pushOffers() }
        }, onAdded: { [weak self] key, added in
            onMain { self?.offerAnswered(key, added, relay: paired.relay) }
        })
        openMaking(link, paired)
    }

    /// The link of the company in front goes: a tap that waited on it is over, a request of its own goes on.
    func closeOffers() {
        offers = nil
        making = nil
        newCompany = nil
        if let tap = adding, tap.run == nil { offerFailed(tap.key, CompanyOffers.notAdded) }
    }

    func pushOffers() { bridge.send(["t": "offers", "list": offered.map { $0.json }]) }

    /// The page's 'offerAdd' {key}.
    func addOffer(_ key: String) {
        if let id = companies.id(company: key) { answerOffer(key, ["ok": true, "id": id]); return } // it came meanwhile
        if let tap = adding {
            if tap.key != key { answerOffer(key, ["error": CompanyOffers.notAdded]) }
            return
        }
        guard let offer = offered.first(where: { $0.key == key }) else { answerOffer(key, ["error": CompanyOffers.notAdded]); return }
        adding = (key, offer.name, nil)
        if !offer.again { offers?.add(key) } else if let row = deleted.rows().first(where: { $0.company == key }) { request(key, code: row.code, relay: row.relay) }
    }

    private func offerAnswered(_ key: String, _ added: CompanyOffers.Added, relay: String) {
        if case .joined(let paired) = added { // also one that came after its time
            if adding?.key == key { adding?.run?.cancel() } // no second request or name field for a company already here
            offerJoined(key, paired)
            return
        }
        guard let tap = adding, tap.key == key, tap.run == nil else { return }
        switch added {
        case .ask(let code):
            if key == newKey { newCompany = nil } // its code stands on the app's own sheet, under the card
            request(key, code: code, relay: relay)
        case .off(let on):
            adding = nil
            var answer: [String: Any] = ["off": true]
            if let on = on { answer["on"] = on }
            answerOffer(key, answer)
            newCompanyNotHere(key, "It was created, but Autark is off there. Open it on your PC, then press Create again.")
        case .error(let sentence): offerFailed(key, sentence)
        case .joined: break
        }
    }

    /// Asks the devices of the company `key` while the page stays; the page hears 'asking' once one of them shows the request.
    private func request(_ key: String, code: String, relay: String) {
        guard let name = adding?.name else { return }
        let row = deleted.rows().first { $0.company == key }
        offerCode.starts(key, name: name, again: row != nil)
        offerRun += 1
        let mine = offerRun
        var started: Pairing?
        started = PairRun.start(code: code, company: key, name: deviceName, connector: connector, relay: relay, have: companies.keys, mark: AboutPhone.mark(store: store),
                                    back: row.map { $0.back }, person: row?.person ?? companies.person(companies.currentId), who: { [weak self] note in
            onMain { if let self = self, self.offerRun == mine, self.adding?.key == key { self.askWho(self.adding?.run, note: note) } }
        }, status: { [weak self] wait in
            guard wait.code != nil else { return }
            onMain {
                guard let self = self, self.offerRun == mine, self.adding?.key == key else { return }
                self.answerOffer(key, ["asking": true])
                if self.offerCode.hears(key, wait) {
                    DispatchQueue.main.asyncAfter(deadline: .now() + OfferCode.quiet) { [weak self] in if self?.offerRun == mine { self?.offerCode.due(key) } }
                }
            }
        }, done: { [weak self] paired, reason in
            onMain {
                let by = started
                started = nil
                guard let self = self, self.offerRun == mine, self.adding?.key == key else { by?.stored(false); return }
                switch AppModel.asked(key, name: name, paired, reason) {
                case .success(let paired): self.offerJoined(key, paired); by?.stored(true)
                case .failure(let error): by?.stored(false); self.offerFailed(key, error.message)
                }
            }
        })
        adding?.run = started
    }

    /// Cancel on the sheet: the device asked hears it, the page's row is free again.
    func cancelOffer() {
        guard let key = offerCode.card?.key, let tap = adding, tap.key == key else { return }
        tap.run?.cancel()
        offerFailed(key, "Cancelled.")
    }

    /// What a request to the company `key` came to.
    static func asked(_ key: String, name: String, _ paired: Paired?, _ reason: String?) -> Result<Paired, AutarkError> {
        if let paired = paired { return paired.company?.companyPub == key ? .success(paired) : .failure(AutarkError(CompanyOffers.notAdded)) }
        return .failure(AutarkError(reason == PhonePairing.notFound ? "No device of \(name) is online. Turn one on to add it." : reason ?? CompanyOffers.notAdded))
    }

    private func offerJoined(_ key: String, _ paired: Paired) {
        if adding?.key == key { offerRun += 1; noWho(adding?.run); adding = nil }
        offerCode.ends(key)
        let id = companies.add(paired, show: false), shows = key == newKey && newCompany != nil
        making?.finish(key)
        if key == newKey { newKey = nil; newCompany = nil }
        joinedAgain(paired)
        answerOffer(key, ["ok": true, "id": id])
        pushCompanies()
        pushOffers()
        if companies.currentId == id { endRun(); open(paired) } // the only one
        else if shows { switchCompany(id) } // the person made it and waits for it
    }

    func offerFailed(_ key: String, _ sentence: String) {
        offerRun += 1
        noWho(adding?.run)
        adding = nil
        offerCode.ends(key)
        answerOffer(key, ["error": sentence])
        newCompanyNotHere(key, "It was created, but is not on this phone yet. " + sentence + " Press Create to try again.")
    }

    private func answerOffer(_ key: String, _ answer: [String: Any]) { bridge.send(answer.merging(["t": "offerAdded", "key": key]) { $1 }) }
}
