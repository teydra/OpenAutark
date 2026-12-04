// The iOS Store build does not offer Autark dictation or audio uploads. The native bridge refuses the
// corresponding calls before they leave the phone; the bundled UI's capability flag only hides controls.
import Foundation

public enum StoreVoicePolicy {
    private static let audioExtensions: Set<String> = [
        "aac", "aif", "aifc", "aiff", "alac", "amr", "au", "caf", "flac", "m4a", "m4b",
        "mp3", "oga", "ogg", "opus", "wav", "wave", "wma",
    ]

    public static let unavailable = "Audio and dictation are unavailable in this iPhone build."

    /// The page's calls that take or start voice: transcription and the call itself (start/join, its signalling and turns).
    /// The same line as the bundled UI (CallHeader.tsx callable, voice.ts): ending or declining a call stays possible.
    static let voiceMethods: Set<String> = ["voice.transcribe", "voice.retranscribe", "calls.start", "calls.signal", "calls.turn"]

    /// Match App-generated audio and user-selected audio declared by MIME or extension.
    public static func isAudio(name: String, mime: String) -> Bool {
        let type = mime.split(separator: ";", maxSplits: 1).first?.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        let ext = (name.trimmingCharacters(in: .whitespacesAndNewlines) as NSString).pathExtension.lowercased()
        return type?.hasPrefix("audio/") == true || type == "application/ogg" || audioExtensions.contains(ext)
    }

    public static func blocksFeedback(_ frame: JSONObject) -> Bool {
        guard let method = Json.str(frame, "method") else { return false }
        return method.hasPrefix("feedback.")
    }

    public static func blocksNativeEvent(_ type: String) -> Bool {
        type == "feedback" || type == "crash"
    }

    /// Rejects calls, not replies/events. Send a normal RPC refusal so the bundled UI never hangs on a blocked action.
    public static func refusal(for frame: JSONObject) -> JSONObject? {
        guard let id = frame["id"] as? NSNumber, let method = Json.str(frame, "method") else { return nil }
        let params = frame["params"] as? JSONObject ?? [:]
        let media = ["files.upload", "files.uploadChunk"].contains(method)
            && isAudio(name: Json.str(params, "name") ?? "", mime: Json.str(params, "mime") ?? "")
        guard voiceMethods.contains(method) || media || blocksFeedback(frame) else { return nil }
        return ["id": id, "error": ["code": "forbidden", "message": blocksFeedback(frame) ? "Feedback is unavailable in this iPhone build." : unavailable] as JSONObject]
    }
}
