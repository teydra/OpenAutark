// Owns: "Talk to Autark" as the app builds it: the sentences for every state in both languages, the six steps with Apple's names, the
// tones, when a tap may still start a recording, the page's way to the setup, and that nothing is recorded or shown as sent without
// consent. The microphone itself, the locked iPhone and Vocal Shortcuts exist only on a real iPhone.
import XCTest
import AVFoundation
@testable import Autark
@testable import AutarkCore

@MainActor
final class TalkTests: XCTestCase {
    func testEveryStateHasItsWordsInBothLanguages() {
        for phase in TalkPhase.allCases {
            XCTAssertFalse(TalkWords.title(phase, german: false).isEmpty)
            XCTAssertNotEqual(TalkWords.title(phase, german: false), TalkWords.title(phase, german: true), "\(phase)")
            if phase != .sending, phase != .sent {
                XCTAssertNotEqual(TalkWords.detail(phase, german: false), TalkWords.detail(phase, german: true), "\(phase)")
            }
        }
    }

    func testTheGuideNamesApplesPages() {
        let english = TalkGuideWords(german: false).steps, german = TalkGuideWords(german: true).steps
        XCTAssertEqual(english.count, 6)
        XCTAssertEqual(german.count, 6)
        for name in ["Accessibility", "Vocal Shortcuts", "Set Up Vocal Shortcuts", "Hey Autark"] { XCTAssertTrue(english.joined().contains("**\(name)**"), name) }
        for name in ["Bedienungshilfen", "Stimmkurzbefehle", "Stimmkurzbefehle einrichten", "Fortfahren", "Hey Autark"] { XCTAssertTrue(german.joined().contains("**\(name)**"), name) }
    }

    func testTheTonesPlay() throws {
        for tone in [TalkMic.Tone.speak, .heard, .kept] {
            let player = try AVAudioPlayer(data: TalkMic.wav(tone))
            XCTAssertEqual(player.duration, tone.seconds, accuracy: 0.02)
        }
    }

    /// autark://talk is open to every web page and app: only a tap on an offer from the last ten minutes counts.
    func testATapCountsOnlyAfterAnOffer() {
        XCTAssertFalse(TalkCenter.offerHolds(0, now: 1_000))
        XCTAssertTrue(TalkCenter.offerHolds(1_000, now: 1_001))
        XCTAssertFalse(TalkCenter.offerHolds(1_000, now: 1_000 + TalkCenter.offerSeconds))
        XCTAssertFalse(TalkCenter.offerHolds(2_000, now: 1_000), "a clock that went back")
        XCTAssertEqual(TalkLook.link(.tap)?.absoluteString, "autark://talk")
        XCTAssertEqual(TalkLook.link(.kept)?.absoluteString, "autark://open")
    }

    func testTheSwitchStartsOff() {
        XCTAssertFalse(VoiceInbox.sendsWhileLockedDefault)
    }

    func testThePageOpensTheSetup() {
        let model = AppModel(store: MemoryStore(), connector: FakeRelay())
        model.start(arguments: ["Autark", "-AutarkScreen", "hey"])
        XCTAssertEqual(model.showingHeyAutark, AppModel.hasHeyAutark)
        model.closeHeyAutark()
        XCTAssertFalse(model.showingHeyAutark)
    }
}
