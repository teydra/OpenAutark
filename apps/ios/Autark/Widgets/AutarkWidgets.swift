// Owns: the widget extension "AutarkWidgets" (iOS 18+): the Live Activity "<agent> is using this phone" on the Lock Screen and in the
// Dynamic Island (ActivityConfiguration over AutarkAgentActivityAttributes, the views in Shared/LiveViews.swift), "Autark is listening" (TalkActivityAttributes, Shared/TalkShared.swift), the Lock Screen widgets
// (round: open Autark; wide: newest screenshot / dictate) and the Control Center buttons (Open, Screenshot, Dictation: ControlWidget).
// The extension's deployment target is iOS 18 (ControlWidget; a WidgetBundle with an availability check crashes on iOS 17), so on
// iOS 17 the app runs without these. Every button is an intent from Shared/LiveIntents.swift that iOS runs in the app's process.
// Never: talks to the PC, or keeps anything.
import ActivityKit
import AppIntents
import SwiftUI
import WidgetKit
import AutarkCore

@main
struct AutarkWidgets: WidgetBundle {
    var body: some Widget {
        AutarkLiveActivity()
        AutarkTalkActivity()
        AutarkLockWidget()
        AutarkOpenControl()
        AutarkScreenshotControl()
#if !APP_STORE
        AutarkDictateControl()
#endif
    }
}

struct AutarkLiveActivity: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: AutarkAgentActivityAttributes.self) { context in
            LiveLockView(state: context.state.seen(stale: context.isStale))
                .activityBackgroundTint(Color.black.opacity(0.55))
                .activitySystemActionForegroundColor(.white)
        } dynamicIsland: { context in
            let state = context.state.seen(stale: context.isStale)
            return DynamicIsland {
                DynamicIslandExpandedRegion(.leading) { LiveExpandedLeading(state: state) }
                DynamicIslandExpandedRegion(.trailing) { LiveExpandedTrailing(state: state) }
                DynamicIslandExpandedRegion(.center) { LiveExpandedCenter(state: state) }
                DynamicIslandExpandedRegion(.bottom) { LiveExpandedBottom(state: state) }
            } compactLeading: {
                LiveCompactLeading(state: state)
            } compactTrailing: {
                LiveCompactTrailing(state: state)
            } minimal: {
                LiveMinimal(state: state)
            }
            .keylineTint(LiveLook.tint(state.state))
            .widgetURL(URL(string: "autark://open"))
        }
    }
}

/// "Autark is listening" (Shared/TalkShared.swift): while the action "Talk to Autark" records, and for a moment after it.
struct AutarkTalkActivity: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: TalkActivityAttributes.self) { context in
            let state = context.state.seen(stale: context.isStale)
            TalkBanner(state: state)
                .activityBackgroundTint(Color.black.opacity(0.55))
                .activitySystemActionForegroundColor(.white)
                .widgetURL(TalkLook.link(state.phase))
        } dynamicIsland: { context in
            let state = context.state.seen(stale: context.isStale)
            return DynamicIsland {
                DynamicIslandExpandedRegion(.leading) { TalkBadge(phase: state.phase, size: 32) }
                DynamicIslandExpandedRegion(.trailing) { if state.phase == .listening { TalkClock(since: state.since).dynamicTypeSize(...TalkLook.largestText) } }
                DynamicIslandExpandedRegion(.center) { Text(TalkWords.title(state.phase)).font(.subheadline.weight(.semibold)).dynamicTypeSize(...TalkLook.largestText) }
                DynamicIslandExpandedRegion(.bottom) { TalkExpandedBottom(state: state) }
            } compactLeading: {
                TalkBadge(phase: state.phase)
            } compactTrailing: {
                if state.phase == .listening { TalkClock(since: state.since).dynamicTypeSize(...TalkLook.largestText) }
            } minimal: {
                TalkBadge(phase: state.phase)
            }
            .keylineTint(TalkLook.tint(state.phase))
            .widgetURL(TalkLook.link(state.phase))
        }
    }
}

struct LockEntry: TimelineEntry {
    let date: Date
}

struct LockProvider: TimelineProvider {
    func placeholder(in context: Context) -> LockEntry { LockEntry(date: Date()) }
    func getSnapshot(in context: Context, completion: @escaping (LockEntry) -> Void) { completion(LockEntry(date: Date())) }
    func getTimeline(in context: Context, completion: @escaping (Timeline<LockEntry>) -> Void) {
        completion(Timeline(entries: [LockEntry(date: Date())], policy: .never))
    }
}

struct AutarkLockWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "com.teydralab.autark.lock", provider: LockProvider()) { _ in
            LockWidgetView()
        }
        .configurationDisplayName("Autark")
        .description("Open Autark, send your newest screenshot or dictate.")
        .supportedFamilies([.accessoryCircular, .accessoryRectangular])
    }
}

struct LockWidgetView: View {
    @Environment(\.widgetFamily) private var family

    var body: some View {
        switch family {
        case .accessoryRectangular:
            AccessoryRectangularView()
                .containerBackground(for: .widget) { Color.clear }
        default:
            AccessoryCircularView()
                .widgetURL(URL(string: "autark://open"))
                .containerBackground(for: .widget) { AccessoryWidgetBackground() }
        }
    }
}

struct AutarkOpenControl: ControlWidget {
    var body: some ControlWidgetConfiguration {
        StaticControlConfiguration(kind: "com.teydralab.autark.control.open") {
            ControlWidgetButton(action: OpenAutarkIntent()) {
                Label("Autark öffnen", systemImage: "bubble.left.and.text.bubble.right.fill")
            }
        }
        .displayName("Autark öffnen")
    }
}

struct AutarkScreenshotControl: ControlWidget {
    var body: some ControlWidgetConfiguration {
        StaticControlConfiguration(kind: "com.teydralab.autark.control.screenshot") {
            ControlWidgetButton(action: ScreenshotControlIntent()) {
#if APP_STORE
                Label("Screenshot vorbereiten", systemImage: "camera.viewfinder")
#else
                Label("Screenshot senden", systemImage: "camera.viewfinder")
#endif
            }
        }
#if APP_STORE
        .displayName("Screenshot vorbereiten")
#else
        .displayName("Screenshot senden")
#endif
    }
}

#if !APP_STORE
struct AutarkDictateControl: ControlWidget {
    var body: some ControlWidgetConfiguration {
        StaticControlConfiguration(kind: "com.teydralab.autark.control.dictate") {
            ControlWidgetButton(action: DictateControlIntent()) {
                Label("Diktat", systemImage: "mic.fill")
            }
        }
        .displayName("Diktat")
    }
}
#endif
