// Owns: what was said to the one action "Talk to Autark" (App/Quick/TalkIntent.swift), from the first sound until the PC took it:
// a private folder of the app (not the App Group: no extension and no other intent can put anything there), one folder per
// request with its sound – or its words, when iOS refused the microphone and Siri asked for them – and a small note (client id,
// time, whether the iPhone was locked), and the only way a recording leaves the App Store build. Every other draft there still waits for a tap on Send (ShareInbox.sendConfirmed) and carries no audio.
// The rule of sending: spoken while the iPhone was unlocked, it goes as soon as a device answers. Spoken while it was locked, it
// stays until Autark is opened – anyone near a locked phone can speak to it –, unless the person switched "Also send while
// locked" on. The client id is made before the first sound and stays: the PC answers a repeat with the first to-do.
// Pure Foundation (Linux tests).
// Never: starts a recording or keeps one without consent to the current AI data text, drops a recording that was not sent
// (only the person's Delete and "nothing was said" do), or takes a file from anywhere else.
import Foundation

public final class VoiceInbox {
    /// What a request spoken to a locked iPhone does before the person chose: false = it waits until Autark is opened.
    public static let sendsWhileLockedDefault = false

    /// One request. `seconds` nil: Siri wrote it down, or the recording never came to its end (iOS closed the app while it recorded);
    /// what is there still goes.
    public struct Take: Codable, Equatable, Identifiable {
        public let id: String
        public let clientId: String
        public let at: Int64
        public let locked: Bool
        /// The company in front when it was spoken (its id on this iPhone): it goes there and nowhere else.
        public let company: String?
        public var seconds: Int?
    }

    /// The bytes on their way to the PC. Only this file makes one, so QuickSend.postSpoken takes nothing else.
    struct Recording {
        let clientId: String
        let file: OutFile
        fileprivate init(clientId: String, file: OutFile) { self.clientId = clientId; self.file = file }
    }

    /// The words Siri heard, on their way to the PC. Only this file makes them, like `Recording`.
    struct Words {
        let clientId: String
        let text: String
        fileprivate init(clientId: String, text: String) { self.clientId = clientId; self.text = text }
    }

    /// When sending is tried: a device answered (also in the background), or the person has Autark open.
    public enum Moment { case linked, opened }

    public let folder: URL
    private let fm = FileManager.default
    private static let sending = NSLock()
    /// The recordings being spoken right now: they are nobody's to send yet.
    private static let running = Locked(Set<String>())

    public init(folder: URL) { self.folder = folder }

    // MARK: recording

    /// A new recording and where its sound goes; throws without consent, before anything is written.
    /// `readableLocked`: the sound must be readable again while the iPhone is locked (the person lets it go out then); else iOS
    /// closes it with the lock as soon as it is finished.
    public func begin(consent: AiConsent, company: String? = nil, locked: Bool, readableLocked: Bool, now: Int64 = Clock.nowMs()) throws -> (take: Take, sound: URL) {
        guard consent.agreed else { throw VoiceInbox.noConsent }
        let take = Take(id: "v\(now)-" + Crypto.b64url(Crypto.random(6)), clientId: QuickSend.clientId(), at: now, locked: locked, company: company, seconds: nil)
        let dir = home(take)
        #if os(iOS)
        let protection: [FileAttributeKey: Any]? = [.protectionKey: readableLocked ? FileProtectionType.completeUntilFirstUserAuthentication : .completeUnlessOpen]
        #else
        let protection: [FileAttributeKey: Any]? = nil
        #endif
        try fm.createDirectory(at: dir, withIntermediateDirectories: true, attributes: protection)
        #if os(iOS)
        var root = folder
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        try? root.setResourceValues(values)
        #endif
        VoiceInbox.running.with { _ = $0.insert(take.id) }
        do { try note(take) } catch {
            drop(take)
            throw error
        }
        return (take, sound(take))
    }

    public static let noConsent = AutarkError("Open Autark and agree to AI data use first. Nothing was recorded.")

    /// The recording ended after `seconds`: from now on it may go.
    public func finish(_ take: Take, seconds: Int) {
        var done = take
        done.seconds = max(1, seconds)
        try? note(done) // a note that cannot be written leaves the first one: it goes as a recording that broke off
        VoiceInbox.running.with { _ = $0.remove(take.id) }
    }

    /// Siri asked instead of a recording, and `words` is the answer: from now on it may go. It lies there as closed as the sound would:
    /// the folder's protection counts for it. Throws when it could not be kept; then there is nothing to send.
    public func finish(_ take: Take, words: String) throws {
        var options: Data.WritingOptions = .atomic
        #if os(iOS)
        let kept = (try? fm.attributesOfItem(atPath: home(take).path))?[.protectionKey] as? FileProtectionType
        options.insert(kept == .completeUntilFirstUserAuthentication ? .completeFileProtectionUntilFirstUserAuthentication : .completeFileProtectionUnlessOpen)
        #endif
        try Data(words.utf8).write(to: said(take), options: options)
        try? fm.removeItem(at: sound(take)) // the head of a recording that was refused
        VoiceInbox.running.with { _ = $0.remove(take.id) }
    }

    /// Nothing was said, or the person deleted it.
    public func drop(_ take: Take) {
        try? fm.removeItem(at: home(take))
        VoiceInbox.running.with { _ = $0.remove(take.id) }
    }

    /// Still here: not sent and not deleted. True also while iOS keeps its content closed.
    public func has(_ take: Take) -> Bool { fm.fileExists(atPath: home(take).path) }

    /// The company was forgotten on this iPhone: what was meant for it goes too.
    public func forget(company: String) { for take in waiting() where take.company == company { drop(take) } }

    // MARK: waiting and sending

    /// Every request that is not being spoken, oldest first.
    public func waiting() -> [Take] {
        let busy = VoiceInbox.running.value
        guard let names = try? fm.contentsOfDirectory(atPath: folder.path) else { return [] }
        return names.compactMap { name -> Take? in
            guard !busy.contains(name), let data = try? Data(contentsOf: folder.appendingPathComponent(name).appendingPathComponent("take.json")),
                  let take = try? JSONDecoder().decode(Take.self, from: data), take.id == name else { return nil }
            return take
        }.sorted { ($0.at, $0.id) < ($1.at, $1.id) }
    }

    /// The rule: may this one go now?
    public static func mayGo(_ take: Take, _ moment: Moment, alsoWhileLocked: Bool) -> Bool {
        !take.locked || alsoWhileLocked || moment == .opened
    }

    /// Sends what may go, oldest first, each under its own client id; removes a request only after the PC took it. One that
    /// fails stays and the others still get their try. Blocks until it ends; one run at a time. Returns the ids that went.
    @discardableResult
    public func send(_ caller: RpcCaller, _ moment: Moment, consent: AiConsent, company: String? = nil, alsoWhileLocked: Bool) -> Set<String> {
        VoiceInbox.sending.lock()
        defer { VoiceInbox.sending.unlock() }
        var went = Set<String>()
        for take in waiting() where take.company == company && VoiceInbox.mayGo(take, moment, alsoWhileLocked: alsoWhileLocked) {
            guard consent.agreed else { break }
            if fm.fileExists(atPath: said(take).path) {
                guard let data = try? Data(contentsOf: said(take)) else { continue } // locked away by iOS for now
                do {
                    try QuickSend.postWords(caller, Words(clientId: take.clientId, text: String(decoding: data, as: UTF8.self)))
                    went.insert(take.id)
                    drop(take)
                } catch {}
                continue
            }
            guard let data = try? Data(contentsOf: sound(take)) else { continue } // locked away by iOS for now, or no sound was ever written
            let bytes = WavFile.whole(Bytes(data))
            let length = WavFile.seconds(bytes) ?? 0
            if length == 0 && bytes.count <= WavFile.headMost { drop(take); continue } // only the file's head: it broke off before the first sound
            let file = OutFile(name: QuickSend.dictationName(seconds: take.seconds ?? Int(length.rounded())), mime: "audio/wav", data: bytes)
            do {
                try QuickSend.postSpoken(caller, Recording(clientId: take.clientId, file: file))
                went.insert(take.id)
                drop(take)
            } catch { continue }
        }
        return went
    }

    /// Removes notes without a sound and without words: they broke off before the microphone started or Siri had an answer. For the
    /// start of the app.
    public func tidy() {
        for take in waiting() where !fm.fileExists(atPath: sound(take).path) && !fm.fileExists(atPath: said(take).path) { drop(take) }
    }

    // MARK: files

    private func home(_ take: Take) -> URL { folder.appendingPathComponent(ShareInbox.safe(take.id), isDirectory: true) }
    private func sound(_ take: Take) -> URL { home(take).appendingPathComponent("sound.wav") }
    private func said(_ take: Take) -> URL { home(take).appendingPathComponent("said.txt") }
    private func note(_ take: Take) throws { try JSONEncoder().encode(take).write(to: home(take).appendingPathComponent("take.json"), options: .atomic) }
}

/// The recorder's WAV (16 kHz, mono, 16 bit): how long it is, and its sizes put right when iOS ended the app before the recorder
/// wrote them.
public enum WavFile {
    /// The most a file's head takes before the sound (Apple's recorder fills it up to 4096 bytes).
    static let headMost = 4096

    private static func u32(_ b: Bytes, _ at: Int) -> Int { Int(b[at]) | Int(b[at + 1]) << 8 | Int(b[at + 2]) << 16 | Int(b[at + 3]) << 24 }

    /// Where the sound begins, how long the file says it is, and the bytes per second; nil: not such a file.
    private static func parts(_ b: Bytes) -> (start: Int, size: Int, rate: Int)? {
        guard b.count >= 12, Array(b[0..<4]) == Bytes("RIFF".utf8), Array(b[8..<12]) == Bytes("WAVE".utf8) else { return nil }
        var at = 12
        var rate = 0
        while at + 8 <= b.count {
            let name = Array(b[at..<at + 4])
            let size = u32(b, at + 4)
            if name == Bytes("fmt ".utf8), at + 20 <= b.count { rate = u32(b, at + 16) }
            if name == Bytes("data".utf8) { return rate > 0 ? (at + 8, size, rate) : nil }
            at += 8 + size + size % 2
        }
        return nil
    }

    /// The same file with the sizes of what is really there; unchanged when they are right or it is no such file.
    public static func whole(_ b: Bytes) -> Bytes {
        guard let (start, size, _) = parts(b) else { return b }
        let there = b.count - start
        if size == there || (size > 0 && size < there) { return b } // right, or followed by another part of the file
        var out = b
        for (at, value) in [(4, b.count - 8), (start - 4, there)] {
            for i in 0..<4 { out[at + i] = UInt8(truncatingIfNeeded: value >> (8 * i)) }
        }
        return out
    }

    public static func seconds(_ b: Bytes) -> Double? {
        guard let (start, size, rate) = parts(b) else { return nil }
        return Double(min(size, b.count - start)) / Double(rate)
    }
}
