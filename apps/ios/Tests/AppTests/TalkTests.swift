// Owns: "Talk to Autark" as the app builds it: the sentences for every state in both languages, the six steps with Apple's names, the
// tones, what a refused microphone leads to and when a tap may still start a recording, the page's way to the setup, and that nothing is
// recorded or shown as sent without consent. The microphone itself, the locked iPhone and Vocal Shortcuts exist only on a real iPhone.
import XCTest
import AVFoundation
import Combine
import UIKit
@testable import Autark
@testable import AutarkCore

/// An iPhone with a company, consent and the microphone permission, Autark in the background, and nothing real behind it.
@MainActor
private final class Rig {
    static let offered = "autark.talk.offered"
    let center: FakeCenter, model: AppModel, root: URL
    var phone = TalkCenter.Phone()
    private(set) var phases = [TalkPhase]()
    private var watch: AnyCancellable?

    init() throws {
        let relay = FakeRelay(), company = FakeCompany(), store = MemoryStore(), center = FakeCenter()
        let root = FileManager.default.temporaryDirectory.appendingPathComponent("autark-talk-\(UUID().uuidString)", isDirectory: true)
        self.center = center
        self.root = root
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
        try "<!doctype html><title>Autark</title>".write(to: root.appendingPathComponent("index.html"), atomically: true, encoding: .utf8)
        let pc = FakeRelay.Pc(seed: Bytes(repeating: 0x22, count: 32), company: company), own = Bytes(repeating: 0x31, count: 32)
        relay.addPc(pc)
        relay.attachPcs = [pc.attachRow]
        _ = Companies(store: store).add(Paired(relay: "wss://relay.test/autark", seed: Crypto.b64url(own), deviceId: "dev_phone",
                                               pcs: Paired.pcsOf([pc.attachRow] as [Any]), company: company.membership(phoneSeed: own)))
        model = AppModel(store: store, connector: relay, notices: center, ui: PhoneUi(shipped: BundleUi(root: root), dir: root.appendingPathComponent("fetched"), keys: []))
        model.aiConsent.set(.agreed)
        model.start(arguments: [])
        UserDefaults.standard.removeObject(forKey: Rig.offered)
        phone.place = { .background }
        phone.allowed = { true }
        phone.activity = { _ in nil } // the simulator would really show one, as the test app is in front, and then no notice comes
        phone.model = { [model] in model }
    }

    /// Made once `phone` is as the test wants it.
    func talk() -> TalkCenter {
        let talk = TalkCenter(folder: root.appendingPathComponent("box", isDirectory: true), phone: phone)
        watch = talk.$state.compactMap { $0?.phase }.sink { [weak self] in self?.phases.append($0) }
        return talk
    }

    func wait(_ done: () -> Bool) async -> Bool {
        let end = Date().addingTimeInterval(30)
        while Date() < end, !done() { try? await Task.sleep(nanoseconds: 50_000_000) }
        return done()
    }

    func close() {
        watch?.cancel()
        UserDefaults.standard.removeObject(forKey: Rig.offered)
        model.closeConnection(); model.teller.front(false); model.bridge.unload()
        try? FileManager.default.removeItem(at: root)
    }
}

/// A microphone that iOS gave: it hears `level` until it is stopped, or until iOS ends it after `ends` seconds.
private final class FakeRecorder: AVAudioRecorder {
    private var level: Float = -20
    private var ends = TimeInterval.infinity
    private var runs = true
    private let begun = Date()

    static func at(_ file: URL, level: Float = -20, ends: TimeInterval = .infinity) throws -> FakeRecorder {
        let made = try FakeRecorder(url: file, settings: [AVFormatIDKey: kAudioFormatLinearPCM, AVSampleRateKey: 16_000, AVNumberOfChannelsKey: 1])
        made.level = level
        made.ends = ends
        return made
    }

    override var isRecording: Bool { runs && currentTime < ends }
    override var currentTime: TimeInterval { Date().timeIntervalSince(begun) }
    override func updateMeters() {}
    override func averagePower(forChannel channelNumber: Int) -> Float { level }
    override func stop() { runs = false }
}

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

    // MARK: the microphone

    /// A real iPhone refused every start from the background without it.
    func testTheMicrophoneMixesWithOthers() {
        XCTAssertTrue(TalkMic.sessionOptions.contains(.mixWithOthers))
    }

    /// Without the permission iOS does not refuse, it "records" pure silence: so nothing is even tried, and the person hears what to do.
    func testWithoutThePermissionNothingIsRecorded() async throws {
        let rig = try Rig()
        defer { rig.close() }
        var tries = 0
        rig.phone.allowed = { false }
        rig.phone.mic = { TalkMic(attempt: { _ in tries += 1; return nil }) }
        let talk = rig.talk()

        try await talk.talk()
        XCTAssertEqual(rig.phases, [.mic])
        XCTAssertEqual(tries, 0, "iOS was not asked for the microphone")
        XCTAssertEqual(rig.center.shown.map(\.title), [TalkWords.title(.mic)])
        XCTAssertEqual(rig.center.shown.first?.body, TalkWords.detail(.mic))
        XCTAssertTrue(talk.box.waiting().isEmpty)
        XCTAssertFalse(TalkCenter.offerHolds(UserDefaults.standard.double(forKey: Rig.offered), now: Date().timeIntervalSince1970), "a tap would not help here")
    }

    /// While Autark is closed iOS shows no Live Activity ("Target is not foreground"): it records all the same, and a notice says so.
    func testARefusedLiveActivityNeverStopsTheRecording() async throws {
        let rig = try Rig()
        defer { rig.close() }
        var asked = 0, relevance = 0.0, recorder: FakeRecorder?
        rig.phone.activity = { content in
            asked += 1
            relevance = content.relevanceScore
            throw AutarkError("Target is not foreground")
        }
        rig.phone.mic = { TalkMic(attempt: { file in recorder = try FakeRecorder.at(file); return recorder }) }
        let talk = rig.talk()

        try await talk.talk()
        XCTAssertGreaterThan(asked, 0)
        XCTAssertGreaterThan(relevance, 0, "an agent's activity, begun earlier, must not hide it")
        XCTAssertEqual(rig.center.shown.map(\.title), [TalkWords.title(.listening)])
        try? await Task.sleep(nanoseconds: 1_500_000_000)
        XCTAssertEqual(rig.phases, [.listening])
        XCTAssertEqual(recorder?.isRecording, true)

        talk.stop(keep: false)
        let ended = await rig.wait { talk.state == nil }
        XCTAssertTrue(ended)
        XCTAssertEqual(recorder?.isRecording, false, "Discard switches the microphone off")
        XCTAssertTrue(talk.box.waiting().isEmpty)
    }

    /// Autark is opened while it still listens: the Live Activity with Done and Discard is asked for again, and the notice goes – also
    /// when it is opened in the very moment the notice came, before the listening itself began.
    func testOpenedWhileListeningTheLiveActivityIsAskedForAgain() async throws {
        let rig = try Rig()
        defer { rig.close() }
        var place = UIApplication.State.background, asked = 0, recorder: FakeRecorder?
        rig.phone.place = { place }
        rig.phone.activity = { _ in asked += 1; throw AutarkError("Target is not foreground") }
        rig.phone.mic = { TalkMic(attempt: { file in recorder = try FakeRecorder.at(file); return recorder }) }
        let talk = rig.talk()

        try await talk.talk()
        let begun = talk.state?.since, closed = rig.center.closed.count
        XCTAssertEqual(asked, 1)
        XCTAssertEqual(rig.center.shown.map(\.title), [TalkWords.title(.listening)])

        place = .active
        let gone = await rig.wait { rig.center.closed.count > closed }
        XCTAssertTrue(gone, "a notice would go on saying Listening")
        XCTAssertEqual(rig.center.closed.last, Notifier.talkTag)
        XCTAssertEqual(asked, 2)
        XCTAssertEqual(talk.state?.phase, .listening)
        XCTAssertEqual(talk.state?.since, begun, "it counts on")
        XCTAssertEqual(recorder?.isRecording, true)
        try? await Task.sleep(nanoseconds: 500_000_000)
        XCTAssertEqual(asked, 2, "asked for once more, not over and over")

        talk.stop(keep: false)
        let ended = await rig.wait { talk.state == nil }
        XCTAssertTrue(ended)
    }

    // MARK: iOS refuses the microphone (on real iPhones often while the app is still in the background)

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
        let rig = try Rig()
        defer { rig.close() }
        var place = UIApplication.State.background, starts = 0
        rig.phone.place = { place }
        rig.phone.mic = {
            starts += 1
            let refused = starts == 1 // the tap's gets the microphone; iOS ends that recording after a second in which nobody spoke
            return TalkMic(attempt: { file in refused ? nil : try FakeRecorder.at(file, level: -60, ends: 1) })
        }
        let talk = rig.talk()

        try await talk.talk()
        XCTAssertEqual(rig.phases, [.tap], "it never said that it listens")
        XCTAssertEqual(rig.center.shown.count, 1)
        XCTAssertEqual(rig.center.shown.first?.title, TalkWords.title(.tap))
        XCTAssertEqual(rig.center.shown.first?.url, "autark://talk")
        XCTAssertEqual(rig.center.shown.first?.sound, TalkLook.tapSound)
        XCTAssertEqual(rig.center.shown.first?.silent, false)
        XCTAssertTrue(talk.box.waiting().isEmpty, "an empty recording is not kept")

        place = .active
        talk.tapped()
        talk.tapped() // iOS can hand the same tap over twice
        _ = await rig.wait { rig.phases.last == .nothing }
        XCTAssertEqual(rig.phases, [.tap, .listening, .nothing], "one tap is enough")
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
