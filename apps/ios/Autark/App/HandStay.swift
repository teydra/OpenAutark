// Owns: that Autark keeps running while the agent works in another app on this iPhone. iOS stops an app about 30 seconds after it went
// behind; one that plays sound goes on. So a silent sound, mixed under whatever else plays, runs from the first step of a phone use to
// its end, at most `quiet` seconds past the last step. Not in the App Store build (APP_STORE): its rules keep background sound for
// apps a person listens to, so there the hand works until iOS stops Autark.
// Never: plays anything that can be heard, or touches the sound of a recording or a call.
import AVFoundation
import AutarkCore

@MainActor
final class HandStay {
    static let shared = HandStay()
    /// A task that stopped sending steps no longer costs battery.
    static let quiet: TimeInterval = 300

    #if APP_STORE
    func begin() {}
    func end() {}
    #else
    private var player: AVAudioPlayer?
    private var over: Timer?

    func begin() {
        over?.invalidate()
        over = Timer.scheduledTimer(withTimeInterval: HandStay.quiet, repeats: false) { _ in onMain { HandStay.shared.end() } }
        if player?.isPlaying == true { return }
        let session = AVAudioSession.sharedInstance()
        // a recording or a call has the session: it keeps the app awake by itself, and its settings stay as they are
        if session.category != .playAndRecord && session.category != .record {
            try? session.setCategory(.playback, mode: .default, options: [.mixWithOthers])
            try? session.setActive(true)
        }
        player = try? AVAudioPlayer(data: HandStay.silence)
        player?.numberOfLoops = -1
        player?.play()
    }

    func end() {
        over?.invalidate()
        over = nil
        guard let playing = player else { return }
        playing.stop()
        player = nil
        let session = AVAudioSession.sharedInstance()
        if session.category == .playback { try? session.setActive(false, options: .notifyOthersOnDeactivation) }
    }

    /// One second of silence as a WAV file: 8000 samples of 16 bits, one channel.
    private static let silence: Data = {
        let samples = 16_000
        var wav = Data()
        func word(_ text: String) { wav.append(contentsOf: Array(text.utf8)) }
        func number(_ value: Int, _ bytes: Int) { for k in 0..<bytes { wav.append(UInt8(truncatingIfNeeded: value >> (8 * k))) } }
        word("RIFF"); number(36 + samples, 4); word("WAVEfmt "); number(16, 4); number(1, 2); number(1, 2)
        number(8000, 4); number(16_000, 4); number(2, 2); number(16, 2); word("data"); number(samples, 4)
        wav.append(Data(count: samples))
        return wav
    }()
    #endif
}
