// Owns: the rule of the App Store build that nothing reaches the PC from the Lock Screen (Konrad 03.12.2026): every intent that
// sends something to the PC – text, a screenshot, an answer to the AI, Pause / Continue / Stop – requires local device
// authentication; only opening the app runs without it. "Talk to Autark" may record on a locked iPhone and has its own rule: what was
// said then stays on the iPhone until Autark is opened, unless the person allowed more (VoiceInbox, VoiceInboxTests). Every intent
// struct in Autark/ is classified here, so a new intent that nobody classified makes this test red, and a sending intent without the
// lock makes the Store run red.
import XCTest
import AppIntents
@testable import Autark

final class LockScreenIntentTests: XCTestCase {
    /// Intents that reach the PC (QuickBridge .answer / .control / .screenshot, or a draft that the app then sends).
    private static let sending: Set<String> = [
        "SendScreenshotIntent", "QuickReplyIntent", "ScreenshotControlIntent", "LiveAnswerIntent", "LiveControlIntent",
    ]
    /// Intents that only open the app (QuickBridge .open) – the one thing allowed from the Lock Screen.
    private static let openOnly: Set<String> = ["OpenChatIntent", "OpenAutarkIntent"]
    /// Intents compiled only outside the App Store build (#if !APP_STORE); the archive check proves they are not shipped.
    private static let notInStore: Set<String> = ["DictateIntent", "DictateControlIntent"]
    /// "Talk to Autark" and the end of its recording, each with the one call it may make: what is said goes out only through VoiceInbox.
    private static let ownRule = ["TalkIntent": "TalkCenter.shared.talk(ways)", "TalkStopIntent": "TalkBridge.stop"]

    /// Every `struct X: …Intent` declared under apps/ios/Autark, with the source text of its declaration.
    private func intentsInSource() throws -> [String: String] {
        let root = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent("Autark")
        guard let walker = FileManager.default.enumerator(at: root, includingPropertiesForKeys: nil) else {
            throw XCTSkip("source folder not readable: \(root.path)")
        }
        let header = try NSRegularExpression(pattern: #"(?m)^\s*struct\s+(\w+)\s*:\s*([^{]*)\{"#)
        var found: [String: String] = [:]
        for case let file as URL in walker where file.pathExtension == "swift" {
            let text = try String(contentsOf: file, encoding: .utf8)
            let ns = text as NSString
            let matches = header.matches(in: text, range: NSRange(location: 0, length: ns.length))
            for (i, match) in matches.enumerated() {
                let name = ns.substring(with: match.range(at: 1))
                let conformances = ns.substring(with: match.range(at: 2))
                let isIntent = conformances.split(separator: ",").contains {
                    $0.trimmingCharacters(in: .whitespaces).hasSuffix("Intent")
                }
                guard isIntent else { continue }
                let end = i + 1 < matches.count ? matches[i + 1].range.location : ns.length
                found[name] = ns.substring(with: NSRange(location: match.range.location, length: end - match.range.location))
            }
        }
        return found
    }

    /// A new intent has to be put into one of the four lists – which decides whether it needs the lock.
    func testEveryIntentIsClassified() throws {
        let found = try intentsInSource()
        XCTAssertTrue(Set(found.keys).isSuperset(of: Self.sending.union(Self.openOnly)),
                      "the source scan missed known intents – found only \(found.keys.sorted())")
        let known = Self.sending.union(Self.openOnly).union(Self.notInStore).union(Self.ownRule.keys)
        for name in found.keys.sorted() where !known.contains(name) {
            XCTFail("\(name) is a new intent: list it in LockScreenIntentTests – sending (needs .requiresLocalDeviceAuthentication " +
                    "in the App Store build), openOnly or notInStore")
        }
    }

    /// The open-only intents really only open the app: every QuickBridge / QuickCenter command in them is .open.
    func testOpenOnlyIntentsOnlyOpenTheApp() throws {
        let found = try intentsInSource()
        for name in Self.openOnly.sorted() {
            let body = try XCTUnwrap(found[name], "\(name) not found in the source")
            let commands = ["QuickBridge.run(", "QuickCenter.handle("].flatMap { body.components(separatedBy: $0).dropFirst() }
            XCTAssertFalse(commands.isEmpty, "\(name) runs no QuickBridge / QuickCenter command")
            for command in commands {
                XCTAssertTrue(command.hasPrefix(".open("), "\(name) does more than open the app: \(command.prefix(30))…")
            }
            XCTAssertFalse(body.contains("authenticationPolicy"), "\(name) opens the app; it stays reachable from the Lock Screen")
        }
    }

    /// The spoken request reaches the PC through VoiceInbox alone: its intents run none of the other commands, and nothing in TalkCenter
    /// sends past it.
    func testASpokenRequestHasOnlyItsOwnWay() throws {
        let found = try intentsInSource()
        for (name, call) in Self.ownRule {
            let body = try XCTUnwrap(found[name], "\(name) not found in the source")
            XCTAssertTrue(body.contains(call), "\(name) no longer calls \(call)")
            for other in ["QuickBridge", "QuickCenter", "QuickSend", "ShareInbox"] { XCTAssertFalse(body.contains(other + "."), "\(name) uses \(other)") }
        }
        let center = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent("Autark/App/Quick/TalkCenter.swift")
        let text = try String(contentsOf: center, encoding: .utf8)
        for other in ["QuickSend.", "ShareInbox", ".request(\"", "postSpoken", "postWords"] { XCTAssertFalse(text.contains(other), "TalkCenter sends past VoiceInbox: \(other)") }
    }

    /// Every sending intent declares its lock in the source, inside the App Store branch.
    func testSendingIntentsDeclareTheLockForTheStore() throws {
        let found = try intentsInSource()
        for name in Self.sending.sorted() {
            let body = try XCTUnwrap(found[name], "\(name) not found in the source")
            XCTAssertTrue(body.contains("#if APP_STORE"), "\(name) has no App Store branch")
            XCTAssertTrue(body.contains("authenticationPolicy: IntentAuthenticationPolicy { .requiresLocalDeviceAuthentication }"),
                          "\(name) reaches the PC but does not require the unlocked device in the App Store build")
        }
    }

#if APP_STORE
    /// The compiled App Store build: what iOS actually reads for each sending intent.
    func testStoreBuildSendingIntentsRequireTheUnlockedDevice() {
        let policies: [(String, IntentAuthenticationPolicy)] = [
            ("SendScreenshotIntent", SendScreenshotIntent.authenticationPolicy),
            ("QuickReplyIntent", QuickReplyIntent.authenticationPolicy),
            ("ScreenshotControlIntent", ScreenshotControlIntent.authenticationPolicy),
            ("LiveAnswerIntent", LiveAnswerIntent.authenticationPolicy),
            ("LiveControlIntent", LiveControlIntent.authenticationPolicy),
        ]
        XCTAssertEqual(Set(policies.map { $0.0 }), Self.sending, "every sending intent is checked here")
        for (name, policy) in policies {
            switch policy {
            case .requiresLocalDeviceAuthentication: break
            default: XCTFail("\(name) reaches the PC without the unlocked device: \(policy)")
            }
        }
    }
#endif
}
