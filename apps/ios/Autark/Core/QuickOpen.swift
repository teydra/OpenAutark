// Owns: what an AI can open on this iPhone in one step (the PC's phone.shortcuts and phone.open) – the fixed list of apps with their
// public links, the settings pages Apple opens to apps, and which of them a request means.
// iOS gives an app no list of what is installed, so this is a list of known apps: opening one that is missing says so. An app is
// opened by its universal link wherever its owner publishes one (iOS then opens the app or nothing, never the browser), else by the
// scheme its owner documents. Settings pages come only from Apple's public calls; `App-Prefs:` and `prefs:` links are private and
// would cost the app its review (guideline 2.5.1).
// Never: opens anything itself (App/QuickOpener does), asks canOpenURL, or takes a link that calls somebody.
import Foundation

public enum QuickOpen {
    /// A settings page Apple lets an app open. Which of them this iOS version has, the app says (QuickOpener.pages).
    public enum Page: String, CaseIterable {
        case autark, notifications, defaultApps, passwords, verificationCodes
        case personalVoice, callAudio, assistiveTouch, assistiveTouchDevices, dwellControl
    }

    public enum Way: Equatable {
        /// Opens only in an installed app that owns this link.
        case universal(URL)
        /// The scheme the app's owner documents.
        case scheme(URL)
        /// A web address the AI named: in its app, else in the browser.
        case web(URL)
        case page(Page)
    }

    public struct Entry: Equatable {
        public let id: String
        public let kind: String
        public let title: String
        /// More words it is found by (German names among them).
        public let words: String
        public let package: String
        public let way: Way

        var json: JSONObject {
            var out: JSONObject = ["id": id, "kind": kind, "title": title, "package": package]
            if !words.isEmpty { out["words"] = words }
            return out
        }
    }

    public static let settingsPackage = "com.apple.Preferences"

    private static func link(_ title: String, _ package: String, _ url: String, _ words: String = "") -> Entry {
        Entry(id: "app:" + package, kind: "app", title: title, words: words, package: package, way: .universal(URL(string: url)!))
    }

    private static func scheme(_ title: String, _ package: String, _ url: String, _ words: String = "") -> Entry {
        Entry(id: "app:" + package, kind: "app", title: title, words: words, package: package, way: .scheme(URL(string: url)!))
    }

    private static func page(_ page: Page, _ title: String, _ words: String) -> Entry {
        Entry(id: "settings:" + page.rawValue, kind: "settings", title: title, words: words, package: settingsPackage, way: .page(page))
    }

    /// Each universal link stands in its owner's apple-app-site-association file for exactly this app (read 24.12.2026).
    public static let apps: [Entry] = [
        // The bare address opens the browser; this one is Apple's documented link to the map around the person (Unified Map URLs).
        scheme("Maps", "com.apple.Maps", "https://maps.apple.com/frame?map=explore&mode=follow", "Karten Apple navigation route"),
        scheme("Messages", "com.apple.MobileSMS", "sms:", "Nachrichten SMS iMessage"),
        scheme("Shortcuts", "com.apple.shortcuts", "shortcuts://", "Kurzbefehle automation"),
        link("Airbnb", "com.airbnb.app", "https://www.airbnb.com/", "travel Reise"),
        link("Amazon", "com.amazon.Amazon", "https://www.amazon.de/", "shopping einkaufen"),
        link("Booking.com", "com.booking.BookingApp", "https://www.booking.com/", "hotel travel Reise"),
        scheme("Chrome", "com.google.chrome.ios", "googlechrome://", "Google browser"),
        link("Claude", "com.anthropic.claude", "https://claude.ai/new", "AI KI chat"),
        link("Discord", "com.hammerandchisel.discord", "https://discord.com/app", "chat"),
        link("Dropbox", "com.getdropbox.Dropbox", "https://www.dropbox.com/home", "files Dateien"),
        link("Facebook", "com.facebook.Facebook", "https://www.facebook.com/"),
        link("GitHub", "com.github.stormbreaker.prod", "https://github.com/notifications", "code"),
        link("Google Calendar", "com.google.calendar", "https://calendar.google.com/", "Kalender Termine"),
        link("Google Drive", "com.google.Drive", "https://drive.google.com/drive/my-drive", "files Dateien Ablage"),
        link("Google Maps", "com.google.Maps", "https://www.google.com/maps", "Karten navigation route"),
        link("Google Meet", "com.google.meetings", "https://meet.google.com/", "meeting video Besprechung"),
        link("Instagram", "com.burbn.instagram", "https://www.instagram.com/"),
        link("Netflix", "com.netflix.Netflix", "https://www.netflix.com/browse", "films series Filme Serien"),
        link("Notion", "notion.id", "https://www.notion.so/", "notes Notizen"),
        link("PayPal", "com.yourcompany.PPClient", "https://www.paypal.com/myaccount/summary", "money Geld"),
        link("Reddit", "com.reddit.Reddit", "https://www.reddit.com/"),
        link("Signal", "org.whispersystems.signal", "https://signal.me/", "messenger chat"),
        scheme("Slack", "com.tinyspeck.chatlyio", "slack://open", "chat work Arbeit"),
        link("Snapchat", "com.toyopagroup.picaboo", "https://www.snapchat.com/"),
        link("SoundCloud", "com.soundcloud.TouchApp", "https://soundcloud.com/", "music Musik"),
        scheme("Spotify", "com.spotify.client", "spotify:", "music Musik"),
        link("Telegram", "ph.telegra.Telegraph", "https://t.me/", "messenger chat"),
        link("Threads", "com.burbn.barcelona", "https://www.threads.net/"),
        link("TikTok", "com.zhiliaoapp.musically", "https://www.tiktok.com/", "videos"),
        link("Twitch", "tv.twitch", "https://www.twitch.tv/", "stream"),
        link("Waze", "com.waze.iphone", "https://waze.com/ul", "Karten navigation route"),
        link("WhatsApp", "net.whatsapp.WhatsApp", "https://wa.me/", "messenger chat"),
        link("X", "com.atebits.Tweetie2", "https://x.com/home", "Twitter"),
        link("YouTube", "com.google.ios.youtube", "https://www.youtube.com/", "videos"),
    ]

    public static let settings: [Entry] = [
        page(.autark, "Autark's settings", "Autark Einstellungen permissions Berechtigungen microphone Mikrofon camera Kamera local network"),
        page(.notifications, "Autark's notifications", "Autark Mitteilungen Benachrichtigungen"),
        page(.defaultApps, "Default apps", "Standard-Apps browser mail"),
        page(.passwords, "AutoFill & passwords", "Passwörter automatisch ausfüllen"),
        page(.verificationCodes, "Verification codes", "Bestätigungscodes Codes 2FA"),
        page(.personalVoice, "Personal Voice", "Eigene Stimme accessibility Bedienungshilfen"),
        page(.callAudio, "Audio in calls", "Audio in Anrufen accessibility Bedienungshilfen"),
        page(.assistiveTouch, "AssistiveTouch", "accessibility Bedienungshilfen touch Tippen"),
        page(.assistiveTouchDevices, "AssistiveTouch devices", "accessibility Bedienungshilfen Geräte mouse Maus"),
        page(.dwellControl, "Dwell Control", "accessibility Bedienungshilfen Verweilsteuerung"),
    ]

    public static func entries(_ pages: Set<Page>) -> [Entry] {
        apps + settings.filter { entry in
            if case .page(let page) = entry.way { return pages.contains(page) }
            return false
        }
    }

    /// The answer to the step `shortcuts`.
    public static func list(_ pages: Set<Page>) -> JSONObject {
        ["platform": "ios", "entries": entries(pages).map { $0.json }]
    }

    public struct Target: Equatable {
        public let title: String
        public let way: Way
    }

    public enum Found: Equatable {
        case open(Target)
        case no(code: String, message: String)
    }

    /// What the step `open` means: {shortcut: {id}}, {url}, {package} or {app}.
    public static func find(_ args: JSONObject, pages: Set<Page>) -> Found {
        let all = entries(pages)
        if let shortcut = args["shortcut"] as? JSONObject {
            let id = Json.str(shortcut, "id") ?? ""
            if let entry = all.first(where: { $0.id == id }) { return .open(Target(title: entry.title, way: entry.way)) }
            return .no(code: "not_found", message: "This iPhone has no entry \"\(id.prefix(80))\". phone.shortcuts lists what opens here.")
        }
        if let text = Json.str(args, "url")?.trimmingCharacters(in: .whitespacesAndNewlines), !text.isEmpty {
            guard let url = URL(string: text), let scheme = url.scheme?.lowercased(), scheme == "https" || scheme == "http",
                  let host = url.host, !host.isEmpty else {
                return .no(code: "bad_request", message: "On an iPhone Autark opens web addresses (https://…) and the entries of phone.shortcuts, no other links.")
            }
            return .open(Target(title: host, way: .web(url)))
        }
        for key in ["package", "app"] {
            guard let name = Json.str(args, key)?.trimmingCharacters(in: .whitespacesAndNewlines), !name.isEmpty else { continue }
            if let entry = all.first(where: { $0.kind == "app" && (same($0.package, name) || same($0.title, name)) }) {
                return .open(Target(title: entry.title, way: entry.way))
            }
            return .no(code: "not_found", message: "\"\(name.prefix(80))\" is not among the apps Autark can open on an iPhone. phone.shortcuts lists them.")
        }
        return .no(code: "bad_request", message: "phone.open needs a shortcut, an app or a url.")
    }

    private static func same(_ a: String, _ b: String) -> Bool { a.lowercased() == b.lowercased() }
}
