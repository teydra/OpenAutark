// What it is: clears the web storage of one company while the others keep theirs (unsent messages, drafts, the copy of what was shown).
// WebKit's own data records only know the host, which all companies share (127.0.0.1, one port each), so an empty document on the
// company's origin deletes what that origin holds.
// Owns: that document, what it deletes, its end and whether all of it is gone. Never: loads anything from the network, or touches
// another origin.
import Foundation
import WebKit

@MainActor
final class OriginWipe: NSObject, WKNavigationDelegate {
    /// A database the old page still holds open goes as soon as that page is gone; it is not waited for longer than this.
    private static let script = """
    localStorage.clear();
    sessionStorage.clear();
    const gone = (request) => new Promise((resolve) => { request.onsuccess = () => resolve(true); request.onerror = () => resolve(false); });
    const all = Promise.all((await indexedDB.databases()).map((entry) => gone(indexedDB.deleteDatabase(entry.name)))).then((each) => !each.includes(false));
    const databases = await Promise.race([all, new Promise((resolve) => setTimeout(() => resolve(false), 10000))]);
    if (typeof caches !== 'undefined') for (const name of await caches.keys()) await caches.delete(name);
    return databases;
    """
    private static var running = Set<OriginWipe>()

    private let web: WKWebView
    private let done: (Bool) -> Void

    private init(_ store: WKWebsiteDataStore, _ done: @escaping (Bool) -> Void) {
        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = store
        web = WKWebView(frame: .zero, configuration: configuration)
        self.done = done
        super.init()
        web.navigationDelegate = self
    }

    /// Clears what http://127.0.0.1:`port` keeps in `store`; `done` hears whether all of it is gone.
    static func run(port: Int, in store: WKWebsiteDataStore, done: @escaping (Bool) -> Void) {
        let wipe = OriginWipe(store, done)
        running.insert(wipe)
        wipe.web.loadHTMLString("<!doctype html><title></title>", baseURL: URL(string: "http://127.0.0.1:\(port)/"))
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        web.callAsyncJavaScript(OriginWipe.script, arguments: [:], in: nil, in: .page) { [weak self] result in
            if case .success(let value) = result { self?.end(value as? Bool == true) } else { self?.end(false) }
        }
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) { end(false) }
    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) { end(false) }
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { end(false) }

    private func end(_ gone: Bool) {
        guard OriginWipe.running.remove(self) != nil else { return }
        web.navigationDelegate = nil
        done(gone)
    }
}
