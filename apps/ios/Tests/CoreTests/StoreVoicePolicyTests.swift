import XCTest
@testable import AutarkCore

final class StoreVoicePolicyTests: XCTestCase {
    func testBlocksTranscriptionAndAudioUploadBeforeForwarding() {
        let requests: [(String, JSONObject)] = [
            ("voice.transcribe", ["fileId": "old-recording"]),
            ("files.upload", ["name": "Dictation, 1 s.wav", "mime": "application/octet-stream"]),
            ("files.uploadChunk", ["name": "recording", "mime": " Audio/WAV; codec=pcm", "index": 0]),
            ("files.uploadChunk", ["name": "recording", "mime": "audio/opus", "index": 1]),
        ]
        for (method, params) in requests {
            let refusal = StoreVoicePolicy.refusal(for: ["id": 42, "method": method, "params": params])
            XCTAssertEqual(refusal?["id"] as? Int, 42, method)
            XCTAssertEqual((refusal?["error"] as? JSONObject)?["code"] as? String, "forbidden", method)
        }
    }

    func testPassesTextCameraPhotosAndDocuments() {
        let requests: [(String, JSONObject)] = [
            ("tasks.addLine", ["text": "Written task"]),
            ("messages.send", ["body": "Written message"]),
            ("files.uploadChunk", ["name": "screenshot.PNG", "mime": "image/png"]),
            ("files.upload", ["name": "manual.pdf", "mime": "application/pdf"]),
        ]
        for (method, params) in requests {
            XCTAssertNil(StoreVoicePolicy.refusal(for: ["id": 42, "method": method, "params": params]), method)
        }
        XCTAssertNil(StoreVoicePolicy.refusal(for: ["id": 42, "result": ["ok": true]]))
    }

    /// The same line as the bundled UI: no call is started, joined or carried; ending or declining one still goes through.
    func testCallsAreRefusedButEndingOneIsNot() {
        for method in ["calls.start", "calls.signal", "calls.turn", "voice.retranscribe"] {
            let refusal = StoreVoicePolicy.refusal(for: ["id": 9, "method": method, "params": ["conversationId": "c1"]])
            XCTAssertEqual((refusal?["error"] as? JSONObject)?["code"] as? String, "forbidden", method)
        }
        for method in ["calls.end", "calls.decline", "calls.peers"] {
            XCTAssertNil(StoreVoicePolicy.refusal(for: ["id": 9, "method": method, "params": ["callId": "k1"]]), method)
        }
    }

    /// Felix's review of e99bde9d: the realtime session opens on its own, without calls.start. Its start and its audio
    /// in both directions are refused natively; interrupting and closing a session still go through.
    func testRealtimeStartAndAudioAreRefusedButCleanupIsNot() {
        let blocked: [(String, JSONObject)] = [
            ("calls.realtimeOpen", ["conversationId": "c1"]),
            ("calls.realtimeOpen", ["conversationId": "c1", "callId": "k1"]),
            ("calls.realtimeSend", ["sessionId": "s1", "audio": "AAAA"]),
            ("calls.realtimePull", ["sessionId": "s1", "after": 0]),
        ]
        for (method, params) in blocked {
            let refusal = StoreVoicePolicy.refusal(for: ["id": 11, "method": method, "params": params])
            XCTAssertEqual(refusal?["id"] as? Int, 11, method)
            XCTAssertEqual((refusal?["error"] as? JSONObject)?["code"] as? String, "forbidden", method)
        }
        for (method, params) in [("calls.realtimeClose", ["sessionId": "s1"]), ("calls.realtimeInterrupt", ["sessionId": "s1", "playedMs": 120])] as [(String, JSONObject)] {
            XCTAssertNil(StoreVoicePolicy.refusal(for: ["id": 11, "method": method, "params": params]), method)
        }
    }

    func testFeedbackCallsAndNativeEntriesAreBlocked() {
        for method in ["feedback.context", "feedback.create", "feedback.send", "feedback.inboxList"] {
            let frame: JSONObject = ["id": 7, "method": method]
            XCTAssertTrue(StoreVoicePolicy.blocksFeedback(frame))
            XCTAssertEqual((StoreVoicePolicy.refusal(for: frame)?["error"] as? JSONObject)?["code"] as? String, "forbidden")
            XCTAssertTrue(StoreVoicePolicy.blocksFeedback(["method": method]))
        }
        XCTAssertFalse(StoreVoicePolicy.blocksFeedback(["method": "messages.send"]))
        XCTAssertFalse(StoreVoicePolicy.blocksFeedback(["method": "files.upload"]))
        XCTAssertTrue(StoreVoicePolicy.blocksNativeEvent("feedback"))
        XCTAssertTrue(StoreVoicePolicy.blocksNativeEvent("crash"))
        XCTAssertFalse(StoreVoicePolicy.blocksNativeEvent("share"))
    }
}
