// Simulator CI only (Tools/hand-proof.py): takes phone use steps from files instead of a PC's link and answers them into files, so a run
// proves the way a PC's step takes from there on: PhoneUseResponder, HandDesk, the control part on 127.0.0.1, another app's screen.
// Each answer says where Autark stood then (0 in front, 2 behind): it has to go on while another app is in front.
#if AUTARK_SIM_E2E && targetEnvironment(simulator) && !APP_STORE
import UIKit
import AutarkCore

@MainActor
final class HandProof {
    private static var running: HandProof?
    private let folder: URL
    private let answering = PhoneUseResponder()
    private var timer: Timer?

    static func start(_ path: String) {
        running = HandProof(URL(fileURLWithPath: path))
    }

    private init(_ folder: URL) {
        self.folder = folder
        HandCenter.shared.wire(answering)
        answering.onReply = { reply in onMain { HandProof.write(reply, folder) } }
        timer = Timer.scheduledTimer(withTimeInterval: 0.05, repeats: true) { [weak self] _ in MainActor.assumeIsolated { self?.take() } }
    }

    private func take() {
        let file = folder.appendingPathComponent("step.json")
        guard let data = try? Data(contentsOf: file) else { return }
        try? FileManager.default.removeItem(at: file)
        guard let step = (try? JSONSerialization.jsonObject(with: data)) as? JSONObject, let request = PhoneUseResponder.Request(step) else { return }
        answering.handle(request)
    }

    private static func write(_ reply: JSONObject, _ folder: URL) {
        var out = reply
        out["autark"] = UIApplication.shared.applicationState.rawValue
        guard let id = Json.str(reply, "id"), let data = try? JSONSerialization.data(withJSONObject: out) else { return }
        try? data.write(to: folder.appendingPathComponent(id + ".answer"), options: .atomic)
    }
}
#endif