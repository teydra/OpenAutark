// Owns: the app entry – one model (with the system's notification center and push registration), its first screen, pair links (the
// Universal Link https://openautark.com/pair/#<id> once the site's association file and the signed app exist; the custom scheme
// autark://pair/<id> works without them), the lifecycle hook that reconnects when the app comes forward, and the app delegate that
// hears Apple's push token.
// Never: does anything before the model's start(), or asks for notifications at launch.
import SwiftUI
import AutarkCore
import AutarkPlatform

@main
struct AutarkApp: App {
    @UIApplicationDelegateAdaptor(AppDelegate.self) private var delegate
    /// The unit tests run inside this app (hosted): they bring their own models, so the host app keeps to what it was before notifications.
    private static let hostsTests = ProcessInfo.processInfo.environment["XCTestConfigurationFilePath"] != nil
    /// The Live Activity's and the controls' buttons run here (LiveActivityIntent / openAppWhenRun), also when iOS launched the app
    /// in the background for them: the handler is set before any scene exists.
    init() {
        QuickBridge.handler = { command in await QuickCenter.handle(command) }
        TalkBridge.stop = { keep in await TalkCenter.shared.stop(keep: keep) }
        // Before the first connection: the PCs are also found over the public relays (Finding). Never in a test process, which would use the real ones.
        if !Self.hostsTests { Finding.use(Finding(connector: URLSessionConnector(), memory: FindKept(), meets: RelayMeets())) }
    }

    var body: some Scene {
        WindowGroup { AppScreen() }
    }
}

/// The app's window. The model is taken here and not in the app: iOS also starts the app for a ring before the first unlock, without a
/// window, and a model made then would find no company (RingPhone).
private struct AppScreen: View {
    @StateObject private var model = AppModel.shared
    @Environment(\.scenePhase) private var scenePhase

    var body: some View {
        RootView(model: model)
            .onAppear { model.start() }
            .onOpenURL { model.openLink($0) }
#if APP_STORE
            .onChange(of: scenePhase, initial: true) { _, phase in model.scenePhaseChanged(phase) }
            .modifier(StoreDraftPresenter(model: model, review: model.storeDraftReview))
#else
            .onChange(of: scenePhase) { _, phase in model.scenePhaseChanged(phase) }
            .sheet(isPresented: $model.dictating) { DictationView(model: model) }
            .modifier(HeldPostsPresenter(model: model))
#endif
            .overlay(alignment: .top) {
                if let note = model.quickNote {
                    Text(note).font(.footnote.weight(.semibold)).multilineTextAlignment(.center).padding(.horizontal, 14).padding(.vertical, 8)
                        .background(.regularMaterial, in: Capsule()).padding(.top, 8).padding(.horizontal, 16)
                        .task(id: note) { // a longer line stays longer, and one about a running leave until that has ended
                            repeat { try? await Task.sleep(nanoseconds: UInt64(max(3, note.count / 15)) * 1_000_000_000) } while model.leavingId != nil && !Task.isCancelled
                            if !Task.isCancelled { model.quickNote = nil }
                        }
                }
            }
    }
}
