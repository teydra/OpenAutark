// What it is: "New company" on the connect level of a phone that already has one: a name, then the person's PC creates it and it opens here.
// Owns: the card (who it is for, on which PC, how it stands) and the way from the PC's word (NewCompany) to the tap that brings the new
// company to this phone (AppOffers). A card closed meanwhile stops nothing: the company then only joins the list.
// Never: creates a company itself, or names another user than the one whose company is open.
import SwiftUI
import AutarkCore

struct NewCompanyCard: Equatable {
    let person: String?
    let pc: String?
    /// The name of the company under way.
    var going: String?
    var line = ""
}

extension AppModel {
    /// The company in front opens its link: a wish from before the app ended goes on.
    func openMaking(_ link: PhoneConnection, _ paired: Paired) {
        let at = paired.company?.companyPub ?? Leaving.key(paired)
        let making = NewCompany(link: link.pageLink, store: store, at: at, pc: { [weak link] in
            guard let link = link, let pc = link.pc, let name = link.pcName else { return nil }
            return (id: pc, name: name)
        }, mark: AboutPhone.mark(store: store), on: { [weak self] word in
            onMain { if let self = self, self.making?.at == at { self.newCompanyWord(word) } }
        })
        self.making = making
        making.resume()
    }

    func showNewCompany() {
        guard let making = making else { return }
        newCompany = NewCompanyCard(person: companies.person(companies.currentId), pc: making.pcName, going: making.going ?? (newKey == nil ? nil : adding?.name))
    }

    func createCompany(_ name: String) { if newCompany?.going == nil { making?.create(name) } }

    private func newCompanyWord(_ word: NewCompany.Word) {
        switch word {
        case .making(let name):
            newCompany?.going = name
            newCompany?.line = ""
        case .over(let sentence): newCompanyEnds(sentence)
        case .made(let key, let name):
            if let id = companies.id(company: key) { // it came another way meanwhile
                let shows = newCompany != nil
                making?.finish(key)
                newCompany = nil
                if shows { switchCompany(id) }
            } else if adding != nil {
                newCompanyEnds("\(name) was created, but another company is being added to this phone now. Press Create again in a moment.")
            } else {
                newKey = key
                adding = (key, name, nil)
                offers?.add(key)
            }
        }
    }

    /// The company was made, but did not come to this phone.
    func newCompanyNotHere(_ key: String, _ sentence: String) {
        guard key == newKey else { return }
        newKey = nil
        newCompanyEnds(sentence)
    }

    private func newCompanyEnds(_ sentence: String) {
        newCompany?.going = nil
        newCompany?.line = sentence
    }
}

struct NewCompanySheet: View {
    @ObservedObject var model: AppModel
    @State private var name = ""
    @FocusState private var focused: Bool

    private var ready: Bool { !name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && model.newCompany?.going == nil }

    private var about: String {
        let who = model.newCompany?.person.map { "For \($0)" } ?? "For you"
        return who + (model.newCompany?.pc.map { ", on \($0)." } ?? ", on your PC.") + " Your PC must be on with Autark open. To use another PC, close this and scan My ID from its profile menu."
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 0) {
                Text("New company").font(.system(size: 26, weight: .bold)).foregroundStyle(Look.ink)
                    .accessibilityAddTraits(.isHeader).accessibilityIdentifier("new-company-title")
                Text(about).font(.system(size: 15)).foregroundStyle(Look.muted).fixedSize(horizontal: false, vertical: true).padding(.top, 8)
                TextField("Company name", text: $name)
                    .textInputAutocapitalization(.words).autocorrectionDisabled().submitLabel(.done)
                    .font(.system(size: 20)).foregroundStyle(Look.ink)
                    .focused($focused)
                    .onSubmit(create)
                    .disabled(model.newCompany?.going != nil)
                    .padding(.horizontal, 16)
                    .frame(minHeight: 64)
                    .background(Look.card, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                    .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).stroke(Look.line, lineWidth: 1))
                    .padding(.top, 20)
                    .accessibilityIdentifier("new-company-name")
                if let going = model.newCompany?.going {
                    HStack(spacing: 12) {
                        AutarkLoader(size: 24, label: nil)
                        Text("Creating \(going). It opens here when it is ready.").font(.system(size: 15)).foregroundStyle(Look.ink).fixedSize(horizontal: false, vertical: true)
                    }
                    .padding(.top, 12).accessibilityElement(children: .combine).accessibilityIdentifier("new-company-going")
                } else if let line = model.newCompany?.line, !line.isEmpty {
                    Text(line).font(.system(size: 15)).foregroundStyle(Look.ink).fixedSize(horizontal: false, vertical: true).padding(.top, 12).accessibilityIdentifier("new-company-line")
                }
                Button(action: create) {
                    Text("Create").font(.system(size: 17, weight: .semibold)).foregroundStyle(.white).frame(maxWidth: .infinity, minHeight: 56)
                        .background(ready ? Look.accent : Look.accent.opacity(0.35), in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                }
                .disabled(!ready)
                .padding(.top, 20)
                .accessibilityIdentifier("new-company-create")
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, 24)
            .padding(.vertical, 28)
        }
        .scrollBounceBehavior(.basedOnSize)
        .background(Look.bg.ignoresSafeArea())
        .presentationDetents([.medium, .large])
        .onAppear {
            if let going = model.newCompany?.going { name = going } else { focused = true }
        }
    }

    private func create() { if ready { model.createCompany(name) } }
}
