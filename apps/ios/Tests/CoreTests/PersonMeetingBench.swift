// Owns: the meeting server's end in the tests of My ID: it holds PersonMeeting of one phone, hands it what a server would say, and writes down
// everything it hears and every other reason to wait, with the time. Never: a socket, a test, an answer nobody asked it for.
import Foundation
@testable import AutarkCore

final class MeetingBench: PersonServer {
    let phone: TestPhone
    let time: TestTime
    let notes: PersonNotes
    let key: PersonKey
    /// Whom the phone wants to meet.
    var pins = [PersonWhom.Pin]()
    /// The public half of what others seal to.
    let box: String
    /// What happened, as the shared cases write it.
    private(set) var happens = [JSONObject]()
    private(set) var meeting: PersonMeeting!
    /// Who waits for the answer to which question.
    private var open = [Int: (JSONObject) -> Void]()
    private var refs = 0
    private let begin: Int64

    init(_ phone: TestPhone, box: Bytes = Bytes(repeating: 7, count: 32), at begin: Int64 = TestPhone.begin) throws {
        self.phone = phone
        self.begin = begin
        time = TestTime(begin)
        notes = PersonNotes(phone.place)
        key = try phone.me
        self.box = Crypto.b64url(try Crypto.x25519(secret: box, peerPublic: [9] + Bytes(repeating: 0, count: 31)))
        meeting = PersonMeeting(as: key, PersonMeeting.Deps(
            look: { try phone.look }, speaker: phone.speaker, notes: notes, clock: { [time] in time.at }, timers: { [time] in time.set($0, $1) },
            pins: { [unowned self] in self.pins },
            other: { [unowned self] in
                self.happen(["does": "a new My ID"])
                self.meeting.stop()
            },
            changed: { [unowned self] in self.happen(["waits": self.meeting.waits?.rawValue ?? "nothing"]) }))
    }

    private func happen(_ what: JSONObject) { happens.append(what.merging(["at": Double(time.at - begin)]) { $1 }) }

    /// What the phone said so far, message by message.
    var said: [JSONObject] { happens.compactMap { $0["says"] as? JSONObject } }
    /// "hello", "take" and so on.
    var words: [String] { said.map { $0["t"] as? String ?? "?" } }

    // MARK: the connection, as the phone has it

    func tell(_ frame: JSONObject) { happen(["says": frame]) }

    func ask(_ frame: JSONObject, _ answer: @escaping (JSONObject) -> Void) {
        refs += 1
        open[refs] = answer
        happen(["says": frame.merging(["ref": Double(refs)]) { $1 }])
    }

    // MARK: what the server does

    func connects() { happens.append(["does": "connects"]) }

    /// The time since the beginning; what is due until then has run.
    func reaches(_ milliseconds: Int64) { time.run(begin + milliseconds - time.at) }

    /// The server says this.
    func gets(_ frame: JSONObject) {
        switch frame["t"] as? String {
        case "challenge":
            if let hello = meeting.hello(frame, box: box, on: self) { tell(hello); return }
            happen(["does": "closes"])
            connects()
        case "ready": meeting.ready(on: self)
        default: open[(frame["ref"] as? Double).map { Int($0) } ?? 0]?(frame) // also a second time
        }
    }

    func breaks() {
        meeting.ended(on: self)
        connects()
    }

    /// A connection up to the point where the server registered the phone.
    func opens(_ nonce: String = "n") {
        connects()
        gets(["t": "challenge", "v": 1.0, "n": nonce, "max": 2.0, "numbers": 1.0])
        gets(["t": "ready"])
    }

    /// The answer to the newest question.
    func answers(_ frame: JSONObject) { gets(frame.merging(["ref": Double(refs)]) { $1 }) }
    func answers(yes: Bool) { answers(["t": "number", "yes": yes]) }
}
