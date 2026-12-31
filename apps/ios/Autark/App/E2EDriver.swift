// Simulator CI only: inspect the actual WKWebView and use its existing Composer input/Send handlers.
// No direct RPC. The two markers allow the test to capture the filled composer before enabling Send; the first one may hold the word to
// write (else "Hallo"), and a new word begins a new message. A third one (.chat) opens the chat, as a tap would: -AutarkChat does that only
// right after pairing, a later start shows the start page.
#if AUTARK_SIM_E2E && targetEnvironment(simulator)
import UIKit
import WebKit

@MainActor
final class E2EDriver {
    private let web: WKWebView
    private let statusPath: String
    private let chatRoute: String
    private var timer: Timer?
    private var busy = false
    private var blankSince: Date?
    private var reloads = 0
    private var inactiveTicks = 0

    /// How many requests the app's own interface answered itself (UiFiles.served): the run's proof that the page came from the app.
    private let uiServed: () -> Int

    init(web: WKWebView, statusPath: String, chatId: String, uiServed: @escaping () -> Int) {
        self.web = web
        self.statusPath = statusPath
        self.chatRoute = "#/chat/" + chatId
        self.uiServed = uiServed
    }

    func start() {
        // Observe bootstrap asset load errors; report only a count, never a URL or token.
        web.configuration.userContentController.addUserScript(WKUserScript(source: """
        window.__autarkE2EAssetErrors = 0;
        window.addEventListener('error', function (event) {
          const el = event.target;
          if (el?.tagName === 'SCRIPT' || (el?.tagName === 'LINK' && ['stylesheet', 'modulepreload'].includes(el.rel))) {
            window.__autarkE2EAssetErrors++;
          }
        }, true);
        """, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        report("{\"phase\":\"started\",\"pid\":\(ProcessInfo.processInfo.processIdentifier)}")
        timer = Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { [weak self] _ in
            MainActor.assumeIsolated { self?.tick() }
        }
    }

    private func tick() {
        guard !busy, let encoded = try? JSONEncoder().encode(chatRoute),
              let route = String(data: encoded, encoding: .utf8) else { return }
        busy = true
        let go = FileManager.default.contents(atPath: statusPath + ".go")
        let drive = go != nil
        let word = String(decoding: go ?? Data(), as: UTF8.self).filter { $0.isASCII && $0.isLetter }
        let send = FileManager.default.fileExists(atPath: statusPath + ".send")
        let devices = FileManager.default.fileExists(atPath: statusPath + ".devices")
        let open = FileManager.default.fileExists(atPath: statusPath + ".chat")
        web.evaluateJavaScript(Self.probe(route: route, word: word.isEmpty ? "Hallo" : word, drive: drive, send: send, devices: devices, open: open)) { [weak self] result, _ in
            MainActor.assumeIsolated {
                guard let self = self else { return }
                self.busy = false
                self.observe(result as? String, driving: drive)
            }
        }
    }

    private func observe(_ json: String?, driving: Bool) {
        guard let json, var state = (try? JSONSerialization.jsonObject(with: Data(json.utf8))) as? [String: Any] else {
            report("{\"phase\":\"no-page\"}")
            return
        }
        // A 503 on main.js or CSS leaves a successful HTML document with an empty root.
        // Retry that same origin from the server, before input only; never reload a running chat.
        if !driving, state["blankShell"] as? Bool == true, !web.isLoading, reloads < 2 {
            let now = Date()
            let since = blankSince ?? now
            blankSince = since
            if now.timeIntervalSince(since) >= 12 {
                reloads += 1
                blankSince = nil
                print("AUTARK-E2E reloading blank phone shell, attempt \(reloads)")
                web.reloadFromOrigin()
            }
        } else {
            blankSince = nil
        }
        state["bootstrapReloads"] = reloads
        // Was the app in front the whole time? (0 active, 1 inactive, 2 background). A system overlay such as the keyboard tip
        // must not make the scene inactive; the count says whether it ever did while this run was driving.
        let appState = UIApplication.shared.applicationState
        if appState != .active { inactiveTicks += 1 }
        state["appState"] = appState.rawValue
        state["inactiveTicks"] = inactiveTicks
        state["uiServed"] = uiServed()
        state["pid"] = Int(ProcessInfo.processInfo.processIdentifier)
        if let encoded = try? JSONSerialization.data(withJSONObject: state, options: .sortedKeys),
           let line = String(data: encoded, encoding: .utf8) {
            report(line)
        }
    }

    private func report(_ json: String) {
        try? json.write(toFile: statusPath, atomically: true, encoding: .utf8)
    }

    private static func probe(route: String, word: String, drive: Bool, send: Bool, devices: Bool, open: Bool) -> String {
        #if APP_STORE
        let store = "true"
        #else
        let store = "false"
        #endif
        return """
        (function (route, word, drive, allowSend, store, devices, open) {
          const devicesRoute = '#/settings/devices';
          if (store && devices && location.hash !== devicesRoute) {
            document.activeElement?.blur();
            location.hash = devicesRoute;
          }
          if (open && location.hash !== route && document.querySelector('#app')?.children.length) location.hash = route;
          const s = window.__autarkSimE2E ||= { sent: false };
          if (drive && s.word !== word) { s.word = word; s.sent = s.halloSeen = s.echoSeen = false; }
          const atChat = location.hash === route;
          function visible(el) {
            if (!el) return false;
            for (let node = el; node; node = node.parentElement) {
              const style = getComputedStyle(node);
              if (style.visibility !== 'visible' || Number(style.opacity) === 0) return false;
            }
            const r = el.getBoundingClientRect();
            const x = (r.left + r.right) / 2, y = (r.top + r.bottom) / 2;
            if (!r.width || !r.height || x <= 0 || y <= 0 || x >= innerWidth || y >= innerHeight) return false;
            return el.contains(document.elementFromPoint(x, y));
          }
          const phoneSettings = store && devices && location.hash === devicesRoute
            ? document.getElementById('settings-this-phone') : null;
          const addDevice = phoneSettings ? document.getElementById('settings-add-device') : null;
          const nativeHint = !!phoneSettings?.innerText.includes('Manage notification permission in iPhone Settings for Autark');
          const noBrowserHint = !!phoneSettings && !phoneSettings.innerText.includes('Add to Home Screen');
          // Either wording of addOwnHint (desktop ui/settings/connect-text.ts); connect-text.test.ts holds this pattern to it.
          const ownDeviceHint = /(device code|My ID) in the profile menu/.test(addDevice?.innerText || '');
          const deviceSettingsReady = nativeHint && noBrowserHint && ownDeviceHint;
          const box = atChat ? document.querySelector('textarea.composer-input') : null;
          const canType = visible(box) && !box.disabled && !box.readOnly;
          const connectCard = /Connect this phone/.test(document.body?.innerText || '');
          if (drive && canType && !connectCard && !s.sent && box.value === '') {
            Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(box, word);
            box.dispatchEvent(new Event('input', { bubbles: true }));
          }
          if (store && drive && canType && !s.photoStarted) {
            s.photoStarted = true;
            const bytes = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAbUlEQVR4nA3JQQEAMAgDMSQgoRIqAQlIqAQkndQt31QVXahwMcUWKa6oarpR42aabdJc/xAtJCxGrIg4/TBtZGzGrIk5/xh60OBhhh0y3PxYetHiZZZdstz+CB0UHCZsSLj8OPrQ4WOOPXLc8QAsMEQBIcmKGgAAAABJRU5ErkJggg=='), c => c.charCodeAt(0));
            const transfer = new DataTransfer();
            transfer.items.add(new File([bytes], 'e2e-synthetic.png', {type:'image/png'}));
            // Use an ordinary Event with synthetic clipboard data; WebKit may omit
            // clipboardData on an untrusted ClipboardEvent. The real onPaste handles the file.
            const paste = new Event('paste', {bubbles:true, cancelable:true});
            Object.defineProperty(paste, 'clipboardData', {value: transfer});
            box.dispatchEvent(paste);
          }
          const photoReady = !store || !!document.querySelector('.composer-area [aria-label="Remove e2e-synthetic.png"]');
          const button = atChat ? document.querySelector('button.send-button[aria-label="Send"]') : null;
          const sendReady = photoReady && canType && box.value === word && visible(button) && !button.disabled;
          if (allowSend && drive && sendReady && !connectCard && !s.sent) {
            s.sent = true;
            button.click();
          }
          const root = document.querySelector('#app');
          const blankShell = document.readyState === 'complete' && !!root && !root.children.length;
          const messages = atChat ? [...document.querySelectorAll('.message-body')] : [];
          const text = el => el.innerText.trim();
          const echoOf = new RegExp(String.raw`^Echo:\\s*(?:\\[[\\s\\S]*?\\]\\s+)?${word}(?=\\s|$)`);
          const isEcho = t => echoOf.test(t);
          const human = messages.find(el => el.closest('article.human') && text(el) === word);
          const echo = messages.find(el => el.closest('article.agent') && isEcho(text(el)));
          if (store && drive && s.sent && human && echo) {
            // A photo makes the thread taller than the viewport. Inspect both rendered bubbles
            // by scrolling as a user would; the phone should not need to show them at once.
            if (document.activeElement === box) box.blur();
            const target = s.halloSeen ? (echo.querySelector('p') || echo) : human;
            if (!visible(target)) target.scrollIntoView({block: 'center', behavior: 'instant'});
            if (!s.halloSeen && visible(human)) s.halloSeen = true;
            else if (s.halloSeen && visible(target)) s.echoSeen = true;
          }
          const texts = messages.filter(visible).map(text);
          return JSON.stringify({
            phase: 'page', blankShell, rendered: !!root && root.children.length > 0, poisoned: (document.documentElement.outerHTML || '').includes('POISONED-PC-UI'), textLength: (document.body?.innerText || '').length, assetErrors: window.__autarkE2EAssetErrors || 0,
            notReachable: (document.body?.innerText || '').toLowerCase().includes('not reachable'),
            waitingFor: (document.body?.innerText || '').includes('Waiting for'),
            nothingHere: (document.body?.innerText || '').includes('Nothing for you here'),
            atChat, deviceSettingsReady, nativeHint, noBrowserHint, ownDeviceHint, word, composer: canType, connectCard, sendReady, photoReady, sent: s.sent,
            store: window.__AUTARK_IOS_STORE_TEXT_ONLY__ === true,
            halloVisible: texts.includes(word), echoVisible: texts.some(isEcho),
            // Told apart when the echo is missing: never reached the page (no agent line in the DOM), or rendered but out of view.
            humanLines: messages.filter(el => el.closest('article.human')).length,
            agentLines: messages.filter(el => el.closest('article.agent')).length,
            pendingLines: atChat ? document.querySelectorAll('article.pending-line').length : 0,
            echoInDom: !!echo,
            viewportHeight: Math.round((window.visualViewport && window.visualViewport.height) || innerHeight),
            halloSeen: s.halloSeen === true, echoSeen: s.echoSeen === true
          });
        })(\(route), "\(word)", \(drive ? "true" : "false"), \(send ? "true" : "false"), \(store), \(devices ? "true" : "false"), \(open ? "true" : "false"))
        """
    }
}
#endif
