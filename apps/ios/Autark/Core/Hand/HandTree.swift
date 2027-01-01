// Owns: an iPhone's screen in the words our agents know from Android (ScreenTree.java): the runner's nodes become rows of depth,
// parent, text, desc, id, cls and bounds in screen pixels, plus what `moon` needs of a row (edit, hint, filled, heading, up, down).
// iOS wraps nearly everything in nameless containers: those are left out and what they hold moves up to the next kept row.
// What a secret field holds is never here: the runner already leaves it out.
// Never: talks to the runner or touches anything (Linux tests).
import Foundation

/// The screen as the runner describes it, and its size in pixels: the one unit of every step on this side.
public struct HandScreen: Equatable {
    public let scale: Double
    public let width: Int
    public let height: Int
    public let landscape: Bool

    public init(_ json: JSONObject) {
        let points = (RunnerRequest.finite(json["width"]) ?? 0, RunnerRequest.finite(json["height"]) ?? 0)
        scale = max(1, RunnerRequest.finite(json["scale"]) ?? 1)
        width = Int((points.0 * scale).rounded())
        height = Int((points.1 * scale).rounded())
        landscape = (Json.str(json, "orientation") ?? "").hasPrefix("landscape")
    }

    public var json: JSONObject { ["width": width, "height": height] }

    public func holds(_ x: Double, _ y: Double) -> Bool { x >= 0 && y >= 0 && x < Double(width) && y < Double(height) }

    /// A pixel as the runner's point, never past the last one.
    public func point(_ x: Double, _ y: Double) -> (x: Double, y: Double) {
        (RunnerScreen.round1(min(x, Double(width) - 1) / scale), RunnerScreen.round1(min(y, Double(height) - 1) / scale))
    }
}

public struct HandRow: Equatable {
    public var depth = 0
    public var parent = -1
    public var text = ""
    public var desc = ""
    public var id = ""
    public var type = ""
    public var app = ""
    /// Left, top, right, bottom in pixels, cut to the screen; nil: nothing of it shows.
    public var bounds: [Int]?
    public var clickable = false
    public var scrollable = false
    /// nil: it has no on and off.
    public var checked: Bool?
    public var enabled = true
    public var focused = false
    public var selected = false
    public var secret = false
    public var edit = false
    public var lines = false
    public var hint = ""
    public var filled = false
    public var heading = false
    public var up = false
    public var down = false

    /// A row of `ui_tree`; with `moon` also what only that step tells, and without the app's name on every row.
    public func json(moon: Bool) -> JSONObject {
        var out: JSONObject = ["depth": depth, "parent": parent, "cls": type]
        if !text.isEmpty { out["text"] = text }
        if !desc.isEmpty { out["desc"] = desc }
        if !id.isEmpty { out["id"] = id }
        if let bounds = bounds { out["bounds"] = bounds }
        if clickable { out["clickable"] = true }
        if scrollable { out["scrollable"] = true }
        if let checked = checked { out["checkable"] = true; out["checked"] = checked }
        if !enabled { out["enabled"] = false }
        if focused { out["focused"] = true }
        if selected { out["selected"] = true }
        if secret { out["password"] = true }
        guard moon else {
            if desc.isEmpty && !hint.isEmpty { out["desc"] = hint } // often the only name an empty field has
            if !app.isEmpty { out["pkg"] = app }
            return out
        }
        if edit { out["edit"] = true }
        if lines { out["lines"] = true }
        if !hint.isEmpty { out["hint"] = hint }
        if filled { out["filled"] = true }
        if heading { out["heading"] = true }
        if up { out["up"] = true }
        if down { out["down"] = true }
        return out
    }

    public func holds(_ x: Double, _ y: Double) -> Bool {
        guard let b = bounds else { return false }
        return x >= Double(b[0]) && x < Double(b[2]) && y >= Double(b[1]) && y < Double(b[3])
    }

    /// What a person would call it.
    public var name: String { !text.isEmpty ? text : (!desc.isEmpty ? desc : hint) }
}

public enum HandTree {
    static let boxes: Set<String> = ["Any", "Other", "Group", "LayoutArea", "LayoutItem", "Matte", "Window", "SplitGroup"]
    static let fields: Set<String> = ["TextField", "SecureTextField", "SearchField", "TextView", "ComboBox"]
    static let switches: Set<String> = ["Switch", "Toggle", "CheckBox", "RadioButton"]
    static let lists: Set<String> = ["ScrollView", "Table", "CollectionView", "WebView", "Picker", "PickerWheel", "Outline"]
    static let tapped: Set<String> = [
        "Button", "PopUpButton", "MenuButton", "ToolbarButton", "Key", "Link", "Icon", "MenuItem", "Cell", "Tab", "SegmentedControl",
        "Slider", "Stepper", "PickerWheel", "DisclosureTriangle", "DatePicker", "ColorWell", "IncrementArrow", "DecrementArrow",
    ]

    /// The runner's `tree` answer as rows. A parent always stands before what it holds.
    public static func rows(_ tree: JSONObject, _ screen: HandScreen) -> [HandRow] {
        let nodes = tree["nodes"] as? [Any] ?? []
        var out = [HandRow]()
        var kept = [Int](repeating: -1, count: nodes.count) // node → its own row, or the nearest kept one above
        var types = [String](repeating: "", count: nodes.count)
        var app = Json.str(tree["front"] as? JSONObject ?? [:], "bundle") ?? ""
        for (i, raw) in nodes.enumerated() {
            guard let node = raw as? JSONObject else { continue }
            let above = Json.num(node, "p", -1)
            let parent = above >= 0 && above < i ? kept[above] : -1
            types[i] = Json.str(node, "type") ?? "Other"
            if let own = Json.str(node, "app") { app = own }
            var row = row(node, types[i], screen)
            row.app = app
            row.parent = parent
            row.depth = parent < 0 ? 0 : out[parent].depth + 1
            let holder = above >= 0 && above < i ? types[above] : ""
            row.heading = types[i] == "StaticText" && holder == "NavigationBar"
            if types[i] == "ScrollBar" {
                if parent >= 0 { ends(node, &out[parent]) }
                kept[i] = parent
                continue
            }
            let nameless = row.name.isEmpty && row.id.isEmpty
            if parent >= 0 && ((boxes.contains(types[i]) && nameless) || (row.bounds == nil && types[i] != "Application")) {
                kept[i] = parent
                continue
            }
            kept[i] = out.count
            out.append(row)
        }
        return out
    }

    private static func row(_ node: JSONObject, _ type: String, _ screen: HandScreen) -> HandRow {
        var row = HandRow()
        let label = Json.str(node, "label") ?? ""
        let value = Json.str(node, "value") ?? ""
        let title = Json.str(node, "title") ?? ""
        let hint = Json.str(node, "placeholder") ?? ""
        row.type = type
        row.id = Json.str(node, "id") ?? ""
        row.enabled = node["enabled"] as? Bool != false
        row.selected = node["selected"] as? Bool == true
        row.edit = fields.contains(type)
        row.scrollable = lists.contains(type)
        row.up = row.scrollable // until its scroll bar says where it stands
        row.down = row.scrollable
        row.clickable = row.edit || tapped.contains(type) || switches.contains(type)
        if row.edit {
            row.secret = type == "SecureTextField" || node["secure"] as? Bool == true
            row.lines = type == "TextView"
            row.focused = node["focused"] as? Bool == true // only where one writes: in web pages iOS says it of texts and buttons too
            row.hint = hint
            row.desc = label == hint ? "" : label
            // an empty field gives its placeholder as its value
            row.text = row.secret || value == hint ? "" : value
            row.filled = row.secret ? node["filled"] as? Bool == true : !row.text.isEmpty
        } else {
            row.text = label.isEmpty ? (title.isEmpty ? value : title) : label
            if switches.contains(type) { row.checked = value == "1" || value.lowercased() == "on" }
            else if value != row.text { row.desc = value }
        }
        if let frame = (node["frame"] as? [Any])?.compactMap({ RunnerRequest.finite($0) }), frame.count == 4 {
            let left = max(0, frame[0] * screen.scale), top = max(0, frame[1] * screen.scale)
            let right = min(Double(screen.width), (frame[0] + frame[2]) * screen.scale)
            let bottom = min(Double(screen.height), (frame[1] + frame[3]) * screen.scale)
            if right - left >= 1 && bottom - top >= 1 { row.bounds = [left, top, right, bottom].map { Int($0.rounded()) } }
        }
        return row
    }

    /// Where a list stands, from its scroll bar ("0%" at its top, "100%" at its end).
    private static func ends(_ bar: JSONObject, _ list: inout HandRow) {
        let label = (Json.str(bar, "label") ?? "").lowercased()
        guard list.scrollable, !label.contains("horizontal"), let value = Json.str(bar, "value"), let number = Double(value.filter { $0.isNumber }) else { return }
        list.up = number > 0
        list.down = number < 100
    }
}
