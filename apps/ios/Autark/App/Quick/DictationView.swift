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
// for a new one) instead of recording at once, and closing or swiping away the sheet ends its recording and keeps it.
// Never: keeps a recording after it was sent or discarded, loses one that was not, or records without the person's tap.
import AVFoundation
import SwiftUI
import UIKit
import AutarkCore

@MainActor
final class Dictation: NSObject, ObservableObject, AVAudioRecorderDelegate {
    @Published var recording = false { didSet { keepAwake() } }
    @Published var seconds = 0
    @Published var line = "Tap the microphone to speak."
    @Published var busy = false { didSet { keepAwake() } }

    /// The screen stays on exactly while a recording runs or goes out; the sheet's going lets it lock again (DictationView).
    private func keepAwake() { UIApplication.shared.isIdleTimerDisabled = recording || busy }
    private var session: AVAudioSession?
    private var recorder: AVAudioRecorder?
    private var timer: Timer?
    /// The unsent take Senden and Discard are for: the one just recorded, else the newest one kept.
    @Published private(set) var take: KeptDictations.Take?
    /// The client id of the take that records now.
    private var clientId = ""
    @Published private(set) var ready = false
    @Published private(set) var hasMore = false
    @Published private(set) var takeLabel = ""
    /// A permission reply or a slow post belongs to exactly one appearance, even if SwiftUI reuses this object.
    private(set) var sheet: UUID?
    private let kept: KeptDictations

    /// Snapshot when rendering the buttons. An interruption can offer a different take before a tap's Task runs.
    struct Target: Equatable {
        let sheet: UUID
        let clientId: String
    }

    var target: Target? {
        guard let sheet, let id = recording ? clientId : take?.clientId else { return nil }
        return Target(sheet: sheet, clientId: id)
    }

    init(kept: KeptDictations? = nil) {
        self.kept = kept ?? Dictation.keptOnPhone()
        super.init()
    }

    /// In the app's own folder, which iOS never clears; not in a backup, as the temporary folder was not.
    private static func keptOnPhone() -> KeptDictations {
        let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first ?? URL(fileURLWithPath: NSTemporaryDirectory())
        var folder = base.appendingPathComponent("Dictations", isDirectory: true)
        try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        try? folder.setResourceValues(values)
        let kept = KeptDictations(folder: folder)
        kept.adopt(FileManager.default.temporaryDirectory.appendingPathComponent("autark-dictation.wav"))
        return kept
    }

    /// The sheet opened: an unsent take is offered; without one it listens at once (the person asked to dictate).
    func appear() {
        guard sheet == nil else { return }
        sheet = UUID()
        offer()
        if take == nil { start() }
    }

    /// Close and swipe do exactly the same thing. A post may still finish after this; it owns no more UI.
    func disappear() {
        guard sheet != nil else { return }
        sheet = nil
        if recording { stop() }
        busy = false
    }

    /// Retention counts even bytes behind an unfinished header. Sending needs actual decodable sound.
    private static func playable(_ url: URL) -> Bool {
        guard let file = try? AVAudioFile(forReading: url), file.length > 0,
              file.fileFormat.streamDescription.pointee.mFormatID == kAudioFormatLinearPCM,
              let frame = AVAudioPCMBuffer(pcmFormat: file.processingFormat, frameCapacity: 1) else { return false }
        do {
            try file.read(into: frame, frameCount: 1)
            return frame.frameLength == 1
        } catch { return false }
    }

    private func offer(prefer id: String? = nil, next: Bool = false) {
        let unsent = kept.unsent()
        hasMore = unsent.count > 1
        guard !unsent.isEmpty else {
            take = nil
            takeLabel = ""
            ready = false
            line = "Tap the microphone to speak."
            return
        }
        let index: Int
        if next, let current = unsent.firstIndex(where: { $0.clientId == take?.clientId }) {
            index = (current + 1) % unsent.count
        } else {
            index = unsent.firstIndex { $0.clientId == id } ?? 0
        }
        let selected = unsent[index]
        take = selected
        // Keep the label separate from status and error messages, even for two unreadable takes.
        let date = try? selected.file.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate
        takeLabel = "Recording \(index + 1) of \(unsent.count) · #\(selected.clientId.suffix(5))"
            + (date.map { "\n" + $0.formatted(date: .abbreviated, time: .standard) } ?? "")
        ready = Self.playable(selected.file)
        guard ready else {
            line = "This recording cannot be played. It stays on the phone. Tap the microphone for a new one."
            return
        }
        line = "Not sent yet: a dictation of \(selected.seconds) s. Send it, discard it, or tap the microphone for a new one."
    }

    func nextTake() {
        guard !recording, !busy else { return }
        offer(next: true)
    }

    func toggle() { recording ? stop() : start() }

    private func start() {
        guard let sheet else { return }
        AVAudioApplication.requestRecordPermission { granted in
            Task { @MainActor in
                guard self.sheet == sheet, !self.recording, !self.busy else { return }
                guard granted else { self.line = "Allow the microphone for Autark in Settings to dictate."; return }
                let clientId = QuickSend.clientId() // a new take, a new to-do, a file of its own
                self.clientId = clientId
                do {
                    let session = AVAudioSession.sharedInstance()
                    try session.setCategory(.record, mode: .default)
                    try session.setActive(true)
                    self.session = session
                    let settings: [String: Any] = [AVFormatIDKey: kAudioFormatLinearPCM, AVSampleRateKey: 16_000, AVNumberOfChannelsKey: 1,
                                                   AVLinearPCMBitDepthKey: 16, AVLinearPCMIsFloatKey: false, AVLinearPCMIsBigEndianKey: false]
                    let next = try AVAudioRecorder(url: try self.kept.file(for: clientId), settings: settings) // .wav: a WAVE file
                    self.recorder = next
                    next.delegate = self
                    guard next.record() else {
                        self.stop(problem: "The microphone did not start.")
                        return
                    }
                    self.started(clientId)
                } catch {
                    self.stop(problem: "The microphone did not start: " + error.localizedDescription)
                }
            }
        }
    }

    func started(_ id: String) {
        clientId = id
        take = nil // a kept one waits on the phone meanwhile
        ready = false
        recording = true
        seconds = 0
        line = "Listening…"
        timer = Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { [weak self] _ in
            Task { @MainActor [weak self] in
                guard let self, self.recording, self.clientId == id else { return }
                guard let recorder = self.recorder, recorder.isRecording else {
                    self.interrupted()
                    return
                }
                self.seconds = Int(recorder.currentTime)
            }
        }
    }

    /// A late callback for a previous file must not stop a new recording.
    nonisolated func audioRecorderDidFinishRecording(_ recorder: AVAudioRecorder, successfully flag: Bool) {
        let url = recorder.url
        Task { @MainActor [weak self] in self?.interrupted(file: url) }
    }

    nonisolated func audioRecorderEncodeErrorDidOccur(_ recorder: AVAudioRecorder, error: Error?) {
        let url = recorder.url
        Task { @MainActor [weak self] in self?.interrupted(file: url) }
    }

    func interrupted(file: URL? = nil) {
        guard recording else { return }
        if let file, file.deletingPathExtension().lastPathComponent != clientId { return }
        stop(problem: "Recording stopped unexpectedly.")
    }

    private func stop(problem: String? = nil) {
        recorder?.delegate = nil
        recorder?.stop()
        recorder = nil
        timer?.invalidate()
        timer = nil
        recording = false
        try? session?.setActive(false, options: .notifyOthersOnDeactivation)
        session = nil
        kept.dropIfEmpty(clientId)
        offer(prefer: clientId)
        if let problem { line = problem + " " + line }
    }

    /// The take as a task: kept in the inbox with the take's client id (the recording file goes then; the inbox holds its copy), sent
    /// at once when the PC answers. Only the sheet that initiated it may be dismissed or release its screen lock.
    func send(_ target: Target,
              post: @MainActor (String, [OutFile], String, @Sendable () -> Void) async throws -> Bool = QuickCenter.post) async -> Bool {
        guard self.target == target, !busy else { return false }
        if recording { stop() }
        // stop() itself can also fall back to an older take when the requested recording was empty.
        guard let take, take.clientId == target.clientId else { return false }
        guard ready, Self.playable(take.file), let data = try? Data(contentsOf: take.file), !data.isEmpty else {
            ready = false
            line = "This recording could not be read. It stays on the phone."
            return false
        }
        busy = true
        defer { if self.sheet == target.sheet { busy = false } }
        line = "Sending to Autark…"
        do {
            let audio = OutFile(name: QuickSend.dictationName(seconds: take.seconds), mime: "audio/wav", data: Bytes(data))
            let went = try await post("", [audio], take.clientId, { [kept] in kept.drop(take.clientId) })
            guard self.sheet == target.sheet else { return false }
            self.take = nil
            line = went ? "Sent to Autark as a task." : QuickCenter.keptNote
            return true
        } catch {
            guard self.sheet == target.sheet else { return false }
            line = (error as? AutarkError)?.message ?? error.localizedDescription
            return false
        }
    }

    /// Only the explicit destructive button discards an unsent take.
    func discard(_ target: Target) {
        guard self.target == target, !recording, !busy else { return }
        kept.drop(target.clientId)
        offer()
    }
}

struct DictationView: View {
    @ObservedObject var model: AppModel
    @StateObject private var dictation = Dictation()

    var body: some View {
        let target = dictation.target
        NavigationStack {
            VStack(spacing: 24) {
                Spacer()
                if dictation.busy {
                    AutarkLoader(size: 72, label: "Sending").frame(width: 120, height: 120) // the button's place: nothing moves
                } else {
                    Button(action: dictation.toggle) {
                        Image(systemName: dictation.recording ? "stop.circle.fill" : "mic.circle.fill")
                            .resizable().frame(width: 120, height: 120)
                            .foregroundStyle(dictation.recording ? Color.red : Color.accentColor)
                    }
                    .accessibilityLabel(dictation.recording ? "Stop" : "Record")
                }
                if dictation.take != nil {
                    Text(dictation.takeLabel).font(.headline).multilineTextAlignment(.center)
                } else {
                    Text(dictation.recording ? "\(dictation.seconds) s" : " ").font(.title3.monospacedDigit())
                }
                Text(dictation.line).font(.callout).foregroundStyle(.secondary).multilineTextAlignment(.center)
                if dictation.take != nil, let target {
                    if dictation.hasMore {
                        Button("Next unsent recording", action: dictation.nextTake).disabled(dictation.busy)
                    }
                    Button("Discard", role: .destructive) { dictation.discard(target) }.disabled(dictation.busy)
                }
                Spacer()
            }
            .padding()
            .navigationTitle("Diktat an Autark")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Close") {
                        dictation.disappear()
                        model.dictating = false
                    }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Senden") {
                        guard let target else { return }
                        Task { [dictation] in
                            if await dictation.send(target), dictation.sheet == target.sheet { model.dictating = false }
                        }
                    }
                    .disabled(dictation.busy || (!dictation.recording && !dictation.ready))
                }
            }
            .onReceive(NotificationCenter.default.publisher(for: AVAudioSession.interruptionNotification)) { notice in
                if notice.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt == AVAudioSession.InterruptionType.began.rawValue {
                    dictation.interrupted()
                }
            }
            .onDisappear { dictation.disappear() } // a sheet swiped away never keeps the microphone or the screen on
            .onAppear { dictation.appear() }
        }
    }
}

#endif
