// Hosted iOS test: the production Entrance, PageBridge, WKWebView and PageLink.
// The two encrypted peers and the document are fixtures; no network or release hooks.
#if APP_STORE && targetEnvironment(simulator)
import UIKit
import WebKit
import XCTest
@testable import Autark
@testable import AutarkCore

@MainActor
final class WKWebViewChannelHandoffTests: XCTestCase {
    func testFreshListsAfterChannelHandoffWithoutAStaleReply() async throws {
        let gate = "test-only-handoff"
        let door = try Entrance(port: 0, gate: gate, ui: UiFiles(source: MemoryUi([
            "index.html": Crypto.utf8(Self.document), "page.js": Crypto.utf8(Self.script),
        ])))
        defer { door.close() }
        let active = Locked<PeerChannel?>(nil)
        let link = PageLink(channels: { active.value })
        let a = try peer(on: link)
        defer { a.channel.close() }
        let b = try peer(on: link)
        defer { b.channel.close() }

        let seenA = Locked([String]())
        let seenB = Locked([String]())
        a.pc.onMessage = { f in if let reply = Self.reply(f) { seenA.with { $0.append(reply) } } }
        b.pc.onMessage = { f in if let reply = Self.reply(f) { seenB.with { $0.append(reply) } } }

        let bridge = PageBridge()
        let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
        let host = UIViewController()
        window.rootViewController = host
        bridge.webView.frame = window.bounds
        host.view.addSubview(bridge.webView)
        window.makeKeyAndVisible()
        defer { bridge.unload(); window.isHidden = true }

        active.value = a.channel
        link.linked(a.channel, pc: "Synthetic PC", otherPc: true)
        bridge.link = link
        bridge.load(origin: door.origin, gate: gate)
        try await requireJS(bridge, "the Store page's live MessagePort",
            "window.linkUp === true && window.__AUTARK_IOS_STORE_TEXT_ONLY__ === true")

        a.pc.send(["id": 41, "method": "sync.lists", "params": ["stage": "initial"]])
        try await require("the initial lists reply on A") { seenA.value == ["41:initial"] }
        a.pc.send(["id": 42, "method": "sync.lists", "params": ["stage": "late-a"]])
        try await requireJS(bridge, "held callback A in WebKit", "window.held?.['late-a'] !== undefined")

        // Bring up B for the same PC. Its next on-wire ID is the same; the JS IDs must be different.
        active.value = b.channel
        link.linked(b.channel, pc: "Synthetic PC", otherPc: false)
        b.pc.send(["id": 42, "method": "sync.lists", "params": ["stage": "fresh-b"]])
        try await requireJS(bridge, "held callback B in WebKit", "window.held?.['fresh-b'] !== undefined")
        a.channel.close()
        XCTAssertTrue(a.channel.isClosed)
        XCTAssertFalse(b.channel.isClosed)

        _ = try await bridge.webView.evaluateJavaScript("window.release('late-a'); window.release('fresh-b'); window.release('fresh-b'); true")
        try await require("fresh lists reply on B") { seenB.value.contains("42:fresh-b") }
        b.pc.send(["id": 43, "method": "sync.have"])
        try await require("sync.have on B") { seenB.value.contains("43:have") }
        b.pc.send(["id": 44, "method": "sync.units", "params": ["title": "Synthetic chat after reconnect"]])
        try await require("sync.units on B") { seenB.value.contains("44:units") }
        try await requireJS(bridge, "fresh data visible in the real WebView", """
        (() => {
          const item = document.getElementById('synced');
          const rect = item.getBoundingClientRect();
          return item.innerText === 'Synthetic chat after reconnect'
            && rect.width > 0 && rect.height > 0 && rect.bottom > 0 && rect.top < innerHeight
            && getComputedStyle(item).visibility === 'visible';
        })()
        """)
        // The last result drains the output queue: neither late A nor a duplicate B can be missed.
        XCTAssertEqual(seenA.value, ["41:initial"])
        XCTAssertEqual(seenB.value, ["42:fresh-b", "43:have", "44:units"])
    }

    private func peer(on link: PageLink) throws -> (pc: FakePcPeer, channel: PeerChannel) {
        let (phonePipe, pcPipe) = MemoryPipe.pair()
        let pc = FakePcPeer(pipe: pcPipe, seed: Bytes(repeating: 0x22, count: 32), trustedPhone: nil)
        let listener = LinkListener()
        let channel = try PeerChannel.connect(tunnel: phonePipe, seed: Bytes(repeating: 0x11, count: 32),
            deviceId: "dev_x", pcPublicKey: pc.publicKey, listener: listener)
        guard try pc.authenticated.get(timeout: 5) else { throw Check.failed("synthetic peer authentication") }
        listener.link = link
        listener.channel = channel
        return (pc, channel)
    }

    private nonisolated static func reply(_ f: JSONObject) -> String? {
        guard let id = PageLink.id(f["id"]), f["method"] == nil else { return nil }
        if f["error"] != nil { return "\(id):error" }
        guard let result = f["result"] as? JSONObject, let stage = result["stage"] as? String else { return nil }
        return "\(id):\(stage)"
    }

    private enum Check: Error { case failed(String) }

    private func require(_ name: String, _ condition: @MainActor () async -> Bool) async throws {
        let clock = ContinuousClock()
        let deadline = clock.now.advanced(by: .seconds(10))
        while clock.now < deadline {
            if await condition() { return }
            try await Task.sleep(nanoseconds: 50_000_000)
        }
        throw Check.failed(name)
    }

    private func requireJS(_ bridge: PageBridge, _ name: String, _ script: String) async throws {
        try await require(name) {
            ((try? await bridge.webView.evaluateJavaScript(script)) as? Bool) == true
        }
    }

    private static let document = """
    <!doctype html><html lang="en"><head><meta charset="utf-8"><title>Sync fixture</title>
    <meta name="viewport" content="width=device-width, initial-scale=1"></head>
    <body><p id="synced">Waiting for a fresh sync</p><script src="/page.js"></script></body></html>
    """

    private static let script = """
    window.held = Object.create(null);
    window.addEventListener('message', event => {
      if (event.data !== 'autark-port' || !event.ports?.[0] || !(event.source === null || event.source === window.top)) return;
      const port = event.ports[0];
      const send = (id, result) => port.postMessage(JSON.stringify({t: 'link', f: {id, result}}));
      window.release = stage => send(window.held[stage], {stage, users: [], devices: []});
      port.onmessage = event => {
        const envelope = JSON.parse(event.data);
        if (envelope.t === 'link.state') { window.linkUp = envelope.up; return; }
        if (envelope.t !== 'link') return;
        const f = envelope.f;
        if (f.method === 'sync.lists') {
          const stage = f.params.stage;
          if (stage === 'initial') send(f.id, {stage, users: [], devices: []});
          else window.held[stage] = f.id;
        }
        if (f.method === 'sync.have') send(f.id, {stage: 'have', seen: {}});
        if (f.method === 'sync.units') {
          document.getElementById('synced').textContent = f.params.title;
          send(f.id, {stage: 'units'});
        }
      };
      port.postMessage(JSON.stringify({t: 'colors', top: 'rgb(32, 32, 32)', bottom: '#232323'}));
    });
    """
}
#endif
