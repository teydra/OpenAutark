// Owns: the screens – the native connect levels (1 "Connect to Autark" with the big "Scan QR code", "Choose from gallery" (QRPicture) and the small "Enter a code
// instead"; 2 the full-height scanner with "Choose from gallery"; 2b "Enter a code": a Company ID or My ID, 9 digits grouped 3-3-3 with "Connect"; 3 the wait with the loader (AutarkLoader),
// "Joining <company> …" and the 4-digit code both screens show, and Cancel – Android's PairScreens), the entrance level (the company's local port is taken) and the page's frame (the phone UI the app
// carries itself, edge to edge, with the bar areas in the page's own colours; no native cover: the page shows its own connection
// state), and over any of them the AI data question (ConsentScreen: what is sent, where it goes, Agree / Not now) and the setup of "Hey Autark" (TalkGuide). Light and dark follow
// the system; the palette is Android's PairLook.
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
            .accessibilityHidden(model.askingAiConsent || model.showingHeyAutark)
            if model.showingHeyAutark { TalkGuide(model: model).accessibilityHidden(model.askingAiConsent).zIndex(0.5) } else { TalkBar().zIndex(0.8) }
            if model.askingAiConsent { ConsentScreen(model: model).zIndex(1) }
        }
        .animation(.easeInOut(duration: 0.15), value: model.screen)
        .animation(.easeInOut(duration: 0.15), value: model.askingAiConsent)
        .animation(.easeInOut(duration: 0.15), value: model.showingHeyAutark)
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
#if APP_STORE
    static let sent = "The messages, tasks and answers you send from this iPhone, and the photos and files you add to them. " + voice + " Your name and earlier messages of a chat can go along."
    static let notNow = "Not now: you can still connect and read. Messages, tasks, photos and files stay on this iPhone, and “Hey Autark” records nothing."
#else
    static let sent = "The messages, tasks and answers you send from this iPhone, and the photos, files and voice recordings you add to them. " + voice + " Your name and earlier messages of a chat can go along."
    static let notNow = "Not now: you can still connect and read. Messages, tasks, photos, files and recordings stay on this iPhone, and “Hey Autark” records nothing."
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
            Text("Scan My ID in Settings › Devices on your PC or other phone. This phone then uses the same account. New in a company? Scan its Company ID.").font(.system(size: 15)).foregroundStyle(Look.muted).multilineTextAlignment(.center).padding(.top, 8)
            Spacer()
            Text(model.message).font(.system(size: 15)).foregroundStyle(Look.muted).multilineTextAlignment(.center).frame(minHeight: 44).accessibilityIdentifier("message")
            ForEach(model.offeredAgain, id: \.company) { row in AgainRow(row: row) { model.connect(row.code, again: row) }.padding(.bottom, 12) }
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
        }
        .padding(.horizontal, 24)
        .padding(.bottom, 12)
        .background(Look.bg.ignoresSafeArea())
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

    private var digits: String { model.typed.filter { $0.isASCII && $0.isNumber } }

    /// 3-3-3 grouping of what was typed.
    private var grouped: String {
        let d = Array(digits.prefix(9))
        var out = ""
        for (i, c) in d.enumerated() { if i > 0 && i % 3 == 0 { out += " " }; out.append(c) }
        return out
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack {
                Button(action: model.backFromLevel) { Image(systemName: "chevron.left").font(.system(size: 20, weight: .semibold)).frame(width: 48, height: 48) }
                    .accessibilityLabel("Back")
                Spacer()
            }
            .frame(height: 48)
            Text("Enter a code").font(.system(size: 26, weight: .bold)).foregroundStyle(Look.ink).padding(.top, 24).accessibilityIdentifier("title")
            Text("Company ID or My ID – the 9 digits under Settings › Devices on a device of the company").font(.system(size: 15)).foregroundStyle(Look.muted).padding(.top, 8)
            TextField("000 000 000", text: Binding(get: { grouped }, set: { model.typed = String($0.filter { $0.isASCII && $0.isNumber }.prefix(9)); model.message = "" }))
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
            Text(model.message).font(.system(size: 15)).foregroundStyle(Look.muted).frame(minHeight: 44, alignment: .leading).padding(.top, 8).accessibilityIdentifier("message")
            Spacer()
            Button(action: model.connectTyped) {
                Text("Connect").font(.system(size: 17, weight: .semibold)).foregroundStyle(.white).frame(maxWidth: .infinity, minHeight: 56)
                    .background(digits.count == 9 ? Look.accent : Look.accent.opacity(0.35), in: RoundedRectangle(cornerRadius: 14, style: .continuous))
            }
            .disabled(digits.count != 9)
            .accessibilityIdentifier("connect")
        }
        .padding(.horizontal, 24)
        .padding(.bottom, 12)
        .background(Look.bg.ignoresSafeArea())
        .onAppear { focused = true }
    }
}

// MARK: level 3

struct WaitingScreen: View {
    @ObservedObject var model: AppModel

    private var spacedCode: String { (model.waiting.code ?? "").map(String.init).joined(separator: " ") }

    var body: some View {
        VStack(spacing: 0) {
            Spacer()
            AutarkLoader(size: 72, color: Look.ink)
            Text(model.waiting.line).font(.system(size: 18, weight: .semibold)).foregroundStyle(Look.ink).multilineTextAlignment(.center).padding(.top, 24).padding(.horizontal, 24)
            Text(spacedCode).font(.system(size: 44, weight: .bold, design: .monospaced)).foregroundStyle(Look.ink).padding(.top, 16).frame(minHeight: 56).accessibilityIdentifier("pair-code")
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
