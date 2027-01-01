// The runner's inputs: tap, swipe, text, buttons, opening a link or an app. RunnerOps.run calls them on the main thread, after the lock
// was asked, and turns what XCTest finds wrong into the error code.
import UIKit
import XCTest

extension RunnerOps {
    private func coordinate(_ base: XCUIApplication, _ x: Double, _ y: Double) -> XCUICoordinate {
        base.coordinate(withNormalizedOffset: CGVector(dx: 0, dy: 0)).withOffset(CGVector(dx: x, dy: y))
    }

    /// The points as the pointer path takes them: on the screen held upright, also while the app lies on its side. The orientation given
    /// to the path does not turn them; a swipe down then went across, and nothing scrolled (CI run 53049415659). XCTest tells the place
    /// of three points, each time with a look at the app; the others follow from those.
    private func onScreen(_ points: [RunnerPoint], _ base: XCUIApplication) -> [CGPoint] {
        let zero = coordinate(base, 0, 0).screenPoint, right = coordinate(base, 100, 0).screenPoint, down = coordinate(base, 0, 100).screenPoint
        return points.map { p in
            let x = CGFloat(p.x / 100), y = CGFloat(p.y / 100)
            return CGPoint(x: zero.x + (right.x - zero.x) * x + (down.x - zero.x) * y, y: zero.y + (right.y - zero.y) * x + (down.y - zero.y) * y)
        }
    }

    func tap(x: Double, y: Double, count: Int, holdMs: Int) -> RunnerAnswer {
        let screen = screenNow()
        guard screen.contains(x: x, y: y) else { return .fail(.outOfBounds, "The point is outside the screen.", detail: ["screen": screen.bounds]) }
        let point = coordinate(anchor(), x, y)
        if holdMs > 0 {
            point.press(forDuration: Double(holdMs) / 1000)
        } else if count == 2 {
            point.doubleTap()
        } else {
            point.tap()
        }
        return .done()
    }

    func swipe(_ points: [RunnerPoint]) -> RunnerAnswer {
        let screen = screenNow()
        if RunnerSwipe.outside(points, screen: screen) != nil {
            return .fail(.outOfBounds, "A point of the swipe is outside the screen.", detail: ["screen": screen.bounds])
        }
        let base = anchor()
        if pathReady {
            // upright, the points are the screen's own: no look needed
            let places = screen.interface == 1 ? points.map { CGPoint(x: $0.x, y: $0.y) } : onScreen(points, base)
            let why = ATKRunnerBridge.swipe(xs: places.map { NSNumber(value: Double($0.x)) }, ys: places.map { NSNumber(value: Double($0.y)) },
                                            offsets: RunnerSwipe.offsets(points).map { NSNumber(value: $0) }, orientation: screen.interface)
            if why == nil { return .done(["mode": "path"]) }
            log("pointer path refused (\(why!)): straight line instead")
        }
        let line = RunnerSwipe.line(points)
        let start = coordinate(base, line.fromX, line.fromY)
        if line.velocity == 0 {
            start.press(forDuration: Double(line.pressMs) / 1000)
        } else {
            start.press(forDuration: max(0.05, Double(line.pressMs) / 1000), thenDragTo: coordinate(base, line.toX, line.toY),
                        withVelocity: XCUIGestureVelocity(rawValue: CGFloat(line.velocity)), thenHoldForDuration: Double(line.holdMs) / 1000)
        }
        return .done(["mode": "line"])
    }

    func typeText(_ text: String) -> RunnerAnswer {
        if let id = frontApp() { reach(id) }
        anchor().typeText(text)
        return .done(["typed": text.unicodeScalars.count])
    }

    func button(_ name: String) -> RunnerAnswer {
        let device = XCUIDevice.shared
        switch name {
        case "home":
            device.press(.home)
            if lockedNow(codeEntry: false) != true { settle { $0.isEmpty } } // behind the lock screen the app keeps its card
            front.didPressHome()
            return .done()
        case "action":
            guard caps.contains("button.action") else { return .fail(.unsupported, "This device has no action button.") }
            device.press(.action)
            return .done()
        case "volume_up", "volume_down":
            #if targetEnvironment(simulator)
            return .fail(.unsupported, "The Simulator has no volume buttons.")
            #else
            guard caps.contains("button.volume") else { return .fail(.unsupported, "This device has no volume buttons.") }
            device.press(name == "volume_up" ? .volumeUp : .volumeDown)
            return .done()
            #endif
        case "camera":
            #if targetEnvironment(simulator)
            return .fail(.unsupported, "The Simulator has no camera button.")
            #else
            guard caps.contains("button.camera") else { return .fail(.unsupported, "This device has no camera button.") }
            if #available(iOS 18.0, *) { device.press(.camera) }
            return .done()
            #endif
        default:
            return .fail(.badRequest, "Unknown button.")
        }
    }

    func open(url: String) -> RunnerAnswer {
        guard let link = URL(string: url) else { return .fail(.badRequest, "The link is not valid.") }
        XCUIDevice.shared.system.open(link)
        _ = RunLoop.current.run(mode: .default, before: Date(timeIntervalSinceNow: 1.5))
        front.didOpenLink() // XCUIApplication.state does not tell which app took it (CI run 44951831619); its card does
        let id = frontApp()
        if let id = id { reach(id) } // here there is time for it; the next look is quick
        return .done(["front": Self.frontJSON(id)])
    }

    func open(bundle: String) -> RunnerAnswer {
        let there = RunnerApps.installed(bundle)
        if diag { log("app there: \(there.map { String($0) } ?? "iOS does not tell")") }
        if there == false { return .fail(.appNotFound, "No app with this bundle id is installed.") }
        let target = app(bundle)
        target.activate()
        if !target.wait(for: .runningForeground, timeout: 10) {
            let state = target.state
            if state == .unknown || state == .notRunning { return .fail(.appNotFound, "No app with this bundle id is installed.") }
            return .fail(.openFailed, "iOS did not bring the app to the front.")
        }
        settle { $0 == [bundle] }
        front.didOpen(bundle)
        return .done(["front": ["bundle": bundle] as JSONObject])
    }
}
