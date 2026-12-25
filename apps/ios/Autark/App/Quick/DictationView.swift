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
// back on as soon as neither runs or the sheet goes.
// Never: keeps a recording after it was sent or dropped, or records without the person's tap.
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
    private let file = FileManager.default.temporaryDirectory.appendingPathComponent("autark-dictation.wav")
    /// The take's client id, made when it starts recording: every send of this take carries it, so the PC makes one to-do of it.
    private var clientId = QuickSend.clientId()

    func toggle() { recording ? stop() : start() }

    func start() {
        AVAudioApplication.requestRecordPermission { granted in
            Task { @MainActor in
                guard granted else { self.line = "Allow the microphone for Autark in Settings to dictate."; return }
                do {
                    let session = AVAudioSession.sharedInstance()
                    try session.setCategory(.record, mode: .spokenAudio)
                    try session.setActive(true)
                    let settings: [String: Any] = [AVFormatIDKey: kAudioFormatLinearPCM, AVSampleRateKey: 16_000, AVNumberOfChannelsKey: 1,
                                                   AVLinearPCMBitDepthKey: 16, AVLinearPCMIsFloatKey: false, AVLinearPCMIsBigEndianKey: false]
                    let next = try AVAudioRecorder(url: self.file, settings: settings) // .wav: a WAVE file
                    guard next.record() else { self.line = "The microphone did not start."; return }
                    self.recorder = next
                    self.clientId = QuickSend.clientId() // a new take, a new to-do
                    self.recording = true
                    self.seconds = 0
                    self.line = "Listening…"
                    self.timer = Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { _ in Task { @MainActor in self.seconds += 1 } }
                } catch {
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
        line = seconds > 0 ? "Recorded \(seconds) s. Send it, or tap the microphone again." : "Tap the microphone to speak."
    }

    /// The take as a task: kept in the inbox with the take's client id (the recording file goes; the inbox holds its copy), sent at
    /// once when the PC answers. True when it is kept (sent now or waiting for the link).
    func send() async -> Bool {
        if recording { stop() }
        guard let data = try? Data(contentsOf: file), data.count > 44 else { line = "Nothing recorded yet."; return false } // more than a WAV header
        busy = true
        defer { busy = false }
        line = "Sending to Autark…"
        do {
            let audio = OutFile(name: QuickSend.dictationName(seconds: seconds), mime: "audio/wav", data: Bytes(data))
            let went = try await QuickCenter.post(text: "", files: [audio], clientId: clientId)
            try? FileManager.default.removeItem(at: file)
            seconds = 0
            line = went ? "Sent to Autark as a task." : QuickCenter.keptNote
            return true
        } catch {
            line = (error as? AutarkError)?.message ?? error.localizedDescription
            return false
        }
    }

    func drop() {
        if recording { stop() }
        try? FileManager.default.removeItem(at: file)
    }
}

struct DictationView: View {
    @ObservedObject var model: AppModel
    @StateObject private var dictation = Dictation()

    var body: some View {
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
                Text(dictation.recording ? "\(dictation.seconds) s" : " ").font(.title3.monospacedDigit())
                Text(dictation.line).font(.callout).foregroundStyle(.secondary).multilineTextAlignment(.center)
                Spacer()
            }
            .padding()
            .navigationTitle("Diktat an Autark")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dictation.drop(); model.dictating = false } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Senden") {
                        Task { if await dictation.send() { model.dictating = false } }
                    }
                    .disabled(dictation.busy)
                }
            }
            .onDisappear { UIApplication.shared.isIdleTimerDisabled = false } // a sheet swiped away never keeps the screen on
            .task {
                if !dictation.recording { dictation.start() } // the person asked to dictate: it listens at once
            }
        }
    }
}

#endif
