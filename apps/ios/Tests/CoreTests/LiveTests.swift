// Wave 2 (21.11.2026): the Live Activity's content (LiveState), Android's phone-use rules (UseState, SayChoices), the responder that
// answers say/done and turns the person's buttons into phoneUse.control, the app's own calls on the one link (UseLink over PageLink)
// against a fake device, the
// Live Activity token report (phone.liveToken), and the quick sends (chats.list, files.upload/uploadChunk, messages.send, the share
// inbox). Everything runs on Linux too.
import XCTest
@testable import AutarkCore

// MARK: fakes

/// A clock and a timer the test moves by hand.
final class ManualTime {
    var now: Int64 = 1_766_345_678_901
    private var timers = [(at: Int64, work: () -> Void)]()

    func after(_ ms: Int, _ work: @escaping () -> Void) { timers.append((now + Int64(ms), work)) }

    func advance(_ ms: Int64) {
        now += ms
        let due = timers.filter { $0.at <= now }
        timers.removeAll { $0.at <= now }
        for timer in due { timer.work() }
    }
}

/// A RpcCaller that answers from a table and records the calls.
final class FakeCaller: RpcCaller {
    let chatCompany: String? = "demo"
    var calls = [(String, JSONObject)]()
    var answers = [String: Any]()
    var failOn: String?

    func request(_ method: String, _ params: JSONObject, timeoutMs: Int) throws -> Any? {
        calls.append((method, params))
        if method == failOn { throw AutarkError("refused") }
        if method == "session.info" { return ["kind": "device"] as JSONObject }
        if method == "files.upload" { return ["id": "f\(calls.count)", "name": Json.str(params, "name") ?? "", "mime": Json.str(params, "mime") ?? "", "size": 3, "width": 10, "height": 20] as JSONObject }
        if method == "files.uploadChunk" {
            return params["final"] as? Bool == true ? ["received": 1, "file": ["id": "big", "name": "big.png", "mime": "image/png", "size": 5_000_000] as JSONObject] as JSONObject : ["received": 1] as JSONObject
        }
        return answers[method] ?? ["id": "m1"] as JSONObject
    }
}

final class LiveTests: XCTestCase {
    // MARK: LiveState

    func testLiveStateWritesTheContractKeys() throws {
        let state = LiveState(job: "run_1", by: "Juri", line: "Opening Settings", ask: true, buttons: ["Ja", "Später"], state: .asking, at: 1_766_345_678_901)
        let data = try JSONEncoder().encode(state)
        let object = try Json.object(String(decoding: data, as: UTF8.self))
        XCTAssertEqual(Set(object.keys), ["job", "by", "line", "ask", "buttons", "state", "at"])
        XCTAssertEqual(Json.str(object, "state"), "asking")
        XCTAssertEqual(object["at"] as? Double, 1_766_345_678_901)
        XCTAssertEqual(try JSONDecoder().decode(LiveState.self, from: data), state)
        XCTAssertEqual(LiveState.from(state.json), state)
        XCTAssertEqual(Json.write(state.json), #"{"ask":true,"at":1766345678901,"buttons":["Ja","Später"],"by":"Juri","job":"run_1","line":"Opening Settings","state":"asking"}"#)
    }

    func testLiveStateReadsAPartialPushAndKeepsTheLimits() throws {
        let partial = try JSONDecoder().decode(LiveState.self, from: Data(#"{"line":"  hi\n there ","state":"weird","at":12.0}"#.utf8))
        XCTAssertEqual(partial.line, "hi there")
        XCTAssertEqual(partial.state, .working)
        XCTAssertEqual(partial.at, 12)
        XCTAssertEqual(partial.buttons, [])
        XCTAssertFalse(partial.ask)
        let long = LiveState(job: String(repeating: "j", count: 80), by: String(repeating: "b", count: 70), line: String(repeating: "x", count: 200),
                             buttons: (1...12).map { "button \($0) " + String(repeating: "y", count: 50) }, state: .working, at: 0)
        XCTAssertEqual(long.job.count, 64)
        XCTAssertEqual(long.by.count, 60)
        XCTAssertEqual(long.line.count, 120)
        XCTAssertTrue(long.line.hasSuffix("…"))
        XCTAssertEqual(long.buttons.count, 8)
        XCTAssertTrue(long.buttons.allSatisfy { $0.count == 40 && $0.hasSuffix("…") })
        XCTAssertEqual(long.headline, String(repeating: "b", count: 59) + "… is using this phone")
        XCTAssertEqual(LiveState(job: "", by: "", line: "", state: .paused, at: 0).headline, "Autark is using this phone")
        XCTAssertTrue(LiveState(job: "", by: "", line: "", state: .paused, at: 0).controls)
        XCTAssertFalse(LiveState(job: "", by: "", line: "", state: .asking, at: 0).controls)
    }

    func testOnlyWorkingGetsOld() {
        let working = LiveState(job: "run_1", by: "Juri", line: "Opening Settings", state: .working, at: 5)
        XCTAssertEqual(working.seen(stale: false), working)
        let silent = working.seen(stale: true)
        XCTAssertEqual(silent, LiveState(job: "run_1", by: "Juri", line: "", state: .silent, at: 5))
        XCTAssertEqual(silent.headline, "Juri was using this phone")
        XCTAssertFalse(silent.controls, "its buttons would reach no run")
        for phase in [LiveState.Phase.asking, .paused, .ended] {
            let other = LiveState(job: "run_1", by: "Juri", line: "?", ask: phase == .asking, buttons: ["Yes"], state: phase, at: 5)
            XCTAssertEqual(other.seen(stale: true), other)
        }
    }

    // MARK: Android's rules

    func testSayChoicesAreAndroids() {
        XCTAssertEqual(SayChoices.of(nil, ask: true), ["✓"])
        XCTAssertEqual(SayChoices.of(nil, ask: false), [])
        XCTAssertEqual(SayChoices.of(["  Ja ", "✕", "Ja", "Nein  bitte", 3] as [Any], ask: false), ["Ja", "Nein bitte"])
        XCTAssertEqual(SayChoices.of(["✕"] as [Any], ask: true), [])
        XCTAssertTrue(SayChoices.asks(["✕"] as [Any], ask: false))
        XCTAssertFalse(SayChoices.asks([] as [Any], ask: false))
        XCTAssertEqual(SayChoices.of((1...10).map { "b\($0)" } as [Any], ask: false).count, 8)
        XCTAssertEqual(SayChoices.answer("✓"), "yes")
        XCTAssertEqual(SayChoices.answer("✕"), "no")
        XCTAssertEqual(SayChoices.answer("Später"), "Später")
    }

    func testUseStatePauseEndAndAgree() {
        let rules = UseState()
        XCTAssertNil(rules.step("a"))
        XCTAssertTrue(rules.pause())
        XCTAssertEqual(rules.step("a")?.code, "paused")
        XCTAssertTrue(rules.resume())
        XCTAssertNil(rules.step("a"))
        XCTAssertTrue(rules.end("a"))
        XCTAssertEqual(rules.step("a")?.code, "ended")
        XCTAssertNil(rules.step("b"), "a new job runs after the Stop of the one before")
        XCTAssertEqual(rules.step("a")?.code, "ended", "the ended job stays refused")
        rules.agreed("a")
        XCTAssertNil(rules.step("a"), "✓ to its question gives the job back")
        XCTAssertEqual(UseState.ended, "The person ended my phone use for this task with ✕; this step did not run, and the phone stays theirs for this task. I finish it another way, or tell them in the chat what is left on the phone.")
    }

    // MARK: the responder

    private func responder(_ time: ManualTime) -> (PhoneUseResponder, Locked<[JSONObject]>, Locked<[JSONObject]>, Locked<[LiveState]>) {
        let replies = Locked<[JSONObject]>([])
        let controls = Locked<[JSONObject]>([])
        let shown = Locked<[LiveState]>([])
        let r = PhoneUseResponder(now: { time.now }, after: { ms, work in time.after(ms, work) })
        r.onReply = { reply in replies.with { $0.append(reply) } }
        r.onControl = { params in controls.with { $0.append(params) } }
        r.onShow = { state in shown.with { $0.append(state) } }
        return (r, replies, controls, shown)
    }

    private func say(_ id: String, _ text: String, job: String = "run_1", ask: Bool = false, buttons: [String]? = nil) -> PhoneUseResponder.Request {
        var args: JSONObject = ["text": text]
        if ask { args["ask"] = true }
        if let buttons = buttons { args["buttons"] = buttons as [Any] }
        return PhoneUseResponder.Request(id: id, op: "say", args: args, job: job, by: "Juri")
    }

    func testALineAnswersOkAndShowsWorking() {
        let time = ManualTime()
        let (r, replies, _, shown) = responder(time)
        r.handle(say("1", "Opening   Settings\n"))
        XCTAssertEqual(Json.write(replies.value.first), #"{"id":"1","result":{"ok":true}}"#)
        XCTAssertEqual(shown.value.last, LiveState(job: "run_1", by: "Juri", line: "Opening Settings", state: .working, at: time.now))
        XCTAssertEqual(r.current?.headline, "Juri is using this phone")
    }

    func testAQuestionWaitsForATapAndHoldsTheNextSteps() {
        let time = ManualTime()
        let (r, replies, _, shown) = responder(time)
        r.handle(say("1", "Darf ich die Mail senden?", ask: true))
        XCTAssertEqual(shown.value.last?.state, .asking)
        XCTAssertEqual(shown.value.last?.buttons, ["✓"])
        r.handle(say("2", "Sending"))
        r.handle(PhoneUseResponder.Request(id: "3", op: "tap", job: "run_1"))
        XCTAssertTrue(replies.value.isEmpty, "the question holds the steps after it")
        XCTAssertFalse(r.answer(job: "other", label: "✓"), "a tap on another job's activity does nothing")
        XCTAssertFalse(r.answer(job: "run_1", label: "Später"), "a label the question does not carry does nothing")
        XCTAssertTrue(r.answer(job: "run_1", label: "✓"))
        XCTAssertEqual(replies.value.map { Json.write($0) }, [
            #"{"id":"1","result":{"answer":"yes"}}"#,
            #"{"id":"2","result":{"ok":true}}"#,
            #"{"error":{"code":"bad_request","message":"Unknown step tap."},"id":"3"}"#,
        ])
        XCTAssertEqual(shown.value.last?.state, .working)
        XCTAssertEqual(shown.value.last?.line, "Sending")
        XCTAssertFalse(r.answer(job: "run_1", label: "✓"), "one answer per question")
    }

    func testOwnButtonsAndNoAndNone() {
        let time = ManualTime()
        let (r, replies, _, shown) = responder(time)
        r.handle(say("1", "Welche?", buttons: ["Morgen", "✕", "Heute"]))
        XCTAssertEqual(shown.value.last?.buttons, ["Morgen", "Heute"])
        XCTAssertTrue(r.answer(job: "run_1", label: "Heute"))
        r.handle(say("2", "Sicher?", ask: true))
        XCTAssertTrue(r.answer(job: "run_1", label: "✕"))
        r.handle(say("3", "Noch da?", ask: true))
        time.advance(59_999)
        XCTAssertEqual(replies.value.count, 2)
        time.advance(1)
        XCTAssertEqual(replies.value.map { Json.write($0) }, [
            #"{"id":"1","result":{"answer":"Heute"}}"#,
            #"{"id":"2","result":{"answer":"no"}}"#,
            #"{"id":"3","result":{"answer":"none"}}"#,
        ])
        XCTAssertEqual(shown.value.last?.state, .working)
        XCTAssertEqual(shown.value.last?.line, "Noch da?")
        XCTAssertFalse(shown.value.last?.ask ?? true)
    }

    func testPauseContinueAndStopGoToThePc() {
        let time = ManualTime()
        let (r, replies, controls, shown) = responder(time)
        XCTAssertFalse(r.pause(job: "run_1"), "no activity yet")
        r.handle(say("1", "Working"))
        XCTAssertTrue(r.pause(job: "run_1"))
        XCTAssertEqual(shown.value.last?.state, .paused)
        XCTAssertFalse(r.pause(job: "run_1"), "already paused")
        r.handle(say("2", "Still here"))
        XCTAssertEqual(Json.write(replies.value.last), #"{"id":"2","result":{"ok":true}}"#, "a plain line shows while paused (Android)")
        XCTAssertEqual(shown.value.last?.state, .paused)
        XCTAssertTrue(r.resume(job: "run_1"))
        XCTAssertEqual(shown.value.last?.state, .working)
        r.handle(say("3", "Darf ich?", ask: true))
        r.handle(say("4", "queued"))
        XCTAssertTrue(r.stop(job: "run_1"))
        XCTAssertEqual(controls.value.map { Json.write($0) }, [
            #"{"action":"pause","job":"run_1"}"#, #"{"action":"continue","job":"run_1"}"#, #"{"action":"stop","job":"run_1"}"#,
        ])
        XCTAssertEqual(replies.value.suffix(2).map { Json.str($0, "id") }, ["3", "4"])
        XCTAssertTrue(replies.value.suffix(2).allSatisfy { (($0["error"] as? JSONObject).flatMap { Json.str($0, "code") }) == "ended" })
        XCTAssertEqual(shown.value.last?.state, .ended)
        XCTAssertEqual(shown.value.last?.buttons, [])
        r.handle(say("5", "late line"))
        XCTAssertEqual((replies.value.last?["error"] as? JSONObject).flatMap { Json.str($0, "code") }, "ended", "a line of the ended job is refused")
        r.handle(say("6", "Neuer Lauf", job: "run_2"))
        XCTAssertEqual(Json.write(replies.value.last), #"{"id":"6","result":{"ok":true}}"#)
        XCTAssertEqual(shown.value.last?.job, "run_2")
        XCTAssertEqual(shown.value.last?.state, .working)
    }

    /// Stop ends the job the person saw, also when another one asked for a step since.
    func testStopEndsTheJobOnTheActivity() {
        let (r, replies, _, shown) = responder(ManualTime())
        r.handle(say("1", "Working"))
        r.handle(PhoneUseResponder.Request(id: "2", op: "shortcuts", job: "run_2"))
        XCTAssertEqual(shown.value.last?.job, "run_1")
        XCTAssertTrue(r.stop(job: "run_1"))
        r.handle(PhoneUseResponder.Request(id: "3", op: "shortcuts", job: "run_1"))
        XCTAssertEqual((replies.value.last?["error"] as? JSONObject).flatMap { Json.str($0, "code") }, "ended")
        r.handle(PhoneUseResponder.Request(id: "4", op: "shortcuts", job: "run_2"))
        XCTAssertNotNil(replies.value.last?["result"], "nobody stopped this one")
    }

    /// Stop with steps of two jobs waiting behind a question: the stopped job's hear `ended` (its next question is not asked), the other job's are done.
    func testStopLeavesTheOtherJobsWaitingSteps() {
        let (r, replies, _, shown) = responder(ManualTime())
        r.handle(say("1", "Darf ich?", ask: true))
        r.handle(say("2", "Working", job: "run_2"))
        r.handle(say("3", "Und das?", ask: true))
        XCTAssertTrue(r.stop(job: "run_1"))
        XCTAssertEqual(replies.value.map { Json.str($0, "id") }, ["1", "3", "2"])
        XCTAssertEqual(replies.value.map { ($0["error"] as? JSONObject).flatMap { Json.str($0, "code") } }, ["ended", "ended", nil])
        XCTAssertEqual(shown.value.last?.job, "run_2")
        XCTAssertEqual(shown.value.last?.state, .working)
    }

    /// Stop while a question runs out: the activity stays ended.
    func testNothingSaysWorkingAfterStop() {
        let time = ManualTime()
        let (r, replies, _, shown) = responder(time)
        r.handle(say("1", "Darf ich?", ask: true))
        r.onReply = { reply in replies.with { $0.append(reply) }; XCTAssertTrue(r.stop(job: "run_1")) }
        time.advance(Int64(PhoneUseResponder.askMs))
        XCTAssertEqual(replies.value.count, 1)
        XCTAssertEqual(shown.value.last?.state, .ended)
        XCTAssertEqual(r.current?.state, .ended)
        r.onReply = { _ in }
    }

    /// Another company opens: the activity of the one before ends, and its question answers nobody any more.
    func testLeavingACompanyEndsItsActivity() {
        let time = ManualTime()
        let (r, replies, _, shown) = responder(time)
        r.handle(say("1", "Darf ich?", ask: true))
        r.leave()
        XCTAssertEqual(shown.value.last?.state, .ended)
        let count = shown.value.count
        time.advance(Int64(PhoneUseResponder.askMs))
        r.handle(say("2", "late"))
        XCTAssertFalse(r.answer(job: "run_1", label: "✓"))
        XCTAssertTrue(replies.value.isEmpty)
        XCTAssertEqual(shown.value.count, count)
    }

    func testATapBeforeItsQuestionAnswersItWhenThePcSendsItAgain() {
        let time = ManualTime()
        let (r, replies, _, shown) = responder(time)
        XCTAssertFalse(r.answer(job: "run_7", label: "Di 14:30"), "no question yet: kept for the PC's resend")
        r.handle(say("q7", "Welcher Termin?", job: "run_7", buttons: ["Mo 9:00", "Di 14:30"]))
        XCTAssertEqual(Json.write(replies.value.last), #"{"id":"q7","result":{"answer":"Di 14:30"}}"#)
        XCTAssertEqual(shown.value.last?.state, .working)
        XCTAssertFalse(r.answer(job: "run_7", label: "✓"))
        time.advance(60_001)
        r.handle(say("q8", "Noch einmal?", job: "run_7", ask: true))
        XCTAssertEqual(shown.value.last?.state, .asking, "a tap older than 60 s answers nothing")
    }

    func testTheSameQuestionSentAgainIsAskedOnceAndAnsweredAgain() {
        let time = ManualTime()
        let (r, replies, _, shown) = responder(time)
        r.handle(say("q1", "Darf ich?", ask: true))
        let asked = shown.value.count
        r.handle(say("q1", "Darf ich?", ask: true)) // the PC sends it again: this phone attached anew
        XCTAssertEqual(shown.value.count, asked, "the waiting question is not shown again")
        XCTAssertTrue(r.answer(job: "run_1", label: "✓"))
        XCTAssertEqual(replies.value.map { Json.write($0) }, [#"{"id":"q1","result":{"answer":"yes"}}"#], "one question, one answer – no second ask after it")
        XCTAssertEqual(shown.value.last?.state, .working)
        r.handle(say("q1", "Darf ich?", ask: true)) // the answer went while the PC did not hear it: it asks once more
        XCTAssertEqual(replies.value.map { Json.write($0) }, [#"{"id":"q1","result":{"answer":"yes"}}"#, #"{"id":"q1","result":{"answer":"yes"}}"#])
        XCTAssertEqual(shown.value.last?.state, .working, "the person is not asked twice")
        r.handle(say("l1", "Sending"))
        r.handle(say("l1", "Sending"))
        XCTAssertEqual(replies.value.suffix(2).map { Json.write($0) }, [#"{"id":"l1","result":{"ok":true}}"#, #"{"id":"l1","result":{"ok":true}}"#])
    }

    func testDoneEndsTheActivityAndEmptySayIsRefused() {
        let time = ManualTime()
        let (r, replies, _, shown) = responder(time)
        r.handle(say("1", "   "))
        XCTAssertEqual((replies.value.last?["error"] as? JSONObject).flatMap { Json.str($0, "message") }, "phone.say needs a text.")
        r.handle(say("2", "Fertig gleich"))
        r.handle(PhoneUseResponder.Request(id: "3", op: "done", job: "run_1"))
        XCTAssertEqual(Json.write(replies.value.last), #"{"id":"3","result":{}}"#)
        XCTAssertEqual(shown.value.last?.state, .ended)
        XCTAssertEqual(shown.value.last?.line, "Fertig gleich")
        XCTAssertFalse(r.stop(job: "run_1"), "nothing left to stop")
        XCTAssertEqual(PhoneUseResponder.Request(["id": "x", "op": "say", "args": ["text": "a"] as JSONObject, "job": "j", "by": "b", "deviceId": "d"] as JSONObject)?.job, "j")
        XCTAssertNil(PhoneUseResponder.Request(["op": "say"] as JSONObject))
    }

    // MARK: UseLink on the one link (identity-sync P8: the app's frames share the page's channel)

    private func linked() throws -> (LinkRig, UseLink) {
        let r = try makeLinkRig()
        r.link.linked(r.channel, pc: "Studio PC", otherPc: true)
        return (r, UseLink(link: r.link, model: "iPhone 17 Pro", screen: (1206, 2622)))
    }

    func testUseLinkSubscribesAndAttachesWithoutPhoneUseAndTakesTheCompanysPcs() throws {
        let (r, use) = try linked()
        let pub = Crypto.ed25519Public(seed: Bytes(repeating: 5, count: 32))
        r.frames.attachPcs = [["fingerprint": Crypto.fingerprint(pub), "publicKey": Crypto.b64url(pub), "name": "Laptop", "deviceId": "dev_l"] as JSONObject]
        let pcs = Future<[Pc]>()
        use.onPcs = { pcs.complete($0) }
        use.start()
        defer { use.stop() }
        XCTAssertTrue(use.waitLinked(timeoutMs: 5_000))
        XCTAssertEqual(Json.write(r.frames.calls("events.subscribe").first), #"{"topics":["system"]}"#)
        XCTAssertEqual(Json.write(r.frames.calls("phoneUse.attach").first), #"{"model":"iPhone 17 Pro","ready":false,"screen":{"height":2622,"width":1206}}"#,
                       "exactly the keys the desktop's phoneUse.attach takes (additionalProperties: false)")
        XCTAssertEqual(try pcs.get(timeout: 3).map { $0.name }, ["Laptop"])
        XCTAssertTrue(r.frames.calls.allSatisfy { $0.id < 0 }, "the app's own ids are negative")
    }

    func testUseLinkServesTheDevicesStepsAndCarriesCalls() throws {
        let (r, use) = try linked()
        r.frames.answers["chats.list"] = { _ in [["id": "c1", "title": "Alex"] as JSONObject] as [Any] }
        r.frames.answers["messages.send"] = { _ in nil }
        let got = BlockingQueue<PhoneUseResponder.Request>()
        use.onRequest = { got.offer($0) }
        use.start()
        defer { use.stop() }
        XCTAssertTrue(use.waitLinked(timeoutMs: 5_000))
        let answer = Future<JSONObject?>()
        spawn("pc-step") { answer.complete(r.frames.call("phoneUse.request", ["id": "r1", "op": "say", "args": ["text": "Hallo"] as JSONObject, "job": "run_9", "by": "Mika"])) }
        let request = try XCTUnwrap(got.poll(timeout: 3))
        XCTAssertEqual(request.id, "r1")
        XCTAssertEqual(request.by, "Mika")
        use.reply(["id": "r1", "result": ["ok": true] as JSONObject])
        XCTAssertEqual(((try answer.get(timeout: 3))?["result"] as? JSONObject)?["ok"] as? Bool, true, "the reply goes back on the call that asked")
        let refused = r.frames.call("phoneUse.request", ["op": "say"])
        XCTAssertEqual(Json.str((refused?["error"] as? JSONObject) ?? [:], "code"), "bad_request", "a step without id is refused")
        XCTAssertEqual(QuickSend.chats(try use.request("chats.list", [:], timeoutMs: 3_000)), [ChatRef(id: "c1", title: "Alex")])
        XCTAssertThrowsError(try use.request("messages.send", [:], timeoutMs: 3_000)) { XCTAssertEqual(($0 as? AutarkError)?.message, "Not allowed here.") }
        XCTAssertTrue(use.forgetHere(timeoutMs: 3_000), "phone.forget: the device answered ok")
        XCTAssertEqual(r.frames.calls(UseLink.forgetMethod).count, 1)
    }

    func testUseLinkFailsWaitingCallsWhenTheLinkEndsAndAttachesAgainAtTheNext() throws {
        let (r, use) = try linked()
        r.frames.hold = ["chats.list"]
        let states = Locked<[Bool]>([])
        use.onLinked = { up in states.with { $0.append(up) } }
        use.start()
        defer { use.stop() }
        XCTAssertTrue(use.waitLinked(timeoutMs: 5_000))
        let failed = Future<String>()
        use.call("chats.list", [:]) { result in if case .failure(let error) = result { failed.complete(error.message) } }
        eventually(3, "the call at the device") { r.frames.calls("chats.list").count == 1 }
        r.link.channelClosed(r.channel)
        XCTAssertEqual(try failed.get(timeout: 3), UseLink.unlinked)
        r.link.unlinked()
        XCTAssertFalse(use.isLinked)
        let next = try makeLinkRig(pcSeed: Bytes(repeating: 0x29, count: 32))
        r.link.linked(next.channel, pc: "Laptop", otherPc: true) // the link takes another device: attach there
        eventually(5, "attached again") { r.frames.calls("phoneUse.attach").count == 2 }
        XCTAssertEqual(states.value.prefix(2), [true, false])
    }

    func testRespondersRepliesGoBackOverTheLink() throws {
        // a busy build machine needed more than the usual five seconds for this round trip; a passing run is as quick as before
        let (r, use) = try linked()
        let time = ManualTime()
        let responder = PhoneUseResponder(now: { time.now }, after: { ms, work in time.after(ms, work) })
        responder.onReply = { use.reply($0) }
        responder.onControl = { use.send("phoneUse.control", $0) }
        let shown = BlockingQueue<LiveState>()
        responder.onShow = { shown.offer($0) }
        use.onRequest = { responder.handle($0) }
        use.start()
        defer { use.stop() }
        XCTAssertTrue(use.waitLinked(timeoutMs: 20_000))
        let answer = Future<JSONObject?>()
        spawn("pc-question") { answer.complete(r.frames.call("phoneUse.request", ["id": "q1", "op": "say", "args": ["text": "Weiter?", "ask": true] as JSONObject, "job": "run_3", "by": "Juri"], timeout: 40)) }
        XCTAssertEqual(shown.poll(timeout: 15)?.state, .asking)
        XCTAssertTrue(responder.answer(job: "run_3", label: "✓"))
        XCTAssertEqual(Json.write(try answer.get(timeout: 20)?["result"]), #"{"answer":"yes"}"#)
        XCTAssertTrue(responder.stop(job: "run_3"))
        eventually(3, "phoneUse.control at the device") { !r.frames.calls("phoneUse.control").isEmpty }
        XCTAssertEqual(Json.write(r.frames.calls("phoneUse.control")[0]), #"{"action":"stop","job":"run_3"}"#)
    }
    // MARK: phone.liveToken

    func testLiveTokensAreSentOnceUntilTakenAndClearedAtTheEnd() {
        var sent = [JSONObject]()
        var accept = false
        var waiting = [(Bool) -> Void]()
        let tokens = LiveTokens(bundle: "com.teydralab.autark", environment: .sandbox) { params, done in
            sent.append(params)
            if accept { done(true) } else { waiting.append(done) }
        }
        tokens.start(token: [0xab, 0x01])
        XCTAssertEqual(sent.map { Json.write($0) }, [#"{"bundle":"com.teydralab.autark","env":"sandbox","kind":"start","token":"ab01"}"#])
        waiting.removeFirst()(false)
        XCTAssertEqual(tokens.pending, ["start"])
        accept = true
        tokens.flush()
        XCTAssertEqual(sent.count, 2)
        XCTAssertEqual(tokens.pending, [])
        tokens.start(token: [0xab, 0x01])
        tokens.flush()
        XCTAssertEqual(sent.count, 2, "the same token is not sent again")
        tokens.activity(job: "run_1", token: [0x0f])
        XCTAssertEqual(Json.write(sent.last), #"{"bundle":"com.teydralab.autark","env":"sandbox","job":"run_1","kind":"activity","token":"0f"}"#)
        tokens.activity(job: "run_1", token: nil)
        XCTAssertEqual(Json.write(sent.last), #"{"job":"run_1","kind":"activity","token":null}"#)
        XCTAssertEqual(tokens.pending, [])
        tokens.activity(job: "run_2", token: nil)
        XCTAssertEqual(sent.count, 4, "a null for a token the PC never had is not sent")
    }

    // MARK: quick sends

    func testChatsForThePick() {
        let rows: [Any] = [
            ["id": "c_old", "title": "Alt", "lastMessageAt": 10.0, "pinned": false] as JSONObject,
            ["id": "c_new", "title": "  Neu\nChat ", "lastMessageAt": 30.0, "chatRef": "7_a"] as JSONObject,
            ["id": "c_pin", "title": "Gepinnt", "lastMessageAt": 5.0, "pinned": true] as JSONObject,
            ["id": "c_arch", "title": "Archiv", "archivedAt": 3.0] as JSONObject,
            ["id": "c_thread", "title": "Faden", "settings": ["anchorId": "m_1"] as JSONObject] as JSONObject,
            ["title": "ohne id"] as JSONObject,
            ["id": "c_empty", "title": ""] as JSONObject,
        ]
        XCTAssertEqual(QuickSend.chats(rows).map { $0.id }, ["c_pin", "c_new", "c_old", "c_empty"])
        XCTAssertEqual(QuickSend.chats(rows)[1].title, "Neu Chat")
        XCTAssertEqual(QuickSend.chats(rows)[3].title, "Chat")
        XCTAssertEqual(QuickSend.chats(rows).map { $0.chatRef }, [nil, "7_a", nil, nil], "the lasting reference comes along")
        XCTAssertEqual(QuickSend.chats(nil), [])
    }

    func testUploadPiecesAndMessage() throws {
        let small = OutFile(name: "shot.png", mime: "image/png", data: [1, 2, 3])
        XCTAssertEqual(Json.write(QuickSend.upload(small)), #"{"dataBase64":"AQID","mime":"image/png","name":"shot.png"}"#)
        let big = OutFile(name: "big.png", mime: "image/png", data: Bytes(repeating: 7, count: QuickSend.pieceBytes * 2 + 5))
        let chat = ChatRef(id: "c_1", title: "Alex", company: "demo")
        let pieces = QuickSend.pieces(big, uploadId: "up_abcdefgh12345678", chat: chat)
        XCTAssertEqual(pieces.count, 3)
        XCTAssertEqual(pieces.map { Json.num($0, "index", -1) }, [0, 1, 2])
        XCTAssertEqual(pieces.map { $0["final"] as? Bool ?? false }, [false, false, true])
        XCTAssertEqual(Crypto.fromB64Std(Json.str(pieces[2], "dataBase64") ?? "")?.count, 5)
        XCTAssertTrue(pieces.allSatisfy { Json.str($0, "conversationId") == "c_1" && $0["chatRef"] == nil })
        XCTAssertNotNil(QuickSend.uploadId().range(of: "^up_[0-9a-z]{24}$", options: .regularExpression))
        let caller = FakeCaller()
        try QuickSend.send(caller, chat: chat, text: "  Schau mal  ", files: [small, big], clientId: "ios-1")
        XCTAssertEqual(caller.calls.map { $0.0 }, ["session.info", "files.upload", "files.uploadChunk", "files.uploadChunk", "files.uploadChunk", "messages.send"])
        XCTAssertEqual(Json.write(caller.calls.last?.1), #"{"attachments":[{"fileId":"f2","height":20,"mime":"image/png","name":"shot.png","size":3,"width":10},{"fileId":"big","mime":"image/png","name":"big.png","size":5000000}],"body":"Schau mal","clientId":"ios-1","conversationId":"c_1"}"#)
        XCTAssertThrowsError(try QuickSend.send(FakeCaller(), chat: chat, text: "  ", files: [], clientId: "x"))
    }

    func testShareInboxKeepsPostsUntilTheyWent() throws {
        let folder = URL(fileURLWithPath: NSTemporaryDirectory()).appendingPathComponent("autark-inbox-\(UUID().uuidString)")
        defer { try? FileManager.default.removeItem(at: folder) }
        let inbox = ShareInbox(folder: folder)
        inbox.saveChats([ChatRef(id: "c_1", title: "Alex", pinned: true, lastAt: 9)])
        XCTAssertEqual(inbox.chats(), [ChatRef(id: "c_1", title: "Alex", pinned: true, lastAt: 9)])
        let first = try inbox.put(chat: ChatRef(id: "c_1", title: "Alex", company: "demo"), text: "Link: https://example.com", files: [], now: 1)
        _ = try inbox.put(chat: ChatRef(id: "c_2", title: "Konrad", company: "demo"), text: "", files: [OutFile(name: "Bild 1/../x.jpg", mime: "image/jpeg", data: [9, 9])], now: 2)
        XCTAssertEqual(inbox.posts().map { $0.chat?.id }, ["c_1", "c_2"])
        XCTAssertEqual(inbox.files(of: inbox.posts()[1]), [OutFile(name: "Bild 1/../x.jpg", mime: "image/jpeg", data: [9, 9])])
        XCTAssertEqual(inbox.posts()[1].files.first?.stored, "0-Bild_1_.._x.jpg")
        let failing = FakeCaller()
        failing.failOn = "messages.send"
        XCTAssertEqual(inbox.sendAll(failing), 0)
        XCTAssertEqual(inbox.posts().count, 2, "a failed post stays, and the ones after it wait")
        let caller = FakeCaller()
        #if APP_STORE
        // Store: sendAll sends nothing at all; each post goes only through its own confirmed send.
        XCTAssertEqual(inbox.sendAll(caller), 0)
        XCTAssertTrue(failing.calls.isEmpty && caller.calls.isEmpty)
        XCTAssertEqual(inbox.posts().count, 2)
        for post in inbox.posts() { try inbox.sendConfirmed(post, using: caller, allowed: { true }) }
        XCTAssertEqual(inbox.posts(), [])
        XCTAssertEqual(Json.str(caller.calls.first { $0.0 == "messages.send" }?.1 ?? [:], "clientId"), first.clientId, "the post's own client id: a retry makes no second message")
        #else
        XCTAssertEqual(inbox.sendAll(caller), 2)
        XCTAssertEqual(inbox.posts(), [])
        XCTAssertEqual(Json.str(caller.calls.first { $0.0 == "messages.send" }?.1 ?? [:], "clientId"), first.clientId, "the post's own client id: a retry makes no second message")
        #endif
    }

    /// Einfach-Runde 2 point 23: a quick way in without a chosen chat is a task through tasks.addLine {text, clientId, attachments}.
    func testATaskGoesThroughTheOneTaskDoor() throws {
        let caller = FakeCaller()
        caller.answers["tasks.addLine"] = ["tasks": [["id": "ta_1"] as JSONObject] as [Any], "failed": [] as [Any]] as JSONObject
        let shot = OutFile(name: "screenshot.png", mime: "image/png", data: [1, 2, 3])
        try QuickSend.post(caller, text: "  Was steht hier?  ", files: [shot], clientId: "ios-7")
        XCTAssertEqual(caller.calls.map { $0.0 }, ["files.upload", "tasks.addLine"])
        let line = try XCTUnwrap(caller.calls.last?.1)
        XCTAssertEqual(Set(line.keys), ["text", "clientId", "attachments"], "only the keys tasks.addLine takes")
        XCTAssertEqual(Json.str(line, "text"), "Was steht hier?")
        XCTAssertEqual(Json.str(line, "clientId"), "ios-7")
        XCTAssertNil(Json.str(caller.calls[0].1, "conversationId"), "a task's file goes into no chat")
        XCTAssertThrowsError(try QuickSend.post(FakeCaller(), text: " ", files: [], clientId: "x"))
    }

    #if APP_STORE
    func testStoreAudioIsNotUploadedOrAttachedAndDoesNotBlockText() throws {
        let caller = FakeCaller()
        let wav = OutFile(name: "Dictation, 3 s.wav", mime: "application/octet-stream", data: [1, 2, 3])
        let image = OutFile(name: "shot.png", mime: "image/png", data: [1, 2, 3])
        XCTAssertThrowsError(try QuickSend.post(caller, text: "", files: [wav], clientId: "ios-store-stale"))
        XCTAssertThrowsError(try QuickSend.send(caller, chat: ChatRef(id: "c_1", title: "Alex"), text: "Text", files: [image, wav], clientId: "ios-store-mixed"))
        XCTAssertTrue(caller.calls.isEmpty)

        let folder = URL(fileURLWithPath: NSTemporaryDirectory()).appendingPathComponent("autark-inbox-" + UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: folder) }
        let inbox = ShareInbox(folder: folder)
        XCTAssertThrowsError(try inbox.put(chat: nil, text: "", files: [wav]))

        let legacy = SharedPost(id: "old", chat: nil, text: "", files: [.init(name: wav.name, mime: wav.mime, stored: "0.wav")],
                                at: 1, clientId: "ios-store-stale")
        let dir = folder.appendingPathComponent("inbox/old")
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        try JSONEncoder().encode(legacy).write(to: dir.appendingPathComponent("post.json"))
        try Data(wav.data).write(to: dir.appendingPathComponent("0.wav"))
        let written = try inbox.put(chat: nil, text: "Written task", files: [], now: 2, clientId: "ios-store-text")
        // Store: sendAll never sends or removes anything (a left post cannot be told from an old external one).
        XCTAssertEqual(inbox.sendAll(caller), 0)
        XCTAssertTrue(caller.calls.isEmpty)
        XCTAssertEqual(inbox.posts(), [legacy, written])
        // Only the explicit, confirmed send takes the written post; the old recording is never uploaded.
        try inbox.sendConfirmed(written, using: caller, allowed: { true })
        XCTAssertEqual(caller.calls.map { $0.0 }, ["tasks.addLine"])
        XCTAssertNil(caller.calls.first?.1["attachments"])
        XCTAssertEqual(inbox.posts(), [legacy])
        XCTAssertThrowsError(try inbox.sendConfirmed(legacy, using: caller, allowed: { true }))
        XCTAssertEqual(caller.calls.count, 1)
        XCTAssertEqual(inbox.posts(), [legacy])
    }
    #else
    /// The dictation: a 16 kHz WAV is heard first and the to-do carries its words; heard by nobody it carries the recording.
    func testADictationGoesAsItsWordsOrAsTheRecording() throws {
        let wav = OutFile(name: QuickSend.dictationName(seconds: 42), mime: "audio/wav", data: Bytes(repeating: 0, count: 100))
        XCTAssertEqual(wav.name, "Dictation, 42 s.wav")
        XCTAssertEqual(QuickSend.dictationName(seconds: 65), "Dictation, 1 min 5 s.wav")
        let heard = FakeCaller()
        heard.answers["voice.transcribe"] = ["text": " Ruf den Steuerberater an "] as JSONObject
        try QuickSend.post(heard, text: "", files: [wav], clientId: "ios-d1")
        XCTAssertEqual(heard.calls.map { $0.0 }, ["files.upload", "voice.transcribe", "tasks.addLine"])
        XCTAssertEqual(Json.write(heard.calls.last?.1), #"{"clientId":"ios-d1","text":"Ruf den Steuerberater an"}"#, "the words, the recording stays out")
        let deaf = FakeCaller()
        deaf.failOn = "voice.transcribe"
        try QuickSend.post(deaf, text: "", files: [wav], clientId: "ios-d1")
        let line = try XCTUnwrap(deaf.calls.last?.1)
        XCTAssertEqual(deaf.calls.last?.0, "tasks.addLine")
        XCTAssertEqual(Json.str(line, "text"), "")
        XCTAssertEqual(((line["attachments"] as? [Any])?.first as? JSONObject).flatMap { Json.str($0, "name") }, "Dictation, 42 s.wav", "heard by nobody: the recording")
    }

    /// The inbox keeps a task (no chat) with the client id it was given and sends it through tasks.addLine; one put while a run goes
    /// is sent by that run.
    func testTheInboxSendsATaskWithItsFixedClientId() throws {
        let folder = URL(fileURLWithPath: NSTemporaryDirectory()).appendingPathComponent("autark-inbox-\(UUID().uuidString)")
        defer { try? FileManager.default.removeItem(at: folder) }
        let inbox = ShareInbox(folder: folder)
        let wav = OutFile(name: "Dictation, 3 s.wav", mime: "audio/wav", data: [0, 0, 0])
        let kept = try inbox.put(chat: nil, text: "", files: [wav], now: 1, clientId: "ios-take-1")
        XCTAssertNil(inbox.posts().first?.chat)
        XCTAssertEqual(inbox.posts().first?.clientId, "ios-take-1", "the client id made when the take was recorded")
        let offline = FakeCaller()
        offline.failOn = "tasks.addLine"
        XCTAssertEqual(inbox.sendAll(offline), 0)
        XCTAssertEqual(inbox.posts().map { $0.id }, [kept.id], "not taken: it stays")
        let caller = FakeCaller()
        caller.answers["voice.transcribe"] = ["text": ""] as JSONObject
        XCTAssertEqual(inbox.sendAll(caller), 1)
        XCTAssertEqual(inbox.posts(), [])
        XCTAssertEqual(caller.calls.filter { $0.0 == "tasks.addLine" }.map { Json.str($0.1, "clientId") }, ["ios-take-1"], "the same id on the resend")
        XCTAssertFalse(caller.calls.contains { $0.0 == "messages.send" }, "a task is no chat line")
    }
    #endif
}
