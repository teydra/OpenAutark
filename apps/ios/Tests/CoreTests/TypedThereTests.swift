// Owns: the exchange when the person types this phone's code on a device of the company (RemotePair with remote1's `types`), step by step
// as that device sees it: `digits` in remote2, the first waits without a word about this phone, what comes back for the typed digits,
// `proved` with `about` after it, and every way in which that answer can be missing or another one; the same exchange where it needs
// none of this (the company's key is known) or the device is older; how a wait ends on both sides; and what this phone shows of a device
// that has not proven itself: its own sentences, and names without anything that reads as a code (CodeWords.unproven).
// Never: digits typed again after a wrong try (TypedAgainTests), the pairing around it (PairCompanyTests) or a real device.
import XCTest
@testable import AutarkCore

final class TypedThereTests: XCTestCase {
    private let company = FakeCompany()
    private let mark = AboutPhone.mark(of: "b1b2c3d4-e5f6")

    /// Every sentence this phone has of its own for a device that is not proven.
    private static let decline = "The other device did not accept. Look there for the reason, or ask again with the QR code."
    private static let refused = "The other device refused the request. Try again, or use the QR code."

    /// What a transport does to one answer of the device: (the step, the answer) to the answer this phone gets.
    private typealias Change = (JSONObject, JSONObject) throws -> JSONObject

    /// One device of the company, this phone's side and everything this phone sent.
    private struct Side {
        let remote: FakePcRemote
        let pair: RemotePair
        let sent: Locked<[JSONObject]>
        let found: RelayLink.Found

        func ask() throws -> RemotePair.Asked { try pair.ask(code: remote.company.companyId, found: found) }
        func steps(_ kind: String) -> [JSONObject] { sent.value.filter { Json.str($0, "kind") == kind } }
    }

    private func side(types: Bool = true, digitsAlone: Bool = true, company other: FakeCompany? = nil, name: String = "Studio PC", limitMs: Int64 = RemotePair.requestMs,
                      change: @escaping Change = { _, answer in answer }) -> Side {
        let remote = FakePcRemote(seed: Bytes(repeating: 0x22, count: 32), company: other ?? company, name: name), sent = Locked([JSONObject]())
        remote.types = types
        let pair = RemotePair(transport: { body, _ in sent.with { $0.append(body) }; return try change(body, remote.handle(body)) }, seed: Bytes(repeating: 0x11, count: 32),
                              deviceId: "dev_phone00000000000001", name: "Test iPhone", digitsAlone: digitsAlone, have: ["company-key"], mark: mark, back: ["key": "k"], limitMs: limitMs)
        let found = RelayLink.Found(fingerprint: Crypto.fingerprint(remote.publicKey), publicKey: remote.publicKey, box: "", cert: Proofs.cert(remote.cert, key: remote.pubText))
        return Side(remote: remote, pair: pair, sent: sent, found: found)
    }

    private func words(_ error: Error) -> String { (error as? AutarkError)?.message ?? "\(error)" }

    /// Why nothing was accepted.
    private func reason(_ s: Side, _ asked: RemotePair.Asked) -> String? {
        do { _ = try s.pair.awaitAccept(asked, cancelled: { false }); return nil } catch { return words(error) }
    }

    /// The request ended there, once, and that device learned nothing about this phone.
    private func assertEnded(_ s: Side, _ what: String, line: UInt = #line) {
        XCTAssertEqual(s.remote.cancels, 1, what, line: line)
        XCTAssertEqual(Set(s.remote.abouts), [""], what, line: line)
        XCTAssertTrue(s.steps("remote3").allSatisfy { $0["proved"] == nil }, what, line: line)
    }

    func testThePhoneSpeaksOfItselfOnlyAfterTheTypedDigitsCameBack() throws {
        let s = side(), asked = try s.ask()
        XCTAssertTrue(asked.types)
        XCTAssertEqual(asked.shown.count, 8)
        XCTAssertEqual(String(asked.shown.prefix(4)), s.remote.code)
        let second = try XCTUnwrap(s.steps("remote2").first)
        XCTAssertEqual(Json.num(second, "digits", 0), 8)
        XCTAssertNil(second["back"], "that this phone was there before is said later")
        spawn("typed-later") { Thread.sleep(forTimeInterval: 1.4); s.remote.typedThere(asked.shown) }
        let accepted = try s.pair.awaitAccept(asked, cancelled: { false })
        XCTAssertEqual(accepted.company.companyPub, company.pub)

        let waits = s.steps("remote3")
        XCTAssertGreaterThan(waits.count, 2, "it waited, then proved")
        let last = try XCTUnwrap(waits.last)
        for wait in waits.dropLast() {
            XCTAssertNil(wait["about"])
            XCTAssertNil(wait["proved"])
        }
        XCTAssertEqual(last["proved"] as? Bool, true)
        XCTAssertEqual(s.remote.about?["have"] as? [String], ["company-key"])
        XCTAssertEqual(s.remote.about?["mark"] as? String, mark)
        XCTAssertEqual((s.remote.about?["back"] as? JSONObject).flatMap { Json.str($0, "key") }, "k", "the goodbye goes along now")
        XCTAssertEqual(s.remote.cancels, 0)
        let own = String(asked.shown.suffix(4))
        XCTAssertFalse(s.sent.value.contains { step in step.values.contains { ($0 as? String) == own || ($0 as? String) == asked.shown } }, "its own digits never travel")
    }

    /// The same key, session and digits stand in the tests of the PC and of Android: each works the answer out in code of its own.
    func testTheAnswerForTheTypedDigitsIsTheOneEveryDeviceWorksOut() {
        XCTAssertEqual(RemotePair.mac(key: Bytes(repeating: 5, count: 32), label: "remote-typed", parts: ["sess", "0127"]), "_-5Iz3XHIhU4bLokYSTzTJG-bCl9jkqdrr5o7WMAA1k")
        for (n, proof) in [(1, "_-5Iz3XHIhU4bLokYSTzTJG-bCl9jkqdrr5o7WMAA1k"), (2, "qOrtVV2ZIfKqdDoUewo7Uw3qPJ518e68a9L4G0ou8vg"), (3, "3DG5qjVS0y2ctqK5zq9eBLsG_JlbGpwdnCD6ggor2k8")] {
            XCTAssertEqual(RemotePair.typedMac(key: Bytes(repeating: 5, count: 32), session: "sess", last: "0127", n: n), proof, "try \(n)")
        }
        XCTAssertEqual(RemotePair.mac(key: Bytes(repeating: 5, count: 32), label: "remote-again", parts: ["sess", 1]), "FTGNTnnbo99GYlWXlqBY413sEnY-pp8dLtKFueo_YYs")
    }

    func testEveryRequestHasItsOwnLastDigits() throws {
        var seen = Set<String>()
        for _ in 0..<12 {
            let last = try XCTUnwrap(try side().ask().last)
            XCTAssertEqual(last.count, 4)
            XCTAssertTrue(last.allSatisfy { $0.isASCII && $0.isNumber }, last)
            seen.insert(last)
        }
        XCTAssertGreaterThan(seen.count, 6)
    }

    func testWithTheKeyFourDigitsAndTheGoodbyeAtOnce() throws {
        let s = side(digitsAlone: false), asked = try s.ask()
        XCTAssertTrue(asked.types)
        XCTAssertEqual(asked.shown, s.remote.code)
        let second = try XCTUnwrap(s.steps("remote2").first)
        XCTAssertNil(second["digits"])
        XCTAssertEqual(second["back"] as? Bool, true)
        XCTAssertTrue(s.remote.typedThere(asked.shown))
        _ = try s.pair.awaitAccept(asked, cancelled: { false })
        XCTAssertEqual(s.steps("remote3").count, 1)
        XCTAssertNotNil(s.steps("remote3")[0]["about"])
        XCTAssertNil(s.steps("remote3")[0]["proved"])
    }

    func testAnOlderDeviceHearsNothingOfEightDigits() throws {
        let s = side(types: false), asked = try s.ask()
        XCTAssertFalse(asked.types)
        XCTAssertEqual(asked.shown, s.remote.code)
        let second = try XCTUnwrap(s.steps("remote2").first)
        XCTAssertNil(second["digits"])
        XCTAssertEqual(second["back"] as? Bool, true)
        s.remote.decision.complete(true)
        _ = try s.pair.awaitAccept(asked, cancelled: { false })
        XCTAssertNil(s.steps("remote3")[0]["proved"])
    }

    func testOnlyTrueSaysThatTheCodeIsTypedThere() throws {
        for said in ["1", "\"true\"", "\"yes\"", "false", "null", "[true]"] {
            let s = side()
            s.remote.typesSaid = try Json.object("{\"types\":\(said)}")["types"] as Any
            let asked = try s.ask()
            XCTAssertFalse(asked.types, said)
            XCTAssertNil(asked.last, said)
            XCTAssertNil(s.steps("remote2").first?["digits"], said)
        }
        let s = side()
        s.remote.typesSaid = try Json.object("{\"types\":true}")["types"] as Any
        XCTAssertTrue(try s.ask().types)
    }

    // MARK: another answer than the right one

    func testWithoutTheRightAnswerForTheTypedDigitsTheRequestEnds() throws {
        for slip in [.wrongMac, .noMac, .grantFirst] as [FakePcRemote.Slip] {
            let s = side(), asked = try s.ask()
            s.remote.slip = slip
            XCTAssertTrue(s.remote.typedThere(asked.shown))
            XCTAssertEqual(reason(s, asked), RemotePair.notThese, "\(slip)")
            assertEnded(s, "\(slip)")
        }
    }

    func testOtherLastDigitsTypedThereEndTheRequest() throws {
        let s = side(), asked = try s.ask()
        XCTAssertTrue(s.remote.typedThere(asked.code + (asked.last == "0000" ? "0001" : "0000")))
        XCTAssertEqual(reason(s, asked), RemotePair.notThese)
        assertEnded(s, "other digits")
    }

    func testTheTypedAnswerCountsOnce() throws {
        let s = side(), asked = try s.ask()
        s.remote.slip = .typedAgain
        XCTAssertTrue(s.remote.typedThere(asked.shown))
        XCTAssertEqual(reason(s, asked), RemotePair.notThese)
        XCTAssertEqual(s.remote.cancels, 1)
        XCTAssertEqual(s.steps("remote3").count, 2)
    }

    /// The person typed eight digits there while this phone shows four: it says what to do and takes the request back.
    func testAnAnswerForEightDigitsWhileThePhoneShowsFour() throws {
        let s = side(digitsAlone: false), asked = try s.ask()
        s.remote.slip = .typedForFour
        s.remote.decision.complete(true)
        XCTAssertEqual(reason(s, asked), "Type only the 4 digits this iPhone shows. Ask again.")
        XCTAssertEqual(s.remote.cancels, 1)
        XCTAssertEqual(s.steps("remote3").count, 1)
    }

    // MARK: the end of a wait

    /// `limitMs` 60 s: the five minutes there are over, only the minute for the last answer is left.
    func testARequestThatIsOverThereSaysSo() throws {
        let s = side(limitMs: 60_000), asked = try s.ask()
        s.remote.slip = .expired
        XCTAssertTrue(s.remote.typedThere(asked.shown))
        XCTAssertEqual(reason(s, asked), "Nobody typed the code in time.")
        XCTAssertEqual(Set(s.remote.abouts), [""])
        XCTAssertEqual(s.remote.cancels, 0, "it ended there by itself")

        let proven = side(limitMs: 60_000, change: { body, answer in body["proved"] == nil ? answer : ["ok": true, "status": "expired"] }), typed = try proven.ask()
        XCTAssertTrue(proven.remote.typedThere(typed.shown))
        XCTAssertEqual(reason(proven, typed), "Nobody accepted it in time.", "somebody typed it")
    }

    func testADeviceThatForgotTheRequestEarlyIsNotCalledTooLate() throws {
        for digitsAlone in [true, false] {
            let s = side(digitsAlone: digitsAlone, change: { body, answer in Json.str(body, "kind") == "remote3" ? ["ok": true, "status": "expired"] : answer }), asked = try s.ask()
            XCTAssertEqual(reason(s, asked), "The other device no longer has this request. It may have restarted. Ask again.")
            XCTAssertEqual(s.remote.cancels, 0, "there is nothing left to end there")
        }
    }

    func testTheTimeForTypingEndsOnBothSides() throws {
        for digitsAlone in [true, false] {
            let s = side(digitsAlone: digitsAlone, limitMs: 600), asked = try s.ask()
            XCTAssertEqual(reason(s, asked), "Nobody typed the code in time.")
            XCTAssertEqual(s.remote.cancels, 1)
        }
    }

    func testADeclineThereNeverAsksAgainBeforeTheProof() throws {
        let s = side(), asked = try s.ask()
        s.remote.declinesAgain = true
        s.remote.decision.complete(false)
        XCTAssertEqual(reason(s, asked), Self.decline)
        XCTAssertEqual(Set(s.remote.abouts), [""])
        XCTAssertEqual(s.remote.cancels, 0, "it ended there by itself")

        // after the proof that answer counts: this phone's way back was not taken
        let proven = side(change: { body, answer in body["proved"] == nil ? answer : ["ok": true, "status": "declined", "again": true] }), typed = try proven.ask()
        XCTAssertTrue(proven.remote.typedThere(typed.shown))
        XCTAssertThrowsError(try proven.pair.awaitAccept(typed, cancelled: { false })) { XCTAssertTrue($0 is RemotePair.AskAgain, "\($0)") }
    }

    /// Whatever goes wrong here while the other device still holds the request: it hears the end, once.
    func testAWaitThatFailsHereEndsThere() throws {
        struct Case { let what: String; let digitsAlone: Bool; let reason: String; let change: Change }
        func wait(_ body: JSONObject) -> Bool { Json.str(body, "kind") == "remote3" }
        var cases = [Case]()
        for alone in [true, false] {
            cases.append(Case(what: "a status nobody knows", digitsAlone: alone, reason: "Nobody typed the code in time.") { body, answer in
                wait(body) ? ["ok": true, "status": "maybe"] as JSONObject : answer
            })
            cases.append(Case(what: "a refusal", digitsAlone: alone, reason: alone ? Self.refused : "Not now.") { body, answer in
                wait(body) ? ["ok": false, "error": ["code": "forbidden", "message": "Not now."] as JSONObject] as JSONObject : answer
            })
        }
        cases.append(Case(what: "a grant that does not open", digitsAlone: false, reason: "The answer did not open with this request's key – update Autark on both devices.") { body, answer in
            var answer = answer
            if wait(body) { answer["grant"] = "AAAA" }
            return answer
        })
        for one in cases {
            let what = one.what + (one.digitsAlone ? ", digits alone" : ", with the key")
            let s = side(digitsAlone: one.digitsAlone, change: one.change), asked = try s.ask()
            s.remote.decision.complete(true)
            XCTAssertEqual(reason(s, asked), one.reason, what)
            XCTAssertEqual(s.remote.cancels, 1, what)
            XCTAssertFalse(s.pair.untold, what)
        }
    }

    // MARK: a wait without an answer

    /// The connection is lost at the waits `at` names (0 is the first one); the other device got each of them.
    private func losing(_ at: @escaping (Int) -> Bool, _ change: @escaping Change = { _, answer in answer }) -> Change {
        let turn = Locked(0)
        return { body, answer in
            guard Json.str(body, "kind") == "remote3" else { return answer }
            let n = turn.value
            turn.value = n + 1
            if at(n) { throw AutarkError("The connection is lost.") }
            return try change(body, answer)
        }
    }

    func testALostConnectionDoesNotEndTheWait() throws {
        for alone in [true, false] {
            let s = side(digitsAlone: alone, change: losing({ $0 < 9 })), asked = try s.ask()
            s.pair.lostPace = Again.Pace(first: 1, max: 1)
            XCTAssertTrue(s.remote.typedThere(asked.shown))
            XCTAssertEqual(try s.pair.awaitAccept(asked, cancelled: { false }).company.companyPub, company.pub)
            XCTAssertEqual(s.steps("remote3").count, alone ? 11 : 10)
            XCTAssertEqual(s.remote.cancels, 0)
        }
    }

    /// What it says in the end depends on whether something may have been accepted there.
    func testAWaitWithoutAnswerIsAskedAgainUntilTheRequestIsOver() throws {
        for alone in [true, false] {
            let s = side(digitsAlone: alone, limitMs: 1_500, change: losing({ _ in true })), asked = try s.ask()
            s.remote.hold = 0.01
            s.pair.lostPace = Again.Pace(first: 20, max: 40)
            XCTAssertEqual(reason(s, asked), alone ? RemotePair.noWay : RemotePair.lostText)
            XCTAssertGreaterThan(s.steps("remote3").count, 6)
            XCTAssertEqual(s.remote.cancels, 1)
            XCTAssertFalse(s.pair.untold)
        }
    }

    func testACancelEndsTheRestAfterALostConnection() throws {
        let s = side(change: losing({ _ in true })), asked = try s.ask(), off = Locked(false)
        s.remote.hold = 0.01
        s.pair.lostPace = Again.Pace(first: 60_000, max: 60_000)
        let began = Date()
        spawn("cancel-later") { Thread.sleep(forTimeInterval: 0.6); off.value = true }
        XCTAssertThrowsError(try s.pair.awaitAccept(asked, cancelled: { off.value })) { XCTAssertEqual(self.words($0), "Cancelled.") }
        XCTAssertLessThan(Date().timeIntervalSince(began), 30)
        XCTAssertEqual(s.steps("remote3").count, 2, "the second one at once, then the rest")
        XCTAssertEqual(s.remote.cancels, 1)
    }

    /// The phone was locked while the time ran out: the other device still has the answer, or says how it ended.
    func testTheFirstQuestionAfterABreakGoesOutPastTheEnd() throws {
        let s = side(digitsAlone: false, limitMs: 1_500, change: losing({ n in
            if n == 0 { Thread.sleep(forTimeInterval: 1.7) }
            return n == 0
        })), asked = try s.ask()
        XCTAssertTrue(s.remote.typedThere(asked.shown))
        XCTAssertEqual(try s.pair.awaitAccept(asked, cancelled: { false }).company.companyPub, company.pub)
        XCTAssertEqual(s.steps("remote3").count, 2)
    }

    /// The minute for the last answer (`limitMs` 60 s): the request ended there while this phone was away.
    func testARequestThatEndedDuringABreak() throws {
        let expired: Change = { _, _ in ["ok": true, "status": "expired"] }
        for alone in [true, false] {
            let s = side(digitsAlone: alone, limitMs: 60_000, change: losing({ $0 == 0 }, expired)), asked = try s.ask()
            s.remote.hold = 0.01
            XCTAssertEqual(reason(s, asked), alone ? RemotePair.nobodyTyped : RemotePair.lostText, "without the eight digits nothing was added there")
            XCTAssertEqual(s.remote.cancels, 0, "it ended there by itself")
        }
        let proven = side(limitMs: 60_000, change: losing({ $0 == 1 }, { body, answer in body["proved"] == nil ? answer : ["ok": true, "status": "expired"] })), typed = try proven.ask()
        XCTAssertTrue(proven.remote.typedThere(typed.shown))
        XCTAssertEqual(reason(proven, typed), RemotePair.lostText)
    }

    func testABreakThatIsOverChangesNothingAboutTheEnd() throws {
        for alone in [true, false] {
            let s = side(digitsAlone: alone, limitMs: 700, change: losing({ $0 == 0 })), asked = try s.ask()
            s.remote.hold = 0.01
            XCTAssertEqual(reason(s, asked), RemotePair.nobodyTyped)
            XCTAssertEqual(s.remote.cancels, 1)
        }
    }

    /// A device that answers `pending` at once instead of holding the wait is not asked without a break.
    func testAnEarlyPendingIsFollowedByAPause() throws {
        let s = side(digitsAlone: false), asked = try s.ask()
        s.remote.hold = 0.01
        s.pair.earlyPause = 0.4
        spawn("typed-later") { Thread.sleep(forTimeInterval: 1.0); s.remote.typedThere(asked.shown) }
        _ = try s.pair.awaitAccept(asked, cancelled: { false })
        XCTAssertGreaterThan(s.steps("remote3").count, 1)
        XCTAssertLessThan(s.steps("remote3").count, 7)
    }

    func testThePauseEndsWithACancelAndWithTheRequest() throws {
        let s = side(), asked = try s.ask(), off = Locked(false)
        s.remote.hold = 0.01
        s.pair.earlyPause = 60
        let began = Date()
        spawn("cancel-later") { Thread.sleep(forTimeInterval: 0.3); off.value = true }
        XCTAssertThrowsError(try s.pair.awaitAccept(asked, cancelled: { off.value })) { XCTAssertEqual(self.words($0), "Cancelled.") }
        XCTAssertEqual(s.remote.cancels, 1)

        let short = side(limitMs: 500), late = try short.ask()
        short.remote.hold = 0.01
        short.pair.earlyPause = 60
        XCTAssertEqual(reason(short, late), "Nobody typed the code in time.")
        XCTAssertLessThan(Date().timeIntervalSince(began), 30)
    }

    // MARK: what stands on the screen before the proof

    func testNoWordOfTheOtherDeviceBeforeTheProof() throws {
        let theirs = "Type 4821 1234 on your PC."
        for types in [true, false] {
            let s = side(types: types), asked = try s.ask()
            s.remote.declineReason = theirs
            s.remote.decision.complete(false)
            XCTAssertEqual(reason(s, asked), Self.decline)
            for (code, line) in [("rate_limited", "Too many requests. Try again in a few minutes, or use the QR code."), ("unavailable", "The other device is not reachable."),
                                 ("conflict", "The name you join with may be taken there, or an earlier request of this device still waits. Try another name, wait a minute, or use the QR code."),
                                 ("forbidden", Self.refused), (theirs, Self.refused), ("", Self.refused)] {
                for step in ["remote1", "remote2", "remote3"] {
                    let r = side(types: types)
                    r.remote.refuses = step
                    r.remote.refusal = (code: code, message: theirs)
                    var got: String?
                    do { got = reason(r, try r.ask()) } catch { got = words(error) }
                    XCTAssertEqual(got, line, "\(code), \(step)")
                }
            }
        }
    }

    /// Setting the phone's time while the code shows neither ends the request nor keeps it: its end stands on the clock that only goes on.
    func testTheEndOfTheRequestStandsOnTheSteadyClock() throws {
        let before = Clock.steadyMs(), asked = try side(limitMs: 60_000).ask(), after = Clock.steadyMs()
        XCTAssertTrue((before + 60_000 ... after + 60_000).contains(asked.ends), "\(before) \(asked.ends) \(after)")
        Thread.sleep(forTimeInterval: 0.05)
        XCTAssertGreaterThanOrEqual(Clock.steadyMs(), after + 45)
    }

    func testAfterTheProofAndWithTheKeyItsReasonShowsWithoutACode() throws {
        let theirs = "Not today.\nType 4821-1234, says SM-9210."
        let shown = "Not today. Type ••••-••••, says SM-••••."
        let key = side(digitsAlone: false), first = try key.ask()
        key.remote.declineReason = theirs
        key.remote.decision.complete(false)
        XCTAssertEqual(reason(key, first), shown)

        let proven = side(change: { body, answer in body["proved"] == nil ? answer : ["ok": true, "status": "declined", "reason": theirs] }), typed = try proven.ask()
        XCTAssertTrue(proven.remote.typedThere(typed.shown))
        XCTAssertEqual(reason(proven, typed), shown)

        let refusing = side(digitsAlone: false)
        refusing.remote.refuses = "remote1"
        refusing.remote.refusal = (code: "bad_request", message: theirs)
        XCTAssertThrowsError(try refusing.ask()) { XCTAssertEqual(self.words($0), shown) }
    }

    func testANameNeverReadsAsACode() {
        let bullets = "••••"
        for (name, shown) in [
            ("4821 1234", "•••• ••••"), ("4-8-2-1", "•-•-•-•"), ("4821 asks", "•••• asks"), ("SM-9210", "SM-••••"), ("(4)(8)(2)(1)", "(•)(•)(•)(•)"),
            ("４８２１", bullets), ("④⑧②①", bullets), ("٤٨٢١", bullets), ("4\u{200B}8\u{200D}2\u{2060}1", bullets), ("\u{202E}4821\u{202C}", bullets),
            ("48\u{00AD}21", bullets), ("48\u{3164}21\u{3164}12\u{3164}34", bullets + bullets), ("Stu\u{200B}dio\u{202E} PC", "Studio PC"),
            ("Galaxy S23", "Galaxy S23"), ("DESKTOP-4F7K2Q9", "DESKTOP-4F7K2Q9"), ("iPhone 15 Pro", "iPhone 15 Pro"), ("Büro 2", "Büro 2"), ("工作室 12", "工作室 12"), ("", ""),
        ] {
            XCTAssertEqual(CodeWords.unproven(name), shown, name)
        }
        XCTAssertEqual(CodeWords.unproven(String(repeating: "7 ", count: 5_000)), String(repeating: "• ", count: 5_000))
    }

    func testTheNamesOnTheScreenAreCleanAndTheStoredOneIsWhole() throws {
        let s = side(company: FakeCompany(name: "4-8-2-1"), name: "4821 1234"), asked = try s.ask()
        XCTAssertEqual(asked.shownName, "•••• ••••")
        XCTAssertEqual(asked.joining, "Joining •-•-•-• as a new person")
        XCTAssertEqual(asked.pcName, "4821 1234", "as that device calls itself")
        s.remote.personName = "Ana 4821"
        let mine = try s.pair.ask(code: s.remote.company.personalId(1), found: s.found)
        XCTAssertEqual(mine.joining, "Joining •-•-•-• as Ana ••••'s device")
    }
}
