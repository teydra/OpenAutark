#if !APP_STORE
// Owns: the app's dictation sheet (DictateIntent, the Control Center's "Diktat", autark://dictate): it records with the microphone
// (AVAudioRecorder, 16 kHz mono 16-bit WAV – the format every PC hears locally, as the Android bubble's pieces; AAC/m4a only a PC
// with a window could hear) under a client id made when the take starts, and on "Senden" the take becomes a TASK through the one task
// door (Einfach-Runde 2 point 23, 30.11.2026): a post in the inbox (ShareInbox, kept until the PC took it, also over a restart), sent
// with tasks.addLine – the PC hears the WAV first (voice.transcribe) and the to-do carries the words; heard by nobody, the recording.
// Recording starts in the app's foreground: iOS lets an App Intent record from the Lock Screen only as an AudioRecordingIntent with a
// Live Activity that the app started in the foreground (Apple's AudioRecordingIntent documentation and forums, iOS 18), so the
// dictation opens the app. While it records or sends, the screen does not lock by itself (owner 29.11.2026: the phone went
// dark mid-dictation; the app has no background audio, so a locked screen would end the recording): isIdleTimerDisabled,
// back on as soon as neither runs or the sheet goes. Each take has a file of its own (KeptDictations, 24.12.2026) and stays until
// the inbox holds it or the person discards it: with an unsent one the sheet opens on that one (Senden, Discard, or the microphone
// for a new one) instead of recording at once, and a sheet swiped away ends its recording and keeps it.
// Never: keeps a recording after it was sent or discarded, loses one that was not, or records without the person's tap.
import AVFoundation
import SwiftUI
import UIKit
import AutarkCore

@MainActor
final class Dictation: ObservableObject {
    @Published var recording = false { didSet { keepAwake() } }
    @Published var seconds = 0
    @Published var line = "Tap the microphone to speak."
    @Published var busy = false { didSet { keepAwake() } }

    /// The screen stays on exactly while a recording runs or goes out; the sheet's going lets it lock again (DictationView).
    private func keepAwake() { UIApplication.shared.isIdleTimerDisabled = recording || busy }
    private var recorder: AVAudioRecorder?
    private var timer: Timer?
    /// The unsent take Senden and Discard are for: the one just recorded, else the newest one kept.
    @Published private(set) var take: KeptDictations.Take?
    /// The client id of the take that records now.
    private var clientId = ""
    /// The sheet is there; the microphone never starts for one that went while iOS asked for the permission.
    private var shown = false
    private let kept = Dictation.keptOnPhone()

    /// In the app's own folder, which iOS never clears; not in a backup, as the temporary folder was not.
    private static func keptOnPhone() -> KeptDictations {
        let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first ?? URL(fileURLWithPath: NSTemporaryDirectory())
        var folder = base.appendingPathComponent("Dictations", isDirectory: true)
        try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        try? folder.setResourceValues(values)
        return KeptDictations(folder: folder)
    }

    /// The sheet opened: an unsent take is offered; without one it listens at once (the person asked to dictate).
    func appear() {
        shown = true
        guard !recording, !busy else { return }
        kept.adopt(FileManager.default.temporaryDirectory.appendingPathComponent("autark-dictation.wav"))
        offer()
        if take == nil { start() }
    }

    /// The sheet went: a recording ends here and is kept, and the screen may lock again.
    func disappear() {
        shown = false
        if recording { stop() }
        UIApplication.shared.isIdleTimerDisabled = false
    }

    private func offer() {
        let unsent = kept.unsent()
        take = unsent.first
        guard let take = take else { line = "Tap the microphone to speak."; return }
        line = "Not sent yet: a dictation of \(take.seconds) s" + (unsent.count > 1 ? ", and \(unsent.count - 1) more" : "") + ". Send it, discard it, or tap the microphone for a new one."
    }

    func toggle() { recording ? stop() : start() }

    func start() {
        AVAudioApplication.requestRecordPermission { granted in
            Task { @MainActor in
                guard self.shown, !self.recording, !self.busy else { return }
                guard granted else { self.line = "Allow the microphone for Autark in Settings to dictate."; return }
                let clientId = QuickSend.clientId() // a new take, a new to-do, a file of its own
                do {
                    let session = AVAudioSession.sharedInstance()
                    try session.setCategory(.record, mode: .spokenAudio)
                    try session.setActive(true)
                    let settings: [String: Any] = [AVFormatIDKey: kAudioFormatLinearPCM, AVSampleRateKey: 16_000, AVNumberOfChannelsKey: 1,
                                                   AVLinearPCMBitDepthKey: 16, AVLinearPCMIsFloatKey: false, AVLinearPCMIsBigEndianKey: false]
                    let next = try AVAudioRecorder(url: try self.kept.file(for: clientId), settings: settings) // .wav: a WAVE file
                    guard next.record() else { self.kept.drop(clientId); self.line = "The microphone did not start."; return }
                    self.recorder = next
                    self.clientId = clientId
                    self.take = nil // a kept one waits on the phone meanwhile
                    self.recording = true
                    self.seconds = 0
                    self.line = "Listening…"
                    self.timer = Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { [weak self] _ in Task { @MainActor [weak self] in self?.seconds += 1 } }
                } catch {
                    self.kept.drop(clientId) // nothing was recorded into it
                    self.line = "The microphone did not start: " + error.localizedDescription
                }
            }
        }
    }

    func stop() {
        recorder?.stop()
        recorder = nil
        timer?.invalidate()
        timer = nil
        recording = false
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
        take = kept.unsent().first { $0.clientId == clientId }
        if let take = take {
            line = "Recorded \(take.seconds) s. Send it, discard it, or tap the microphone for a new one – this one stays."
        } else {
            kept.dropIfEmpty(clientId) // stopped before a word
            offer()
        }
    }

    /// The take as a task: kept in the inbox with the take's client id (the recording file goes then; the inbox holds its copy), sent
    /// at once when the PC answers. True when it is kept (sent now or waiting for the link); until then its file stays.
    func send() async -> Bool {
        if recording {
            stop()
            guard take?.clientId == clientId else { return false } // stopped before a word: never an older one in its place
        }
        guard let take = take else { line = "Nothing recorded yet."; return false }
        guard let data = try? Data(contentsOf: take.file) else { line = "This recording could not be read. It stays on the phone."; return false }
        busy = true
        defer { busy = false }
        line = "Sending to Autark…"
        do {
            let audio = OutFile(name: QuickSend.dictationName(seconds: take.seconds), mime: "audio/wav", data: Bytes(data))
            let went = try await QuickCenter.post(text: "", files: [audio], clientId: take.clientId, onKept: { [kept] in kept.drop(take.clientId) })
            self.take = nil
            line = went ? "Sent to Autark as a task." : QuickCenter.keptNote
            return true
        } catch {
            line = (error as? AutarkError)?.message ?? error.localizedDescription
            return false
        }
    }

    /// The person throws the take away – the one that records now, else the one offered; the next unsent one is offered.
    func discard() {
        if recording { stop(); kept.drop(clientId) } else if let take = take { kept.drop(take.clientId) }
        offer()
    }
}

struct DictationView: View {
    @ObservedObject var model: AppModel
    @StateObject private var dictation = Dictation()

    var body: some View {
        NavigationStack {
            VStack(spacing: 24) {
                Spacer()
                Button(action: dictation.toggle) {
                    Image(systemName: dictation.recording ? "stop.circle.fill" : "mic.circle.fill")
                        .resizable().frame(width: 120, height: 120)
                        .foregroundStyle(dictation.recording ? Color.red : Color.accentColor)
                }
                .accessibilityLabel(dictation.recording ? "Stop" : "Record")
                .disabled(dictation.busy)
                Text(dictation.recording ? "\(dictation.seconds) s" : " ").font(.title3.monospacedDigit())
                Text(dictation.line).font(.callout).foregroundStyle(.secondary).multilineTextAlignment(.center)
                if dictation.take != nil {
                    Button("Discard", role: .destructive, action: dictation.discard).disabled(dictation.busy)
                }
                Spacer()
            }
            .padding()
            .navigationTitle("Diktat an Autark")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { // Cancel throws away what records now; Close keeps an unsent take
                    Button(dictation.recording ? "Cancel" : "Close") {
                        if dictation.recording { dictation.discard() }
                        model.dictating = false
                    }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Senden") {
                        Task { if await dictation.send() { model.dictating = false } }
                    }
                    .disabled(dictation.busy)
                }
            }
            .onDisappear { dictation.disappear() } // a sheet swiped away never keeps the microphone or the screen on
            .task { dictation.appear() }
        }
    }
}

#endif
