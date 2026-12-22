// Owns: a plan's sign-in confirmed in this phone's browser (task 2.1.110): the page's 'signin' {id, url, port, path, state, open}
// – listen for the browser's answer (Core/SignInReturn), then open the provider's page over the app in the system's sign-in
// browser, which knows the sign-ins of Safari – and, once the person confirmed, close it and give 'signin.back' {id, query} to
// the page, again to every new document until it says 'signin.done' {id}. 'signin' with open: false only listens again (the
// page came back). What did not work is said once: 'signin.back' {id, error: 'listen'|'open'}. iOS takes the sockets of an app
// it suspends (the person fetched a code from another app), so the phone listens anew when it is in front again. The Android
// twin is PhoneSignIn.java; here no 'pc' goes with the answer, because this app cannot move the page to another PC. Without a `port`
// (Kimi Code, Grok Build: the PC hears of the confirmation itself) it only opens the page, and 'signin.done' closes it.
// Never: the answer in a log or a file, an answer for another company's page, or one kept longer than `keep`.
import AuthenticationServices
import UIKit
import AutarkCore

/// The browser over the app (tests bring their own).
@MainActor
protocol SignInBrowser: AnyObject {
    func open(_ url: URL) -> Bool
    func close()
}

@MainActor
final class PhoneSignIn {
    /// As long as the PC keeps its CLI waiting (runtime/accounts/sign-in.ts).
    static let keep: TimeInterval = 15 * 60

    private final class Run {
        let origin: String, id: String, state: String, path: String, port: Int
        var url: URL
        var listener: SignInReturn?
        /// The browser opens as soon as the phone listens.
        var opens = false
        var answer: [String: Any]?
        init(origin: String, id: String, state: String, path: String, port: Int, url: URL) {
            self.origin = origin; self.id = id; self.state = state; self.path = path; self.port = port; self.url = url
        }
    }

    private let origin: () -> String?
    private let send: ([String: Any]) -> Void
    private let browser: SignInBrowser
    private var run: Run?
    private var late: Timer?
    private var wasBehind = false

    /// `origin`: the page's own now (each company has one); `send`: to that page.
    init(origin: @escaping () -> String?, send: @escaping ([String: Any]) -> Void, browser: SignInBrowser? = nil) {
        self.origin = origin
        self.send = send
        self.browser = browser ?? SystemSignInBrowser()
    }

    /// The page's 'signin'.
    func ask(_ message: [String: Any]) {
        guard let origin = origin(), let id = Json.str(message, "id"), !id.isEmpty,
              let url = Json.str(message, "url").flatMap({ URL(string: $0) }), url.scheme == "https" else { return }
        let port = Json.num(message, "port", 0), state = Json.str(message, "state") ?? "", path = Json.str(message, "path") ?? ""
        let opens = message["open"] as? Bool != false
        late?.invalidate()
        late = Timer.scheduledTimer(withTimeInterval: PhoneSignIn.keep, repeats: false) { [weak self] _ in MainActor.assumeIsolated { self?.end() } }
        if let run = run, run.origin == origin, run.id == id, run.state == state, run.path == path, run.port == port {
            if opens { run.answer = nil; run.url = url } // the person starts over in the browser: the earlier answer is spent
            run.opens = run.opens || opens
            if run.listener != nil || port == 0 { show(run) }
            tell()
            return
        }
        run?.listener?.close()
        let next = Run(origin: origin, id: id, state: state, path: path, port: port, url: url)
        next.opens = opens
        run = next
        if port == 0 { show(next) } else { listen(next) }
    }

    /// The page has its port: an answer it has not taken yet goes to it (again).
    func tell() {
        guard let run = run, let answer = run.answer, run.origin == origin() else { return }
        send(answer)
    }

    /// The page took the answer, or gave the sign-in up.
    func done(_ id: String?) { if let run = run, run.id == id { end() } }

    func behind() { wasBehind = true }

    func front() {
        guard wasBehind else { return } // a system question over the app ends no socket
        wasBehind = false
        guard let run = run, run.answer == nil, let old = run.listener else { return }
        run.listener = nil
        old.close()
        listen(run)
    }

    private func end() {
        late?.invalidate()
        late = nil
        guard let over = run else { return }
        run = nil
        over.listener?.close()
        browser.close()
    }

    /// Waits for the port (the last sign-in may just leave it), so never on the main thread.
    private func listen(_ run: Run) {
        let port = run.port, path = run.path, state = run.state
        spawn("autark-signin-listen") { [weak self] in
            let listener = try? SignInReturn(port: port, path: path, state: state) { query in onMain { self?.heard(run, query) } }
            onMain {
                guard let self = self, self.run === run else { listener?.close(); return }
                guard let listener = listener else { self.failed(run, "listen"); return }
                run.listener = listener
                self.show(run)
            }
        }
    }

    private func show(_ run: Run) {
        guard run.opens else { return }
        run.opens = false
        if !browser.open(run.url) { failed(run, "open") }
    }

    private func heard(_ run: Run, _ query: String) {
        guard self.run === run else { return }
        run.answer = ["t": "signin.back", "id": run.id, "query": query]
        browser.close()
        tell()
    }

    private func failed(_ run: Run, _ error: String) {
        end()
        if run.origin == origin() { send(["t": "signin.back", "id": run.id, "error": error]) }
    }
}

/// iOS' own sign-in browser: a sheet over the app that shares Safari's sign-ins, asks the person once whether Autark may use the
/// provider's page, and never hands the page to a provider's app, which could not answer.
@MainActor
final class SystemSignInBrowser: NSObject, SignInBrowser, ASWebAuthenticationPresentationContextProviding {
    private var session: ASWebAuthenticationSession?

    func open(_ url: URL) -> Bool {
        close()
        // no callback address: the answer comes to the phone's own port. The person closing the sheet changes nothing – the page still offers it.
        let next = ASWebAuthenticationSession(url: url, callbackURLScheme: nil) { _, _ in }
        next.presentationContextProvider = self
        session = next
        return next.start()
    }

    func close() {
        session?.cancel()
        session = nil
    }

    func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor {
        let windows = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.flatMap { $0.windows }
        return windows.first { $0.isKeyWindow } ?? windows.first ?? ASPresentationAnchor()
    }
}
