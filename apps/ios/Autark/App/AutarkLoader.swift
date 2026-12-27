// Owns: the one sign for "this is loading" in the app's own screens and the share sheet (owner 24.12.2026: "remove the load icons
// from the app, on everything"): the Autark A, drawn by its own dot, which then hops into the middle. It is the page's loader
// (apps/desktop: shapes in src/shared/brand/loader.ts, movement in src/ui/styles/loader.css) in SwiftUI; the shapes and tables below
// are those, number for number, and apps/desktop/test/unit/shared/native-loader.test.ts fails when one side changes alone. The
// Android twin is AutarkLoader.java. With Reduce Motion it is the whole logo, standing still. Out of sight it draws nothing:
// SwiftUI runs a TimelineView only while it is on the screen.
// Never: a second loading sign beside it (no ProgressView, no UIActivityIndicatorView), or who shows it.
import SwiftUI

/// The movement as numbers. A table's rows are "time value" or "time value x1 y1 x2 y2": the time in % of one round, and the
/// cubic-bezier curve to the next row (none: even). The values of ways are in % of the loader's box.
enum LoaderMotion {
    static let seconds = 2.8
    /// 46 units of the logo's 64 grid, from 9, 8.
    static let left = polygon("12 50, 28.5 12, 35.5 12, 32 20.5, 19.5 50")
    static let right = polygon("35.1 12, 35.5 12, 52 50, 44.5 50, 32 20.5, 31.6 20.5")
    static let restX = 32.0
    static let restY = 41.7
    static let dot = 4.3
    static let signal: UInt32 = 0xFF4F00

    static let fade = track("0 1, 76.786 1, 87.5 0, 100 0")
    /// The left leg shows from its foot up to the dot, the right one from the apex down to it.
    static let leftCut = track("0 91.304, 3.571 91.304 0.5 0 0.7 0.75, 23.571 16.522, 24.2 0, 100 0")
    static let rightCut = track("0 -100, 23.57 -100, 23.571 -83.478 0.3 0.25 0.5 1, 43.571 -8.696, 44.2 0, 100 0")
    static let dotX = track("0 -35.326, 3.571 -35.326 0.5 0 0.7 0.75, 23.571 0 0.3 0.25 0.5 1, 43.571 35.326, 45.714 35.326, 60 0, 78.571 0, 92.857 -35.326, 100 -35.326")
    static let dotY = track("0 18.043, 3.571 18.043 0.5 0 0.7 0.75, 23.571 -56.739 0.3 0.25 0.5 1, 43.571 18.043, 45.714 18.043 0.33 0.67 0.67 1, 54.504 -11.583 0.33 0 0.67 0.33, 60 0, 78.571 0 0.33 0.67 0.67 1, 84.067 -11.583 0.33 0 0.67 0.33, 92.857 18.043, 100 18.043")
    static let wide = track("0 1, 41.071 1 0.37 0 0.63 1, 45.714 1.14, 47.857 0.964, 52.857 0.92, 58.571 0.975, 60 1, 61.786 1.16, 63.571 1.118, 65.357 1.065, 68.929 1.015, 72.5 1, 75 1 0.37 0 0.63 1, 78.571 1.1, 80.714 0.97, 85.714 0.93, 91.429 0.975, 92.857 1, 94.643 1.12, 97.143 1.04, 100 1")
    static let tall = track("0 1, 41.071 1 0.37 0 0.63 1, 45.714 0.877, 47.857 1.037, 52.857 1.087, 58.571 1.025, 60 1, 61.786 0.862, 63.571 0.895, 65.357 0.939, 68.929 0.985, 72.5 1, 75 1 0.37 0 0.63 1, 78.571 0.909, 80.714 1.031, 85.714 1.075, 91.429 1.025, 92.857 1, 94.643 0.893, 97.143 0.962, 100 1")

    /// One moment of the round.
    struct Pose {
        var opacity = 1.0, leftCut = 0.0, rightCut = 0.0, x = 0.0, y = 0.0, wide = 1.0, tall = 1.0

        /// No movement: the whole logo.
        static let rest = Pose()

        static func at(seconds: Double) -> Pose {
            let time = max(0, seconds).truncatingRemainder(dividingBy: LoaderMotion.seconds) / LoaderMotion.seconds * 100
            return Pose(opacity: LoaderMotion.value(LoaderMotion.fade, time), leftCut: LoaderMotion.value(LoaderMotion.leftCut, time), rightCut: LoaderMotion.value(LoaderMotion.rightCut, time),
                        x: LoaderMotion.value(LoaderMotion.dotX, time), y: LoaderMotion.value(LoaderMotion.dotY, time), wide: LoaderMotion.value(LoaderMotion.wide, time), tall: LoaderMotion.value(LoaderMotion.tall, time))
        }
    }

    private static func rows(_ text: String) -> [[Double]] {
        text.components(separatedBy: ", ").map { row in row.split(separator: " ").compactMap { Double(String($0)) } }
    }

    private static func track(_ text: String) -> [[Double]] { rows(text) }

    private static func polygon(_ text: String) -> Path {
        var path = Path()
        path.addLines(rows(text).map { CGPoint(x: $0[0], y: $0[1]) })
        path.closeSubpath()
        return path
    }

    fileprivate static func value(_ track: [[Double]], _ time: Double) -> Double {
        guard let next = track.firstIndex(where: { $0[0] > time }), next > 0 else { return track[track.count - 1][1] }
        let from = track[next - 1], to = track[next]
        let even = (time - from[0]) / (to[0] - from[0])
        let share = from.count == 6 ? curve(from[2], from[3], from[4], from[5], even) : even
        return from[1] + (to[1] - from[1]) * share
    }

    /// CSS cubic-bezier: the curve's y where its x is `share` (x only grows, so halving finds it).
    private static func curve(_ x1: Double, _ y1: Double, _ x2: Double, _ y2: Double, _ share: Double) -> Double {
        func along(_ a: Double, _ b: Double, _ t: Double) -> Double { 3 * (1 - t) * (1 - t) * t * a + 3 * (1 - t) * t * t * b + t * t * t }
        var low = 0.0, high = 1.0
        for _ in 0..<20 {
            let middle = (low + high) / 2
            if along(x1, x2, middle) < share { low = middle } else { high = middle }
        }
        return along(y1, y2, (low + high) / 2)
    }
}

struct AutarkLoader: View {
    let size: CGFloat
    /// The A's colour; the dot is always the logo's orange.
    let color: Color
    /// What VoiceOver says; nil where words beside it say it already.
    let label: String?
    /// False: the whole logo at rest (a pull that has not let go yet).
    let moves: Bool
    /// The moment the round counts from, handed over by whoever sets a resting loader moving; nil: since the view came.
    let since: Date?

    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var start = Date()

    init(size: CGFloat = 28, color: Color = .primary, label: String? = "Loading", moves: Bool = true, since: Date? = nil) {
        self.size = size
        self.color = color
        self.label = label
        self.moves = moves
        self.since = since
    }

    var body: some View {
        TimelineView(.animation(paused: !moves || reduceMotion)) { timeline in
            let pose = moves && !reduceMotion ? LoaderMotion.Pose.at(seconds: timeline.date.timeIntervalSince(since ?? start)) : .rest
            Canvas { context, box in AutarkLoader.draw(pose, color: color, in: context, box: box) }
        }
        .frame(width: size, height: size)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(label ?? "")
        .accessibilityHidden(label == nil || !moves)
    }

    private static func draw(_ pose: LoaderMotion.Pose, color: Color, in canvas: GraphicsContext, box: CGSize) {
        var context = canvas
        // Half a unit of air around the 46: at a foot the dot reaches 0.3 below them, and a canvas cuts at its edge.
        let scale = min(box.width, box.height) / 47
        context.scaleBy(x: scale, y: scale)
        context.translateBy(x: -8.5, y: -7.5)
        if pose.opacity > 0 {
            var faded = context
            faded.opacity = pose.opacity
            faded.drawLayer { layer in
                let cut = 8 + 0.46 * pose.leftCut
                var leg = layer
                leg.clip(to: Path(CGRect(x: 8, y: cut, width: 48, height: max(0, 55 - cut))))
                leg.fill(LoaderMotion.left, with: .color(color))
                let end = 54 + 0.46 * pose.rightCut
                leg = layer
                leg.clip(to: Path(CGRect(x: 8, y: 7, width: 48, height: max(0, end - 7))))
                leg.fill(LoaderMotion.right, with: .color(color))
            }
        }
        // Squash and stretch go from the dot's bottom.
        let r = LoaderMotion.dot, x = LoaderMotion.restX + 0.46 * pose.x, bottom = LoaderMotion.restY + 0.46 * pose.y + r
        let dot = CGRect(x: x - r * pose.wide, y: bottom - 2 * r * pose.tall, width: 2 * r * pose.wide, height: 2 * r * pose.tall)
        func channel(_ shift: UInt32) -> Double { Double((LoaderMotion.signal >> shift) & 0xFF) / 255 }
        let orange = Color(red: channel(16), green: channel(8), blue: channel(0))
        context.fill(Path(ellipseIn: dot), with: .color(orange))
    }
}
