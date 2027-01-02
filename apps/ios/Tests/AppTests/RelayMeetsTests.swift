// Owns: the proof that the offer of a link over the public relays leaves in time with the addresses this iPhone has, also when a
// STUN server never answers (App/RTCLink.swift).
// Never: a link that opens (the run against a real PC), or the relays.
import Foundation
import XCTest
import AutarkCore
@testable import Autark

final class RelayMeetsTests: XCTestCase {
    func testASilentStunServerDoesNotCostTheLink() {
        // 192.0.2.1 is kept for documentation (RFC 5737): nothing there ever answers.
        let meets = RelayMeets(stun: ["stun:192.0.2.1:3478"])
        let offered = expectation(description: "the offer"), over = expectation(description: "the end")
        let began = Date(), sent = Locked((sdp: "", after: 99.0))
        meets.offer(turn: nil, exchange: { sdp, answer in
            sent.value = (sdp, Date().timeIntervalSince(began))
            offered.fulfill()
            answer(nil) // nobody takes it
        }, then: { link in
            XCTAssertNil(link)
            over.fulfill()
        })
        wait(for: [offered, over], timeout: 15)
        XCTAssertTrue(sent.value.sdp.contains("typ host"), "an offer without an address")
        XCTAssertLessThan(sent.value.after, 5.5, "finding gives the offer up after 6 s")
    }
}
