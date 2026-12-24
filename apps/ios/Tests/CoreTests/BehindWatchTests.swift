// BehindWatch: while the activity says "working" and Autark is behind something else, iOS's background time is held, and the activity goes
// before iOS suspends the app without a `done`. Time and iOS are the test's.
import XCTest
@testable import AutarkCore

final class BehindWatchTests: XCTestCase {
    /// iOS as the watch sees it: `left` seconds of background time from the moment it was asked for.
    private final class Phone {
        let time = ManualTime()
        var left = 30.0
        var gives = true
        var log = [String]()
        private var since: Int64 = 0

        func watch(behind: Bool = false) -> BehindWatch {
            BehindWatch(behind: behind, after: { [time] ms, work in time.after(ms, work) },
                        remaining: { self.left - Double(self.time.now - self.since) / 1000 },
                        hold: { self.log.append("hold"); self.since = self.time.now; return self.gives },
                        release: { self.log.append("release") },
                        close: { self.log.append("close") })
        }

        func advance(seconds: Int) { for _ in 0..<(seconds * 2) { time.advance(500) } }
    }

    func testDoneBeforeTheLimitClosesNothing() {
        let phone = Phone()
        let watch = phone.watch()
        watch.set(working: true)
        phone.advance(seconds: 60)
        XCTAssertEqual(phone.log, [], "in front nothing is held")
        watch.set(behind: true)
        phone.advance(seconds: 15)
        watch.set(working: true)
        XCTAssertEqual(phone.log, ["hold"], "a line in between changes nothing")
        watch.set(working: false)
        phone.advance(seconds: 60)
        XCTAssertEqual(phone.log, ["hold", "release"])
    }

    func testWithoutDoneTheActivityGoesBeforeIosSuspendsTheApp() {
        let phone = Phone()
        let watch = phone.watch()
        watch.set(working: true)
        watch.set(behind: true)
        phone.advance(seconds: 22)
        XCTAssertEqual(phone.log, ["hold"])
        phone.advance(seconds: 2)
        XCTAssertEqual(phone.log, ["hold", "close"], "with a few seconds left, not after them")
        watch.limit()
        watch.set(working: false)
        watch.set(behind: false)
        phone.advance(seconds: 60)
        XCTAssertEqual(phone.log, ["hold", "close"], "once, and close gives the time back itself")
        watch.set(working: true)
        watch.set(behind: true)
        XCTAssertEqual(phone.log, ["hold", "close", "hold"], "the next activity is watched again")
    }

    func testBackInFrontTheActivityStays() {
        let phone = Phone()
        let watch = phone.watch()
        watch.set(working: true)
        watch.set(behind: true)
        phone.advance(seconds: 21)
        watch.set(behind: false)
        phone.advance(seconds: 60)
        XCTAssertEqual(phone.log, ["hold", "release"], "a timer of the earlier watch does nothing")
        watch.set(behind: true)
        phone.advance(seconds: 10)
        XCTAssertEqual(phone.log, ["hold", "release", "hold"], "the next time counts from its own start")
    }

    /// Continue, or an answer on the Lock Screen, starts work again while Autark is behind.
    func testWorkThatStartsBehindIsWatched() {
        let phone = Phone()
        let watch = phone.watch(behind: true)
        watch.set(working: false)
        phone.advance(seconds: 60)
        XCTAssertEqual(phone.log, [], "a pause and a question stay")
        watch.set(working: true)
        phone.advance(seconds: 40)
        XCTAssertEqual(phone.log, ["hold", "close"])
    }

    func testUnlimitedTimeClosesNothingUntilIosEndsIt() {
        let phone = Phone()
        phone.left = .greatestFiniteMagnitude
        let watch = phone.watch(behind: true)
        watch.set(working: true)
        phone.advance(seconds: 600)
        XCTAssertEqual(phone.log, ["hold"])
        watch.limit()
        XCTAssertEqual(phone.log, ["hold", "close"], "iOS's own word that the time is over")
    }

    func testWithoutBackgroundTimeTheActivityGoesAtOnce() {
        let phone = Phone()
        phone.gives = false
        let watch = phone.watch()
        watch.set(working: true)
        watch.set(behind: true)
        phone.advance(seconds: 10)
        XCTAssertEqual(phone.log, ["hold", "close"])
    }
}
