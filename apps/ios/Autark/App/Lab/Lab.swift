// Throwaway, never merged, only in Debug builds. The real app on a rented iPhone, with a made-up company and a stand-in for the PC inside
// the app itself: no network, no account, nobody's data. It writes down what "Talk to Autark" really did, and it can force two things
// (`-labset`, kept because iOS starts the app without arguments):
//   solo      the audio session is asked for without .mixWithOthers while the app is in the background: iOS refuses that every time
//   passcode  the lock state counts as "locked with a passcode" (the rented iPhone has no passcode, so iOS never says it)
//   also      "Also send while locked" is on
//   nopc      no device of the company answers
#if DEBUG
import AVFoundation
import SwiftUI
import UIKit
import UserNotifications
import AutarkCore

@_silgen_name("notify_register_check") private func labNotifyRegister(_ name: UnsafePointer<CChar>, _ token: UnsafeMutablePointer<Int32>) -> UInt32
@_silgen_name("notify_get_state") private func labNotifyState(_ token: Int32, _ state: UnsafeMutablePointer<UInt64>) -> UInt32

enum Lab {
    private static let lock = NSLock()
    private static let setKey = "lab.set"
    static let file: URL = {
        let base = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first ?? URL(fileURLWithPath: NSTemporaryDirectory())
        try? FileManager.default.createDirectory(at: base, withIntermediateDirectories: true)
        return base.appendingPathComponent("lab.txt")
    }()
    private static let token: Int32 = {
        var t: Int32 = -1
        _ = labNotifyRegister("com.apple.springboard.lockstate", &t)
        return t
    }()

    static var isLocked: Bool {
        var state: UInt64 = 0
        _ = labNotifyState(token, &state)
        return state != 0
    }
    static func has(_ name: String) -> Bool { (UserDefaults.standard.stringArray(forKey: setKey) ?? []).contains(name) }

    static func log(_ text: String) {
        let f = DateFormatter(); f.dateFormat = "HH:mm:ss.SSS"; f.timeZone = TimeZone(identifier: "UTC"); f.locale = Locale(identifier: "en_US_POSIX")
        let place = Thread.isMainThread ? MainActor.assumeIsolated { placeNow } : "-"
        let line = "\(f.string(from: Date()))Z lock=\(isLocked ? 1 : 0) \(place) | \(text.replacingOccurrences(of: "\n", with: " "))\n"
        NSLog("LAB-APP %@", line)
        lock.lock(); defer { lock.unlock() }
        if let out = try? FileHandle(forWritingTo: file) { out.seekToEndOfFile(); out.write(Data(line.utf8)); try? out.close() }
        else { try? Data(line.utf8).write(to: file, options: .noFileProtection) }
    }
    /// In the place of NSLog.
    static func log(_ format: String, _ values: CVarArg...) { log(String(format: format, arguments: values)) }

    @MainActor private static var placeNow: String {
        switch UIApplication.shared.applicationState {
        case .active: return "front"
        case .inactive: return "inactive"
        default: return "background"
        }
    }

    static func text() -> String { lock.lock(); defer { lock.unlock() }; return (try? String(contentsOf: file, encoding: .utf8)) ?? "" }

    private static var launched = false
    /// Before anything of the app reads its settings.
    static func launch() {
        guard !launched else { return }
        launched = true
        let given = CommandLine.arguments, defaults = UserDefaults.standard
        if given.contains("-labreset") {
            try? FileManager.default.removeItem(at: file)
            defaults.removeObject(forKey: setKey)
            if let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first {
                try? FileManager.default.removeItem(at: base.appendingPathComponent("HeyAutark"))
            }
        }
        if let i = given.firstIndex(of: "-labset"), i + 1 < given.count {
            defaults.set(given[i + 1].split(separator: ",").map(String.init).filter { $0 != "none" }, forKey: setKey)
        }
        defaults.set(has("also"), forKey: "autark.talk.sendsLocked")
        let set = defaults.stringArray(forKey: setKey) ?? []
        log("LAUNCH set=\(set.isEmpty ? "none" : set.joined(separator: ","))")
    }

    // MARK: what the app does

    /// One way of the action, from its start to its end or error.
    @MainActor
    static func step<T>(_ name: String, _ work: @MainActor () async throws -> T) async throws -> T {
        let start = ProcessInfo.processInfo.systemUptime
        func ms() -> Int { Int((ProcessInfo.processInfo.systemUptime - start) * 1000) }
        log("\(name) begins")
        do {
            let out = try await work()
            if let words = out as? String { log("\(name) ends +\(ms()) ms: \"\(words)\"") } else { log("\(name) ends +\(ms()) ms") }
            return out
        } catch {
            log("\(name) ERROR +\(ms()) ms \(type(of: error)) \(error)")
            throw error
        }
    }

    @MainActor
    static func options(_ all: AVAudioSession.CategoryOptions) -> AVAudioSession.CategoryOptions {
        guard has("solo"), UIApplication.shared.applicationState == .background else { return all }
        return all.subtracting(.mixWithOthers)
    }

    /// iOS is asked for the microphone once.
    @MainActor
    static func mic(_ work: () throws -> AVAudioRecorder?) throws -> AVAudioRecorder? {
        let away = UIApplication.shared.applicationState == .background
        // For the simulator, which allows everything: the refusal is made up here, iOS is not asked.
        if away, has("refuse") { log("MIC REFUSED made up 561015905"); throw NSError(domain: NSOSStatusErrorDomain, code: 561015905) }
        let forced = has("solo") && away
        do {
            let out = try work()
            log(out == nil ? "MIC REFUSED without an error" : "MIC on\(forced ? " (although forced to fail)" : "")")
            return out
        } catch {
            log("MIC REFUSED \(forced ? "forced" : "REAL") \((error as NSError).code)")
            throw error
        }
    }

    @MainActor private static var loudest: Float = -160
    /// Nobody speaks in the rented iPhone's room: 2.6 s of voice, then silence. Whether real sound came is written down beside it.
    @MainActor
    static func level(_ real: Float, at time: Double) -> Float {
        if time < 0.2 { loudest = -160 }
        loudest = max(loudest, real)
        return time < 0.4 ? -60 : time < 3 ? -20 : -60
    }
    @MainActor static func heard(_ seconds: Double) { log("HEARD \(String(format: "%.1f", seconds)) s, really loudest \(Int(loudest)) dB") }
}

/// The company that does not exist and its PC, which lives in this app.
@MainActor
enum LabWorld {
    private static var relay: FakeRelay?

    static func model() -> AppModel {
        Lab.launch()
        // the same seeds on every start: what waits in the app's box belongs to this company after iOS closed the app
        let company = FakeCompany(seed: Bytes(repeating: 0x41, count: 32), name: "Lab Company"), own = Bytes(repeating: 0x31, count: 32)
        let pc = FakeRelay.Pc(seed: Bytes(repeating: 0x22, count: 32), company: company), relay = FakeRelay(), store = MemoryStore()
        self.relay = relay
        pc.onPeer = { _, frames in
            let file: JSONObject = ["id": "file_lab", "name": "request.wav", "mime": "audio/wav", "size": 1000]
            frames.answers["files.upload"] = { _ in Lab.log("STAND-IN got a recording"); return file }
            frames.answers["files.uploadChunk"] = { params in
                guard params["final"] as? Bool == true else { return ["ok": true] as JSONObject }
                Lab.log("STAND-IN got a recording in pieces")
                return ["file": file] as JSONObject
            }
            frames.answers["voice.transcribe"] = { _ in ["text": "(the recording, as words)"] as JSONObject }
            frames.answers["tasks.addLine"] = { params in
                let files = (params["attachments"] as? [Any])?.count ?? 0
                Lab.log("STAND-IN GOT THE REQUEST \"\(params["text"] as? String ?? "")\" files=\(files) id=\(params["clientId"] as? String ?? "none")")
                return ["id": "task_lab"] as JSONObject
            }
        }
        relay.attachPcs = [pc.attachRow]
        if !Lab.has("nopc") { relay.addPc(pc) }
        _ = Companies(store: store).add(Paired(relay: "wss://relay.test/autark", seed: Crypto.b64url(own), deviceId: "dev_phone",
                                               pcs: Paired.pcsOf([pc.attachRow] as [Any]), company: company.membership(phoneSeed: own)))
        AiConsent(store: store).set(.agreed)
        let root = FileManager.default.temporaryDirectory.appendingPathComponent("lab-page", isDirectory: true)
        try? FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
        try? "<!doctype html><title>Lab</title>".write(to: root.appendingPathComponent("index.html"), atomically: true, encoding: .utf8)
        return AppModel(store: store, connector: relay, notices: SystemNoticeCenter(),
                        ui: PhoneUi(shipped: BundleUi(root: root), dir: root.appendingPathComponent("fetched"), keys: []))
    }
}

/// Lies over the app's page, below the bar that Talk to Autark itself shows. The test reads the whole log from its label.
struct LabPanel: View {
    @State private var text = ""
    private let tick = Timer.publish(every: 0.5, on: .main, in: .common).autoconnect()

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 24) {
                Button("Allow mic") { Task { Lab.log("PERMISSION \(await TalkMic.ask())") } }
                Button("Allow notices") { Task { Lab.log("NOTICES \((try? await UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound])) ?? false)") } }
                Button("Talk now") { Task { do { try await TalkCenter.shared.talk() } catch { Lab.log("TALK ERROR \(error)") } } }
            }
            Text(text.split(separator: "\n").suffix(40).joined(separator: "\n"))
                .font(.system(size: 8, design: .monospaced))
                .accessibilityIdentifier("log")
                .accessibilityLabel(text.isEmpty ? "empty" : text)
            Spacer(minLength: 0)
        }
        .padding(.top, 90).padding(.horizontal, 8)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .background(Color(.systemBackground))
        .onAppear { text = Lab.text() }
        .onReceive(tick) { _ in let now = Lab.text(); if now != text { text = now } }
    }
}
#endif
