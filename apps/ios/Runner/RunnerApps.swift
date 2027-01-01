// What iOS knows about apps. Which one fills the screen: SpringBoard's tree names its card. Is an app on this iPhone? Asked before
// opening it: XCTest's launch of an app that is not there blocks for more than a minute (CI run 52963433365), and the runner answers
// nobody meanwhile. LSApplicationWorkspace is private and iOS may tell a process only part of the truth, so it is believed only when
// it knows the Autark app, which stands beside this part on every iPhone.
import Foundation
import XCTest

@MainActor
enum RunnerApps {
    private typealias Ask = @convention(c) (AnyObject, Selector, NSString) -> Bool

    /// The apps that fill the screen, as SpringBoard's tree names them; empty on the home screen. nil: no tree.
    static func cards(_ springboard: XCUIApplication) -> [String]? {
        guard let root = try? springboard.snapshot() else { return nil }
        var found = [(id: String, frame: RunnerRect?)]()
        var open: [XCUIElementSnapshot] = [root]
        while let node = open.popLast() {
            if node.identifier.hasPrefix("card:") {
                found.append((id: node.identifier, frame: RunnerSnapshot.rect(node.frame)))
            } else {
                open.append(contentsOf: node.children.reversed())
            }
        }
        return RunnerFront.cards(found, screen: RunnerSnapshot.rect(root.frame))
    }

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
