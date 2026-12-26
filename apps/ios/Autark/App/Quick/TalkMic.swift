// Owns: the microphone and the tones of "Talk to Autark" – the one place that asks iOS for the microphone in the background. The audio
// session mixes with others (iOS refuses any other one to an app that is not in front), and it only counts as started once sound
// really arrives: iOS can also "record" pure digital silence.
// Never: decides what happens with a recording, or hides that the microphone is on.
import AVFoundation
import Foundation
import AutarkCore

@MainActor
final class TalkMic {
    /// A real microphone is never this quiet; a refused one is.
    private static let digitalSilence: Float = -119
    /// Measured on an iPhone: about 300 ms.
    private static let firstSoundMs = 1_000
    /// iOS itself switches the microphone off after this long, whatever became of the app's own watch.
    static let longest = SpeechEnd.longest + 10

    private var recorder: AVAudioRecorder?
    private var player: AVAudioPlayer?
    private var lastTime = 0.0

    static var allowed: Bool { AVAudioApplication.shared.recordPermission == .granted }
    static var refused: Bool { AVAudioApplication.shared.recordPermission == .denied }
    /// iOS asks only while Autark is in front.
    static func ask() async -> Bool { await AVAudioApplication.requestRecordPermission() }

    /// Asks iOS once: the running recorder, or nil (or an error) when it refuses. Tests put their own in.
    typealias Attempt = @MainActor (URL) throws -> AVAudioRecorder?
    private let attempt: Attempt

    init(attempt: Attempt? = nil) { self.attempt = attempt ?? { file in try Lab.mic { try TalkMic.record(file) } } }

    /// Records into `file` from the first real sound on; false when iOS did not give the microphone (nothing runs then, and no file is
    /// left: if iOS ends the app while Siri asks, the next start would send that silence as a recording). A refusal is
    /// known at once. One second try covers a moment in which something else let go of it; on a real iPhone trying for 15 seconds never
    /// helped, so the person hears early.
    func start(_ file: URL) async -> Bool {
        for again in [false, true] {
            if again { try? await Task.sleep(nanoseconds: 300_000_000) }
            try? FileManager.default.removeItem(at: file)
            lastTime = 0
            guard let next = try? attempt(file) else { close(); continue }
            recorder = next
            for _ in 0..<(TalkMic.firstSoundMs / 50) {
                try? await Task.sleep(nanoseconds: 50_000_000)
                if isRecording, level > TalkMic.digitalSilence { Lab.log("MIC real sound \(Int(level)) dB"); return true }
            }
            Lab.log("MIC only silence")
            close()
            break
        }
        try? FileManager.default.removeItem(at: file)
        return false
    }

    /// Without `mixWithOthers` a real iPhone refused every start from the background ('!int').
    static var sessionOptions: AVAudioSession.CategoryOptions { Lab.options([.mixWithOthers, .duckOthers, .defaultToSpeaker, .allowBluetooth]) }

    private static func record(_ file: URL) throws -> AVAudioRecorder? {
        let session = AVAudioSession.sharedInstance()
        try session.setCategory(.playAndRecord, mode: .default, options: sessionOptions)
        try session.setActive(true)
        let next = try AVAudioRecorder(url: file, settings: [
            AVFormatIDKey: kAudioFormatLinearPCM, AVSampleRateKey: 16_000, AVNumberOfChannelsKey: 1,
            AVLinearPCMBitDepthKey: 16, AVLinearPCMIsFloatKey: false, AVLinearPCMIsBigEndianKey: false,
        ])
        next.isMeteringEnabled = true
        return next.record(forDuration: longest) ? next : nil
    }

    var isRecording: Bool { recorder?.isRecording == true }

    /// How loud it is now (dB, 0 is the loudest).
    var level: Float {
        recorder?.updateMeters()
        return recorder?.averagePower(forChannel: 0) ?? -160
    }

    /// Seconds recorded; keeps its last value when iOS ended the recording (a call came in).
    var time: Double {
        if let now = recorder?.currentTime, now > lastTime { lastTime = now }
        return lastTime
    }

    /// The microphone goes off; the file is complete.
    func stop() {
        _ = time
        recorder?.stop()
        recorder = nil
    }

    /// Off, and other apps get their sound back.
    func close() {
        stop()
        player?.stop()
        player = nil
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
    }

    // MARK: tones

    /// Up: speak now. Down: heard. Low twice: heard, but it waits on the iPhone. Low once: nothing was recorded. Three short ones, all the
    /// same: tap first (it must never sound like "speak now").
    enum Tone: CaseIterable {
        case speak, heard, kept, nothing, tap

        var notes: [(hertz: Double, seconds: Double)] {
            switch self {
            case .speak: return [(660, 0.09), (990, 0.14)]
            case .heard: return [(990, 0.09), (660, 0.14)]
            case .kept: return [(440, 0.12), (0, 0.06), (440, 0.18)]
            case .nothing: return [(330, 0.25)]
            case .tap: return [(784, 0.08), (0, 0.07), (784, 0.08), (0, 0.07), (784, 0.08)]
            }
        }
        var seconds: Double { notes.reduce(0) { $0 + $1.seconds } }
    }

    func play(_ tone: Tone) {
        player = try? AVAudioPlayer(data: TalkMic.wav(tone))
        player?.play()
    }

    /// Lays the `.tap` tone where iOS looks for a notice's sound: refused the microphone, the app itself may play nothing. Readable while
    /// locked. If it cannot be written, iOS plays its own sound.
    @discardableResult
    static func layTapSound() -> URL? {
        guard let folder = FileManager.default.urls(for: .libraryDirectory, in: .userDomainMask).first?.appendingPathComponent("Sounds", isDirectory: true) else { return nil }
        let file = folder.appendingPathComponent(TalkLook.tapSound), sound = wav(.tap)
        if (try? Data(contentsOf: file)) == sound { return file }
        try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        return (try? sound.write(to: file, options: [.atomic, .noFileProtection])) == nil ? nil : file
    }

    /// The tone as a small WAV (16 bit, mono), each note faded in and out so that nothing clicks.
    static func wav(_ tone: Tone) -> Data {
        let rate = 22_050
        var sound: [Int16] = []
        for note in tone.notes {
            let count = Int(note.seconds * Double(rate))
            for i in 0..<count {
                let fade = min(1, Double(min(i, count - i)) / (0.012 * Double(rate)))
                sound.append(Int16(sin(2 * .pi * note.hertz * Double(i) / Double(rate)) * fade * 0.35 * Double(Int16.max)))
            }
        }
        var out = Data()
        func text(_ s: String) { out.append(contentsOf: Array(s.utf8)) }
        func number<T: FixedWidthInteger>(_ n: T) { withUnsafeBytes(of: n.littleEndian) { out.append(contentsOf: $0) } }
        text("RIFF"); number(UInt32(36 + sound.count * 2)); text("WAVE")
        text("fmt "); number(UInt32(16)); number(UInt16(1)); number(UInt16(1)); number(UInt32(rate)); number(UInt32(rate * 2)); number(UInt16(2)); number(UInt16(16))
        text("data"); number(UInt32(sound.count * 2))
        for value in sound { number(value) }
        return out
    }
}
