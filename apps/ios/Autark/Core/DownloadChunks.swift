// Owns: "Save to phone" from the page (B-084 decision 11; apps/desktop ui/pwa/phone-download.ts): a WKWebView saves no blob: download, so
// the page hands a file of the company (read over the link, identity-sync P8) to the app in `download {name, mime, data, seq, last}`
// messages of 512 KB (base64), one file at a time; this puts them together – in order (seq 0, 1, …; a gap or a new file at seq 0 starts
// over), at most 25 MB (the page's PHONE_DOWNLOAD_MAX), the name without folders – and hands the whole file over at `last` (the app
// offers it with the system's share sheet: Save to Files, AirDrop, another app – PageBridge). Android's PhoneDownloads writes Downloads.
// Never: keeps more than one file, writes anything itself, or takes a chunk out of order.
import Foundation

public final class DownloadChunks {
    /// The most one save takes (the page sends nothing bigger: PHONE_DOWNLOAD_MAX).
    public static let maxBytes = 25 * 1024 * 1024

    public struct File: Equatable {
        public let name: String
        public let mime: String
        public let data: Bytes
    }

    private var name = ""
    private var mime = ""
    private var data = Bytes()
    private var next = 0

    public init() {}

    /// One `download` message; the whole file once its last chunk came, else nil (a chunk out of order or over the limit drops the file).
    public func chunk(_ message: JSONObject) -> File? {
        let seq = Json.num(message, "seq", -1)
        if seq == 0 { name = DownloadChunks.safeName(Json.str(message, "name") ?? ""); mime = Json.str(message, "mime") ?? "application/octet-stream"; data = []; next = 0 }
        guard seq == next, seq >= 0, let text = Json.str(message, "data"), let bytes = Crypto.fromB64Std(text), data.count + bytes.count <= DownloadChunks.maxBytes else {
            cancel()
            return nil
        }
        data.append(contentsOf: bytes)
        next += 1
        guard message["last"] as? Bool == true else { return nil }
        let file = File(name: name, mime: mime, data: data)
        cancel()
        return file
    }

    /// The page went: a half-received file goes.
    public func cancel() { name = ""; mime = ""; data = []; next = 0 }

    /// A file name without folders or control characters, at most 120 characters ("download" when nothing is left), as the page's safeName.
    public static func safeName(_ name: String) -> String {
        let base = name.split(whereSeparator: { $0 == "/" || $0 == "\\" }).last.map(String.init) ?? ""
        let banned = Set("<>:\"|?*")
        let clean = String(base.unicodeScalars.filter { $0.value >= 0x20 && !banned.contains(Character($0)) }.map(Character.init)).trimmingCharacters(in: .whitespaces)
        return clean.isEmpty ? "download" : String(clean.suffix(120))
    }
}
