// Owns: when a spoken request is over, from the loudness of the microphone alone: the person began to speak and then was silent, said
// nothing at all, or reached the longest length. The room's own noise is measured while it runs (down at once, up slowly), so a
// quiet bedroom and a driving car both end. Who speaks at once is first taken for a loud room; the first drop after it shows that it
// was a voice. Pure Foundation (Linux tests).
// Never: hears words, or keeps any sound.
import Foundation

public struct SpeechEnd {
    public enum Verdict: Equatable { case goOn, finished, nothingSaid, longest }

    /// Silence after the last word that ends it: long enough to think in mid-sentence.
    public static let silence = 2.0
    /// How long it waits for the first word.
    public static let patience = 7.0
    public static let longest = 120.0
    /// So much louder than the room is a voice (dB).
    static let above: Float = 10
    /// Loud enough to be a voice although it was there from the start.
    static let loudStart: Float = -35
    /// Something loud that lasts longer without a drop is the room, not a first word.
    static let loudLongest = 3.0
    /// The room's level climbs so fast while it stays loud (dB per second); a pause between two words brings it back.
    static let climb: Float = 3

    private var room: Float?
    private var voiced = 0.0
    private var lastVoice: Double?
    private var before = 0.0
    /// What was loud from the start: for how long, how loud at most, and when last.
    private var loud = 0.0
    private var loudest: Float = -160
    private var loudAt = 0.0
    public private(set) var spoke = false

    public init() {}

    /// The loudness now (dB, 0 is the loudest) at `time` seconds since the start.
    public mutating func hear(_ level: Float, at time: Double) -> Verdict {
        let level = level.isFinite ? max(-160, min(0, level)) : -160
        let step = max(0, time - before)
        before = time
        // below -70 a microphone hears nothing: digital silence must not make every breath a voice
        let floor = max(-70, room.map { min(level, $0 + SpeechEnd.climb * Float(step)) } ?? level)
        room = floor
        if level >= floor + SpeechEnd.above {
            voiced += step
            lastVoice = time
        } else if !spoke {
            if loud > 0, level <= loudest - SpeechEnd.above {
                if loud <= SpeechEnd.loudLongest { voiced += loud; lastVoice = loudAt }
                loud = 0
                loudest = -160
            } else if level >= SpeechEnd.loudStart {
                loud += step
                loudest = max(loudest, level)
                loudAt = time
            }
            if let last = lastVoice, time - last > 0.5 { voiced = 0 }
        }
        if voiced >= 0.2 { spoke = true } // a click or a knock is shorter
        if time >= SpeechEnd.longest { return .longest }
        if spoke { return time - (lastVoice ?? time) >= SpeechEnd.silence ? .finished : .goOn }
        return time >= SpeechEnd.patience ? .nothingSaid : .goOn
    }
}
