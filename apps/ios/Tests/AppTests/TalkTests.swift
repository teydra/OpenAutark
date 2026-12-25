// Owns: "Talk to Autark" as the app builds it: the sentences for every state in both languages, the six steps with Apple's names, the
// tones, what a refused microphone leads to and when a tap may still start a recording, the page's way to the setup, and that nothing is
// recorded or shown as sent without consent. The microphone itself, the locked iPhone and Vocal Shortcuts exist only on a real iPhone.
import XCTest
import AVFoundation
import Combine
import UIKit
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
        for name in ["Accessibility", "Vocal Shortcuts", "Set Up Vocal Shortcuts", "Continue", "Choose Action", "Custom Phrase", "Hey Autark"] {
            XCTAssertTrue(english.joined().contains("**\(name)**"), name)
        }
        for name in ["Bedienungshilfen", "Stimmkurzbefehle", "Stimmkurzbefehle einrichten", "Fortfahren", "Aktion wählen", "Eigene Phrase", "Hey Autark"] {
            XCTAssertTrue(german.joined().contains("**\(name)**"), name)
        }
        for steps in [english, german] { XCTAssertTrue(steps[TalkGuideWords.actionStep].contains("**\(TalkGuideWords.action)**"), "the way round stands under this step") }
    }

    /// iOS did not list the action minutes after an install: the guide has the way round, with the name the action really has.
    func testTheGuideHelpsWhenTheActionIsNotListed() {
        XCTAssertEqual(String(localized: TalkIntent.title), TalkGuideWords.action)
        for german in [false, true] { XCTAssertTrue(TalkGuideWords(german: german).notListed.contains("**\(TalkGuideWords.action)**")) }
        XCTAssertEqual(TalkGuideWords.newShortcutLink.absoluteString, "shortcuts://create-shortcut")
    }

    func testTheTonesPlay() throws {
        for tone in TalkMic.Tone.allCases {
            let player = try AVAudioPlayer(data: TalkMic.wav(tone))
            XCTAssertEqual(player.duration, tone.seconds, accuracy: 0.02)
        }
    }

    /// The notice's sound lies where iOS looks for it.
    func testTheTapSoundIsLaidOut() throws {
        let file = try XCTUnwrap(TalkMic.layTapSound())
        XCTAssertEqual(file.lastPathComponent, TalkLook.tapSound)
        XCTAssertTrue(file.path.contains("/Library/Sounds/"), file.path)
        XCTAssertEqual(try Data(contentsOf: file), TalkMic.wav(.tap))
        XCTAssertNotEqual(TalkMic.wav(.tap), TalkMic.wav(.speak))
    }

    // MARK: iOS refuses the microphone (on a real iPhone the rule once Autark was left some minutes ago)

    func testARefusalIsKnownAtOnce() async {
        var tries = 0
        let mic = TalkMic(attempt: { _ in tries += 1; return nil })
        let begun = Date()
        let started = await mic.start(FileManager.default.temporaryDirectory.appendingPathComponent("refused-\(UUID().uuidString).wav"))
        XCTAssertFalse(started)
        XCTAssertEqual(tries, 2, "one short second try, no more")
        XCTAssertLessThan(Date().timeIntervalSince(begun), 2)
    }

    /// Refused while Autark is not on screen: a notice with its own tone, never "Listening"; one tap on it records in the app.
    func testARefusalOffersATapAndThatTapRecords() async throws {
        let offered = "autark.talk.offered", relay = FakeRelay(), company = FakeCompany(), store = MemoryStore(), center = FakeCenter()
        let root = FileManager.default.temporaryDirectory.appendingPathComponent("autark-talk-\(UUID().uuidString)", isDirectory: true)
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
        try "<!doctype html><title>Autark</title>".write(to: root.appendingPathComponent("index.html"), atomically: true, encoding: .utf8)
        let pc = FakeRelay.Pc(seed: Bytes(repeating: 0x22, count: 32), company: company), own = Bytes(repeating: 0x31, count: 32)
        relay.addPc(pc)
        relay.attachPcs = [pc.attachRow]
        _ = Companies(store: store).add(Paired(relay: "wss://relay.test/autark", seed: Crypto.b64url(own), deviceId: "dev_phone",
                                               pcs: Paired.pcsOf([pc.attachRow] as [Any]), company: company.membership(phoneSeed: own)))
        let model = AppModel(store: store, connector: relay, notices: center, ui: PhoneUi(shipped: BundleUi(root: root), dir: root.appendingPathComponent("fetched"), keys: []))
        model.aiConsent.set(.agreed)
        model.start(arguments: [])

        var place = UIApplication.State.background, starts = 0
        var phone = TalkCenter.Phone()
        phone.place = { place }
        phone.allowed = { true }
        phone.start = { _, _ in starts += 1; return starts > 1 } // refused first; the tap's gets the microphone
        phone.model = { model }
        let talk = TalkCenter(folder: root.appendingPathComponent("box", isDirectory: true), phone: phone)
        var phases = [TalkPhase]()
        let watch = talk.$state.compactMap { $0?.phase }.sink { phases.append($0) }
        UserDefaults.standard.removeObject(forKey: offered)
        defer {
            watch.cancel()
            UserDefaults.standard.removeObject(forKey: offered)
            model.closeConnection(); model.teller.front(false); model.bridge.unload()
            try? FileManager.default.removeItem(at: root)
        }

        try await talk.talk()
        XCTAssertEqual(phases, [.tap], "it never said that it listens")
        XCTAssertEqual(center.shown.count, 1)
        XCTAssertEqual(center.shown.first?.title, TalkWords.title(.tap))
        XCTAssertEqual(center.shown.first?.url, "autark://talk")
        XCTAssertEqual(center.shown.first?.sound, TalkLook.tapSound)
        XCTAssertEqual(center.shown.first?.silent, false)
        XCTAssertTrue(talk.box.waiting().isEmpty, "an empty recording is not kept")

        place = .active
        talk.tapped()
        talk.tapped() // iOS can hand the same tap over twice
        let end = Date().addingTimeInterval(20)
        while Date() < end, phases.last != .nothing { try? await Task.sleep(nanoseconds: 50_000_000) }
        XCTAssertEqual(phases, [.tap, .listening, .nothing], "one tap is enough") // no real recorder here, so nothing was said
        XCTAssertEqual(starts, 2)
        talk.tapped()
        try? await Task.sleep(nanoseconds: 300_000_000)
        XCTAssertEqual(starts, 2, "the offer is used up")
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

    /// iOS closed the app in the middle of it: nothing may say "listening" or "sending" for hours.
    func testAStateNobodyUpdatesStopsBeingTrue() {
        func seen(_ phase: TalkPhase) -> TalkPhase { TalkActivityAttributes.ContentState(phase: phase, since: Date()).seen(stale: true).phase }
        XCTAssertEqual(seen(.listening), .kept)
        XCTAssertEqual(seen(.sending), .kept)
        XCTAssertEqual(seen(.tap), .nothing)
        XCTAssertEqual(seen(.kept), .kept)
        for phase in [TalkPhase.listening, .sending, .tap] { XCTAssertNotNil(TalkCenter.holds(phase), "\(phase)") }
        XCTAssertGreaterThan(TalkCenter.holds(.listening) ?? 0, SpeechEnd.longest)
    }

    func testWithoutACompanyItSaysSoFirst() async {
        let model = AppModel(store: MemoryStore(), connector: FakeRelay())
        defer { model.closeConnection(); model.teller.front(false); model.bridge.unload() }
        let missing = await TalkCenter.shared.missing(model)
        XCTAssertEqual(missing, .company)
    }

    func testTheSwitchStartsOff() {
        XCTAssertFalse(VoiceInbox.sendsWhileLockedDefault)
    }

    func testThePageOpensTheSetup() {
        let model = AppModel(store: MemoryStore(), connector: FakeRelay())
        defer { model.closeConnection(); model.teller.front(false); model.bridge.unload() }
        model.start(arguments: ["Autark", "-AutarkScreen", "hey"])
        XCTAssertEqual(model.showingHeyAutark, AppModel.hasHeyAutark)
        model.closeHeyAutark()
        XCTAssertFalse(model.showingHeyAutark)
    }
}
