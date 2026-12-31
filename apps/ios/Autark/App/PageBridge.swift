// Owns: the app's one WKWebView and everything between it and the page – the cookie that lets only this web view through the local
// entrance, the user agent (… AutarkIOS/<version> (iOS <release>; <model>): the page knows it runs in a phone app with its own link,
// ui/pwa/native.ts inNativeApp), navigation (same origin stays, other addresses open outside, autark-app:forget asks the app), and the
// one channel to the page (apps/desktop ui/pwa/native-port.ts): after every new document the page gets a MessagePort as the window
// message 'autark-port' (a user script in the page's main frame makes the channel – WebKit has no postWebMessage; its other end talks to
// the app through one WKScriptMessageHandler that answers only the main frame), JSON {t, …} both ways, the latest 'companies', 'status'
// and 'link.state' replayed to every new page. The hello is posted again for a few seconds until the page answers, because the page
// installs its listener a moment after the load event. identity-sync P8: the page's RPC is frames over that port – {t:'link', f} both
// ways to the company's link (PageLink: each new document attaches as the page, the old one detaches), {t:'link.state', up, pc?} from
// it (ui/pwa/phone-link.ts); no token, no HTTP to a device. "Save to phone" ('download' chunks, ui/pwa/phone-download.ts) ends in the
// system's share sheet (DownloadChunks).
// Never: lets a sub-frame (an agent's sandboxed iframe) reach the app, loads another origin in the app's view, or keeps a message
// from a page that is gone.
import SwiftUI
import UIKit
import WebKit
import AutarkCore
#if AUTARK_SIM_E2E && targetEnvironment(simulator)
import os
#endif

@MainActor
final class PageBridge: NSObject, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler {
    static let handlerName = "autark"
    #if AUTARK_SIM_E2E && targetEnvironment(simulator)
    private static let rpcTrace = Logger(subsystem: "com.teydralab.autark", category: "rpc-socket")
    #endif

    /// The channel's JavaScript: hello() hands the page a fresh MessagePort, send(text) goes to the page through it.
    static let script = """
    (function () {
      if (window.__autarkBridge) return;
      var mine = null;
      var bridge = {
        hello: function () {
          if (mine) { try { mine.close(); } catch (e) {} }
          var channel = new MessageChannel();
          mine = channel.port1;
          mine.onmessage = function (event) {
            var data = event.data;
            try { window.webkit.messageHandlers.autark.postMessage(typeof data === 'string' ? data : JSON.stringify(data)); } catch (e) {}
          };
          window.postMessage('autark-port', '*', [channel.port2]);
        },
        send: function (text) { if (mine) mine.postMessage(text); }
      };
      Object.defineProperty(window, '__autarkBridge', { value: Object.freeze(bridge), enumerable: false });
    })();
    """

    let webView: WKWebView
    /// Autark's loader in the pull-to-refresh, in place of the system's: the whole logo while pulled, moving while the page loads.
    private let pullMark = UIHostingController(rootView: AutarkLoader(moves: false))
    private var pullWatch: NSKeyValueObservation?
    private var refreshing = false
    private(set) var origin: String?
    private var lastCompanies: String?
    private(set) var lastOffers: String?
    private var lastStatus: String?
    private var lastLinkState: String?
    private var lastPushToken: String?
    /// A notice's route waiting for the page to load (a tap that started the app).
    private var pendingRoute: String?
    private var routeGeneration = 0
    /// The newest 'link.state' as sent (tests).
    var lastLinkStateText: String? { lastLinkState }
    /// The company's link the page's frames go to (AppModel sets it with each connection); each new document attaches to it.
    var link: PageLink? {
        didSet {
            guard oldValue !== link else { return }
            if let gone = sink { oldValue?.detach(gone) } // the page leaves the old company's link; the next document attaches to this one
            sink = nil
            downloads.cancel()
        }
    }
    private var sink: LinkSink?
    private let downloads = DownloadChunks()
    private var portAlive = false
    private var helloTries = 0
    private var helloTimer: Timer?
    private var pending: URL?
    #if APP_STORE
    /// Until when the page may open the microphone: it says 'call.mic' right before it does so for a call (lib/microphone.ts).
    private var callMicUntil = Date.distantPast

    /// One 'call.mic' opens the microphone once: whatever else asks in the same minute (a recording block) is refused.
    private func takeCallMic() -> Bool {
        defer { callMicUntil = .distantPast }
        return Date() < callMicUntil
    }
    #endif

    /// What the page asks of the app (main thread).
    var onMessage: ((_ type: String, _ message: [String: Any]) -> Void)?
    /// The page's document did not load: why, for the offline screen; nil when a page loaded.
    var onOffline: ((String?) -> Void)?
    private var mainFrameRefused = false
    /// The page was handed its port (again): what the app still holds for it may go now.
    var onHello: (() -> Void)?
    /// The page asked for "Forget this phone" through its address autark-app:forget.
    var onForgetAddress: (() -> Void)?

    override init() {
        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = .default()
        configuration.allowsInlineMediaPlayback = true
        configuration.mediaTypesRequiringUserActionForPlayback = [] // a call's voice plays without a second tap
        configuration.applicationNameForUserAgent = PageBridge.userAgentSuffix()
        configuration.limitsNavigationsToAppBoundDomains = false
        let controller = WKUserContentController()
        configuration.userContentController = controller
        webView = WKWebView(frame: .zero, configuration: configuration)
        super.init()
        #if APP_STORE
        // The bundled UI knows before its first render; this flag is not an enforcement boundary.
        let storeFlag = "Object.defineProperty(window, '__AUTARK_IOS_STORE_TEXT_ONLY__', {value: true});"
        controller.addUserScript(WKUserScript(source: storeFlag, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        #endif
        #if AUTARK_SIM_E2E && targetEnvironment(simulator)
        let rpcTraceFlag = "Object.defineProperty(window, '__autarkE2ERpcTrace', {value: true});"
        controller.addUserScript(WKUserScript(source: rpcTraceFlag, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        #endif
        controller.addUserScript(WKUserScript(source: PageBridge.script, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        controller.add(WeakHandler(self), name: PageBridge.handlerName)
        webView.navigationDelegate = self
        webView.uiDelegate = self
        webView.allowsBackForwardNavigationGestures = false
        webView.scrollView.contentInsetAdjustmentBehavior = .never // the page keeps itself clear of the notch and home bar (env(safe-area-inset-*))
        webView.scrollView.bounces = true
        webView.isOpaque = true
        let refresh = UIRefreshControl()
        refresh.layer.mask = CALayer() // nothing of the system's spinner is drawn: a clear tint colour did not hide it
        refresh.addTarget(self, action: #selector(pullToRefresh(_:)), for: .valueChanged)
        webView.scrollView.refreshControl = refresh
        addPullMark()
        #if DEBUG
        if #available(iOS 16.4, *) { webView.isInspectable = true }
        #endif
    }

    /// The mark is the web view's own child, under the safe area: the refresh control sits at the very top of the screen, behind
    /// the status bar or Dynamic Island, because the page draws edge to edge.
    private func addPullMark() {
        guard let mark = pullMark.view else { return }
        mark.backgroundColor = .clear
        mark.isUserInteractionEnabled = false
        mark.alpha = 0
        mark.translatesAutoresizingMaskIntoConstraints = false
        webView.addSubview(mark)
        NSLayoutConstraint.activate([
            mark.topAnchor.constraint(equalTo: webView.safeAreaLayoutGuide.topAnchor),
            mark.centerXAnchor.constraint(equalTo: webView.centerXAnchor),
            mark.widthAnchor.constraint(equalToConstant: 60),
            mark.heightAnchor.constraint(equalToConstant: 60),
        ])
        // It comes once the pulled page has moved out of its way (from 40 of the control's 60 points) and goes as the page returns.
        pullWatch = webView.scrollView.observe(\.contentOffset) { [weak self] _, _ in
            MainActor.assumeIsolated { self?.showPullMark() }
        }
    }

    /// While it refreshes the mark stays: a new page starts at its top at once, often before the dot has landed.
    private func showPullMark() {
        pullMark.view?.alpha = refreshing ? 1 : min(1, max(0, (-webView.scrollView.contentOffset.y - 40) / 20))
    }

    /// " AutarkIOS/0.1.0 (iOS 26.1; iPhone15,2)" – the model sits in the user agent because Safari's own hides it and a
    /// feedback report names it (apps/desktop ui/feedback/client.ts reads the Android twin).
    static func userAgentSuffix() -> String {
        let version = (Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String) ?? "0"
        var system = utsname()
        uname(&system)
        let machine = withUnsafeBytes(of: &system.machine) { raw in String(decoding: raw.prefix { $0 != 0 }, as: UTF8.self) }
        let clean = { (text: String) in text.replacingOccurrences(of: "[();\\s]", with: "", options: .regularExpression) }
        let model = machine.isEmpty ? UIDevice.current.model : machine
        return "AutarkIOS/\(clean(version)) (iOS \(clean(UIDevice.current.systemVersion)); \(model.replacingOccurrences(of: "[();]", with: " ", options: .regularExpression)))"
    }

    // MARK: loading

    /// Lets only this web view through the company's entrance, then opens the page (the app's own interface; no token: the link names the phone).
    func load(origin: String, gate: String) {
        self.origin = origin
        portAlive = false
        routeGeneration += 1
        stopHello()
        guard let url = URL(string: origin + "/") else { return }
        pending = url
        let properties: [HTTPCookiePropertyKey: Any] = [
            .name: Entrance.gateCookie, .value: gate, .domain: "127.0.0.1", .path: "/",
            HTTPCookiePropertyKey("HttpOnly"): "TRUE", .sameSitePolicy: "strict",
        ]
        guard let cookie = HTTPCookie(properties: properties) else { webView.load(URLRequest(url: url)); return }
        webView.configuration.websiteDataStore.httpCookieStore.setCookie(cookie) { [weak self] in
            guard let self = self, self.pending == url else { return }
            self.webView.load(URLRequest(url: url))
        }
    }

    func reload() {
        if webView.url == nil || webView.url?.absoluteString == "about:blank", let url = pending { webView.load(URLRequest(url: url)) } else { webView.reload() }
    }

    /// Leaves the app page: its live camera and microphone streams, port and timers end.
    func unload() {
        stopHello()
        detachPage()
        portAlive = false
        routeGeneration += 1
        origin = nil
        pending = nil
        webView.load(URLRequest(url: URL(string: "about:blank")!))
    }

    /// A company goes: the web storage of its origin (`port`), and with the `last` one what frames in its page kept for other hosts. Never all
    /// of 127.0.0.1: WebKit carries that out seconds later, when a company joined meanwhile already has its page and the entrance's gate
    /// cookie there (which is the app's own and names no company). `completion` hears whether the origin's storage is gone.
    func forgetWebData(port: Int, last: Bool, completion: @escaping (Bool) -> Void) {
        let store = webView.configuration.websiteDataStore, types = WKWebsiteDataStore.allWebsiteDataTypes()
        if last { store.fetchDataRecords(ofTypes: types) { records in store.removeData(ofTypes: types, for: records.filter { $0.displayName != "127.0.0.1" }) {} } }
        OriginWipe.run(port: port, in: store, done: completion)
    }

    @objc private func pullToRefresh(_ control: UIRefreshControl) {
        pullMark.rootView = AutarkLoader(moves: true, since: Date()) // the round starts with the 1.7 s below
        refreshing = true
        reload()
        // The refresh ends here and nowhere else: a page that is back sooner would take the mark away half drawn.
        // 1.7 s: the dot has drawn the A and landed in its middle, so the mark stops as the whole logo (LoaderMotion, 60 % of a round)
        DispatchQueue.main.asyncAfter(deadline: .now() + 1.7) { [weak self] in
            MainActor.assumeIsolated {
                guard let self = self else { return }
                self.refreshing = false
                control.endRefreshing()
                self.pullMark.rootView = AutarkLoader(moves: false)
                UIView.animate(withDuration: 0.2) { self.showPullMark() } // a new page is at its top already: no scroll takes the mark away
            }
        }
    }

    // MARK: app → page

    /// Sends one JSON message to the page; 'companies' and 'status' are kept and sent again to every new page.
    func send(_ message: [String: Any]) {
        #if APP_STORE
        if let type = message["t"] as? String, StoreVoicePolicy.blocksNativeEvent(type) { return }
        #endif
        guard let text = encode(message) else { return }
        switch message["t"] as? String {
        case "companies": lastCompanies = text
        case "offers": lastOffers = text
        case "status": lastStatus = text
        case "link.state": lastLinkState = text
        case "push.token": lastPushToken = text
        default: break
        }
        post(text)
    }

    private func post(_ text: String) {
        guard let literal = encode(text) else { return }
        webView.evaluateJavaScript("window.__autarkBridge && window.__autarkBridge.send(\(literal))", completionHandler: nil)
    }

    private func encode(_ value: Any) -> String? {
        if let text = value as? String {
            guard let data = try? JSONSerialization.data(withJSONObject: [text], options: []), let json = String(data: data, encoding: .utf8) else { return nil }
            return String(json.dropFirst().dropLast()) // the array's one element: a JSON string literal, valid JavaScript
        }
        let sorted = Json.write(value)
        return sorted
    }

    private func startHello() {
        stopHello()
        helloTries = 0
        sendHello()
        helloTimer = Timer.scheduledTimer(withTimeInterval: 0.5, repeats: true) { [weak self] timer in
            MainActor.assumeIsolated {
                guard let self = self else { timer.invalidate(); return }
                if self.portAlive || self.helloTries >= 8 { self.stopHello(); return }
                self.sendHello()
            }
        }
    }

    private func sendHello() {
        helloTries += 1
        webView.evaluateJavaScript("window.__autarkBridge && window.__autarkBridge.hello()", completionHandler: nil)
        if let companies = lastCompanies { post(companies) }
        if let offers = lastOffers { post(offers) }
        if let status = lastStatus { post(status) }
        if let state = lastLinkState { post(state) }
        if let token = lastPushToken { post(token) }
        onHello?()
    }

    /// A tapped notice's route ("/#/chat/<id>"): the page routes to its hash like the PC's worker does on a tap (wf.navigate); a route that
    /// is no hash route does nothing, and while no page is loaded the route waits for it.
    func open(url: String) {
        guard let hash = NoticeRoute.hash(of: url) else { return }
        guard ConnectionAddress.sameOrigin(origin, webView.url?.absoluteString), !webView.isLoading, let literal = encode(hash) else { pendingRoute = hash; return }
        pendingRoute = nil
        routeGeneration += 1
        applyRoute(literal, generation: routeGeneration, tries: 0)
    }

    /// Sets the page's hash route (no token waits in the address any more: identity-sync P8). A newer route, or a new page, ends the
    /// tries of an older one.
    private func applyRoute(_ literal: String, generation: Int, tries: Int) {
        let script = "(function (h) { location.hash = h; return true; })(\(literal))"
        webView.evaluateJavaScript(script) { [weak self] result, _ in
            MainActor.assumeIsolated {
                guard let self = self, self.routeGeneration == generation, (result as? Bool) != true, tries < 120 else { return }
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) {
                    MainActor.assumeIsolated { self.applyRoute(literal, generation: generation, tries: tries + 1) }
                }
            }
        }
    }

    private func stopHello() { helloTimer?.invalidate(); helloTimer = nil }

    // MARK: the page's link (identity-sync P8)

    /// A new document of the app's own origin is the page now: it attaches to the company's link (and hears its state at once).
    private func attachPage() {
        detachPage()
        guard let link = link else { return }
        let next = LinkSink(bridge: self)
        sink = next
        link.attach(next)
    }

    /// The page went (a new document, unload, another company): its topics go at the device, a half-received file goes.
    private func detachPage() {
        downloads.cancel()
        guard let gone = sink else { return }
        sink = nil
        link?.detach(gone)
    }

    /// One frame of the link to the page that is current now (an older document never gets a newer page's frames).
    fileprivate func toPage(_ frame: String, from sender: LinkSink) {
        guard sink === sender else { return }
        post("{\"t\":\"link\",\"f\":" + frame + "}")
    }

    fileprivate func linkState(up: Bool, pc: String?, from sender: LinkSink) {
        guard sink === sender else { return }
        var state: [String: Any] = ["t": "link.state", "up": up]
        if let pc = pc { state["pc"] = pc }
        send(state)
    }

    /// "Save to phone": the whole file goes to the system's share sheet (Save to Files, AirDrop, another app); the page hears 'saved' when
    /// the person saved or shared it.
    private func share(_ file: DownloadChunks.File) {
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent("autark-save-" + UUID().uuidString, isDirectory: true)
        let url = folder.appendingPathComponent(file.name)
        do {
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
            try Data(file.data).write(to: url, options: .atomic)
        } catch { try? FileManager.default.removeItem(at: folder); return }
        let sheet = UIActivityViewController(activityItems: [url], applicationActivities: nil)
        sheet.completionWithItemsHandler = { [weak self] _, completed, _, _ in
            MainActor.assumeIsolated {
                if completed { self?.send(["t": "saved", "name": file.name]) }
                try? FileManager.default.removeItem(at: folder)
            }
        }
        guard let scene = UIApplication.shared.connectedScenes.compactMap({ $0 as? UIWindowScene }).first,
              var presenter = scene.windows.first(where: { $0.isKeyWindow })?.rootViewController else { try? FileManager.default.removeItem(at: folder); return }
        while let next = presenter.presentedViewController { presenter = next }
        sheet.popoverPresentationController?.sourceView = webView
        presenter.present(sheet, animated: true)
    }

    // MARK: page → app

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        received(message.body, mainFrame: message.frameInfo.isMainFrame, from: message.frameInfo.request.url?.absoluteString)
    }

    private func received(_ body: Any, mainFrame: Bool, from url: String?) {
        guard mainFrame, let origin = origin, ConnectionAddress.sameOrigin(origin, url), let text = body as? String,
              let object = try? Json.object(text), let type = Json.str(object, "t") else { return }
        portAlive = true
        switch type {
        case "link":
            guard let frame = object["f"] as? JSONObject else { return }
            #if APP_STORE
            if let refusal = StoreVoicePolicy.refusal(for: frame) {
                send(["t": "link", "f": refusal])
                return
            }
            #endif
            #if APP_STORE
            if StoreVoicePolicy.blocksFeedback(frame) { return } // malformed/notification: never forward
            #endif
            link?.fromPage(frame)
        #if AUTARK_SIM_E2E && targetEnvironment(simulator)
        case "e2e.rpc-socket":
            switch Json.str(object, "event") {
            case "open": Self.rpcTrace.notice("rpc socket open")
            case "unavailable": Self.rpcTrace.notice("rpc socket unavailable")
            default: break
            }
        #endif
        case "download": if let file = downloads.chunk(object) { share(file) }
        #if APP_STORE
        case "feedback", "crash": return
        case "call.mic": callMicUntil = Date().addingTimeInterval(60) // as long as iOS may be asking the person for the microphone
        #endif
        default: onMessage?(type, object)
        }
    }

    // MARK: navigation

    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = navigationAction.request.url else { decisionHandler(.cancel); return }
        if url.absoluteString == "autark-app:forget" { decisionHandler(.cancel); onForgetAddress?(); return }
        if url.absoluteString == "about:blank" { decisionHandler(.allow); return }
        if navigationAction.targetFrame?.isMainFrame != true { decisionHandler(.allow); return } // frames of the page itself
        if ConnectionAddress.sameOrigin(origin, url.absoluteString) { decisionHandler(.allow); return }
        decisionHandler(.cancel)
        if let scheme = url.scheme?.lowercased(), scheme == "https" || scheme == "http" || scheme == "mailto" || scheme == "tel" {
            UIApplication.shared.open(url)
        }
    }

    func webView(_ webView: WKWebView, decidePolicyFor navigationResponse: WKNavigationResponse, decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void) {
        decisionHandler(.allow)
        guard navigationResponse.isForMainFrame, let http = navigationResponse.response as? HTTPURLResponse, ConnectionAddress.sameOrigin(origin, http.url?.absoluteString) else { return }
        mainFrameRefused = http.statusCode >= 400
        if http.statusCode >= 400 { onOffline?("The app's entrance answered HTTP \(http.statusCode).") } // the app's own page: never a device's answer
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        guard ConnectionAddress.sameOrigin(origin, webView.url?.absoluteString) else { return }
        if let path = webView.url?.path, path.hasPrefix("/files/") { return } // a stored file opened as the page: the person's content, no port
        if mainFrameRefused { return } // an error answer stays an error, the page is not "online"
        onOffline?(nil)
        startHello()
        attachPage()
        if let route = pendingRoute { open(url: route) }
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) { failed(error) }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) { failed(error) }

    private func failed(_ error: Error) {
        if (error as NSError).code == NSURLErrorCancelled { return }
        onOffline?("The app's own page did not load from its entrance.")
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { reload() } // the renderer died: open the same place again

    /// A link that wants a new window (target=_blank) opens outside the app.
    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if let url = navigationAction.request.url, let scheme = url.scheme?.lowercased(), scheme == "https" || scheme == "http" { UIApplication.shared.open(url) }
        return nil
    }

    func webView(_ webView: WKWebView, requestMediaCapturePermissionFor origin: WKSecurityOrigin, initiatedByFrame frame: WKFrameInfo, type: WKMediaCaptureType, decisionHandler: @escaping (WKPermissionDecision) -> Void) {
        // the app's own page (and only it) may use camera and microphone; iOS still asks the person once
        let own = ConnectionAddress.sameOrigin(self.origin, "\(origin.protocol)://\(origin.host):\(origin.port)")
        #if APP_STORE
        // The microphone opens for a call only, never for dictation or an audio attachment (those are refused in StoreVoicePolicy too).
        // The page's word travels another way than this question and may come just after it.
        if own, type != .camera {
            if takeCallMic() { decisionHandler(.grant); return }
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) { [weak self] in
                decisionHandler(self?.takeCallMic() == true ? .grant : .deny)
            }
            return
        }
        #endif
        decisionHandler(own ? .grant : .deny)
    }

    /// JavaScript dialogs of the page (alert, confirm) as native sheets.
    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
        present(UIAlertController(title: nil, message: message, preferredStyle: .alert), actions: [("OK", .default, { completionHandler() })])
    }

    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        present(UIAlertController(title: nil, message: message, preferredStyle: .alert),
                actions: [("Cancel", .cancel, { completionHandler(false) }), ("OK", .default, { completionHandler(true) })])
    }

    private func present(_ alert: UIAlertController, actions: [(String, UIAlertAction.Style, () -> Void)]) {
        for (title, style, run) in actions { alert.addAction(UIAlertAction(title: title, style: style) { _ in run() }) }
        guard let scene = UIApplication.shared.connectedScenes.compactMap({ $0 as? UIWindowScene }).first,
              let top = scene.windows.first(where: { $0.isKeyWindow })?.rootViewController else { actions.last?.2(); return }
        var presenter = top
        while let next = presenter.presentedViewController { presenter = next }
        presenter.present(alert, animated: true)
    }
}

/// The page's end of the company's link (PageLink calls it from its threads): frames and the link's state hop to the main thread, to
/// the document that attached it.
private final class LinkSink: PageSink {
    weak var bridge: PageBridge?
    init(bridge: PageBridge) { self.bridge = bridge }
    func frame(_ frame: JSONObject) {
        let text = Json.write(frame)
        DispatchQueue.main.async { [weak self] in
            MainActor.assumeIsolated {
                guard let self = self, let bridge = self.bridge else { return }
                bridge.toPage(text, from: self)
            }
        }
    }
    func state(up: Bool, pc: String?) {
        DispatchQueue.main.async { [weak self] in
            MainActor.assumeIsolated {
                guard let self = self, let bridge = self.bridge else { return }
                bridge.linkState(up: up, pc: pc, from: self)
            }
        }
    }
}

/// The user content controller keeps its handler alive; this one lets the bridge go.
private final class WeakHandler: NSObject, WKScriptMessageHandler {
    weak var target: PageBridge?
    init(_ target: PageBridge) { self.target = target }
    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        target?.userContentController(userContentController, didReceive: message)
    }
}

/// Hosts the bridge's web view in SwiftUI.
struct PageView: UIViewRepresentable {
    let bridge: PageBridge
    func makeUIView(context: Context) -> WKWebView { bridge.webView }
    func updateUIView(_ uiView: WKWebView, context: Context) {}
}
