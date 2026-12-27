// Owns: what only WebKit on an iPhone simulator can show – the app's WKWebView loading the app's own page through the local entrance
// (the gate cookie on 127.0.0.1 really reaches the entrance; the page is a secure context; the user agent says AutarkIOS/…), the
// MessagePort channel of ui/pwa/native-port.ts in both directions with the same JSON {t,…} (the page's own listener code is the
// desktop's, trimmed), the page's RPC as {t:'link', f} frames over that port to the company's link and back (identity-sync P8,
// ui/pwa/phone-link.ts), the replayed 'link.state', a sub-frame that cannot reach the app, and a screenshot of the loaded page. The
// device and its link are stand-ins (TestSupport: FakePcFrames over a PageLink); a real device is not involved.
import XCTest
import WebKit
import UIKit
@testable import Autark
@testable import AutarkCore

/// The page as the entrance serves the real one: with the app's policy (UiFiles.appCsp – script-src 'self', no inline script), so its
/// code comes as files like the real interface's; an iframe of the same origin runs its own file and tries to reach the app.
private let nativePortPage = """
<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>Autark</title><style>body{font:17px -apple-system;margin:0;padding:env(safe-area-inset-top) 16px;background:#202020;color:#eee}</style></head>
<body><h1>Autark phone UI</h1><p id="out">waiting for the app</p>
<iframe src="/evil.html" style="display:none"></iframe>
<script src="/page.js"></script></body></html>
"""

/// A sub-frame's attempt to talk to the app (the handler answers only the main frame).
private let evilPage = "<!doctype html><html><head><meta charset=\"utf-8\"><script src=\"/evil.js\"></script></head><body>frame</body></html>"
private let evilScript = "try { window.webkit.messageHandlers.autark.postMessage('{\"t\":\"evil\"}'); } catch (e) {}"

/// The listener of apps/desktop ui/pwa/native-port.ts, reduced: it adopts the port from a top-window 'autark-port' message, answers
/// {t:'colors'}, keeps what the app sends, and – once the link is up – sends one RPC frame as ui/pwa/phone-link.ts does.
private let nativePortScript = """
window.__got = [];
window.__sent = false;
window.addEventListener('message', function (event) {
  if (event.data !== 'autark-port' || !event.ports || !event.ports[0]) return;
  if (!(event.source === null || event.source === window.top)) return;
  var port = event.ports[0];
  window.__port = port;
  port.onmessage = function (m) {
    window.__got.push(m.data);
    document.getElementById('out').textContent = 'app says: ' + m.data;
    var msg = JSON.parse(m.data);
    if (msg.t === 'link.state' && msg.up && !window.__sent) { window.__sent = true; port.postMessage(JSON.stringify({ t: 'link', f: { id: 7, method: 'ping' } })); }
  };
  port.postMessage(JSON.stringify({ t: 'colors', top: 'rgb(32, 32, 32)', bottom: '#232323' }));
});
"""

@MainActor
final class PageBridgeTests: XCTestCase {
    private var window: UIWindow!

    override func setUp() async throws {
        window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
        window.rootViewController = UIViewController()
        window.makeKeyAndVisible()
    }

    private func attach(_ bridge: PageBridge) {
        bridge.webView.frame = window.bounds
        window.rootViewController?.view.addSubview(bridge.webView)
    }

    /// Long, because a busy build Mac has needed 18 s just to start the web page's process; it ends as soon as the condition holds.
    private func waitFor(_ what: String, seconds: Double = 60, _ condition: () -> Bool) async {
        let end = Date().addingTimeInterval(seconds)
        while Date() < end {
            if condition() { return }
            try? await Task.sleep(nanoseconds: 50_000_000)
        }
        XCTFail("timed out waiting for \(what)")
    }

    private func js(_ bridge: PageBridge, _ script: String) async -> Any? {
        try? await bridge.webView.evaluateJavaScript(script)
    }

    /// What the page got from the app, parsed.
    private func pageGot(_ bridge: PageBridge) async -> [JSONObject] {
        let all = await js(bridge, "JSON.stringify(window.__got)") as? String ?? "[]"
        return ((try? Json.parse(all)) as? [Any] ?? []).compactMap { ($0 as? String).flatMap { try? Json.object($0) } }
    }

    private func entrance(gate: String = "gate-secret") throws -> Entrance {
        try Entrance(port: 0, gate: gate, ui: UiFiles(source: MemoryUi([
            "index.html": Crypto.utf8(nativePortPage), "page.js": Crypto.utf8(nativePortScript),
            "evil.html": Crypto.utf8(evilPage), "evil.js": Crypto.utf8(evilScript),
        ])))
    }

    #if APP_STORE
    func testStoreBridgeBlocksVoiceAndFeedbackButKeepsTextAndPhoto() async throws {
        let door = try entrance()
        defer { door.close() }
        let rig = try makeLinkRig()
        rig.link.linked(rig.channel, pc: "Studio PC", otherPc: true)
        let bridge = PageBridge()
        attach(bridge)
        bridge.link = rig.link
        bridge.load(origin: door.origin, gate: "gate-secret")
        await waitFor("the page's call at the device") { rig.frames.calls("ping").count == 1 }
        let flag = await js(bridge, "window.__AUTARK_IOS_STORE_TEXT_ONLY__ === true")
        XCTAssertEqual(flag as? Bool, true)

        _ = await js(bridge, """
        for (const f of [
          {id: 20, method: 'voice.transcribe', params: {fileId: 'old-take'}},
          {id: 21, method: 'files.upload', params: {name: 'take.wav', dataBase64: 'AA=='}},
          {id: 22, method: 'tasks.addLine', params: {text: 'Written task', clientId: 'test-22'}},
          {id: 23, method: 'feedback.context', params: {text: 'synthetic report'}},
          {method: 'feedback.send', params: {text: 'synthetic report without an id'}},
          {id: 24, method: 'files.upload', params: {name: 'test.png', mime: 'image/png', dataBase64: 'AA=='}},
        ]) window.__port.postMessage(JSON.stringify({t: 'link', f}));
        """)
        await waitFor("written task at the device") { rig.frames.calls("tasks.addLine").count == 1 }
        XCTAssertEqual(rig.frames.calls("voice.transcribe").count, 0)
        await waitFor("only the test photo at the device") { rig.frames.calls("files.upload").count == 1 }
        XCTAssertEqual(rig.frames.calls("feedback.context").count, 0)
        XCTAssertEqual(rig.frames.calls("feedback.send").count, 0)

        var refused = Set<Int64>()
        for _ in 0..<100 {
            let got = await pageGot(bridge)
            refused = Set(got.compactMap { envelope in
                guard let frame = envelope["f"] as? JSONObject,
                      let error = frame["error"] as? JSONObject, Json.str(error, "code") == "forbidden"
                else { return nil }
                return PageLink.id(frame["id"])
            })
            if refused == [20, 21, 23] { break }
            try? await Task.sleep(nanoseconds: 50_000_000)
        }
        XCTAssertEqual(refused, [20, 21, 23], "the page receives all refusals")
    }

    func testStoreWKWebViewDeniesExternalHttpsBeforeConnect() async throws {
        let door = try entrance()
        defer { door.close() }
        let rig = try makeLinkRig()
        rig.link.linked(rig.channel, pc: "Studio PC", otherPc: true)
        let bridge = PageBridge()
        attach(bridge)
        bridge.link = rig.link
        bridge.load(origin: door.origin, gate: "gate-secret")
        await waitFor("the page's call at the device") { rig.frames.calls("ping").count == 1 }

        _ = await js(bridge, """
        window.__storeConnectBlocked = false;
        document.addEventListener('securitypolicyviolation', e => {
          if (e.effectiveDirective === 'connect-src' && e.blockedURI.includes('autark-feedback-test.invalid')) {
            window.__storeConnectBlocked = true;
          }
        });
        void fetch('https://autark-feedback-test.invalid/').catch(() => undefined);
        """)
        for _ in 0..<100 {
            if (await js(bridge, "window.__storeConnectBlocked")) as? Bool == true { return }
            try await Task.sleep(nanoseconds: 50_000_000)
        }
        XCTFail("WebKit did not report a connect-src refusal for an external HTTPS origin")
    }
    #endif

    func testTheOwnPageLoadsThroughTheEntranceTalksThroughThePortAndItsFramesReachTheLink() async throws {
        let door = try entrance()
        defer { door.close() }
        let rig = try makeLinkRig()
        rig.link.linked(rig.channel, pc: "Studio PC", otherPc: true)
        let bridge = PageBridge()
        attach(bridge)
        var got = [(String, [String: Any])]()
        bridge.onMessage = { type, message in got.append((type, message)) }
        bridge.link = rig.link
        bridge.load(origin: door.origin, gate: "gate-secret")

        // page → app: the page adopted the port and sent its colours
        await waitFor("the page's first message through the port") { got.contains { $0.0 == "colors" } }
        XCTAssertEqual(got.first { $0.0 == "colors" }.flatMap { Json.str($0.1, "top") }, "rgb(32, 32, 32)")

        // the link: the page heard it up, its frame went to the device and the answer came back as {t:'link', f}
        await waitFor("the page's call at the device") { rig.frames.calls("ping").count == 1 }
        XCTAssertEqual(rig.frames.calls.first?.id, 7, "the page's own id")
        var answered = false
        for _ in 0..<100 {
            answered = await pageGot(bridge).contains { Json.str($0, "t") == "link" && PageLink.id(($0["f"] as? JSONObject)?["id"]) == 7 }
            if answered { break }
            try? await Task.sleep(nanoseconds: 50_000_000)
        }
        XCTAssertTrue(answered, "the device's answer reached the page")
        let heard = await pageGot(bridge)
        XCTAssertTrue(heard.contains { Json.str($0, "t") == "link.state" && $0["up"] as? Bool == true && Json.str($0, "pc") == "Studio PC" })
        XCTAssertEqual(bridge.lastLinkStateText.flatMap { try? Json.object($0) }?["up"] as? Bool, true, "kept for every new page")
        XCTAssertFalse(got.contains { $0.0 == "link" }, "link frames never reach the model")

        // app → page
        bridge.send(["t": "status", "connected": true, "pc": "Studio PC"])
        var status = false
        for _ in 0..<100 {
            status = await pageGot(bridge).contains { Json.str($0, "t") == "status" && Json.str($0, "pc") == "Studio PC" }
            if status { break }
            try? await Task.sleep(nanoseconds: 50_000_000)
        }
        XCTAssertTrue(status, "app → page through the port")

        // the page is what WebKit says it is
        let secure = await js(bridge, "window.isSecureContext") as? Bool
        XCTAssertEqual(secure, true, "http://127.0.0.1 is a secure context")
        let agent = await js(bridge, "navigator.userAgent") as? String ?? ""
        XCTAssertTrue(agent.contains("AutarkIOS/") && agent.contains("(iOS "), agent)
        let hash = await js(bridge, "location.hash") as? String
        XCTAssertEqual(hash, "", "no token in the address any more")
        let pageOrigin = await js(bridge, "location.origin") as? String
        XCTAssertEqual(pageOrigin, door.origin)

        // an iframe of the page cannot talk to the app
        try? await Task.sleep(nanoseconds: 800_000_000)
        XCTAssertFalse(got.contains { $0.0 == "evil" })

        await snapshot(bridge, name: "page-through-the-entrance")
        bridge.unload()
    }

    func testWithoutTheGateCookieTheEntranceRefusesTheWebView() async throws {
        let door = try entrance(gate: "the-real-gate")
        defer { door.close() }
        let bridge = PageBridge()
        attach(bridge)
        var offline: String?
        bridge.onOffline = { offline = $0 }
        bridge.load(origin: door.origin, gate: "a-wrong-gate")
        await waitFor("the refusal") { offline != nil }
        XCTAssertNotNil(offline)
        bridge.unload()
    }

    func testCompaniesStatusAndTheLinkStateReachEveryNewPage() async throws {
        let door = try entrance()
        defer { door.close() }
        let bridge = PageBridge()
        attach(bridge)
        bridge.send(["t": "companies", "list": [Any]()]) // sent before the page exists: replayed to it
        bridge.send(["t": "status", "connected": true])
        bridge.link = PageLink(channels: { nil }) // no device reachable: the page hears its link down
        bridge.load(origin: door.origin, gate: "gate-secret")
        var types = [String]()
        for _ in 0..<200 {
            types = await pageGot(bridge).compactMap { Json.str($0, "t") }
            if types.contains("link.state") && types.contains("companies") && types.contains("status") { break }
            try? await Task.sleep(nanoseconds: 50_000_000)
        }
        XCTAssertTrue(types.contains("companies") && types.contains("status") && types.contains("link.state"), "\(types)")
        XCTAssertEqual(bridge.lastLinkStateText.flatMap { try? Json.object($0) }?["up"] as? Bool, false)
        bridge.unload()
    }

    func testUserAgentSuffixNamesTheApp() {
        let suffix = PageBridge.userAgentSuffix()
        XCTAssertTrue(suffix.hasPrefix("AutarkIOS/"), suffix)
        XCTAssertNil(suffix.range(of: "[;]\\s*\\)", options: .regularExpression), "no empty model group")
        XCTAssertEqual(suffix.filter { $0 == "(" }.count, 1)
        XCTAssertEqual(suffix.filter { $0 == ")" }.count, 1)
    }

    private func snapshot(_ bridge: PageBridge, name: String) async {
        let config = WKSnapshotConfiguration()
        guard let image = try? await bridge.webView.takeSnapshot(configuration: config), let png = image.pngData() else { return }
        let attachment = XCTAttachment(data: png, uniformTypeIdentifier: "public.png")
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
        if let folder = ProcessInfo.processInfo.environment["AUTARK_SNAPSHOT_DIR"], !folder.isEmpty {
            try? FileManager.default.createDirectory(atPath: folder, withIntermediateDirectories: true)
            try? png.write(to: URL(fileURLWithPath: folder).appendingPathComponent(name + ".png"))
        }
    }
}
