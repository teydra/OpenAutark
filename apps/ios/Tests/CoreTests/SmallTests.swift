// Owns: the smaller pieces – the JSON subset, which device the page uses (PcLinks: the first channel up, short tries in front, a channel
// that keeps dying waits), what "Enter a code" accepts (ConnectionAddress: a Company ID or My ID with its check digit, or a pair link with the
// company's key), the company list with its fixed ports and what it keeps of the company (Companies) and the bar colours (CssColor). Never: a network test.
import XCTest
@testable import AutarkCore

final class JsonTests: XCTestCase {
    func testParseAndWriteTheSubset() throws {
        let value = try Json.object("{\"t\":\"x\",\"n\":3,\"a\":[1,\"\\u00e4\\n\"],\"b\":true,\"z\":null}")
        XCTAssertEqual(Json.str(value, "t"), "x")
        XCTAssertEqual(Json.num(value, "n", -1), 3)
        XCTAssertEqual(Json.num(value, "missing", -1), -1)
        XCTAssertEqual(Json.write(value), "{\"a\":[1,\"ä\\n\"],\"b\":true,\"n\":3,\"t\":\"x\",\"z\":null}") // keys sorted
        XCTAssertTrue(value["z"] is NSNull)
    }

    func testStringsWithSurrogatesControlsAndQuotes() throws {
        let text = "Pixel 😀 \"q\" \\ \t\u{01}"
        let written = Json.write(["s": text] as JSONObject)
        XCTAssertEqual(written, "{\"s\":\"Pixel 😀 \\\"q\\\" \\\\ \\t\\u0001\"}")
        XCTAssertEqual(Json.str(try Json.object(written), "s"), text)
        XCTAssertEqual(Json.str(try Json.object("{\"s\":\"\\ud83d\\ude00\"}"), "s"), "😀")
    }

    func testNumbers() throws {
        XCTAssertEqual(Json.write(3.0), "3")
        XCTAssertEqual(Json.write(2.5), "2.5")
        XCTAssertEqual(Json.write(-7), "-7")
        XCTAssertEqual(Json.write(Int64(1) << 40), "1099511627776")
        XCTAssertEqual(try Json.parse("-12.5e1") as? Double, -125)
        XCTAssertEqual(Json.num(try Json.object("{\"n\":2.5}"), "n", 9), 9)
    }

    func testBadInputThrows() {
        for bad in ["", "{", "{\"a\"}", "[1,", "{\"a\":1} x", "\"abc", "{\"a\":tru}", "nul", "{1:2}", String(repeating: "[", count: 40) + String(repeating: "]", count: 40)] {
            XCTAssertThrowsError(try Json.parse(bad), "'\(bad)'")
        }
        XCTAssertThrowsError(try Json.object("[1]"))
    }

    func testSortedKeysFollowUtf16Order() {
        // "😀" (D83D …) sorts before U+FF21 in UTF-16 code unit order, unlike code point order
        XCTAssertEqual(Json.sortedKeys(["\u{FF21}", "😀", "a", "B"]), ["B", "a", "😀", "\u{FF21}"])
    }
}

final class PcLinksTests: XCTestCase {
    final class Chan { var closed = false; let name: String; init(_ n: String) { name = n } }
    private func links() -> PcLinks<Chan> { PcLinks<Chan>(closed: { $0.closed }) }

    func testTheFirstChannelUpTakesThePageAndNoLaterPcTakesItOff() {
        let l = links()
        let a = Chan("a"), b = Chan("b")
        l.put("B", b)
        XCTAssertTrue(l.pick(order: ["A", "B"]) === b, "the first channel up takes the page, whatever the pin order")
        XCTAssertEqual(l.usedPc(), "B")
        l.put("A", a)
        XCTAssertTrue(l.pick(order: ["A", "B"]) === b, "a PC linked later, first in the order or not, never takes the page off an open channel")
        XCTAssertTrue(l.pick(order: ["B", "A"]) === b && l.pick(order: ["A", "B"]) === b, "a new pin order alone does not move the page")
        XCTAssertEqual(l.live(), 2)
    }

    func testTwoChannelsUpAtOnceTheFirstInThePhonesOrderServes() {
        let l = links()
        let a = Chan("a"), b = Chan("b")
        l.put("B", b)
        l.put("A", a)
        XCTAssertTrue(l.pick(order: ["A", "B"]) === a, "no version and no link order ranks: the phone's order")
        XCTAssertEqual(l.usedPc(), "A")
    }

    func testThePageMovesAtOnceWhenItsPcDropsAndDoesNotGoBack() {
        let l = links()
        let a = Chan("a"), b = Chan("b")
        l.put("A", a)
        l.put("B", b)
        XCTAssertTrue(l.pick(order: ["A", "B"]) === a)
        a.closed = true
        XCTAssertNil(l.usedChannel(), "a closed channel is no longer the page's")
        XCTAssertTrue(l.pick(order: ["A", "B"]) === b, "its channel dropped: the page moves at once")
        XCTAssertTrue(l.usedChannel() === b)
        let again = Chan("a again")
        l.put("A", again)
        XCTAssertTrue(l.pick(order: ["A", "B"]) === b, "the PC back online does not take the page back: the page stays where it works")
        XCTAssertEqual(l.prune(pinned: ["A"]).map { $0.name }, ["b"], "a PC no longer pinned is handed back to be closed")
        XCTAssertTrue(l.pick(order: ["A"]) === again, "its PC unpinned, the page goes to the one left")
        again.closed = true
        XCTAssertNil(l.pick(order: ["A"]))
        XCTAssertNil(l.usedPc(), "no channel left: no page PC")
    }

    func testAnAnsweredRingTakesThePageToItsPcForAWhile() {
        let l = links()
        let a = Chan("a"), b = Chan("b")
        l.put("A", a)
        l.want("B", until: 100)
        XCTAssertTrue(l.pick(order: ["A", "B"], now: 10) === a, "no channel to the ringing PC yet: the page stays where it is")
        l.put("B", b)
        XCTAssertTrue(l.pick(order: ["A", "B"], now: 20) === b)
        b.closed = true
        XCTAssertTrue(l.pick(order: ["A", "B"], now: 30) === a)
        let again = Chan("b again")
        l.put("B", again)
        XCTAssertTrue(l.pick(order: ["A", "B"], now: 40) === again, "back after a flap, the page goes there again")
        XCTAssertTrue(l.pick(order: ["A", "B"], now: 100) === again, "the wish is over: like any page, it stays on an open channel")
    }

    func testABetterWayToTheSamePcKeepsThePageOnThatPc() {
        let l = links()
        let tunnel = Chan("tunnel"), direct = Chan("direct")
        l.put("A", tunnel)
        XCTAssertTrue(l.pick(order: ["A"]) === tunnel)
        l.put("A", direct) // the direct socket replaces that PC's tunnel
        XCTAssertTrue(l.usedChannel() === direct, "new streams take the new way at once")
        XCTAssertTrue(l.pick(order: ["A"]) === direct)
        XCTAssertEqual(l.usedPc(), "A")
        XCTAssertEqual(l.live(), 1)
    }

    func testRefusalMovesThePageOnceAndNeverCircles() {
        let l = links()
        let a = Chan("a"), b = Chan("b")
        l.put("A", a)
        XCTAssertTrue(l.pick(order: ["A", "B", "C"]) === a, "the PC up first has the page")
        l.put("B", b)
        XCTAssertTrue(l.refuse("A"))
        XCTAssertFalse(l.refuse("A"), "news only once")
        XCTAssertTrue(l.pick(order: ["A", "B", "C"]) === b, "after the refusal the page moves to the PC that has not refused")
        XCTAssertTrue(l.pick(order: ["A", "B", "C"]) === b, "and stays there: the refused PC does not take it back")
        XCTAssertTrue(l.refuse("B"))
        XCTAssertTrue(l.pick(order: ["A", "B", "C"]) === b, "every linked PC refused: the page stays")
        let c = Chan("c")
        l.put("C", c)
        XCTAssertTrue(l.pick(order: ["A", "B", "C"]) === c, "a PC linked later that has not refused takes the page")
        XCTAssertTrue(l.refuse("C"))
        XCTAssertTrue(l.pick(order: ["A", "B", "C"]) === c, "each PC refuses at most once: no circling, the page stays")
        XCTAssertFalse(l.refuse(nil))
    }

    func testOpeningOnlyWhatIsOnlineDueAndWithinTheCap() {
        let l = links()
        let order = (0..<12).map { "pc\($0)" }
        let open = l.toOpen(order: order, online: { _ in true }, now: 0)
        XCTAssertEqual(open.count, PcLinks<Chan>.cap)
        XCTAssertEqual(l.toOpen(order: ["x"], online: { _ in false }, now: 0), [])
        l.failed("x", now: 1_000, front: true)
        XCTAssertEqual(l.toOpen(order: ["x"], online: { _ in true }, now: 1_100), [], "waits its backoff (0.5 s)")
        XCTAssertEqual(l.toOpen(order: ["x"], online: { _ in true }, now: 1_600), ["x"])
        XCTAssertEqual(l.nextRetry(now: 1_100), 400)
        l.retryNow()
        XCTAssertEqual(l.toOpen(order: ["x"], online: { _ in true }, now: 1_100), ["x"], "check() or a PC coming online makes every failed PC due")
        l.put("x", Chan("x"))
        XCTAssertEqual(l.toOpen(order: ["x"], online: { _ in true }, now: 9_000), [], "already linked")
    }

    /// Einfach-Runde 2 point 27: the paces and the formula of apps/desktop/src/shared/flow/again.ts (and Android's Again.java).
    func testAgainHasTheDesktopsPacesAndFormula() {
        XCTAssertEqual((1...8).map { Again.againIn($0, Again.front) }, [500, 1_000, 2_000, 2_000, 2_000, 2_000, 2_000, 2_000])
        XCTAssertEqual((1...8).map { Again.againIn($0, Again.page) }, [500, 1_000, 2_000, 4_000, 8_000, 10_000, 10_000, 10_000])
        XCTAssertEqual((1...8).map { Again.againIn($0, Again.link) }, [1_000, 2_000, 4_000, 8_000, 16_000, 30_000, 30_000, 30_000])
        XCTAssertEqual((1...8).map { Again.againIn($0, Again.send) }, [5_000, 10_000, 20_000, 40_000, 60_000, 60_000, 60_000, 60_000])
        XCTAssertEqual((1...8).map { Again.againIn($0, Again.work) }, [60_000, 120_000, 240_000, 480_000, 960_000, 1_800_000, 1_800_000, 1_800_000])
        XCTAssertEqual(Again.againIn(0, Again.link), 1_000, "below 1 is the first try")
        XCTAssertEqual(Again.againIn(Int.max, Again.work), 1_800_000, "a huge count stays at max")
        XCTAssertEqual(Again.againIn(1, Again.link, hintMs: 5_000), 5_000, "a longer hint wins")
        XCTAssertEqual(Again.againIn(3, Again.link, hintMs: 2_000), 4_000, "a shorter one does not")
    }

    func testBackoffIsTheOneWaitingRule() {
        XCTAssertEqual((0..<7).map { PhoneConnection.backoff($0, front: false) }, [1_000, 2_000, 4_000, 8_000, 16_000, 30_000, 30_000], "behind: the LINK pace")
        XCTAssertEqual((0..<7).map { PhoneConnection.backoff($0, front: true) }, [500, 1_000, 2_000, 2_000, 2_000, 2_000, 2_000], "in front: the FRONT pace, never more than 2 s")
        let l = links()
        for _ in 0..<6 { l.failed("a", now: 0, front: true) }
        XCTAssertEqual(l.nextRetry(now: 0), Again.front.max, "in front a failing PC with no channel up is tried every 2 s")
        l.retryNow()
        l.failed("a", now: 0, front: true)
        XCTAssertEqual(l.nextRetry(now: 0), 500, "after check() or a PC coming online the backoff starts over at 0.5 s")
        l.retryNow()
        for _ in 0..<6 { l.failed("a", now: 0, front: false) }
        XCTAssertEqual(l.nextRetry(now: 0), 30_000, "behind, a failing PC keeps the 30 s step")
        l.put("up", Chan("up"))
        l.retryNow()
        l.failed("a", now: 0, front: true)
        XCTAssertEqual(l.nextRetry(now: 0), 1_000, "while a channel serves the page, a failing PC waits the LINK pace even in front")
    }

    func testPruneEndsChannelsOfUnpinnedPcs() {
        let l = links()
        let a = Chan("a"), b = Chan("b"), c = Chan("c")
        l.put("A", a); l.put("B", b); l.put("C", c)
        c.closed = true
        let gone = l.prune(pinned: ["A"])
        XCTAssertEqual(gone.map { $0.name }, ["b"])
        XCTAssertEqual(l.all().map { $0.name }, ["a"])
    }

    /// Android's PcLinks (29.11. / 1.12.2026): a channel that dies within 5 s of opening waits the LINK pace, one more step each time in
    /// a row; a device coming online again keeps that pause (each new server link shows every device again); check() ends it.
    func testAChannelThatKeepsDyingWaitsAndComingOnlineDoesNotEndThePause() {
        let l = links()
        let first = Chan("1")
        l.put("A", first, now: 10_000)
        first.closed = true
        l.ended("A", first, now: 11_000)
        XCTAssertEqual(l.nextRetry(now: 11_000), 1_000, "died after 1 s: the first LINK step")
        let second = Chan("2")
        l.put("A", second, now: 12_000)
        second.closed = true
        l.ended("A", second, now: 12_500)
        XCTAssertEqual(l.nextRetry(now: 12_500), 2_000, "again within 5 s: one step more")
        l.cameOnline()
        XCTAssertEqual(l.toOpen(order: ["A"], online: { _ in true }, now: 13_000), [], "coming online again keeps the pause")
        l.failed("B", now: 13_000, front: false)
        l.cameOnline()
        XCTAssertEqual(l.toOpen(order: ["B"], online: { _ in true }, now: 13_001), ["B"], "a device whose open failed is due at once")
        let held = Chan("3")
        l.put("A", held, now: 20_000)
        held.closed = true
        l.ended("A", held, now: 30_000)
        XCTAssertEqual(l.toOpen(order: ["A"], online: { _ in true }, now: 30_000), ["A"], "one that held 10 s starts the steps over")
        let replaced = Chan("old"), better = Chan("new")
        l.put("A", replaced, now: 40_000)
        l.put("A", better, now: 40_100)
        replaced.closed = true
        l.ended("A", replaced, now: 40_200)
        XCTAssertEqual(l.nextRetry(now: 40_200), Int64.max, "the channel a better way replaced is no failure")
        let flap = Chan("4")
        l.put("C", flap, now: 50_000)
        flap.closed = true
        l.ended("C", flap, now: 50_100)
        l.retryNow()
        XCTAssertEqual(l.toOpen(order: ["C"], online: { _ in true }, now: 50_100), ["C"], "check() ends every pause")
    }
}

final class ConnectionAddressTests: XCTestCase {
    /// Valid codes from the desktop's company vectors (the Company ID and the Personal ID of user 2), as digits alone.
    private let company = PairCode(digits: "147902985"), personal = PairCode(digits: "341120624")
    /// A company's key and number (TestSupport's SameNumber), and what its pair link carries behind the first #.
    private let key = SameNumber.first().pub, digits = SameNumber.digits
    private var tail: String { "\(key)#\(digits)" }

    func testACodeFromTextAndLinks() throws {
        XCTAssertEqual(try ConnectionAddress.code("147 902 985"), company)
        XCTAssertEqual(try ConnectionAddress.code(" 341-120-624\n"), personal)
        XCTAssertEqual(try ConnectionAddress.code("https://openautark.com/pair/#147902985"), company)
        XCTAssertEqual(try ConnectionAddress.code("https://metajarvis.teydralab.com/autark/pair#147902985"), company)
        XCTAssertEqual(try ConnectionAddress.code("autark://pair/147902985"), company)
        XCTAssertThrowsError(try ConnectionAddress.code("14790298")) { XCTAssertEqual(($0 as? AutarkError)?.message, "A code has 9 digits.") }
        XCTAssertThrowsError(try ConnectionAddress.code("147902986")) { XCTAssertEqual(($0 as? AutarkError)?.message, "This code has a typo. Check the digits.") }
        XCTAssertThrowsError(try ConnectionAddress.code("abc")) { XCTAssertEqual(($0 as? AutarkError)?.message, "Enter the 9-digit Company ID or My ID.") }
        XCTAssertThrowsError(try ConnectionAddress.code(nil))
    }

    /// The system hands a link over as it was written or with its second # as %23; both name the same company, pasted, opened or scanned.
    /// Only the one another app opened is marked: its key narrows the search and vouches for nothing.
    func testALinkBringsItsCompanysKeyAlong() throws {
        let all = PairCode(digits: digits, company: key), opened = PairCode(digits: digits, company: key, opened: true)
        XCTAssertNotEqual(all, opened)
        XCTAssertFalse(PairCode(digits: digits, opened: true).opened, "no key, nothing to mark")
        for link in ["https://openautark.com/pair/#\(tail)", "https://openautark.com/pair/#\(key)%23\(digits)", "https://openautark.com/pair/%23\(key)%23\(digits)",
                     "autark://pair/\(tail)", "autark://pair/\(key)%23\(digits)", "AUTARK://pair/\(tail)", "autark://pair/#\(tail)", "autark://pair/%23\(key)%23\(digits)"," https://openautark.com/pair/#\(tail)\n"] {
            XCTAssertEqual(try ConnectionAddress.code(link), all, link)
            XCTAssertEqual(try ConnectionAddress.fromLink(link), opened, link)
            XCTAssertEqual(try ConnectionAddress.scanned(link), all, link)
        }
    }

    func testALinkWithADamagedKeyIsNeverReadAsItsDigitsAlone() {
        for part in ["\(key.dropLast())#\(digits)", "\(key)A#\(digits)", "#\(digits)", "x#\(digits)", "\(key)=#\(digits)", "\(key.dropLast())!#\(digits)", "\(digits)#\(digits)",
                     "\(key)#\(key)#\(digits)", "\(key)#", "\(key)#81192641", "\(key)", "\(key)#811926418"] { // the last one: a digit read wrong
            for link in ["https://openautark.com/pair/#\(part)", "autark://pair/\(part)", "https://openautark.com/pair/#\(part.replacingOccurrences(of: "#", with: "%23"))"] {
                for read in [{ try ConnectionAddress.code(link) }, { try ConnectionAddress.fromLink(link) }, { try ConnectionAddress.scanned(link) }] as [() throws -> PairCode?] {
                    XCTAssertThrowsError(try read(), link) { XCTAssertEqual(($0 as? AutarkError)?.message, "This link is not complete. Scan the QR code again.", link) }
                }
            }
        }
    }

    /// Pasted with the words of the message it came in: only the first address counts, without the full stop or bracket behind it.
    func testTheAddressInAPastedText() throws {
        let link = "https://openautark.com/pair/#\(tail)", opened = PairCode(digits: digits, company: key, opened: true)
        for text in [link, "Join us: \(link)", "\(link) see you", "Join us:\n\(link)\nsee https://example.com", "Join us: \(link).", "\(link), see you", "(\(link))",
                     "\u{201C}\(link)\u{201D}!", "<\(link)>", "**\(link)**", "\(link)\u{A0}see you", "Join us: autark://pair/\(tail)."] {
            XCTAssertEqual(try ConnectionAddress.fromLink(ConnectionAddress.address(text)), opened, text)
        }
        for text in ["https://evil.example/?to=\(link)", "https://evil.example/ \(link)", "openautark.com/pair/#\(tail)", "https://", ""] {
            XCTAssertNil(try ConnectionAddress.fromLink(ConnectionAddress.address(text)), text)
        }
        for cut in ["\(key.dropLast())#\(digits) see you", "\(key)\n#\(digits)", "\(key)#", "\(key)."] {
            XCTAssertThrowsError(try ConnectionAddress.fromLink(ConnectionAddress.address("Join us: https://openautark.com/pair/#\(cut)")), cut) {
                XCTAssertEqual(($0 as? AutarkError)?.message, "This link is not complete. Scan the QR code again.", cut)
            }
        }
    }

    /// What the code field takes as a number, whatever stands around it (Android's ConnectionAddressTest has the same texts).
    func testANumberAsPeopleCopyIt() {
        for number in ["811926419", "811 926 419", "811-926-419", "811\u{A0}926\u{202F}419", "\n811 926 419\r\n", "811\u{2013}926\u{2013}419", "\u{200E}811 926 419\u{202C}", "811\n926\n419", "811.926.419",
                       "811926419.", "811 926 419,", "(811 926 419)", "\u{201E}811 926 419\u{201C}!", "**811.926.419**", "#811926419", "\u{1F60A} 811926419 \u{1F60A}", "811926419\0\u{FFFC}"] {
            XCTAssertEqual(ConnectionAddress.number(number), "811926419", number)
        }
        for (text, digits) in [("811", "811"), ("5.", "5"), ("(4821)", "4821"), ("4821 1234", "48211234"), ("2026-12-25", "20261225"), ("\u{20AC} 1234", "1234"), ("", ""), (" -- ", ""), ("\u{1F60A}", "")] {
            XCTAssertEqual(ConnectionAddress.number(text), digits, text)
        }
        for text in ["https://openautark.com/pair/#811926419", "My ID: 811 926 419", "811 926 419 see you", "a811926419", "ab",
                     "+436601234", "(+43) 6601234", "811926419+", "0660 1234567", "8119264190", "4111 1111 1111 1111", "811 926 419\n147 902 985", "2026-12-25 21",
                     "192.168.1.20", "48.2081743", "25.12.2026", "12.30", "1.234.567", "811.926", "811..926.419", "811.926 419", "811926.419", "1,234,567.89", "811,926,419", "811/926/419", "811_926_419", "811\u{2212}926\u{2212}419",
                     "\u{FF18}\u{FF11}\u{FF11}\u{FF19}\u{FF12}\u{FF16}\u{FF14}\u{FF11}\u{FF19}", "\u{0668}\u{0661}\u{0661}\u{0669}\u{0662}\u{0666}\u{0664}\u{0661}\u{0669}", "811926419\u{0669}"] {
            XCTAssertNil(ConnectionAddress.number(text), text)
        }
    }

    /// The iPhone's field hands over its whole text, never the pasted piece alone.
    func testWhatTheFieldHoldsAfterAPaste() {
        for (shown, text, digits) in [("", "811 926 419", "811926419"), ("8", "8811 926 419", "811926419"), ("811 926", "811 926811 926 419.", "811926419"), ("482 913 076", "482 913 076811.926.419", "811926419"),
                                      ("811", "811.926.419811", "811926419"), ("482 913 076", "811.926.419", "811926419"), ("482 9", "482 91234", "48291234"), ("482 9", "482 912345", "482912345"), ("482 913 076", "482 913 123", "482913123"), ("482 913 076", "482 913 0769", "482913076"),
                                      ("482", "482a", "482"), ("482", "4a82", "482"), ("48", "4a82", "482"), ("482", "482.9", "4829"), ("482 913", "482 91", "48291"), ("482", "482 \u{1F60A}", "482"),
                                      ("482 913 0769", "482 913 07695", "482913076"), ("482 913 0769", "482 913 0765", "482913076"), ("482-913-076", "482-913-0765", "482913076")] {
            XCTAssertEqual(ConnectionAddress.entered(text, over: shown), digits, "\(text) over \(shown)")
        }
        for (shown, text) in [("", "8119264190"), ("482", "4824111 1111 1111 1111"), ("482 913 076", "+436601234"), ("482 913 076", "482 913 076+43660123"), ("482", "482ab"), ("482", "482My ID: 811 926 419"), ("482", "482192.168.1.20"),
                              ("482 91", "482 91123456"), ("482 91", "123456482 91"), ("482 91", "482123456 91"), ("482 913 07", "482 913 0712"), ("482 913 076", "482 913 07612"), ("482 913 076", "482 913 1234"), ("482 913 0769", "482 913 076912"), ("482 913 0769", "482 913 07612")] {
            XCTAssertNil(ConnectionAddress.entered(text, over: shown), "\(text) over \(shown)")
        }
    }

    func testAVeryLongPastedWordIsReadAtOnce() {
        let word = String(repeating: "a", count: 100_000), start = Date()
        XCTAssertEqual(ConnectionAddress.address(word), word)
        XCTAssertLessThan(Date().timeIntervalSince(start), 5)
    }

    func testOnlyOurPairLinksOpenTheApp() throws {
        XCTAssertEqual(try ConnectionAddress.fromLink("https://openautark.com/pair/#147902985"), company)
        XCTAssertEqual(try ConnectionAddress.fromLink("https://metajarvis.teydralab.com/autark/pair/#147902985"), company)
        XCTAssertEqual(try ConnectionAddress.fromLink("AUTARK://pair/341120624"), personal)
        XCTAssertNil(try ConnectionAddress.fromLink("https://evil.example/pair/#147902985"))
        XCTAssertNil(try ConnectionAddress.fromLink("https://evil.example/pair/#\(tail)"))
        XCTAssertNil(try ConnectionAddress.fromLink("https://openautark.com/pair/#147902986"), "a typo opens nothing")
        XCTAssertNil(try ConnectionAddress.fromLink("https://openautark.com/other"))
        XCTAssertNil(try ConnectionAddress.fromLink(nil))
    }

    func testScannedQr() throws {
        XCTAssertEqual(try ConnectionAddress.scanned("147 902 985"), company)
        XCTAssertEqual(try ConnectionAddress.scanned("https://openautark.com/pair/#341120624"), personal)
        XCTAssertNil(try ConnectionAddress.scanned("https://example.com"))
        XCTAssertNil(try ConnectionAddress.scanned("WIFI:T:WPA;S:x;;"))
        XCTAssertNil(try ConnectionAddress.scanned(""))
        XCTAssertNil(try ConnectionAddress.scanned("12345"))
    }

    func testSameOrigin() {
        XCTAssertTrue(ConnectionAddress.sameOrigin("http://127.0.0.1:47920", "http://127.0.0.1:47920/#/chat/1"))
        XCTAssertFalse(ConnectionAddress.sameOrigin("http://127.0.0.1:47920", "http://127.0.0.1:47921/"))
        XCTAssertFalse(ConnectionAddress.sameOrigin("http://127.0.0.1:47920", "https://127.0.0.1:47920/"))
        XCTAssertFalse(ConnectionAddress.sameOrigin("http://127.0.0.1:47920", "http://user@127.0.0.1:47920/"))
        XCTAssertFalse(ConnectionAddress.sameOrigin("http://127.0.0.1:47920", "autark-app:forget"))
        XCTAssertFalse(ConnectionAddress.sameOrigin(nil, "http://127.0.0.1:47920"))
        XCTAssertTrue(ConnectionAddress.sameOrigin("https://example.com", "https://EXAMPLE.com:443/x"))
        XCTAssertEqual(ConnectionAddress.defaultRelay, "wss://telecoding-relay.onrender.com/autark")
    }
}

final class CompaniesTests: XCTestCase {
    private func pc(_ fp: Character, name: String = "PC") -> Pc {
        let pub = Crypto.ed25519Public(seed: Bytes(repeating: UInt8(String(fp).unicodeScalars.first!.value), count: 32))
        return Pc(fingerprint: Crypto.fingerprint(pub), publicKey: Crypto.b64url(pub), name: name, deviceId: "dev_pc\(fp)")
    }

    /// `by`: the PC that answered the pairing (a stored one names none); `listed`: a PC its grant lists besides.
    private func paired(_ fp: Character, name: String = "PC", company: Membership? = nil, by: Character? = nil, listed: Character? = nil) -> Paired {
        Paired(relay: ConnectionAddress.defaultRelay, seed: Crypto.b64url(Crypto.newSeed()), deviceId: "dev_\(fp)",
               pcs: [pc(fp, name: name)] + (listed.map { [pc($0)] } ?? []), company: company, by: by.map { pc($0).fingerprint })
    }

    func testEachCompanyGetsItsOwnFixedPort() {
        let store = MemoryStore()
        let c = Companies(store: store)
        XCTAssertNil(c.currentPaired)
        XCTAssertEqual(c.port, 47920)
        XCTAssertEqual(c.add(paired("a")), "c1")
        XCTAssertEqual(c.port, 47920)
        XCTAssertEqual(c.add(paired("b")), "c2")
        XCTAssertEqual(c.port, 47921)
        XCTAssertEqual(c.currentId, "c2")
        XCTAssertEqual(c.count, 2)
        XCTAssertTrue(c.setCurrent("c1"))
        XCTAssertEqual(c.port, 47920)
        XCTAssertFalse(c.setCurrent("nope"))
        // ports are never reused after a company is removed
        XCTAssertEqual(c.remove("c1"), "c2")
        XCTAssertEqual(c.add(paired("c")), "c3")
        XCTAssertEqual(c.port, 47922)
        XCTAssertEqual(c.ports, [47921, 47922])
    }

    func testAPairingWithoutACompanyKeyNamesNone() {
        let c = Companies(store: MemoryStore())
        XCTAssertEqual(c.keys, [])
        c.add(paired("a"))
        XCTAssertEqual(c.keys, [], "a pairing from before companies had keys names none")
    }

    func testPairingAgainWithAKnownPcReplacesThatCompanysKeys() {
        let c = Companies(store: MemoryStore())
        c.add(paired("a"))
        c.setCard(name: "Teydra Lab", avatar: "data:image/png;base64,AAAA", person: " Sam ", logo: "data:image/png;base64,BBBB")
        let again = paired("a", by: "a")
        XCTAssertEqual(c.add(again), "c1")
        XCTAssertEqual(c.count, 1)
        XCTAssertEqual(c.currentPaired?.seed, again.seed)
        let list = try! Json.parse(c.listJson(pcName: "PC")) as! [Any]
        XCTAssertEqual(Json.str(list[0] as! JSONObject, "name"), "Teydra Lab", "the company's name and logo stay")
        XCTAssertNil(Json.str(list[0] as! JSONObject, "person"), "another person may have paired it: the one before is not named any more")
        XCTAssertNil(Json.str(list[0] as! JSONObject, "avatar"))
        XCTAssertNil(c.person("c1"))
        XCTAssertEqual(Json.str(list[0] as! JSONObject, "logo"), "data:image/png;base64,BBBB")
    }

    /// A record without a company key (from before companies had one) is the same company only when the PC that answered now stands in it.
    func testARecordWithoutACompanyKeyGoesByThePcThatAnswered() throws {
        let home = FakeCompany(), away = FakeCompany(name: "Orchard")
        let c = Companies(store: MemoryStore())
        c.add(paired("a"))
        XCTAssertEqual(c.add(paired("b", company: try XCTUnwrap(away.membership(phoneSeed: Crypto.newSeed())), by: "b", listed: "a")), "c2", "a PC the answer only lists proves nothing")
        XCTAssertEqual(c.keys, [away.pub], "the record without a key is as it was")
        XCTAssertEqual(c.add(paired("a", company: try XCTUnwrap(home.membership(phoneSeed: Crypto.newSeed())), by: "a")), "c1")
        XCTAssertEqual(c.keys, [home.pub, away.pub], "and has its key from now on")
        XCTAssertEqual(c.count, 2)
    }

    func testTheCompanyKeyDecidesOverASharedPc() throws {
        let home = FakeCompany(), away = FakeCompany(name: "Orchard")
        let c = Companies(store: MemoryStore())
        c.add(paired("a", company: try XCTUnwrap(home.membership(phoneSeed: Crypto.newSeed())), by: "a"))
        XCTAssertEqual(c.add(paired("a", company: try XCTUnwrap(away.membership(phoneSeed: Crypto.newSeed())), by: "a")), "c2", "the same PC, another company")
        let again = paired("b", company: try XCTUnwrap(home.membership(phoneSeed: Crypto.newSeed())), by: "b", listed: "a")
        XCTAssertEqual(c.add(again), "c1")
        XCTAssertEqual(c.keys, [home.pub, away.pub])
        XCTAssertEqual(c.currentPaired?.seed, again.seed)
    }

    func testTheCompanyIsKeptWithItsKeyBesideTheSeedAndPairingAgainWithItReplacesTheRecord() throws {
        let fake = FakeCompany()
        let phoneSeed = Crypto.newSeed()
        let member = try XCTUnwrap(fake.membership(phoneSeed: phoneSeed, name: "Teydra Lab"))
        let store = MemoryStore()
        let c = Companies(store: store)
        c.add(paired("a", company: member))
        XCTAssertEqual(c.currentPaired?.company, member, "the certificate, row, company and key come back")
        XCTAssertEqual(c.keys, [member.companyPub], "a pairing names the companies held")
        XCTAssertFalse(store.get("list")!.contains("\"pkcs8\""), "the key is kept as companyKey beside the seed, not in the company's JSON")
        let list = try Json.parse(c.listJson(pcName: nil)) as! [Any]
        XCTAssertEqual(Json.str(list[0] as! JSONObject, "name"), "Teydra Lab", "without a card: the company's own name")
        XCTAssertFalse(c.listJson(pcName: nil).contains(member.privateKey!))
        XCTAssertEqual(c.add(paired("z", company: member)), "c1", "the same company key: the same company, even without a shared PC")
        XCTAssertEqual(c.count, 1)
        // a phone paired before (no company) gets it by re-enrolment
        c.add(paired("b"))
        let before = c.currentPaired!
        c.setCompany(company: "c2", Paired(relay: before.relay, seed: before.seed, deviceId: before.deviceId, pcs: before.pcs, company: member))
        XCTAssertEqual(Companies(store: store).currentPaired?.company, member)
        c.setCompany(company: "c2", Paired(relay: before.relay, seed: "another", deviceId: before.deviceId, pcs: before.pcs, company: nil))
        XCTAssertEqual(c.currentPaired?.company, member, "nothing for another key or without a company")
    }

    func testAnOldRecordsTokenGoesAtTheNextSave() {
        let store = MemoryStore()
        let pub = Crypto.ed25519Public(seed: Bytes(repeating: 7, count: 32))
        store.put("list", Json.write([["id": "c1", "port": 47920, "seed": "x", "deviceId": "dev_x", "token": "tok_secret",
                                        "pcs": [["fingerprint": Crypto.fingerprint(pub), "publicKey": Crypto.b64url(pub), "name": "PC"] as JSONObject] as [Any]] as JSONObject] as [Any]))
        let c = Companies(store: store)
        XCTAssertEqual(c.currentPaired?.deviceId, "dev_x", "the record still reads")
        c.setCard(name: "A", avatar: nil)
        XCTAssertFalse(store.get("list")!.contains("tok_secret"), "identity-sync P8: no token is kept")
    }

    func testStateSurvivesARestartAndNeverShowsSecrets() {
        let store = MemoryStore()
        let c = Companies(store: store)
        c.add(paired("a", name: "Büro"))
        c.add(paired("b", name: "Home"))
        c.setCurrent("c1")
        let c2 = Companies(store: store)
        XCTAssertEqual(c2.currentId, "c1")
        XCTAssertEqual(c2.count, 2)
        XCTAssertEqual(c2.currentPaired?.pcs.first?.name, "Büro")
        XCTAssertEqual(c2.add(paired("c")), "c3", "the counter survives too")
        let shown = c2.listJson(pcName: "Büro")
        XCTAssertFalse(shown.contains("seed"))
        let list = try! Json.parse(shown) as! [Any]
        XCTAssertEqual(list.count, 3)
        XCTAssertEqual(Json.str(list[0] as! JSONObject, "name"), "Büro", "without a card the company is named after its first PC")
    }

    func testCardLimitsAndRemoval() {
        let c = Companies(store: MemoryStore())
        c.add(paired("a"))
        c.setCard(name: String(repeating: "x", count: 200), avatar: "http://not-an-image")
        var list = try! Json.parse(c.listJson(pcName: nil)) as! [Any]
        XCTAssertEqual((Json.str(list[0] as! JSONObject, "name") ?? "").count, 80)
        XCTAssertNil((list[0] as! JSONObject)["avatar"])
        c.setCard(name: "x", avatar: "data:image/png;base64," + String(repeating: "A", count: 20_000))
        list = try! Json.parse(c.listJson(pcName: nil)) as! [Any]
        XCTAssertNil((list[0] as! JSONObject)["avatar"], "over 16 KB: none")
        XCTAssertNil(c.remove("c1"))
        XCTAssertNil(c.currentPaired)
        XCTAssertEqual(c.count, 0)
    }
}
/// "Save to phone": the page's `download` chunks (ui/pwa/phone-download.ts) put together in order, at most 25 MB, one file at a time.
final class DownloadChunksTests: XCTestCase {
    private func chunk(_ seq: Int, _ bytes: Bytes, last: Bool, name: String = "../report.pdf") -> JSONObject {
        ["t": "download", "name": name, "mime": "application/pdf", "data": Crypto.b64Std(bytes), "seq": seq, "last": last]
    }

    func testChunksInOrderGiveTheWholeFile() {
        let file = DownloadChunks()
        XCTAssertNil(file.chunk(chunk(0, [1, 2], last: false)))
        XCTAssertNil(file.chunk(chunk(1, [3], last: false)))
        let whole = file.chunk(chunk(2, [4, 5], last: true))
        XCTAssertEqual(whole, DownloadChunks.File(name: "report.pdf", mime: "application/pdf", data: [1, 2, 3, 4, 5]), "the name without folders")
        XCTAssertEqual(file.chunk(chunk(0, [9], last: true))?.data, [9], "the next file starts at 0")
    }

    func testAGapOrTooMuchDropsTheFile() {
        let file = DownloadChunks()
        XCTAssertNil(file.chunk(chunk(0, [1], last: false)))
        XCTAssertNil(file.chunk(chunk(2, [3], last: true)), "a gap drops it")
        XCTAssertNil(file.chunk(chunk(1, [2], last: true)), "and nothing after it counts")
        XCTAssertNil(file.chunk(["t": "download", "seq": 0, "data": "!!", "last": true] as JSONObject), "no base64: nothing")
        let big = Bytes(repeating: 0, count: 13 * 1024 * 1024)
        XCTAssertNil(file.chunk(chunk(0, big, last: false)))
        XCTAssertNil(file.chunk(chunk(1, big, last: true)), "over 25 MB: nothing")
        XCTAssertEqual(DownloadChunks.safeName("a<b>:c\u{1}.txt"), "abc.txt")
        XCTAssertEqual(DownloadChunks.safeName("dir\\"), "dir")
        XCTAssertEqual(DownloadChunks.safeName("  "), "download")
    }
}

final class CssColorTests: XCTestCase {
    func testParse() {
        XCTAssertEqual(CssColor.parse("#202020", fallback: 1), 0xFF202020)
        XCTAssertEqual(CssColor.parse("#FFF", fallback: 1), 0xFFFFFFFF)
        XCTAssertEqual(CssColor.parse("rgb(32, 32, 32)", fallback: 1), 0xFF202020)
        XCTAssertEqual(CssColor.parse("rgba(255 0 128 / 0.5)", fallback: 1), 0xFFFF0080)
        XCTAssertEqual(CssColor.parse("rgba(0, 0, 0, 0)", fallback: 7), 7, "transparent: the fallback")
        XCTAssertEqual(CssColor.parse("transparent", fallback: 7), 7)
        XCTAssertEqual(CssColor.parse("#12", fallback: 7), 7)
        XCTAssertEqual(CssColor.parse(nil, fallback: 7), 7)
        XCTAssertEqual(CssColor.parse("rgb(300, -5, 12.6)", fallback: 7), 0xFFFF000D)
    }

    func testLight() {
        XCTAssertTrue(CssColor.isLight(0xFFF3F3F3))
        XCTAssertFalse(CssColor.isLight(0xFF202020))
    }
}
