// Owns: what the app is doing – which level the person sees (connect, scanner, code, wait, page), the pairing run ("Enter a code": a
// Company ID or My ID, identity-sync P5; a link brings its company's key along; the phone shows the code, only with an older device and
// nine typed digits it asks for that one's), the companies and their one live connection (PhoneConnection with its local entrance and
// the page's link), what the page asks of the app (bar colours, haptics, switching, adding and forgetting a company, refusals, ```app frames)
// and the lifecycle (reconnect when the app comes forward and when the network changes, a look for a newer interface and its reload),
// the wake of a closed PC the page asks for ('wake' → 'woken', through the meeting-server link) and the notification scaffold
// (Notifier, PushRegistration: nothing asks the person at launch). The interface is the app's own (PhoneUi: the bundle's `ui` folder and
// signed files fetched since); no device serves it and no native screen covers it – the page shows its own connection state. The
// decisions are Android's MainActivity/CompanyLink ones; the screens are SwiftUI. identity-sync P8: the page's RPC and the app's own
// calls share the one link (PageLink; UseLink with negative ids, like Android's): the AI's questions on the Live Activity
// (PhoneUseResponder → LiveController), the PCs phoneUse.attach lists (pinned and stored), the device's notices (Notifier), the quick
// ways in (QuickCenter), the Live Activity tokens and "Forget this phone" (AppLeave). One shared
// model (AppModel.shared) so an intent that launched the app in the background finds the same connection. The AI data question
// (AiConsent, ConsentScreen) stands over any level: once at the first start, again from Settings › Devices and at a send without consent.
// Leaving a company, here or on all the person's devices, is AppLeave.swift; the companies added with one tap are AppOffers.swift; who joins with
// a Company ID is AppWho.swift.
// Never: keeps a secret anywhere but the keychain store, or talks to a device outside PhoneConnection.
import SwiftUI
import UIKit
import Network
import AutarkCore

@MainActor
final class AppModel: ObservableObject {
    /// `entrance`: the company's fixed local port is taken by another app – the app tries again every 3 seconds (Android's EntranceScreen).
    enum Screen: Equatable { case start, scan, code, waiting, page, entrance }

    @Published var screen: Screen = .start
    /// "Add a company": the connect level has a back arrow that returns to the page.
    @Published var cancelable = false
    @Published var typed = "" { didSet { if let link = linked, link.digits != typed { linked = nil } } }
    /// The pair link that filled `typed` in: its company's key goes along as long as its digits stand there.
    @Published private var linked: PairCode?
    /// The code field's whole text when it left `typed` as it was, such as a tenth digit: the field may go on showing it, so the next change is compared with it.
    private var kept: String?
    /// Said on the code level while a company's key from an opened link goes along: the person did not type or scan it.
    var linkNote: String? {
        if linked?.qr != nil { return "This QR code adds this phone to a company. Someone there presses Accept next. Go on only if it came from your own company." }
        return linked?.company == nil ? nil : "A link filled this in. Go on only if it came from your own company."
    }
    /// Nine digits stand there, or a QR code opened this level.
    var canConnect: Bool { linked?.qr != nil || typed.filter { $0.isASCII && $0.isNumber }.count == 9 }
    @Published var message = ""
    @Published var waiting = PairRun.Wait(line: "Connecting…", code: nil)
    /// The sheet over the page while a request of "Add to this phone" runs (AppOffers): its code, typed on a device of that company.
    @Published var offerCode = OfferCode()
    /// "Who joins this company?" (AppWho), over the wait or the page; nil: nothing is asked.
    @Published var who: WhoJoins?
    /// The request that asked it, and the name the person gave it last.
    var asker: (run: Pairing, said: Joiner?)?
    /// What the person types from an older device while `waiting` asks for its code, and the line under it. Here, so that both are
    /// still there after a look at another app.
    @Published var answer = ""
    @Published var answerNote = ""
    /// Why the page's document did not load (nothing is shown for it: the page, from the app's own copy, shows its connection state itself;
    /// the app only loads it again in a moment). Kept for the logs and tests.
    @Published var offline: String?
    @Published var connectionLine = ""
    @Published var connected = false
    @Published var topColor = Palette.chromeLight
    @Published var bottomColor = Palette.chromeLight
    @Published var askForget = false
    /// What the entrance level says while the company's port is taken.
    @Published var entranceLine = ""
    /// The dictation sheet is open (DictateIntent, the Control Center's Diktat, autark://dictate).
    @Published var dictating = false
    /// A short line about the last quick send ("Screenshot sent to …") or a Forget, shown over the page for a moment.
    @Published var quickNote: String?
    /// The AI data question is on screen, over the level below it.
    @Published private(set) var askingAiConsent = false
    /// The setup of "Hey Autark" is open (TalkGuide).
    @Published private(set) var showingHeyAutark = false
    let aiConsent: AiConsent
#if APP_STORE
    let storeDraftReview = StoreDraftReview()
    var storeDraftCompanyID: String? { storeDraftCompany(companies.currentId) }
    func storeDraftCompany(_ id: String?) -> String? {
        guard let local = id, let paired = companies.pairing(id),
              let identity = paired.company?.companyPub ?? paired.pcs.first?.fingerprint else { return nil }
        return local + ":" + identity
    }
    var storeDraftCompanyLabel: String {
        if let local = companies.currentId,
           let rows = try? Json.parse(companies.listJson(pcName: nil)) as? [JSONObject],
           let row = rows.first(where: { Json.str($0, "id") == local }),
           let title = Json.str(row, "name"), !title.isEmpty { return "Company: " + title }
        if let pc = companies.currentPaired?.pcs.first?.name { return "Company linked to " + pc }
        return companies.currentId == nil ? "No company connected" : "Current company"
    }
#else
    /// autark://shot asks first: any app or web page can open the link, so the newest screenshot goes only after the person's tap.
    @Published var confirmShot = false
    /// The posts that wait for the person's own tap, oldest first (HeldPostsView).
    @Published private(set) var heldPosts = [SharedPost]()
    func refreshHeld() {
        heldPosts = QuickCenter.inbox.held().filter { post in
            guard let company = post.chat?.company ?? post.hold?.offer?.company else { return true }
            return company == useLink?.chatCompany
        }
    }
#endif

    /// The app's one model: the SwiftUI scene and the App Intents (which may launch the app in the background) share it.
    static let shared: AppModel = ProcessInfo.processInfo.environment["XCTestConfigurationFilePath"] != nil
        ? AppModel()
        : AppModel(notices: SystemNoticeCenter(), pushPlatform: SystemPushPlatform())

    /// How long a phone without a certificate waits for a device of the company to remove its row (Android's FORGET_PC_MS).
    static let forgetOnPcMs = 3_000
    static let forgetNotOnPc = "Forgotten on this phone. No device of the company confirmed it: remove this phone there too (Settings › Devices on a device of the company)."

    let bridge = PageBridge()
    /// A plan's sign-in in this phone's browser, for the page.
    private lazy var signIn = PhoneSignIn(origin: { [weak self] in self?.bridge.origin }, send: { [weak self] in self?.bridge.send($0) })
    let store: StringStore
    let companies: Companies
    /// The companies the person is leaving, and what tells their PCs (AppLeave); `leavingId`: a leave waits for its PC's answer.
    let leaving: Leaving
    let teller: LeaveTeller
    let look: LeaveLook
    var leavingId: String?
    /// The companies to add with one tap (AppOffers): what the link's device offers, those deleted here, and the one add under way –
    /// `run`: its request to a device of that company.
    var offers: CompanyOffers?
    let deleted: DeletedCompanies
    var adding: (key: String, name: String, run: Pairing?)?
    /// "New company" (AppNewCompany): the asking over the open link, its card on the connect level, and the company it made while that is added here.
    var making: NewCompany?
    @Published var newCompany: NewCompanyCard?
    var newKey: String?
    var offerRun = 0 // two requests to the same company are still different requests
    let connector: WebSocketConnector
    private(set) var connection: PhoneConnection?
    var running: Pairing?
    private var leftFrom: Screen = .start
    /// Counts the pairings of the connect level and their cancels: what an earlier one still reports is not for the screen.
    private var run = 0
    private var monitor: NWPathMonitor?
    private var lastPathSatisfied: Bool?
    private let gate: String
    private var notifier: Notifier?
    private var push: PushRegistration?
    /// The app's own calls on the page's link and what answers the AI's questions on it.
    private(set) var useLink: UseLink?
    private(set) var responder: PhoneUseResponder?
    private var liveTokens: LiveTokens?
    private var started = false
    /// The interface the entrance answers from (the app's bundle, plus the signed files fetched since).
    private let ui: PhoneUi
    /// The page's voice is live (its 'voice.live'): a newer interface waits until the call ends (Android's voiceLive).
    private(set) var voiceLive = false
    /// The agent's call the person took on this phone, and until when the page may still ask for it (RingPhone.swift).
    var takenRing: (ring: LiveRing, until: Int64)?
    private var retryGeneration = 0
    /// Launch arguments of a CI run against a real PC (see start()).
    private var relayOverride: String?
    private var pendingChat: String?
    #if AUTARK_SIM_E2E && targetEnvironment(simulator)
    /// Simulator CI run only; not compiled into the distributed app.
    private var e2e: E2EDriver?
    #endif

    /// `notices` and `pushPlatform` are the system's (the app passes them; a unit-test process has no notification center, so tests pass
    /// fakes or none).
    init(store: StringStore = KeychainStore(), connector: WebSocketConnector = URLSessionConnector(), notices: NoticeCenter? = nil, pushPlatform: PushPlatform? = nil, ui: PhoneUi = PhoneUi.shared) {
        self.store = store
        self.aiConsent = AiConsent(store: store)
        self.connector = connector
        self.ui = ui
        self.companies = Companies(store: store)
        self.leaving = Leaving(store: store)
        self.teller = LeaveTeller(leaving: leaving, connector: connector)
        self.look = LeaveLook(connector: connector)
        self.deleted = DeletedCompanies(store: store)
        let secret = store.get("gate").flatMap { $0.isEmpty ? nil : $0 } ?? Crypto.b64url(Crypto.random(24))
        store.put("gate", secret)
        self.gate = secret
        bridge.onMessage = { [weak self] type, message in self?.fromPage(type, message) }
        bridge.onOffline = { [weak self] reason in self?.pageOffline(reason) }
        bridge.onForgetAddress = { [weak self] in self?.askForget = true }
        bridge.onHello = { [weak self] in self?.signIn.tell() }
        if let notices = notices {
            let notifier = Notifier(center: notices)
            notifier.onOpen = { [weak self] url in
                onMain {
                    if RingPhone.shared?.tapped(url) == true { return }
                    if url == TalkLook.link(.tap)?.absoluteString { TalkCenter.shared.tapped() } else { self?.bridge.open(url: url) }
                }
            }
            notifier.onAnswer = { [weak self] id, answer in
                onMain { var message: [String: Any] = ["t": "notice.answer", "answer": answer]; if let id = id { message["id"] = id }; self?.bridge.send(message) }
            }
            (notices as? SystemNoticeCenter)?.notifier = notifier
            self.notifier = notifier
            AppDelegate.onRemote = { [weak notifier] payload in notifier?.receive(payload) }
        }
        if let platform = pushPlatform {
            let enabled = (Bundle.main.object(forInfoDictionaryKey: "AutarkPushEnabled") as? Bool) == true
            #if DEBUG
            let environment = PushEnvironment.sandbox
            #else
            let environment = PushEnvironment.production
            #endif
            let registration = PushRegistration(platform: platform, sink: PagePushSink(send: { [weak self] message in MainActor.assumeIsolated { self?.bridge.send(message) } }), store: store,
                                                bundleId: Bundle.main.bundleIdentifier ?? "com.teydralab.autark", environment: environment, enabled: enabled)
            AppDelegate.onToken = { token in onMain { registration.didRegister(deviceToken: token) } }
            AppDelegate.onFailure = { message in onMain { registration.didFail(message) } }
            push = registration
        }
    }

    /// The person agreed to notifications (the page's 'notify.enable', or the launch argument -AutarkNotifyDemo): iOS is asked once and
    /// the push registration starts when this build has push (AutarkPushEnabled in Info.plist; off until the Apple account, the
    /// entitlement and the server part exist).
    func enableNotifications(_ done: @escaping @MainActor () -> Void = {}) {
        notifier?.requestAuthorization { [weak self] _ in onMain { self?.push?.enable(); done() } }
    }

    /// Whether iOS shows Autark's notices; without a notification center (tests) it does not.
    func noticeAuthorization() async -> PushAuthorization {
        guard let notifier = notifier else { return .denied }
        return await withCheckedContinuation { answer in notifier.authorization { answer.resume(returning: $0) } }
    }

    /// The state of "Talk to Autark" as a notice (Notifier.talk); false: it cannot be shown.
    @discardableResult
    func talkNotice(_ phase: TalkPhase?, sound: Bool = false) async -> Bool {
        guard let notifier = notifier else { return false }
        return await withCheckedContinuation { answer in notifier.talk(phase, sound: sound) { answer.resume(returning: $0) } }
    }

    /// The person took an agent's call, and iOS did not bring the app to the front: one tap does, and the call goes on (RingPhone).
    func ringNotice(_ ring: LiveRing, shown: Bool) {
        let tag = "ring-" + ring.callId
        notifier?.receive(shown ? PushPayload(title: ring.name + " is calling", body: "Tap to answer.", url: RingPhone.noticeUrl(ring), tag: tag, ring: true) : PushPayload(clear: tag))
    }

    // MARK: start

    /// Opens the current company's page, or the connect level; `arguments` are launch arguments (screenshots, tests).
    func start(arguments: [String] = ProcessInfo.processInfo.arguments) {
        if started { return } // the scene's onAppear after an intent already started it (or a second appearance)
        started = true
        RingPhone.shared?.model = self
        if companies.currentPaired == nil { QuickCenter.selectChats(company: nil) }
#if !APP_STORE
        refreshHeld()
#endif
        watchNetwork()
        DispatchQueue.global(qos: .background).asyncAfter(deadline: .now() + 25, execute: TempLeftovers.atLaunch()) // after the first page (24.12.2026)
        func argument(_ name: String) -> String? {
            guard let at = arguments.firstIndex(of: name), at + 1 < arguments.count else { return nil }
            return arguments[at + 1]
        }
        if argument("-AutarkNotifyDemo") != nil {
            // a device check without a server: asks once, then shows one local notice of each kind
            enableNotifications()
            DispatchQueue.main.asyncAfter(deadline: .now() + 3) { [weak self] in
                MainActor.assumeIsolated {
                    self?.notifier?.receive(PushPayload(title: "Autark", body: "A local notice: the app shows the company's notices like this.", url: "/#/home", tag: "demo", kind: "reply", id: "demo-1"))
                    self?.notifier?.receive(PushPayload(title: "Allow the AI to go on?", body: "The AI asks, you tap once.", tag: "ask", id: "demo-2", ask: true))
                }
            }
        }
        if let kind = argument("-AutarkTalkDemo"), let phase = TalkPhase(rawValue: kind) { TalkCenter.shared.demo(phase) }
        if let kind = argument("-AutarkLiveDemo") {
            // the Live Activity's look without a device (simulator screenshots, a first device check): a sample state, no connection
            LiveController.shared.startDemo(kind)
            screen = .start
            message = "Live Activity demo: " + kind
            return
        }
        #if DEBUG
        if let id = argument("-AutarkQuickOpen") {
            // what phone.open does on this phone, without a PC (E2E/QuickOpenUITests.swift); pairs with nothing
            screen = .start
            let reply = argument("-AutarkQuickOpenReply")
            let keeps = argument("-AutarkQuickOpenKeep") != nil
            // -AutarkQuickOpenAsk 1: the app has asked for notifications by then, as one in use has
            if argument("-AutarkQuickOpenAsk") != nil, let notifier = notifier {
                notifier.requestAuthorization { _ in onMain { QuickOpener.runDemo(id, reply: reply, keeps: keeps) } }
            } else { QuickOpener.runDemo(id, reply: reply, keeps: keeps) }
            return
        }
        #endif
        #if AUTARK_SIM_E2E && targetEnvironment(simulator) && !APP_STORE
        if let folder = argument("-AutarkHandProof") { screen = .start; return HandProof.start(folder) }
        #endif
        _ = LiveController.shared // what an earlier start left on the Lock Screen, and says "no news" by now, goes
        // CI run against a real headless PC (apps/ios/Tools/e2e-pc.mjs): -AutarkRelay is the meeting server of that run (the app's own
        // default otherwise), -AutarkConnect pairs with that code (a pair link, a Company ID or My ID) at once (no typing in the Simulator),
        // -AutarkChat opens that chat as soon as the page is there. Nothing here is read in a normal launch.
        relayOverride = argument("-AutarkRelay")
        pendingChat = argument("-AutarkChat")
        #if AUTARK_SIM_E2E && targetEnvironment(simulator)
        if let status = argument("-AutarkE2EStatus"), let chatId = pendingChat {
            let files = ui.files
            e2e = E2EDriver(web: bridge.webView, statusPath: status, chatId: chatId, uiServed: { files.served })
            e2e?.start()
        }
        #endif
        finishLeaving()
        // once per phone, for new and already connected ones alike; a fixed level for a screenshot stays uncovered
        if aiConsent.answer == nil, argument("-AutarkScreen") == nil { askAiConsent() }
        if let code = argument("-AutarkConnect"), companies.currentPaired == nil {
            do { connect(try ConnectionAddress.code(code)) } catch { message = AppModel.sentence(error) }
            return
        }
        if let level = argument("-AutarkScreen") {
            // a fixed starting level for the CI screenshots of the app; it pairs with nothing
            switch level {
            case "code": typed = argument("-AutarkPrefill") ?? ""; screen = .code
            case "scan": screen = .scan
            case "consent": screen = .start; askAiConsent()
            case "hey": screen = .start; showHeyAutark()
            case "who": screen = .waiting; who = WhoJoins(accounts: argument("-AutarkPrefill").map { [$0] } ?? [])
            default: screen = .start
            }
            return
        }
        if let paired = companies.currentPaired { open(paired) } else { screen = .start }
    }

    func open(_ paired: Paired) {
        closeConnection()
        look.stop(paired)
        let companyId = companies.currentId
        // This membership survives PC changes and re-enrolment, but not a fresh pairing (possibly another person).
        let membership = Leaving.key(paired)
        let chatCompany: String? = companyId.flatMap { id in
            membership.isEmpty ? nil : Crypto.b64url(Crypto.sha256(Crypto.utf8(id + ":" + membership)))
        }
        QuickCenter.selectChats(company: chatCompany)
        let link = PhoneConnection(paired: paired, connector: connector, status: { [weak self] text, connected in
            onMain { self?.linkStatus(text, connected) }
        })
        // before the page or the app can call: nothing with content leaves without the person's consent
        link.pageLink.allows = { [aiConsent] method in aiConsent.allows(method) }
        link.pageLink.onBlocked = { [weak self] method in if AiConsent.asksAgain(method) { onMain { self?.askAiConsent() } } }
        link.onLinked { [weak self] in onMain { self?.bridge.send(["t": "resume"]) } }
        // every new link says this phone's mark, so a phone from before is known too; a PC that does not know the word drops it
        if let mark = AboutPhone.mark(store: store) { link.pageLink.onLinked { [weak link] in link?.pageLink.tell(["t": "mark", "mark": mark]) } }
        // a phone paired before identity-sync P5 re-enrolled: its certificate, row, company and pins are kept with the company
        // Attach and enrolment run on different threads. Save the current list even when their callbacks arrive out of order.
        link.onEnrolled { [weak self, weak link] _ in
            onMain {
                guard let self, let link, self.connection === link, let id = companyId else { return }
                self.companies.setCompany(company: id, link.paired)
            }
        }
        hearLeft(link, paired, company: companyId)
        openOffers(link, paired)
        retryGeneration += 1
        do {
            // the interface is the app's own: the entrance answers it from `ui`; the page's data travels as frames over the link
            let origin = try link.start(port: companies.port, gate: gate, ui: ui.files)
            connection = link
            RingPhone.shared?.opened(companyId, link)
            connectionLine = "Reaching the meeting server…"
            connected = false
            offline = nil
            voiceLive = false
            bridge.link = link.pageLink
            bridge.load(origin: origin, gate: gate)
            openUseLink(link, company: companyId, chatCompany: chatCompany)
            screen = .page
            cancelable = false
            pushCompanies()
            pushOffers()
        } catch {
            let reason = (error as? AutarkError)?.message ?? error.localizedDescription
            if companies.port > 0 {
                // the company's own port (the page's origin, so its storage stays) is taken by something else: wait for it, never pick another
                entranceLine = reason
                screen = .entrance
                let generation = retryGeneration
                DispatchQueue.main.asyncAfter(deadline: .now() + 3) { [weak self] in
                    MainActor.assumeIsolated {
                        guard let self = self, self.retryGeneration == generation, self.screen == .entrance else { return }
                        self.open(paired)
                    }
                }
            } else {
                screen = .start
                message = reason
            }
        }
    }

    /// The page's document did not load (the entrance died, the web view was cut off): the page is the app's own, so nothing is shown
    /// for it – the app loads it again in a moment (the page shows its own connection state once it is there).
    private func pageOffline(_ reason: String?) {
        offline = reason
        guard reason != nil, screen == .page else { return }
        let generation = retryGeneration
        DispatchQueue.main.asyncAfter(deadline: .now() + 3) { [weak self] in
            MainActor.assumeIsolated {
                guard let self = self, self.retryGeneration == generation, self.screen == .page, self.offline != nil else { return }
                self.bridge.reload()
            }
        }
    }

    /// Ends the company's connection and frees its entrance port (another company opens, Forget – and a test's "the app quit").
    func closeConnection() {
#if APP_STORE
        if useLink != nil { storeDraftReview.contextChanged() }
#endif
        retryGeneration += 1
        closeOffers()
        RingPhone.shared?.closed()
        let gone = connection, use = useLink
        connection = nil
        useLink = nil
        responder?.leave() // a step under way ends before its next touch
        responder = nil
        bridge.link = nil
        gone?.closeEntrance() // the port is free at once (the same company opened again)
        spawn("autark-link-stop") { use?.stop(); gone?.stop() } // sockets end off the main thread
    }

    /// The app's own calls on the page's link (UseLink): the AI's questions on the Live Activity, the PCs attach lists, the device's
    /// notices, the tokens, the quick sends.
    private func openUseLink(_ link: PhoneConnection, company: String?, chatCompany: String?) {
        let bounds = UIScreen.main.nativeBounds
        let use = UseLink(link: link.pageLink, model: AppModel.deviceModel(), screen: (Int(bounds.width), Int(bounds.height)), chatCompany: chatCompany)
        let answering = PhoneUseResponder()
        answering.onReply = { [weak use] reply in use?.reply(reply) }
        answering.onControl = { [weak use] params in use?.send("phoneUse.control", params) }
        answering.onShow = { state in onMain { LiveController.shared.show(state) } }
        QuickOpener.wire(answering)
        #if !APP_STORE
        HandCenter.shared.wire(answering, use)
        #endif
        use.onRequest = { [weak answering] request in answering?.handle(request) }
        // phoneUse.attach's answer: the company's PCs – pinned now (a new or removed pin registers again) and stored with the company
        use.onPcs = { [weak self, weak link] pcs in
            guard let link, link.updatePcs(pcs) != nil else { return }
            onMain {
                guard let self, self.connection === link, let id = company else { return }
                self.companies.setPcs(company: id, link.pcs)
            }
        }
        // the device's notices on the 'system' topic become the app's own (Android's AppNotices) – while the app runs
        use.onEvent = { [weak self] event, data in
            guard event == "notify" else { return }
            var payload = data
            if payload["url"] == nil, let route = data["route"] { payload["url"] = route }
            if payload["buttons"] != nil, let task = data["taskId"] { payload["id"] = task } // a button answers this to-do (notice.answer)
            guard let notice = PushPayload(json: payload) else { return }
            onMain { self?.notifier?.receive(notice) }
        }
        #if DEBUG
        let environment = PushEnvironment.sandbox
        #else
        let environment = PushEnvironment.production
        #endif
        let tokens = LiveTokens(bundle: Bundle.main.bundleIdentifier ?? "com.teydralab.autark", environment: environment) { [weak use] params, done in
            guard let use = use else { done(false); return }
            use.call("phone.liveToken", params) { result in if case .success = result { done(true) } else { done(false) } }
        }
        use.onLinked = { [weak use, weak self, aiConsent] up in
            guard up, let use = use else { return }
            tokens.flush()
            onMain {
                guard let self, self.useLink === use else { return }
                TalkCenter.shared.sendWaiting(self)
            }
#if APP_STORE
            onMain {
                guard let self, self.useLink === use else { return }
                self.storeDraftReview.resume(self)
            }
#else
            if aiConsent.agreed { QuickCenter.sendInbox(use) }
#endif
            spawn("autark-chat-list") {
                guard use.chatCompany != nil, let chats = try? QuickSend.fetchChats(use) else { return }
                onMain {
                    guard self?.useLink === use else { return } // a late list must not replace the next company's pick
                    QuickCenter.inbox.saveChats(chats)
                }
            }
        }
        LiveController.shared.tokens = tokens
        LiveController.shared.watchPush()
        liveTokens = tokens
        responder = answering
        useLink = use
#if !APP_STORE
        refreshHeld()
#endif
        use.start()
    }

    /// iOS launched the app for an intent (or the scene appears): the connection runs once.
    func ensureStarted() { start() }

    /// Pause / Continue / Stop from the Live Activity: the responder when it knows the run, else straight to the device (an activity the
    /// device started by push while the app was not running).
    func control(job: String, action: String) {
        guard let responder = responder else { return }
        let done: Bool
        switch action {
        case "pause": done = responder.pause(job: job)
        case "continue": done = responder.resume(job: job)
        default: done = responder.stop(job: job)
        }
        if !done, let link = useLink {
            let sent = action == "pause" || action == "continue" ? action : "stop"
            _ = link.send("phoneUse.control", ["job": job, "action": sent])
            LiveController.shared.mark(job: job, action: sent) // the activity came by push: it shows the press too
        }
    }

    /// Opens the page at a chat (or at home): autark://chat/<id>, OpenChatIntent, the controls.
    func openChat(_ id: String?) {
        ensureStarted()
        guard screen == .page else { return }
        bridge.open(url: id.map { "/#/chat/" + $0 } ?? "/#/home")
    }

    /// The phone's model name for phoneUse.attach ("iPhone17,1"), like Android's Build.MODEL.
    static func deviceModel() -> String {
        var info = utsname()
        uname(&info)
        let machine = withUnsafeBytes(of: &info.machine) { raw in String(decoding: raw.prefix(while: { $0 != 0 }), as: UTF8.self) }
        if machine.isEmpty || machine == "x86_64" || machine == "arm64" { return UIDevice.current.model } // the simulator
        return machine
    }

    // MARK: the AI data question

    func askAiConsent() {
        bridge.webView.endEditing(true) // the keyboard would cover the answers
        askingAiConsent = true
    }

    /// The person's answer; it holds from the next call on. Agree lets what was kept on the phone go; without it an approved draft that
    /// is being sent stops at its next call, and a live call of the page ends.
    func answerAiConsent(_ agree: Bool) {
        aiConsent.set(agree ? .agreed : .declined)
        askingAiConsent = false
        ringConsented(agree)
        if agree {
            TalkCenter.shared.sendWaiting(self)
#if APP_STORE
            storeDraftReview.resume(self)
#else
            if let use = useLink, use.isLinked { QuickCenter.sendInbox(use) }
#endif
        } else {
#if APP_STORE
            storeDraftReview.revoke()
#endif
            if voiceLive { voiceLive = false; bridge.reload() }
        }
    }

    // MARK: Hey Autark

    /// Vocal Shortcuts and recording actions came with iOS 18; an older iPhone is offered nothing.
    static var hasHeyAutark: Bool { if #available(iOS 18.0, *) { return true } else { return false } }

    func showHeyAutark() {
        guard AppModel.hasHeyAutark else { return }
        bridge.webView.endEditing(true)
        showingHeyAutark = true
    }

    func closeHeyAutark() { showingHeyAutark = false }

    // MARK: connect levels

    func showScanner() { message = ""; screen = .scan }

    func showCode(prefill: String? = nil) {
        if let prefill = prefill { typed = prefill }
        linked = nil
        message = ""
        screen = .code
    }

    func backFromLevel() {
        switch screen {
        case .scan, .code: kept = nil; message = ""; screen = .start
        case .waiting: cancelPairing()
        case .start: if cancelable { cancelable = false; screen = .page }
        case .page, .entrance: break
        }
    }

    /// A pair link opened the app (Universal Link or autark://pair/#<company key>#<code>): the code level, filled in; a link with a part
    /// missing says so there. A request under way ends first.
    func openLink(_ url: URL) {
        if url.scheme == "autark", let host = url.host, host != "pair" {
            switch host {
            case "chat": openChat(url.pathComponents.dropFirst().first)
            case "talk": TalkCenter.shared.tapped() // only as the answer to its own "Tap to talk"
#if !APP_STORE
            case "dictate": dictating = true
#endif
#if APP_STORE
            case "shot": storeDraftReview.stageLatest(chat: nil, text: "")
#else
            case "shot": openChat(QuickCenter.lastChat?.id); confirmShot = true
#endif
            default: openChat(nil)
            }
            return
        }
        var link: PairCode?
        var broken = ""
        do { link = try ConnectionAddress.fromLink(url.absoluteString) } catch { broken = AppModel.sentence(error) }
        if link == nil && broken.isEmpty { return }
        if screen == .waiting { cancelPairing() }
        if screen == .page { cancelable = true } // already paired: "Add a company"
        showCode(prefill: link?.digits ?? "")
        linked = link
        message = broken
    }

    /// The nine digits as the code field shows them, in groups of three.
    static func grouped(_ typed: String) -> String {
        var out = ""
        for (i, c) in typed.filter({ $0.isASCII && $0.isNumber }).prefix(9).enumerated() { if i > 0 && i % 3 == 0 { out += " " }; out.append(c) }
        return out
    }

    /// The code field changed: typed digits, or a pasted pair link, alone or with the words of its message, which counts like one another
    /// app opened (openLink). Any other pasted text that is no number or does not fit (ConnectionAddress.entered) empties the field, so no digits are picked out of it.
    /// The field may hand back what it shows already; the line under it stays then.
    func entered(_ text: String) {
        let shown = AppModel.grouped(typed), before = kept.flatMap { AppModel.grouped($0) == shown ? $0 : nil } ?? shown
        kept = nil
        if text == shown { return }
        message = ""
        if let digits = ConnectionAddress.entered(text, over: before) {
            if AppModel.grouped(digits) == shown { kept = text }
            typed = digits
            return
        }
        typed = ""
        do {
            guard let link = try ConnectionAddress.fromLink(ConnectionAddress.address(text)) else { message = AppModel.nineDigits; return }
            typed = link.digits
            linked = link
        } catch { message = AppModel.sentence(error) }
    }

    private static let nineDigits = "Enter the 9-digit Company ID or My ID."
    private static let notPairing = "This QR code is not an Autark pairing code."
    private static func sentence(_ error: Error) -> String { (error as? AutarkError)?.message ?? nineDigits }

    /// The scanner read some text; true when it was an Autark pairing code (it connects), false to keep scanning.
    @discardableResult
    func scanned(_ text: String) -> Bool {
        do {
            guard let code = try ConnectionAddress.scanned(text) else { message = AppModel.notPairing; return false }
            connect(code)
            return true
        } catch { message = AppModel.sentence(error); return false }
    }

    /// The picture chosen from the gallery was read: its QR text, or nil when it has none. The reason shows on the level it came from.
    func picked(_ text: String?) {
        guard screen == .start || screen == .scan else { return }
        guard let text = text else { message = "No QR code found in this picture."; return }
        if !scanned(text), message == AppModel.notPairing { message = "This picture's QR code is not an Autark pairing code." }
    }

    func connectTyped() {
        if let link = linked { connect(link); return }
        do { connect(try ConnectionAddress.code(typed)) } catch { message = AppModel.sentence(error) }
    }

    var deviceName: String { UIDevice.current.name }

    /// With the company's key in `code` only its devices are asked; without it, or when a link another app opened brought it, the code has
    /// eight digits, and an older device's code is typed here (sendAnswer).
    /// `row`: the company was deleted from this phone and comes back under its own name.
    func connect(_ code: PairCode, again row: DeletedCompanies.Row? = nil) {
        if running != nil { endRun() }
        leftFrom = screen == .waiting ? leftFrom : screen
        screen = .waiting
        message = ""
        run += 1
        let mine = run
        var started: Pairing?
        started = PairRun.start(code: code.digits, company: code.company, opened: code.opened, name: deviceName, connector: connector, relay: row?.relay ?? relayOverride ?? ConnectionAddress.defaultRelay,
                                have: companies.keys, mark: AboutPhone.mark(store: store), back: row.map { $0.back }, person: row?.person, qr: code.qr, who: { [weak self] note in
            onMain { if let self = self, self.run == mine { self.askWho(self.running, note: note) } }
        }, status: { [weak self] wait in
            var wait = wait
            if let row = row, wait.code != nil { wait.line = wait.there ? CodeWords.again(row.name) : "Press Accept on one of your devices in \(row.name)." }
            let shown = wait
            onMain {
                guard let self = self, self.run == mine else { return }
                if shown.asks && !self.waiting.asks { self.answer = ""; self.answerNote = "" }
                self.waiting = shown
            }
        }, done: { [weak self] paired, reason in
            onMain {
                let by = started
                started = nil
                guard let row = row else { self?.pairingDone(mine, paired, reason, by); return }
                switch AppModel.asked(row.company, name: row.name, paired, reason) {
                case .success(let paired): self?.pairingDone(mine, paired, nil, by)
                case .failure(let error): self?.pairingDone(mine, nil, error.message, by)
                }
            }
        })
        running = started
    }

    /// `mine`: the pairing that ended (`run`). One that was cancelled a moment too late still brings its company; the screen stays with the current one.
    /// `by`: the pairing itself; the device that let this phone in hears whether its company stands in the list now.
    func pairingDone(_ mine: Int, _ paired: Paired?, _ reason: String?, _ by: Pairing? = nil) {
        defer { by?.stored(paired != nil) }
        guard mine == run else {
            if let paired = paired { joinedLate(paired) }
            return
        }
        noWho(running)
        running = nil
        guard let paired = paired else {
            screen = leftFrom == .waiting ? .start : leftFrom
            message = reason ?? "Pairing failed."
            return
        }
        companies.add(paired)
        joinedAgain(paired)
        typed = ""
        open(paired)
        if let chat = pendingChat { pendingChat = nil; bridge.open(url: "/#/chat/" + chat) } // CI run: the route waits for the page
    }

    private func joinedLate(_ paired: Paired) {
        let id = companies.add(paired, show: false)
        joinedAgain(paired)
        pushCompanies()
        if running == nil && companies.currentId == id { open(paired) } // the only one
    }

    /// The person typed the code an older device shows: the right one goes on to the Accept there, the third wrong one ends the request.
    func sendAnswer() {
        guard let result = running?.typed(answer) else { return }
        switch result {
        case .same: answerNote = ""
        case .wrong:
            answer = ""
            answerNote = PairRun.wrong
            UIAccessibility.post(notification: .announcement, argument: PairRun.wrong)
        case .over:
            cancelPairing()
            message = PairRun.notSame
            UIAccessibility.post(notification: .announcement, argument: PairRun.notSame)
        }
    }

    /// Ends the connect level's pairing: from here on it writes nothing.
    func endRun() {
        running?.cancel()
        noWho(running)
        running = nil
        run += 1
    }

    func cancelPairing() {
        endRun()
        screen = leftFrom == .waiting ? .start : leftFrom
        message = ""
    }

    // MARK: the page

    private func fromPage(_ type: String, _ message: [String: Any]) {
        if leavingId != nil, ["switch", "add", "forget"].contains(type) { return } // a leave is under way: its company stays in front until it is gone
        switch type {
        case "colors":
            let top = CssColor.parse(Json.str(message, "top"), fallback: 0xFFF3F3F3)
            let bottom = CssColor.parse(Json.str(message, "bottom"), fallback: 0xFFF5F5F5)
            topColor = Color(argb: top)
            bottomColor = Color(argb: bottom)
            bridge.webView.underPageBackgroundColor = UIColor(argb: top)
        case "haptic": UIImpactFeedbackGenerator(style: .light).impactOccurred()
        case "card": companies.setCard(name: Json.str(message, "name"), avatar: Json.str(message, "avatar"), person: Json.str(message, "person"), logo: Json.str(message, "logo")); pushCompanies()
        case "leave": if let id = Json.str(message, "id") { leave(id, all: message["all"] as? Bool == true) }
        case "offers": pushOffers(); offers?.ask()
        case "offerAdd": if let key = Json.str(message, "key") { addOffer(key) }
        case "switch": if let id = Json.str(message, "id") { switchCompany(id) }
        case "add": cancelable = true; typed = ""; self.message = ""; newCompany = nil; screen = .start
        case "forget": askForget = true
        case "ai.consent": askAiConsent() // Settings › Devices › AI data use
        case "hey.setup": showHeyAutark() // Settings › General › Hey Autark
        case "voice.live": voiceLive = message["on"] as? Bool == true
        case "call.accepted": bridge.send(["t": "call.accepted", "callId": acceptedCall()]) // the address alone opens no microphone
        case "call.pc": if let pc = Json.str(message, "pc") { movePage(pc, until: Clock.nowMs() + 5_000) }
        case "refused": connection?.refused()
        case "wake": wakePc(message)
        case "notify.enable": enableNotifications()
        case "signin": signIn.ask(message)
        case "signin.done": signIn.done(Json.str(message, "id"))
        case "frame": // P8: an ```app frame the page fetched over the link – the entrance serves it at /sandbox/frame/<key>
            let key = Json.str(message, "key")
            let path = connection?.frame(key: key, html: Json.str(message, "html"), policy: Json.str(message, "policy"))
            bridge.send(["t": "frame", "key": key ?? "", "ok": path != nil])
        default: break // speak, shot, hear, clip, bubble.* … are Android's
        }
    }

    /// W: the page's Wake while no PC answers – through this company's own meeting-server link, off the main thread; the page hears
    /// 'woken' {id} or {id, error} (device-wake.ts).
    private func wakePc(_ message: [String: Any]) {
        guard let id = Json.str(message, "id") else { return }
        guard let link = connection else { bridge.send(["t": "woken", "id": id, "error": "The Autark app on this phone is not ready yet – try again in a moment."]); return }
        let key = Json.str(message, "key")
        let name = Json.str(message, "name") ?? "Your PC"
        spawn("autark-wake") { [weak self] in
            var failure: String?
            do { try link.wakePc(wakePub: key, name: name) } catch { failure = (error as? AutarkError)?.message ?? "The wake did not go through." }
            let error = failure
            onMain {
                var reply: [String: Any] = ["t": "woken", "id": id]
                if let error = error { reply["error"] = error }
                self?.bridge.send(reply)
            }
        }
    }

    private func linkStatus(_ text: String, _ isConnected: Bool) {
        connectionLine = text
        connected = isConnected
        // wake: the page may send {t:'wake'} (device-wake.ts); online/total: how many of the company's PCs have a channel (the page words it);
        // limit: while the meeting server's daily limit holds, when it ends at the latest (shell/connection-line.ts); aiConsent: the page
        // may send {t:'ai.consent'} (settings/DevicesGroup.tsx); leave: it may send {t:'leave'} (shell/ProfileMenu.tsx); signIn: a plan's
        // sign-in ends in this phone's browser (PhoneSignIn); signInPage: also one whose page sends no answer here; offers: it may send
        // {t:'offers'} and {t:'offerAdd'} (AppOffers); callPc: it may send {t:'call.pc'}; heyAutark: {t:'hey.setup'} (settings/GeneralPage.tsx)
        var status: [String: Any] = ["t": "status", "connected": isConnected, "wake": true, "aiConsent": true, "leave": true, "signIn": true, "signInPage": true, "offers": true, "callPc": true]
        if AppModel.hasHeyAutark { status["heyAutark"] = true }
        if isConnected, let pc = connection?.pcName { status["pc"] = pc }
        if !isConnected, let hint = RelayLink.connectionHint(text) { status["connectionHint"] = hint }
        if let link = connection {
            if !link.pcs.isEmpty { status["online"] = link.linkedCount; status["total"] = link.pcs.count }
            if link.limitUntil > 0 { status["limit"] = link.limitUntil }
        }
        bridge.send(status)
        pushCompanies()
    }

    func pushCompanies() {
        guard let parsed = try? Json.parse(companies.listJson(pcName: connected ? connection?.pcName : nil)), let list = parsed as? [Any] else { return }
        bridge.send(["t": "companies", "list": list])
    }

    func switchCompany(_ id: String) {
        guard companies.setCurrent(id), let paired = companies.currentPaired else { return }
        open(paired)
    }

    /// "Forget this phone": the company in front is deleted from this phone (AppLeave).
    func forgetCurrent() { if let id = companies.currentId { leave(id, all: false) } }

    /// The company in front goes: its keys, web storage and entrance, then the next company or the connect level.
    func forgetLocally(_ id: String?, note: String?) {
        guard id == companies.currentId else { return } // the person switched meanwhile: that company stays
        // Losing the current company replaces the waiting screen. Do not leave a question from it running over the next page.
        if let active = running, asker?.run === active, who != nil { endRun() }
        let key = companies.currentPaired.map { Leaving.key($0) }, port = companies.port
#if APP_STORE
        let forgottenCompany = storeDraftCompanyID
#endif
        closeConnection()
#if APP_STORE
        if let forgottenCompany { StoreDraftApproval.clearApprovals(company: forgottenCompany) }
#endif
        bridge.unload()
        companies.remove(id)
        QuickCenter.selectChats(company: nil)
        if let id = id { TalkCenter.shared.forget(company: id) }
        clearPage(key, port)
        connected = false
        if let note = note { quickNote = note }
        if let paired = companies.currentPaired { open(paired) } else { cancelable = false; typed = ""; screen = .start; push?.forget() } // no company left: no push token to keep
    }

    // MARK: lifecycle

    func scenePhaseChanged(_ phase: ScenePhase) {
#if APP_STORE
        storeDraftReview.visibility(phase, model: self)
#endif
        if phase == .background { signIn.behind() }
        teller.front(phase == .active)
        connection?.front(phase == .active) // in front the link's tries stay at most 2 s apart (Android's onResume/onPause)
        if phase == .active {
            Finding.here?.beat()
            connection?.check() // iOS ended the sockets in the background: the link proves itself and comes back at once
            signIn.front()
            teller.tryNow()
            lookBehind()
            offers?.ask()
            adding?.run?.resumed()
            running?.resumed() // a pairing whose code is shown: a dead meeting-server socket ends now, its wait registers again
            push?.deliverPending()
            TalkCenter.shared.opened(self)
#if !APP_STORE
            // what the share extension left while the link stayed up; a link that comes back sends it itself
            refreshHeld()
            if aiConsent.agreed, let use = useLink, use.isLinked { QuickCenter.sendInbox(use) }
#endif
            // a newer interface that a look found ready loads now – not while the page's voice is live (Android's onResume)
            if screen == .page, !voiceLive, ui.reloadDue { bridge.reload() }
            ui.resumed()
        }
    }

    private func watchNetwork() {
        if monitor != nil { return }
        let watcher = NWPathMonitor()
        watcher.pathUpdateHandler = { [weak self] path in
            let satisfied = path.status == .satisfied
            onMain {
                guard let self = self else { return }
                // every change to a usable network checks the link at once (the first report is only the starting state)
                if self.lastPathSatisfied != nil && satisfied { Finding.here?.moved(); self.connection?.check(); self.teller.tryNow(); self.lookBehind() }
                self.lastPathSatisfied = satisfied
            }
        }
        watcher.start(queue: DispatchQueue(label: "autark-network"))
        monitor = watcher
    }
}

/// Runs `work` on the main thread, in order, as the main actor – for the callbacks of the core's threads.
func onMain(_ work: @escaping @MainActor () -> Void) {
    DispatchQueue.main.async { MainActor.assumeIsolated { work() } }
}

// MARK: colours

enum Palette {
    static let chromeLight = Color(argb: 0xFFF3F3F3)
}

extension Color {
    init(argb: UInt32) {
        self.init(.sRGB, red: Double((argb >> 16) & 0xFF) / 255, green: Double((argb >> 8) & 0xFF) / 255, blue: Double(argb & 0xFF) / 255, opacity: 1)
    }
}

extension UIColor {
    convenience init(argb: UInt32) {
        self.init(red: CGFloat((argb >> 16) & 0xFF) / 255, green: CGFloat((argb >> 8) & 0xFF) / 255, blue: CGFloat(argb & 0xFF) / 255, alpha: 1)
    }
}
