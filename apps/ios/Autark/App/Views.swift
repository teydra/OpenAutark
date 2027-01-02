// Owns: the screens – the native connect levels (1 "Connect to Autark" with the big "Scan QR code", "Choose from gallery" (QRPicture) and the small "Enter a code
// instead"; 2 the full-height scanner with "Choose from gallery"; 2b "Enter a code": a Company ID or My ID, 9 digits grouped 3-3-3 with "Connect"; 3 the wait with
// the loader (AutarkLoader), "Joining <company> … Type this code on <device>." and the code (4 digits, 8 after nine typed ones), and Cancel; with an older device
// after nine typed digits first "Which code does your other device show?", a field for its 4 digits – Android's PairScreens), the
// entrance level (the company's local port is taken) and the page's frame (the phone UI the app carries itself, edge to edge, with the
// bar areas in the page's own colours; no native cover: the page shows its own connection state), over any of them the code of a request
// from "Add to this phone" (OfferSheet: only its Cancel or the request's end closes it), the setup of "Hey Autark" (TalkGuide),
// "Who joins this company?" for a Company ID (WhoScreen) and the AI data question (ConsentScreen: what is
// sent, where it goes, Agree / Not now). Light and dark follow the system; the palette is Android's PairLook.
// Never: pairs, stores or sends anything itself – every action is a call on AppModel.
import SwiftUI
import AutarkCore

enum Look {
    static let accent = Color(argb: 0xFF2C665A)

    static func dynamic(light: UInt32, dark: UInt32) -> Color {
        Color(uiColor: UIColor { trait in UIColor(argb: trait.userInterfaceStyle == .dark ? dark : light) })
    }

    static let bg = dynamic(light: 0xFFF6F8F7, dark: 0xFF111614)
    static let ink = dynamic(light: 0xFF16201D, dark: 0xFFE8EEEB)
    static let muted = dynamic(light: 0xFF5B6662, dark: 0xFF9AA6A1)
    static let card = dynamic(light: 0xFFFFFFFF, dark: 0xFF1C2421)
    static let line = dynamic(light: 0xFFD6DEDA, dark: 0xFF2F3A36)
    static let link = dynamic(light: 0xFF2C665A, dark: 0xFF8CCBB8)
}

struct RootView: View {
    @ObservedObject var model: AppModel

    var body: some View {
        ZStack {
            Group {
                switch model.screen {
                case .page: PageScreen(model: model)
                case .start: StartScreen(model: model)
                case .scan: ScanScreen(model: model)
                case .code: CodeScreen(model: model)
                case .waiting: WaitingScreen(model: model)
                case .entrance: EntranceScreen(model: model)
                }
            }
            .accessibilityHidden(model.askingAiConsent || model.who != nil || model.offerCode.card != nil || model.showingHeyAutark)
            Group {
                if model.showingHeyAutark { TalkGuide(model: model) } else { TalkBar() }
            }
            .accessibilityHidden(model.askingAiConsent || model.who != nil || model.offerCode.card != nil)
            .zIndex(0.5)
            if let card = model.offerCode.card { OfferSheet(card: card, cancel: model.cancelOffer).accessibilityHidden(model.askingAiConsent || model.who != nil).zIndex(1) }
            if let who = model.who { WhoScreen(model: model, who: who).accessibilityHidden(model.askingAiConsent).zIndex(1) }
            if model.askingAiConsent { ConsentScreen(model: model).zIndex(2) }
        }
        .animation(.easeInOut(duration: 0.15), value: model.screen)
        .animation(.easeInOut(duration: 0.15), value: model.askingAiConsent)
        .animation(.easeInOut(duration: 0.15), value: model.offerCode.card)
        .animation(.easeInOut(duration: 0.15), value: model.showingHeyAutark)
        .animation(.easeInOut(duration: 0.15), value: model.who == nil)
    }
}

// MARK: the AI data question

/// Asked once before anything the person writes or adds leaves the phone (Apple 5.1.2(i)); Settings › Devices opens it again to change
/// the answer. The words say what AiConsent and the link really do: a change there changes them, and AiConsent.version with them.
struct ConsentScreen: View {
    @ObservedObject var model: AppModel

    static let privacy = URL(string: "https://openautark.com/privacy/")!

    /// The action "Talk to Autark" (TalkIntent) in plain words: Apple wants every kind of data named that reaches an AI.
    static let voice = "When you say “Hey Autark”, this iPhone records what you say next until you stop talking. If iOS does not allow the recording, Siri asks for your request and Autark gets the text. The recording or the text goes to your computer and can go to your AI providers."
    /// A call with an agent, begun here or taken on Apple's call screen (RingPhone).
    static let call = "In a call with an agent, also one you take from the iPhone’s call screen, your voice goes live to your computer and to the AI provider of the voice."
#if APP_STORE
    static let sent = "The messages, tasks and answers you send from this iPhone, and the photos and files you add to them. " + voice + " " + call + " Your name and earlier messages of a chat can go along."
    static let notNow = "Not now: you can still connect and read. Messages, tasks, photos and files stay on this iPhone, “Hey Autark” records nothing, and calls with agents are off."
#else
    static let sent = "The messages, tasks and answers you send from this iPhone, and the photos, files and voice recordings you add to them. " + voice + " " + call + " Your name and earlier messages of a chat can go along."
    static let notNow = "Not now: you can still connect and read. Messages, tasks, photos, files and recordings stay on this iPhone, “Hey Autark” records nothing, and calls with agents are off."
#endif
    static let goes = "End-to-end encrypted to the computers that run your Autark. From there, your agents send what they need to the AI providers connected in your Autark, for example Anthropic, OpenAI, Google or xAI. Those providers’ own terms apply."
    static let change = "You can change this any time in Settings › Devices. Data already sent cannot be called back."

    var body: some View {
        let agreed = model.aiConsent.agreed
        VStack(spacing: 0) {
            ScrollView {
                VStack(alignment: .leading, spacing: 20) {
                    Text("Your data and AI").font(.system(size: 26, weight: .bold)).foregroundStyle(Look.ink)
                        .accessibilityAddTraits(.isHeader).accessibilityIdentifier("ai-consent-title")
                    part("What is sent", ConsentScreen.sent)
                    part("Where it goes", ConsentScreen.goes)
                    part("Your choice", (agreed ? "" : ConsentScreen.notNow + " ") + ConsentScreen.change)
                    Link("Privacy policy", destination: ConsentScreen.privacy)
                        .font(.system(size: 16, weight: .medium)).foregroundStyle(Look.link).frame(minHeight: 44)
                        .accessibilityIdentifier("ai-consent-privacy")
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.top, 48)
            }
            if agreed { Text("You agreed to this.").font(.system(size: 15)).foregroundStyle(Look.muted).padding(.vertical, 8) }
            Button { model.answerAiConsent(true) } label: {
                Text(agreed ? "Keep" : "Agree").font(.system(size: 17, weight: .semibold)).foregroundStyle(.white).frame(maxWidth: .infinity, minHeight: 56)
                    .background(Look.accent, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
            }
            .accessibilityIdentifier("ai-consent-agree")
            Button(agreed ? "Withdraw consent" : "Not now") { model.answerAiConsent(false) }
                .font(.system(size: 16, weight: .medium)).foregroundStyle(Look.link).padding(.top, 8).frame(minHeight: 44)
                .accessibilityIdentifier("ai-consent-decline")
        }
        .padding(.horizontal, 24)
        .padding(.bottom, 12)
        .background(Look.bg.ignoresSafeArea())
    }

    private func part(_ title: String, _ text: String) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(title).font(.system(size: 17, weight: .semibold)).foregroundStyle(Look.ink)
            Text(text).font(.system(size: 15)).foregroundStyle(Look.muted).fixedSize(horizontal: false, vertical: true)
        }
    }
}

// MARK: level 1

struct StartScreen: View {
    @ObservedObject var model: AppModel

    var body: some View {
        VStack(spacing: 0) {
            HStack {
                if model.cancelable {
                    Button(action: model.backFromLevel) { Image(systemName: "chevron.left").font(.system(size: 20, weight: .semibold)).frame(width: 48, height: 48) }
                        .accessibilityLabel("Back")
                }
                Spacer()
            }
            .frame(height: 48)
            Spacer()
            Image("BrandMark").resizable().scaledToFit().frame(width: 96, height: 96).clipShape(RoundedRectangle(cornerRadius: 22, style: .continuous)).accessibilityHidden(true)
            Text(model.cancelable ? "Add a company" : "Connect to Autark").font(.system(size: 26, weight: .bold)).foregroundStyle(Look.ink).padding(.top, 24)
                .accessibilityIdentifier("title")
            Text("Scan My ID in the profile menu on your PC or other phone (older versions: Settings › Devices). This phone then uses the same account. New in a company? Scan its Company ID.").font(.system(size: 15)).foregroundStyle(Look.muted).multilineTextAlignment(.center).padding(.top, 8)
            Spacer()
            Text(model.message).font(.system(size: 15)).foregroundStyle(Look.muted).multilineTextAlignment(.center).frame(minHeight: 44).accessibilityIdentifier("message")
            ForEach(model.offeredAgain, id: \.company) { row in AgainRow(row: row) { model.connect(PairCode(digits: row.code, company: row.company), again: row) }.padding(.bottom, 12) }
            Button(action: model.showScanner) {
                Text("Scan QR code").font(.system(size: 17, weight: .semibold)).foregroundStyle(.white).frame(maxWidth: .infinity, minHeight: 56)
                    .background(Look.accent, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
            }
            .accessibilityIdentifier("scan")
            GalleryButton(model: model) {
                Text("Choose from gallery").font(.system(size: 16, weight: .medium)).foregroundStyle(Look.link).padding(.top, 8).frame(minHeight: 44)
            }
            Button("Enter a code instead") { model.showCode() }
                .font(.system(size: 16, weight: .medium)).foregroundStyle(Look.link).frame(minHeight: 44)
                .accessibilityIdentifier("enter-code")
            if model.cancelable, model.making != nil {
                Button("New company", action: model.showNewCompany)
                    .font(.system(size: 16, weight: .medium)).foregroundStyle(Look.link).frame(minHeight: 44)
                    .accessibilityIdentifier("new-company")
            }
        }
        .padding(.horizontal, 24)
        .padding(.bottom, 12)
        .background(Look.bg.ignoresSafeArea())
        .sheet(isPresented: Binding(get: { model.newCompany != nil }, set: { if !$0 { model.newCompany = nil } })) { NewCompanySheet(model: model) }
    }
}

/// A company deleted from this phone: one tap asks its devices to take the phone back.
private struct AgainRow: View {
    let row: DeletedCompanies.Row
    let add: () -> Void

    private var picture: UIImage? {
        row.icon.flatMap { $0.split(separator: ",", maxSplits: 1).last }.flatMap { Data(base64Encoded: String($0)) }.flatMap { UIImage(data: $0) }
    }

    var body: some View {
        HStack(spacing: 12) {
            Group {
                if let picture = picture { Image(uiImage: picture).resizable().scaledToFill() }
                else { Text(row.name.prefix(1).uppercased()).font(.system(size: 18, weight: .semibold)).foregroundStyle(Look.muted) }
            }
            .frame(width: 40, height: 40).background(Look.line).clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous)).accessibilityHidden(true)
            Text(row.name).font(.system(size: 16, weight: .semibold)).foregroundStyle(Look.ink).lineLimit(2).frame(maxWidth: .infinity, alignment: .leading)
            Button(action: add) {
                Text("Add to this phone").font(.system(size: 15, weight: .semibold)).foregroundStyle(.white).padding(.horizontal, 14).frame(minHeight: 44)
                    .background(Look.accent, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
            }
            .fixedSize()
            .accessibilityLabel("Add \(row.name) to this phone").accessibilityIdentifier("add-again")
        }
        .padding(12)
        .background(Look.card, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).stroke(Look.line, lineWidth: 1))
    }
}

// MARK: level 2

struct ScanScreen: View {
    @ObservedObject var model: AppModel

    var body: some View {
        ZStack(alignment: .top) {
            Color.black.ignoresSafeArea()
            QRScannerView(onCode: { model.scanned($0) }).ignoresSafeArea()
            HStack {
                Button(action: model.backFromLevel) { Image(systemName: "chevron.left").font(.system(size: 20, weight: .semibold)).foregroundStyle(.white).frame(width: 48, height: 48) }
                    .accessibilityLabel("Back")
                Spacer()
                Text("Point at the QR code of a Company ID or My ID").font(.system(size: 15, weight: .semibold)).foregroundStyle(.white)
                Spacer()
                Color.clear.frame(width: 48, height: 48)
            }
            .padding(.horizontal, 8)
            VStack {
                Spacer()
                if !model.message.isEmpty {
                    Text(model.message).font(.system(size: 15)).foregroundStyle(.white).padding(.horizontal, 16).padding(.vertical, 10)
                        .background(Color.black.opacity(0.7), in: Capsule()).padding(.bottom, 12)
                }
                GalleryButton(model: model) {
                    Text("Choose from gallery").font(.system(size: 16, weight: .semibold)).foregroundStyle(.white).frame(maxWidth: .infinity, minHeight: 48)
                        .background(Color(argb: 0xFF1E2522), in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                }
                .padding(.horizontal, 16).padding(.bottom, 12)
            }
        }
    }
}

// MARK: level 2b

struct CodeScreen: View {
    @ObservedObject var model: AppModel
    @FocusState private var focused: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack {
                Button(action: model.backFromLevel) { Image(systemName: "chevron.left").font(.system(size: 20, weight: .semibold)).frame(width: 48, height: 48) }
                    .accessibilityLabel("Back")
                Spacer()
            }
            .frame(height: 48)
            Text("Enter a code").font(.system(size: 26, weight: .bold)).foregroundStyle(Look.ink).padding(.top, 24).accessibilityIdentifier("title")
            Text("My ID from the profile menu or the Company ID under Team, +, on a device of the company. Older versions: Settings › Devices.").font(.system(size: 15)).foregroundStyle(Look.muted).padding(.top, 8)
            TextField("000 000 000", text: Binding(get: { AppModel.grouped(model.typed) }, set: { model.entered($0) }))
                .keyboardType(.numberPad)
                .font(.system(size: 34, weight: .semibold, design: .monospaced))
                .foregroundStyle(Look.ink)
                .focused($focused)
                .padding(.horizontal, 16)
                .frame(height: 72)
                .background(Look.card, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).stroke(Look.line, lineWidth: 1))
                .padding(.top, 24)
                .accessibilityIdentifier("code-field")
            if let note = model.linkNote {
                Text(note).font(.system(size: 15)).foregroundStyle(Look.ink).fixedSize(horizontal: false, vertical: true).padding(.top, 12).accessibilityIdentifier("link-note")
            }
            Text(model.message).font(.system(size: 15)).foregroundStyle(Look.muted).frame(minHeight: 44, alignment: .leading).padding(.top, 8).accessibilityIdentifier("message")
            Spacer()
            Button(action: model.connectTyped) {
                Text("Connect").font(.system(size: 17, weight: .semibold)).foregroundStyle(.white).frame(maxWidth: .infinity, minHeight: 56)
                    .background(model.canConnect ? Look.accent : Look.accent.opacity(0.35), in: RoundedRectangle(cornerRadius: 14, style: .continuous))
            }
            .disabled(!model.canConnect)
            .accessibilityIdentifier("connect")
        }
        .padding(.horizontal, 24)
        .padding(.bottom, 12)
        .background(Look.bg.ignoresSafeArea())
        .onAppear { focused = true }
    }
}

// MARK: who joins

/// "Who joins this company?" for a Company ID: the names this phone has in its companies, or a field for a new one.
struct WhoScreen: View {
    @ObservedObject var model: AppModel
    let who: WhoJoins

    var body: some View {
        VStack(spacing: 0) {
            HStack {
                Button(action: model.backFromWho) { Image(systemName: "chevron.left").font(.system(size: 20, weight: .semibold)).frame(width: 48, height: 48) }
                    .accessibilityLabel(who.backLabel).accessibilityIdentifier("who-back")
                Spacer()
            }
            .frame(height: 48)
            ScrollView {
                VStack(alignment: .leading, spacing: 0) {
                    Text(who.title).font(.system(size: 26, weight: .bold)).foregroundStyle(Look.ink).padding(.top, 24)
                        .accessibilityAddTraits(.isHeader).accessibilityIdentifier("who-title")
                    Text(who.line).font(.system(size: 15)).foregroundStyle(Look.muted).fixedSize(horizontal: false, vertical: true).padding(.top, 8).padding(.bottom, 24)
                    if who.naming { NameField(model: model, who: who) } else {
                        ForEach(who.accounts, id: \.self) { name in big(name, on: true) { model.joinAs(name, fresh: false) }.padding(.bottom, 12).accessibilityIdentifier("who-account") }
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            .scrollBounceBehavior(.basedOnSize)
            if who.naming {
                big(who.join, on: who.ready) { model.joinAs(who.name, fresh: true) }.padding(.top, 8).accessibilityIdentifier("who-join")
                small(who.already) { model.joinAs(who.name, fresh: false) }.disabled(!who.ready).opacity(who.ready ? 1 : 0.35).accessibilityIdentifier("who-already")
            } else {
                small(who.create) { model.who?.opensField() }.accessibilityIdentifier("who-create")
            }
        }
        .padding(.horizontal, 24)
        .padding(.bottom, 12)
        .background(Look.bg.ignoresSafeArea())
        .accessibilityElement(children: .contain)
        .accessibilityAddTraits(.isModal)
        .onAppear { UIAccessibility.post(notification: .screenChanged, argument: nil) }
    }

    private func big(_ title: String, on: Bool, _ action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Text(title).font(.system(size: 17, weight: .semibold)).foregroundStyle(.white).multilineTextAlignment(.center).padding(.horizontal, 16).padding(.vertical, 8)
                .frame(maxWidth: .infinity, minHeight: 56)
                .background(on ? Look.accent : Look.accent.opacity(0.35), in: RoundedRectangle(cornerRadius: 14, style: .continuous))
        }
        .disabled(!on)
    }

    private func small(_ title: String, _ action: @escaping () -> Void) -> some View {
        Button(action: action) { Text(title).font(.system(size: 16, weight: .medium)).foregroundStyle(Look.link).frame(maxWidth: .infinity, minHeight: 44) }.padding(.top, 8)
    }

    /// The new name, and under it why the company did not take the one before.
    private struct NameField: View {
        @ObservedObject var model: AppModel
        let who: WhoJoins
        @FocusState private var focused: Bool

        var body: some View {
            VStack(alignment: .leading, spacing: 12) {
                TextField("Name", text: Binding(get: { model.who?.name ?? who.name }, set: { model.who?.typed($0) }))
                    .textContentType(.name).textInputAutocapitalization(.words).autocorrectionDisabled().submitLabel(.join)
                    .font(.system(size: 20)).foregroundStyle(Look.ink)
                    .focused($focused)
                    .onSubmit { model.joinAs(who.name, fresh: true) }
                    .padding(.horizontal, 16)
                    .frame(minHeight: 64)
                    .background(Look.card, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                    .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).stroke(Look.line, lineWidth: 1))
                    .accessibilityIdentifier("who-name")
                if !who.note.isEmpty {
                    Text(who.note).font(.system(size: 15)).foregroundStyle(Look.ink).fixedSize(horizontal: false, vertical: true).accessibilityIdentifier("who-note")
                }
            }
            .onAppear { focused = true }
        }
    }
}

// MARK: level 3

/// The code as the person reads it to the other device: large, on one line also with eight digits; VoiceOver reads the digits one by one.
struct CodeText: View {
    let code: String?
    let identifier: String

    var body: some View {
        Text(CodeWords.spaced(code)).font(.system(size: 44, weight: .bold, design: .monospaced)).foregroundStyle(Look.ink)
            .lineLimit(1).minimumScaleFactor(0.45)
            .accessibilityLabel(CodeWords.spoken(code)).accessibilityIdentifier(identifier)
    }
}

/// The code of a request that "Add to this phone" started, over the page. A layer of the app's root and no system sheet: nothing swipes it
/// away or replaces it, and after a look at another app it stands there again.
struct OfferSheet: View {
    let card: OfferCode.Card
    let cancel: () -> Void

    var body: some View {
        ZStack(alignment: .bottom) {
            Color.black.opacity(0.4).ignoresSafeArea().accessibilityHidden(true)
            VStack(spacing: 0) {
                Text(card.line).font(.system(size: 18, weight: .semibold)).foregroundStyle(Look.ink).multilineTextAlignment(.center)
                    .fixedSize(horizontal: false, vertical: true).accessibilityAddTraits(.isHeader).accessibilityIdentifier("offer-line")
                CodeText(code: card.code, identifier: "offer-code").padding(.top, 16).frame(minHeight: 64)
                Button(action: cancel) {
                    Text("Cancel").font(.system(size: 17, weight: .medium)).foregroundStyle(Look.link).frame(maxWidth: .infinity, minHeight: 56)
                }
                .padding(.top, 8)
                .accessibilityIdentifier("offer-cancel")
            }
            .padding(.top, 28)
            .padding(.horizontal, 24)
            .padding(.bottom, 12)
            .frame(maxWidth: .infinity)
            .background(Look.bg.clipShape(UnevenRoundedRectangle(topLeadingRadius: 24, topTrailingRadius: 24, style: .continuous)).ignoresSafeArea(edges: .bottom))
        }
        .accessibilityElement(children: .contain)
        .accessibilityAddTraits(.isModal)
        .onAppear { UIAccessibility.post(notification: .screenChanged, argument: nil) }
    }
}

struct WaitingScreen: View {
    @ObservedObject var model: AppModel

    var body: some View {
        if model.waiting.asks { OtherCodeScreen(model: model) } else { wait }
    }

    private var wait: some View {
        VStack(spacing: 0) {
            Spacer()
            AutarkLoader(size: 72, color: Look.ink)
            Text(model.waiting.line).font(.system(size: 18, weight: .semibold)).foregroundStyle(Look.ink).multilineTextAlignment(.center).padding(.top, 24).padding(.horizontal, 24)
            CodeText(code: model.waiting.code, identifier: "pair-code").padding(.top, 16).frame(minHeight: 56)
            if !model.waiting.note.isEmpty {
                Text(model.waiting.note).font(.system(size: 15)).foregroundStyle(Look.muted).multilineTextAlignment(.center).fixedSize(horizontal: false, vertical: true).padding(.top, 12).padding(.horizontal, 24)
                    .accessibilityIdentifier("pair-note")
            }
            Spacer()
            Button("Cancel") { model.backFromLevel() }
                .font(.system(size: 17, weight: .medium)).foregroundStyle(Look.link).frame(minHeight: 56)
                .accessibilityIdentifier("cancel")
        }
        .padding(.horizontal, 24)
        .padding(.bottom, 12)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Look.bg.ignoresSafeArea())
    }
}

/// The field for an older device's four digits: typed one by one, nothing is pasted, dropped or filled in (CodeWords.keyed).
struct KeyedDigits: UIViewRepresentable {
    let text: String
    let changed: (String) -> Void

    final class Field: UITextField {
        override func canPerformAction(_ action: Selector, withSender sender: Any?) -> Bool {
            action == #selector(UIResponderStandardEditActions.paste(_:)) ? false : super.canPerformAction(action, withSender: sender)
        }
        override func didMoveToWindow() {
            super.didMoveToWindow()
            if window != nil { DispatchQueue.main.async { [weak self] in _ = self?.becomeFirstResponder() } }
        }
    }

    final class Keys: NSObject, UITextFieldDelegate {
        var changed: (String) -> Void = { _ in }
        func textField(_ textField: UITextField, shouldChangeCharactersIn range: NSRange, replacementString string: String) -> Bool {
            if let next = CodeWords.keyed(textField.text ?? "", range, string) {
                textField.text = next
                changed(next)
            }
            return false
        }
    }

    func makeCoordinator() -> Keys { Keys() }

    func makeUIView(context: Context) -> Field {
        let field = Field()
        field.delegate = context.coordinator
        field.keyboardType = .numberPad
        field.autocorrectionType = .no
        field.placeholder = "0000"
        field.font = .monospacedSystemFont(ofSize: 34, weight: .semibold)
        field.textColor = UIColor(Look.ink)
        field.accessibilityLabel = "The 4 digits your other device shows"
        field.accessibilityIdentifier = "other-code"
        field.setContentHuggingPriority(.defaultLow, for: .horizontal)
        field.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        return field
    }

    func updateUIView(_ field: Field, context: Context) {
        context.coordinator.changed = changed
        if field.text != text { field.text = text }
    }
}

/// The person types the 4 digits an older device shows; this phone never shows them first.
struct OtherCodeScreen: View {
    @ObservedObject var model: AppModel

    /// The note stays while the field is emptied for the next try, and goes with the next digit.
    private func typed(_ text: String) {
        model.answer = text
        if !text.isEmpty { model.answerNote = "" }
    }

    var body: some View {
        VStack(spacing: 0) {
            ScrollView { // a small phone keeps the field in reach above the keyboard
                VStack(alignment: .leading, spacing: 0) {
                    Text(model.waiting.line).font(.system(size: 26, weight: .bold)).foregroundStyle(Look.ink).padding(.top, 24).accessibilityIdentifier("title")
                    Text(PairRun.hint).font(.system(size: 15)).foregroundStyle(Look.muted).padding(.top, 8)
                    KeyedDigits(text: model.answer, changed: typed)
                        .padding(.horizontal, 16)
                        .frame(height: 72)
                        .background(Look.card, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                        .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).stroke(Look.line, lineWidth: 1))
                        .padding(.top, 24)
                    Text(model.answerNote).font(.system(size: 15)).foregroundStyle(Look.muted).frame(minHeight: 44, alignment: .leading).padding(.top, 8).accessibilityIdentifier("answer-note")
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            Button(action: model.sendAnswer) {
                Text("Continue").font(.system(size: 17, weight: .semibold)).foregroundStyle(.white).frame(maxWidth: .infinity, minHeight: 56)
                    .background(model.answer.count == 4 ? Look.accent : Look.accent.opacity(0.35), in: RoundedRectangle(cornerRadius: 14, style: .continuous))
            }
            .disabled(model.answer.count != 4)
            .accessibilityIdentifier("send-code")
            Button("Cancel") { model.backFromLevel() }
                .font(.system(size: 17, weight: .medium)).foregroundStyle(Look.link).frame(minHeight: 56)
                .accessibilityIdentifier("cancel")
        }
        .padding(.horizontal, 24)
        .padding(.bottom, 12)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Look.bg.ignoresSafeArea())
    }
}

// MARK: the page

struct PageScreen: View {
    @ObservedObject var model: AppModel

    var body: some View {
        ZStack {
            model.topColor.ignoresSafeArea()
            PageView(bridge: model.bridge).ignoresSafeArea()
        }
        .preferredColorScheme(CssLight.isLight(model.topColor) ? .light : .dark)
        .confirmationDialog("Delete from this phone?", isPresented: $model.askForget, titleVisibility: .visible) {
            Button("Delete from this phone", role: .destructive) { model.forgetCurrent() }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text("The company and its data go from this phone now. Its other devices take this phone off their list. You stay in the company.")
        }
#if !APP_STORE
        .confirmationDialog("Send your newest screenshot?", isPresented: $model.confirmShot, titleVisibility: .visible) {
            Button("Send screenshot") { Task { await QuickCenter.handle(.screenshot) } }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text("A link asked Autark to send the newest screenshot of your photos to " + (QuickCenter.lastChat?.title ?? "your last chat") + ".")
        }
#endif
    }
}

// MARK: the entrance

/// The company's local port is taken by another app: the page cannot open until it is free (the app tries again every 3 seconds).
struct EntranceScreen: View {
    @ObservedObject var model: AppModel

    var body: some View {
        VStack(spacing: 14) {
            Spacer()
            AutarkLoader(size: 56, color: Look.ink)
            Text("Autark is opening").font(.system(size: 22, weight: .bold)).foregroundStyle(Look.ink).accessibilityIdentifier("title")
            Text("Another app on this phone is using the address Autark needs. Autark tries again by itself.")
                .font(.system(size: 15)).foregroundStyle(Look.muted).multilineTextAlignment(.center)
            Text(model.entranceLine).font(.system(size: 13)).foregroundStyle(Look.muted).multilineTextAlignment(.center)
            Spacer()
        }
        .padding(24)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Look.bg.ignoresSafeArea())
    }
}

enum CssLight {
    /// True when dark status bar icons read better on this colour.
    static func isLight(_ color: Color) -> Bool {
        let ui = UIColor(color)
        var r: CGFloat = 0, g: CGFloat = 0, b: CGFloat = 0, a: CGFloat = 0
        ui.getRed(&r, green: &g, blue: &b, alpha: &a)
        let argb = UInt32(r * 255) << 16 | UInt32(g * 255) << 8 | UInt32(b * 255) | 0xFF000000
        return CssColor.isLight(argb)
    }
}
