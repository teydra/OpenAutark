// Is an app on this iPhone? Asked before opening it: XCTest's launch of an app that is not there blocks for more than a minute
// (CI run 52963433365), and the runner answers nobody meanwhile. LSApplicationWorkspace is private and iOS may tell a process
// only part of the truth, so it is believed only when it knows the Autark app, which stands beside this part on every iPhone.
import Foundation

@MainActor
enum RunnerApps {
    private typealias Ask = @convention(c) (AnyObject, Selector, NSString) -> Bool

    /// nil: iOS does not tell; then only opening it shows.
    static func installed(_ bundle: String) -> Bool? {
        guard ask("com.teydralab.autark") == true else { return nil }
        return ask(bundle)
    }

    private static func ask(_ bundle: String) -> Bool? {
        let shared = NSSelectorFromString("defaultWorkspace")
        let question = NSSelectorFromString("applicationIsInstalled:")
        guard let kind = NSClassFromString("LSApplicationWorkspace") as? NSObject.Type, kind.responds(to: shared),
              let space = kind.perform(shared)?.takeUnretainedValue() as? NSObject, space.responds(to: question),
              let code = space.method(for: question) else { return nil }
        return unsafeBitCast(code, to: Ask.self)(space, question, bundle as NSString)
    }
}
