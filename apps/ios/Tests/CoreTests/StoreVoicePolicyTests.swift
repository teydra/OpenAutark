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

    /// A call and its live voice pass; a recording to be turned into text does not, also not beside a call.
    func testCallsPassAndRecordingsDoNot() {
        for method in ["calls.start", "calls.signal", "calls.turn", "calls.realtimeOpen", "calls.realtimeSend", "calls.realtimePull", "calls.realtimeClose", "calls.end", "calls.decline"] {
            XCTAssertNil(StoreVoicePolicy.refusal(for: ["id": 9, "method": method, "params": ["callId": "k1"]]), method)
        }
        for method in ["voice.transcribe", "voice.retranscribe"] {
            let refusal = StoreVoicePolicy.refusal(for: ["id": 9, "method": method, "params": ["callId": "k1"]])
            XCTAssertEqual((refusal?["error"] as? JSONObject)?["code"] as? String, "forbidden", method)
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
