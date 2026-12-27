// Owns: the rules of a spoken request ("Talk to Autark"): no recording without consent to the current text; one spoken to a locked
// iPhone stays until Autark is opened, unless the switch lets it go; a lost answer makes no second to-do; nothing disappears before
// the PC took it; and in the App Store build this folder is the only way a recording leaves. Invented contents only.
import XCTest
@testable import AutarkCore

/// Two seconds of a made-up recording as the recorder writes it; `sizes` false: iOS ended the app before it wrote them.
func madeUpWav(seconds: Int = 2, sizes: Bool = true) -> Bytes {
    func u32(_ v: Int) -> Bytes { (0..<4).map { UInt8(truncatingIfNeeded: v >> (8 * $0)) } }
    let sound = Bytes(repeating: 7, count: seconds * 32_000)
    var out = Bytes("RIFF".utf8) + u32(sizes ? 36 + sound.count : 0) + Bytes("WAVEfmt ".utf8) + u32(16)
    out += [1, 0, 1, 0] + u32(16_000) + u32(32_000) + [2, 0, 16, 0]
    out += Bytes("data".utf8) + u32(sizes ? sound.count : 0) + sound
    return out
}

final class VoiceInboxTests: XCTestCase {
    private var folders = [URL]()

    override func tearDown() {
        for folder in folders { try? FileManager.default.removeItem(at: folder) }
        folders = []
        super.tearDown()
    }

    private func newBox() -> VoiceInbox {
        let folder = URL(fileURLWithPath: NSTemporaryDirectory()).appendingPathComponent("autark-voice-\(UUID().uuidString)")
        folders.append(folder)
        return VoiceInbox(folder: folder)
    }

    private func answered(_ answer: AiConsent.Answer? = .agreed) -> AiConsent {
        let consent = AiConsent(store: MemoryStore())
        if let answer { consent.set(answer) }
        return consent
    }

    /// A finished recording in `box`.
    @discardableResult
    private func spoken(_ box: VoiceInbox, locked: Bool, now: Int64 = 1) throws -> VoiceInbox.Take {
        let (take, sound) = try box.begin(consent: answered(), locked: locked, readableLocked: false, now: now)
        try Data(madeUpWav()).write(to: sound)
        box.finish(take, seconds: 2)
        return take
    }

    // MARK: consent

    func testNothingIsRecordedWithoutConsentToTheCurrentText() {
        let old = MemoryStore()
        old.put("ai.consent", "1:agreed") // agreed to the text that did not name recordings
        for consent in [answered(nil), answered(.declined), AiConsent(store: old)] {
            let box = newBox()
            XCTAssertThrowsError(try box.begin(consent: consent, locked: false, readableLocked: false))
            XCTAssertFalse(FileManager.default.fileExists(atPath: box.folder.path), "not even a folder")
        }
    }

    func testAWithdrawalStopsWhatWaits() throws {
        let box = newBox()
        let take = try spoken(box, locked: false)
        let caller = RecordingCaller()
        XCTAssertEqual(box.send(caller, .opened, consent: answered(.declined), alsoWhileLocked: true), [])
        XCTAssertTrue(caller.calls.isEmpty)
        XCTAssertEqual(box.waiting().map(\.id), [take.id])
    }

    // MARK: locked and unlocked

    func testTheSwitchIsOffAtFirst() { XCTAssertFalse(VoiceInbox.sendsWhileLockedDefault) }

    func testSpokenUnlockedGoesAsSoonAsADeviceAnswers() throws {
        let box = newBox()
        let take = try spoken(box, locked: false)
        let caller = RecordingCaller()
        XCTAssertEqual(box.send(caller, .linked, consent: answered(), alsoWhileLocked: false), [take.id])
        XCTAssertEqual(caller.methods, ["files.upload", "voice.transcribe", "tasks.addLine"])
        XCTAssertTrue(box.waiting().isEmpty)
        XCTAssertFalse(FileManager.default.fileExists(atPath: box.folder.appendingPathComponent(take.id).path), "the recording is gone from the iPhone")
    }

    func testSpokenLockedStaysUntilAutarkIsOpened() throws {
        let box = newBox()
        let locked = try spoken(box, locked: true, now: 1)
        let unlocked = try spoken(box, locked: false, now: 2)
        let caller = RecordingCaller()
        XCTAssertEqual(box.send(caller, .linked, consent: answered(), alsoWhileLocked: false), [unlocked.id], "a later request does not take it along")
        XCTAssertEqual(box.waiting().map(\.id), [locked.id])
        XCTAssertEqual(caller.calls.filter { $0.0 == "tasks.addLine" }.count, 1)
        XCTAssertEqual(box.send(caller, .opened, consent: answered(), alsoWhileLocked: false), [locked.id])
        XCTAssertTrue(box.waiting().isEmpty)
    }

    func testTheSwitchLetsALockedOneGo() throws {
        let box = newBox()
        let take = try spoken(box, locked: true)
        XCTAssertEqual(box.send(RecordingCaller(), .linked, consent: answered(), alsoWhileLocked: true), [take.id])
    }

    // MARK: companies

    func testARecordingGoesOnlyToTheCompanyItWasSpokenFor() throws {
        let box = newBox()
        func spoken(for company: String, now: Int64) throws -> VoiceInbox.Take {
            let (take, sound) = try box.begin(consent: answered(), company: company, locked: false, readableLocked: false, now: now)
            try Data(madeUpWav()).write(to: sound)
            box.finish(take, seconds: 2)
            return take
        }
        let first = try spoken(for: "one", now: 1), second = try spoken(for: "two", now: 2)
        let caller = RecordingCaller()
        XCTAssertEqual(box.send(caller, .opened, consent: answered(), company: "two", alsoWhileLocked: true), [second.id])
        XCTAssertEqual(box.waiting().map(\.id), [first.id], "the other company's stays")
        box.forget(company: "two")
        XCTAssertEqual(box.waiting().map(\.id), [first.id])
        box.forget(company: "one")
        XCTAssertTrue(box.waiting().isEmpty, "a company that left the iPhone takes its recordings along")
    }

    // MARK: nothing twice, nothing lost

    func testALostAnswerIsRepeatedUnderTheSameClientId() throws {
        let box = newBox()
        let take = try spoken(box, locked: false)
        let caller = RecordingCaller()
        caller.failOn = "tasks.addLine" // the PC made the to-do, its answer never came
        XCTAssertEqual(box.send(caller, .linked, consent: answered(), alsoWhileLocked: false), [])
        XCTAssertEqual(box.waiting().map(\.id), [take.id], "kept until the PC answered")
        caller.failOn = nil
        // also after a restart of the app
        XCTAssertEqual(VoiceInbox(folder: box.folder).send(caller, .linked, consent: answered(), alsoWhileLocked: false), [take.id])
        let ids = caller.calls.filter { $0.0 == "tasks.addLine" }.map { Json.str($0.1, "clientId") }
        XCTAssertEqual(ids, [take.clientId, take.clientId])
    }

    func testTheWordsBecomeTheTask() throws {
        let box = newBox()
        try spoken(box, locked: false)
        let caller = SpeakingCaller(words: " Call the garage tomorrow ")
        XCTAssertEqual(box.send(caller, .linked, consent: answered(), alsoWhileLocked: false).count, 1)
        let line = try XCTUnwrap(caller.lines.last)
        XCTAssertEqual(Json.str(line, "text"), "Call the garage tomorrow")
        XCTAssertNil(line["attachments"])
        XCTAssertEqual(Json.str(line, "from"), "phone")
    }

    func testARecordingNobodyCouldHearGoesAsTheRecording() throws {
        let box = newBox()
        try spoken(box, locked: false)
        let caller = SpeakingCaller(words: nil)
        box.send(caller, .linked, consent: answered(), alsoWhileLocked: false)
        XCTAssertEqual((caller.lines.last?["attachments"] as? [Any])?.count, 1)
    }

    // MARK: Siri's words instead of a recording

    private func written(_ box: VoiceInbox, _ words: String, locked: Bool, company: String? = nil) throws -> VoiceInbox.Take {
        let (take, _) = try box.begin(consent: answered(), company: company, locked: locked, readableLocked: false, now: 1)
        try box.finish(take, words: words)
        return take
    }

    /// The text goes as a task of its own words: no file goes up and nobody has to hear anything.
    func testSirisWordsGoAsTheTaskUnderTheSameRule() throws {
        let box = newBox(), pc = SpeakingCaller(words: "never asked")
        let take = try written(box, "Kauf Milch", locked: true)
        XCTAssertNil(take.seconds)
        box.tidy()
        XCTAssertEqual(box.waiting(), [take], "tidying up at the start of the app leaves it alone")
        XCTAssertEqual(box.send(pc, .linked, consent: answered(), alsoWhileLocked: false), [])
        XCTAssertEqual(box.send(pc, .opened, consent: answered(.declined), alsoWhileLocked: false), [])
        XCTAssertTrue(pc.methods.isEmpty)
        XCTAssertEqual(box.send(pc, .opened, consent: answered(), alsoWhileLocked: false), [take.id])
        XCTAssertEqual(pc.methods, ["tasks.addLine"])
        XCTAssertEqual(Json.str(pc.lines[0], "text"), "Kauf Milch")
        XCTAssertEqual(Json.str(pc.lines[0], "clientId"), take.clientId)
        XCTAssertEqual(Json.str(pc.lines[0], "from"), "phone")
        XCTAssertFalse(box.has(take))
    }

    func testSirisWordsAreNeverLostAndGoOnlyToTheirCompany() throws {
        let box = newBox(), pc = SpeakingCaller(words: nil)
        let take = try written(box, "Buy milk", locked: false, company: "co_1")
        XCTAssertEqual(box.send(pc, .linked, consent: answered(), company: "co_2", alsoWhileLocked: false), [])
        pc.refuse = take.clientId
        XCTAssertEqual(box.send(pc, .linked, consent: answered(), company: "co_1", alsoWhileLocked: false), [])
        XCTAssertTrue(box.has(take), "no answer: it stays")
        pc.refuse = nil
        XCTAssertEqual(VoiceInbox(folder: box.folder).send(pc, .linked, consent: answered(), company: "co_1", alsoWhileLocked: false), [take.id], "also after a restart")
        XCTAssertEqual(Json.str(pc.lines.last ?? [:], "clientId"), take.clientId, "a repeat is the same task for the PC")
    }

    func testOneThatFailsDoesNotHoldUpTheNext() throws {
        let box = newBox()
        let first = try spoken(box, locked: false, now: 1)
        let second = try spoken(box, locked: false, now: 2)
        let caller = SpeakingCaller(words: "Hello")
        caller.refuse = first.clientId
        XCTAssertEqual(box.send(caller, .linked, consent: answered(), alsoWhileLocked: false), [second.id])
        XCTAssertEqual(box.waiting().map(\.id), [first.id])
    }

    func testARunningRecordingIsNotSent() throws {
        let box = newBox()
        let (take, sound) = try box.begin(consent: answered(), locked: false, readableLocked: false)
        try Data(madeUpWav()).write(to: sound)
        let caller = RecordingCaller()
        XCTAssertEqual(box.send(caller, .opened, consent: answered(), alsoWhileLocked: true), [])
        XCTAssertTrue(caller.calls.isEmpty)
        box.finish(take, seconds: 2)
        XCTAssertEqual(box.waiting().first?.seconds, 2)
    }

    func testWhatBrokeOffBeforeTheMicrophoneStartedIsTidiedAway() throws {
        let box = newBox()
        let (take, _) = try box.begin(consent: answered(), locked: false, readableLocked: false)
        box.finish(take, seconds: 1)
        let kept = try spoken(box, locked: true, now: 5)
        box.tidy()
        XCTAssertEqual(box.waiting().map(\.id), [kept.id])
    }

    func testAFileWhoseSizesWereNeverWrittenIsPutRight() {
        XCTAssertEqual(WavFile.whole(madeUpWav(sizes: false)), madeUpWav())
        XCTAssertEqual(WavFile.whole(madeUpWav()), madeUpWav())
        XCTAssertEqual(WavFile.seconds(madeUpWav(seconds: 3)), 3)
        XCTAssertEqual(WavFile.whole([1, 2, 3]), [1, 2, 3])
        XCTAssertNil(WavFile.seconds([1, 2, 3]))
    }

    // MARK: the App Store build

    #if APP_STORE
    /// This folder is the only way: the same recording as any other draft is still refused, before any call.
    func testAnyOtherRecordingIsStillRefused() throws {
        let caller = RecordingCaller()
        let sound = OutFile(name: "sound.wav", mime: "audio/wav", data: madeUpWav())
        XCTAssertThrowsError(try QuickSend.post(caller, text: "", files: [sound], clientId: "ios-1"))
        XCTAssertThrowsError(try QuickSend.store(caller, sound, chat: nil))
        XCTAssertThrowsError(try QuickSend.send(caller, chat: ChatRef(id: "c_1", title: "Alex"), text: "", files: [sound], clientId: "ios-1"))
        let shared = ShareInbox(folder: newBox().folder)
        XCTAssertThrowsError(try shared.put(chat: nil, text: "", files: [sound]))
        XCTAssertTrue(caller.calls.isEmpty)
        // the page's own calls too
        for (method, params) in [("voice.transcribe", [:]), ("files.upload", ["name": "sound.wav", "mime": "audio/wav"])] as [(String, JSONObject)] {
            XCTAssertNotNil(StoreVoicePolicy.refusal(for: ["id": 1, "method": method, "params": params]), method)
        }
    }

    /// And a text draft still waits for the tap on Send, whatever goes out from here.
    func testAnotherDraftStillWaitsForSend() throws {
        let voice = newBox()
        try spoken(voice, locked: false)
        let shared = ShareInbox(folder: newBox().folder)
        let draft = try shared.put(chat: nil, text: "A draft", files: [])
        let caller = RecordingCaller()
        voice.send(caller, .opened, consent: answered(), alsoWhileLocked: true)
        XCTAssertEqual(shared.sendAll(caller), 0)
        XCTAssertEqual(shared.posts(), [draft])
        XCTAssertEqual(caller.calls.filter { $0.0 == "tasks.addLine" }.count, 1)
    }
    #endif
}

/// A PC that hears `words` (nil: it cannot hear) and refuses the line with the client id `refuse`.
final class SpeakingCaller: RpcCaller {
    private let words: String?
    var refuse: String?
    var lines = [JSONObject]()
    private(set) var methods = [String]()
    init(words: String?) { self.words = words }

    func request(_ method: String, _ params: JSONObject, timeoutMs: Int) throws -> Any? {
        methods.append(method)
        switch method {
        case "voice.transcribe":
            guard let words else { throw AutarkError("cannot hear") }
            return ["text": words] as JSONObject
        case "tasks.addLine":
            if let refuse, Json.str(params, "clientId") == refuse { throw AutarkError("refused") }
            lines.append(params)
            return ["ok": true] as JSONObject
        default: return ["id": "f1", "name": "x.wav", "mime": "audio/wav", "size": 3] as JSONObject
        }
    }
}

final class SpeechEndTests: XCTestCase {
    /// Runs the loudness of each tenth of a second; returns the verdict that ended it and when.
    private func run(_ levels: [Float]) -> (SpeechEnd.Verdict, Double) {
        var end = SpeechEnd()
        for (index, level) in levels.enumerated() {
            let verdict = end.hear(level, at: Double(index) / 10)
            if verdict != .goOn { return (verdict, Double(index) / 10) }
        }
        return (.goOn, Double(levels.count) / 10)
    }
    private func tenths(_ seconds: Double, _ level: Float) -> [Float] { Array(repeating: level, count: Int(seconds * 10)) }
    /// Speech: loud with a short dip to the room's level every half second.
    private func speech(_ seconds: Double, loud: Float, room: Float) -> [Float] { (0..<Int(seconds * 10)).map { $0 % 5 == 4 ? room : loud } }

    func testItEndsTwoSecondsAfterTheLastWord() {
        let (verdict, at) = run(tenths(1, -55) + speech(4, loud: -25, room: -55) + tenths(10, -55))
        XCTAssertEqual(verdict, .finished)
        XCTAssertEqual(at, 6.8, accuracy: 0.3)
    }

    func testAPauseInMidSentenceDoesNotEndIt() {
        let (verdict, at) = run(tenths(1, -55) + speech(2, loud: -25, room: -55) + tenths(1.5, -55) + speech(2, loud: -25, room: -55) + tenths(5, -55))
        XCTAssertEqual(verdict, .finished)
        XCTAssertGreaterThan(at, 8)
    }

    func testSomeoneWhoSpeaksAtOnceIsHeard() {
        XCTAssertEqual(run(speech(3, loud: -25, room: -50) + tenths(5, -50)).0, .finished)
    }

    func testOneWordAtOnceIsHeard() {
        XCTAssertEqual(run(tenths(0.5, -25) + tenths(5, -50)).0, .finished)
    }

    func testALoudRoomAloneIsNothingSaid() {
        XCTAssertEqual(run(tenths(10, -32)).0, .nothingSaid)
    }

    func testAVoiceInALoudRoomIsHeardLateToo() {
        let (verdict, at) = run(tenths(5, -32) + speech(3, loud: -12, room: -32) + tenths(10, -32))
        XCTAssertEqual(verdict, .finished)
        XCTAssertGreaterThan(at, 8)
    }

    func testSilenceAndAKnockAreNothingSaid() {
        XCTAssertEqual(run(tenths(10, -160)).0, .nothingSaid)
        XCTAssertEqual(run(tenths(1, -55) + [-20] + tenths(10, -55)).0, .nothingSaid)
    }

    func testANoisyCarEndsToo() {
        let (verdict, at) = run(tenths(1, -32) + speech(4, loud: -12, room: -32) + tenths(20, -32))
        XCTAssertEqual(verdict, .finished)
        XCTAssertLessThan(at, 13)
    }

    func testAnEndlessSoundStopsAtTheLongestLength() {
        let (verdict, at) = run(speech(200, loud: -20, room: -50))
        XCTAssertEqual(verdict, .longest)
        XCTAssertEqual(at, 120, accuracy: 0.2)
    }
}
