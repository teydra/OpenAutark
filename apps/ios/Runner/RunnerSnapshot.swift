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

    /// The keyboard's focus, or `hasFocus`, where the snapshot object answers it (read at run time, so no SDK difference breaks the build).
    static func focused(_ s: XCUIElementSnapshot) -> Bool {
        guard let object = s as AnyObject as? NSObject else { return false }
        return ["hasKeyboardFocus", "hasFocus"].contains { object.responds(to: NSSelectorFromString($0)) && (object.value(forKey: $0) as? Bool) == true }
    }

    /// Whether a secret field holds something, never what: one dot for any content (RunnerTree sends only `filled`).
    static func dots(_ s: XCUIElementSnapshot) -> String {
        let value = RunnerTree.valueText(s.value)
        return value.isEmpty || value == s.placeholderValue ? "" : "\u{2022}"
    }
}
