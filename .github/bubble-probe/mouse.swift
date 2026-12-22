// Real mouse events and the on-screen window list for the probe. swiftc mouse.swift -o mouse
import Cocoa
let a = CommandLine.arguments
func n(_ i: Int) -> CGFloat { CGFloat(Double(a[i])!) }
func post(_ t: CGEventType, _ p: CGPoint) {
  let e = CGEvent(mouseEventSource: CGEventSource(stateID: .hidSystemState), mouseType: t, mouseCursorPosition: p, mouseButton: .left)!
  if t == .leftMouseDown || t == .leftMouseUp { e.setIntegerValueField(.mouseEventClickState, value: 1) }
  e.post(tap: .cghidEventTap)
}
func glide(_ from: CGPoint, _ to: CGPoint, _ t: CGEventType) {
  for i in 1...30 {
    let f = CGFloat(i) / 30
    post(t, CGPoint(x: from.x + (to.x - from.x) * f, y: from.y + (to.y - from.y) * f))
    usleep(15000)
  }
}
switch a[1] {
case "move":
  let p = CGPoint(x: n(2), y: n(3))
  glide(CGPoint(x: p.x + 60, y: p.y + 60), p, .mouseMoved)
case "click":
  let p = CGPoint(x: n(2), y: n(3))
  post(.mouseMoved, p); usleep(150000); post(.leftMouseDown, p); usleep(60000); post(.leftMouseUp, p)
case "drag":
  let p = CGPoint(x: n(2), y: n(3)), q = CGPoint(x: n(4), y: n(5))
  post(.mouseMoved, p); usleep(150000); post(.leftMouseDown, p); usleep(80000)
  glide(p, q, .leftMouseDragged); usleep(200000); post(.leftMouseUp, q)
case "type": // virtual key codes, one after another
  for i in 2..<a.count {
    for down in [true, false] {
      CGEvent(keyboardEventSource: CGEventSource(stateID: .hidSystemState), virtualKey: CGKeyCode(Int(a[i])!), keyDown: down)!.post(tap: .cghidEventTap)
      usleep(40000)
    }
  }
case "list":
  let all = (CGWindowListCopyWindowInfo([.optionOnScreenOnly], kCGNullWindowID) as? [[String: Any]]) ?? []
  let out: [[String: Any]] = all.map { w in
    ["pid": w[kCGWindowOwnerPID as String] ?? 0, "owner": w[kCGWindowOwnerName as String] ?? "",
     "layer": w[kCGWindowLayer as String] ?? 0, "bounds": w[kCGWindowBounds as String] ?? [:]]
  }
  print(String(data: try! JSONSerialization.data(withJSONObject: out), encoding: .utf8)!)
case "front":
  print(NSWorkspace.shared.frontmostApplication.map { "\($0.localizedName ?? "?") \($0.processIdentifier)" } ?? "none")
case "trusted":
  print("ax \(AXIsProcessTrusted()) post \(CGPreflightPostEventAccess()) screens \(NSScreen.screens.map { $0.frame })")
default: exit(2)
}
