// Owns: "Outbox" over the page – the button that stands there while a post waits for the person's own tap (AppModel.heldPosts: its chat
// was not found, an older app kept it without the chat's reference, or the PC refused it), and the sheet with each one: whom it is for,
// why it waits, its text and files, Send (into the chat it names; without one "Try again") and Delete (QuickCenter.sendHeld / discardHeld). The App Store build shows the same in its drafts
// (StoreDraftReview.swift).
// Never: sends or deletes a post without the person's tap.
#if !APP_STORE
import SwiftUI
import AutarkCore

struct HeldPostsPresenter: ViewModifier {
    @ObservedObject var model: AppModel
    @State private var opened = false

    func body(content: Content) -> some View {
        content
            .overlay(alignment: .bottomTrailing) {
                if model.screen == .page && !model.heldPosts.isEmpty && !model.askingAiConsent {
                    Button { opened = true } label: {
                        Label("Outbox", systemImage: "tray")
                            .font(.footnote.weight(.semibold))
                            .padding(12)
                            .background(.regularMaterial, in: Capsule())
                    }
                    .padding(.trailing, 10)
                    .padding(.bottom, 50)
                    .accessibilityIdentifier("held-posts")
                }
            }
            .sheet(isPresented: $opened) { HeldPostsSheet(model: model) }
    }
}

struct HeldPostsSheet: View {
    @ObservedObject var model: AppModel
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            List(model.heldPosts) { post in
                VStack(alignment: .leading, spacing: 10) {
                    Text(post.title).font(.subheadline.weight(.semibold))
                    if let hold = post.hold { Text(hold.line).font(.footnote).foregroundStyle(.secondary) }
                    if !post.text.isEmpty { Text(post.text).textSelection(.enabled) }
                    if !post.files.isEmpty { HeldFiles(post: post) }
                    HStack {
                        Button(post.hold?.offer == nil ? "Try again" : "Send") { QuickCenter.sendHeld(post) }.buttonStyle(.borderedProminent)
                        Spacer()
                        Button("Delete", role: .destructive) { QuickCenter.discardHeld(post) }.buttonStyle(.bordered)
                    }
                }
                .padding(.vertical, 6)
            }
            .navigationTitle("Outbox")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
        }
        .onChange(of: model.heldPosts.isEmpty) { _, none in if none { dismiss() } }
    }
}

/// A held post's files: a picture as itself, any other by its name.
private struct HeldFiles: View {
    let post: SharedPost
    @State private var pictures = [String: UIImage]()

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            ForEach(post.files, id: \.stored) { file in
                if let picture = pictures[file.stored] {
                    Image(uiImage: picture).resizable().scaledToFit().frame(maxHeight: 160).accessibilityLabel(file.name)
                } else { Label(file.name, systemImage: "paperclip").font(.footnote) }
            }
        }
        .task(id: post.id) {
            let post = post
            for file in post.files where file.mime.lowercased().hasPrefix("image/") {
                let data = await Task.detached { QuickCenter.inbox.data(of: file, in: post) }.value
                guard let picture = data.flatMap({ UIImage(data: $0) }) else { continue }
                let less = min(1, 480 / max(picture.size.width, picture.size.height, 1))
                let size = CGSize(width: picture.size.width * less, height: picture.size.height * less)
                if let small = await picture.byPreparingThumbnail(ofSize: size) { pictures[file.stored] = small }
            }
        }
    }
}
#endif
