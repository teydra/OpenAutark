import XCTest

/// XCUIElementSnapshot → RunnerElement (the pure data form of AutarkCore's RunnerTree).
@MainActor
enum RunnerSnapshot {
    static func element(_ s: XCUIElementSnapshot, depth: Int, maxDepth: Int, budget: inout Int) -> RunnerElement {
        let raw = Int(s.elementType.rawValue)
        let type = RunnerTree.typeName(raw: raw)
        let secure = type == "SecureTextField"
        var e = RunnerElement(type: type, label: s.label, value: secure ? Self.dots(s) : RunnerTree.valueText(s.value), identifier: s.identifier, title: s.title,
                              placeholder: s.placeholderValue ?? "", frame: rect(s.frame), enabled: s.isEnabled, selected: s.isSelected, focused: focused(s))
        let children = s.children
        if children.isEmpty || budget <= 0 { return e }
        if depth >= maxDepth {
            e.children = [RunnerElement(type: "Other")] // marks "there is more" for the depth limit
            return e
        }
        for child in children {
            guard budget > 0 else { break }
            budget -= 1
            e.children.append(element(child, depth: depth + 1, maxDepth: maxDepth, budget: &budget))
        }
        return e
    }

    static func rect(_ frame: CGRect) -> RunnerRect? {
        guard !frame.isNull, !frame.isInfinite else { return nil }
        let r = RunnerRect(x: Double(frame.origin.x), y: Double(frame.origin.y), width: Double(frame.size.width), height: Double(frame.size.height))
        return r.isUsable ? r : nil
    }

    /// The keyboard's focus (read at run time, so no SDK difference breaks the build). `hasFocus` only where iOS does not answer that:
    /// in web pages it is true for every element (run 52976757215).
    static func focused(_ s: XCUIElementSnapshot) -> Bool { says("hasKeyboardFocus", s) ?? says("hasFocus", s) ?? false }

    private static func says(_ key: String, _ s: XCUIElementSnapshot) -> Bool? {
        guard let object = s as AnyObject as? NSObject, object.responds(to: NSSelectorFromString(key)) else { return nil }
        return object.value(forKey: key) as? Bool
    }

    /// For the CI log: what each of the two says on this screen.
    static func focusNote(_ s: XCUIElementSnapshot) -> String {
        var all = [s], at = 0
        while at < all.count { all += all[at].children; at += 1 }
        return ["hasKeyboardFocus", "hasFocus"].map { key in
            let told = all.compactMap { says(key, $0) }
            return "\(key) answered by \(told.count), true for \(told.filter { $0 }.count)"
        }.joined(separator: "; ") + " of \(all.count)"
    }

    /// Whether a secret field holds something, never what: one dot for any content (RunnerTree sends only `filled`).
    static func dots(_ s: XCUIElementSnapshot) -> String {
        let value = RunnerTree.valueText(s.value)
        return value.isEmpty || value == s.placeholderValue ? "" : "\u{2022}"
    }
}
