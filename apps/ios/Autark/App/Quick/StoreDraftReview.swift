#if APP_STORE
import CryptoKit
import LocalAuthentication
import SwiftUI
import UIKit
import AutarkCore

/// Only a tap on Send in the unlocked app creates an approval. Intents, the share extension
/// and older versions can create drafts but have no access to this app-private approval store.
struct StoreDraftApproval: Codable, Equatable {
    let postID: String
    let company: String
    let postDigest: String
    let attachmentDigests: [String]

    init(post: SharedPost, company: String, files: [OutFile]) throws {
        postID = post.id
        self.company = company
        postDigest = try Self.digest(of: post)
        attachmentDigests = files.map { Self.digest(Data($0.data)) }
    }

    private static func digest(_ data: Data) -> String {
        SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
    }

    private static func digest(of post: SharedPost) throws -> String {
        let encoder = JSONEncoder()
        encoder.outputFormatting = .sortedKeys
        return try digest(encoder.encode(post))
    }

    func matches(_ post: SharedPost, company: String) -> Bool {
        self.company == company && postID == post.id && (try? Self.digest(of: post)) == postDigest
    }

    private static var folder: URL {
        URL.applicationSupportDirectory.appendingPathComponent("StoreApprovedDrafts", isDirectory: true)
    }

    private static func url(for id: String) throws -> URL {
        let safe = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-_"
        guard !id.isEmpty, id.count <= 96, id.allSatisfy({ safe.contains($0) }) else {
            throw AutarkError("This draft cannot be approved.")
        }
        return folder.appendingPathComponent(id).appendingPathExtension("json")
    }

    func save() throws {
        let url = try Self.url(for: postID)
        try FileManager.default.createDirectory(at: Self.folder, withIntermediateDirectories: true)
        try JSONEncoder().encode(self).write(to: url, options: [.atomic, .completeFileProtection])
    }

    static func read(for id: String) -> Self? {
        guard let url = try? url(for: id), let data = try? Data(contentsOf: url) else { return nil }
        return try? JSONDecoder().decode(Self.self, from: data)
    }

    static func clearApprovals(company: String) {
        let files = (try? FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: nil)) ?? []
        for url in files where url.pathExtension == "json" {
            let id = url.deletingPathExtension().lastPathComponent
            if read(for: id)?.company == company { try? clear(for: id) }
        }
    }

    static func clear(for id: String) throws {
        let url = try url(for: id)
        if FileManager.default.fileExists(atPath: url.path) { try FileManager.default.removeItem(at: url) }
    }
}

/// No authorization survives a transition away from the active app in a running send.
/// A confirmed draft's *receipt* does survive, so a later active session can resume it.
private final class StoreSendLease: @unchecked Sendable {
    private let lock = NSLock()
    private var valid = true
    func revoke() { lock.lock(); valid = false; lock.unlock() }
    func allowsSend() -> Bool { lock.lock(); defer { lock.unlock() }; return valid }
}

@MainActor
final class StoreDraftReview: ObservableObject {
    @Published var opened = false
    @Published private(set) var hasDrafts = false
    @Published private(set) var selected: SharedPost?
    @Published private(set) var posts: [SharedPost] = []
    @Published private(set) var preview: [OutFile] = []
    @Published private(set) var previewImages: [UIImage?] = []
    @Published private(set) var authenticating = false
    @Published private(set) var approved = false
    @Published private(set) var sending = false
    @Published private(set) var line = ""
    @Published private(set) var loading = false
    @Published private(set) var sceneActive = false
    private var presentedCompany: String?
    private var stagedID: String?
    private var context: LAContext?
    private var request: UUID?
    private var authenticatedRequest: (token: UUID, post: SharedPost, company: String)?
    private var photoRequest: (token: UUID, chat: ChatRef?, text: String)?
    private var lease: StoreSendLease?
    private var resumePending = false

    private var active: Bool {
        sceneActive && UIApplication.shared.applicationState == .active && UIApplication.shared.isProtectedDataAvailable
    }

    func refresh() {
        guard active else { return }
        posts = QuickCenter.inbox.posts()
        hasDrafts = !posts.isEmpty
        if let selected, posts.contains(selected) {
            updateApproval(for: selected)
        } else if selected != nil {
            select(nil, company: nil)
        }
    }

    func select(_ post: SharedPost?, company: String?) {
        cancelAuthentication()
        selected = post
        presentedCompany = post == nil ? nil : company
        preview = post.map { QuickCenter.inbox.files(of: $0) } ?? []
        previewImages = preview.map { $0.mime.lowercased().hasPrefix("image/") ? UIImage(data: Data($0.data)) : nil }
        line = ""
        updateApproval(for: post)
    }

    private func updateApproval(for post: SharedPost?) {
        guard let post, let receipt = StoreDraftApproval.read(for: post.id) else { approved = false; return }
        guard let company = presentedCompany, preview.count == post.files.count,
              (try? StoreDraftApproval(post: post, company: company, files: preview)) == receipt else {
            approved = false
            line = "A previous approval does not match this preview or company."
            return
        }
        approved = true
    }

    func staged(_ post: SharedPost, model: AppModel) {
        photoRequest = nil
        stagedID = post.id
        if active {
            refresh()
            pickStaged(model)
        }
        opened = true
    }

    private func pickStaged(_ model: AppModel) {
        guard let id = stagedID, let draft = posts.first(where: { $0.id == id }) else { return }
        stagedID = nil
        select(draft, company: model.storeDraftCompanyID)
    }

    func stageLatest(chat: ChatRef?, text: String) {
        stagedID = nil
        photoRequest = (UUID(), chat, text)
        select(nil, company: nil)
        opened = true
        // No photo access until the person taps Load screenshot in the active app.
    }

    var hasPhotoRequest: Bool { photoRequest != nil }

    func loadPhoto(model: AppModel) {
        guard active, opened, !loading, let photoRequest else { return }
        loading = true
        let company = model.storeDraftCompanyID
        Task {
            defer { loading = false }
            do {
                let file = try await QuickCenter.newestScreenshot(allowNetworkAccess: false)
                guard active, opened, company == model.storeDraftCompanyID,
                      self.photoRequest?.token == photoRequest.token else { return }
                self.photoRequest = nil
                try QuickCenter.stageStoreDraft(chat: photoRequest.chat, text: photoRequest.text, files: [file])
            } catch {
                if opened { line = error.localizedDescription }
            }
        }
    }

    func visibility(_ phase: ScenePhase, model: AppModel) {
        sceneActive = phase == .active
        if sceneActive { becameAvailable(model) }
        else {
            revoke()
            if phase == .background {
                cancelAuthentication()
            }
        }
    }

    func revoke() {
        lease?.revoke()
        // The system authentication sheet may make the scene temporarily inactive.
        // Its result can authorize only this preview, only after the app is active again.
    }

    func becameAvailable(_ model: AppModel) {
        guard active else { return }
        refresh()
        pickStaged(model)
        _ = completeApproval(model)
        resume(model)
    }

    func close() {
        stagedID = nil
        photoRequest = nil
        select(nil, company: nil)
        // Closing the sheet is not cancelling an already approved send. That has its own button.
    }

    func contextChanged() {
        revoke()
        close()
        opened = false
    }

    var previewComplete: Bool {
        guard let post = selected, preview.count == post.files.count else { return false }
        let hasText = !post.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        return (hasText || !preview.isEmpty) &&
            previewImages.count == preview.count && previewImages.allSatisfy { $0 != nil }
    }

    private func cancelAuthentication() {
        request = nil
        authenticatedRequest = nil
        context?.invalidate(); context = nil
        authenticating = false
    }

    /// The one deliberate app tap starts system authentication for the visible draft.
    /// No shortcut, unlock or reconnect starts this flow.
    func sendTapped(_ model: AppModel) {
        guard active, opened, !sending, !authenticating, !approved, previewComplete,
              let post = selected, let company = presentedCompany, model.storeDraftCompanyID == company else { return }
        guard model.aiConsent.agreed else { // the draft stays saved; the question stands behind this sheet
            opened = false
            model.askAiConsent()
            return
        }
        if post.hold != nil { // the tap answers what it waited for: it is for the chat the sheet names, and the approval is for exactly that
            // an approval from before it was held would fit the released draft again, so that one goes first
            do { try StoreDraftApproval.clear(for: post.id) } catch { line = "Could not renew the approval. Nothing was sent."; return }
            guard let released = QuickCenter.inbox.release(post) else { refresh(); return }
            select(released, company: company)
            refresh()
            guard selected == released, previewComplete, !approved else { return }
        }
        guard let draft = selected else { return }
        let ctx = LAContext()
        context = ctx
        authenticating = true
        let attempt = UUID()
        request = attempt
        Task {
            do {
                let pass = try await ctx.evaluatePolicy(.deviceOwnerAuthentication, localizedReason: "Confirm sending the Autark draft you selected.")
                guard request == attempt else { return }
                guard pass else { cancelAuthentication(); line = "Not authenticated. Nothing was sent."; return }
                authenticatedRequest = (attempt, draft, company)
                // The system prompt can briefly make the scene inactive. Finish this
                // already tapped action only when the app is active again.
                if completeApproval(model) { resume(model) }
            } catch {
                guard request == attempt else { return }
                cancelAuthentication()
                line = "Not authenticated. Nothing was sent."
            }
        }
    }

    private func completeApproval(_ model: AppModel) -> Bool {
        guard active, let proof = authenticatedRequest, request == proof.token else { return false }
        cancelAuthentication()
        guard opened, !approved, previewComplete, selected == proof.post,
              presentedCompany == proof.company, model.storeDraftCompanyID == proof.company else { return false }
        do {
            try StoreDraftApproval(post: proof.post, company: proof.company, files: preview).save()
            approved = true
            line = "Approved. Autark sends when this app is active and the company is connected."
            return true
        } catch {
            line = "Could not save your approval. Nothing was sent."
            return false
        }
    }

    func cancelApproved() {
        guard active, !sending, let post = selected else { return }
        do {
            try StoreDraftApproval.clear(for: post.id)
            approved = false
            line = "Sending cancelled. The draft stays on your iPhone."
        } catch { line = "Could not cancel this send." }
    }

    func discardSelected(id: String?) {
        guard active, !sending, let post = selected, post.id == id else { return }
        cancelAuthentication()
        do {
            try StoreDraftApproval.clear(for: post.id)
            QuickCenter.inbox.remove(post)
            refresh()
            line = posts.contains(post) ? "Could not delete the draft." : "Draft deleted."
        } catch { line = "Could not revoke approval. The draft stays saved." }
    }

    /// Called only on app activation, protected data becoming available, the current link coming up,
    /// or the explicit Send tap. Unconfirmed drafts and other companies' approvals are never sent.
    func resume(_ model: AppModel) {
        guard active, model.aiConsent.agreed, let link = model.useLink, link.isLinked, let company = model.storeDraftCompanyID else { return }
        guard !sending else { resumePending = true; return }
        let box = QuickCenter.inbox
        let candidates = box.posts().compactMap { post -> (SharedPost, StoreDraftApproval)? in
            guard let receipt = StoreDraftApproval.read(for: post.id), receipt.matches(post, company: company) else { return nil }
            return (post, receipt)
        }
        guard !candidates.isEmpty else { return }
        let permit = StoreSendLease()
        lease = permit
        sending = true
        Task {
            let (failed, held) = await Task.detached { () -> (Bool, String?) in
                var failed = false
                var held: String?
                for (post, receipt) in candidates {
                    guard permit.allowsSend(), link.isLinked else { break }
                    let files = box.files(of: post)
                    guard files.count == post.files.count,
                          (try? StoreDraftApproval(post: post, company: company, files: files)) == receipt else { failed = true; continue }
                    do {
                        try box.sendConfirmed(post, expectedFiles: files, using: link) {
                            permit.allowsSend() && link.isLinked
                        }
                        try? StoreDraftApproval.clear(for: post.id)
                    } catch let line as HeldLine { // which chat it is now, or what the PC refused, needs a new look and a new tap
                        try? StoreDraftApproval.clear(for: post.id)
                        box.hold(post, line)
                        held = (line.maybe ? "" : "Not sent. ") + line.line
                    } catch { failed = true }
                }
                return (failed, held)
            }.value
            sending = false
            lease = nil
            let again = resumePending
            resumePending = false
            if active {
                refresh()
                if let held { line = held }
                else if failed { line = "An approved draft is still saved. Check the connection or cancel its send." }
                if again { resume(model) }
            }
        }
    }
}

@MainActor
struct StoreDraftPresenter: ViewModifier {
    @ObservedObject var model: AppModel
    @ObservedObject var review: StoreDraftReview

    func body(content: Content) -> some View {
        content
            .overlay(alignment: .bottomTrailing) {
                if review.hasDrafts && review.sceneActive && !review.opened && !model.askingAiConsent {
                    Button {
                        review.refresh()
                        review.opened = true
                    } label: {
                        Label("Drafts", systemImage: "tray")
                            .font(.footnote.weight(.semibold))
                            .padding(12)
                            .background(.regularMaterial, in: Capsule())
                    }
                    .padding(.trailing, 10)
                    .padding(.bottom, 50)
                    .accessibilityIdentifier("store-drafts")
                }
            }
            .sheet(isPresented: $review.opened, onDismiss: review.close) {
                StoreDraftSheet(review: review, model: model)
            }
            .onReceive(NotificationCenter.default.publisher(for: UIApplication.willResignActiveNotification)) { _ in
                review.revoke()
            }
            .onReceive(NotificationCenter.default.publisher(for: UIApplication.didBecomeActiveNotification)) { _ in
                review.becameAvailable(model)
            }
            .onReceive(NotificationCenter.default.publisher(for: UIApplication.protectedDataWillBecomeUnavailableNotification)) { _ in
                review.revoke()
            }
            .onReceive(NotificationCenter.default.publisher(for: UIApplication.protectedDataDidBecomeAvailableNotification)) { _ in
                review.becameAvailable(model)
            }
    }
}

@MainActor
struct StoreDraftSheet: View {
    @ObservedObject var review: StoreDraftReview
    @ObservedObject var model: AppModel
    @Environment(\.dismiss) var dismiss
    @State private var confirmDiscard = false
    @State private var discardID: String?

    private func destination(for post: SharedPost) -> String {
        guard let chat = post.hold?.offer ?? post.chat else { return "Destination: New task" }
        return "Chat: \(chat.title) (\(chat.id))"
    }

    private func previewSection(for post: SharedPost) -> some View {
        Section("Review before sending") {
            Text(model.storeDraftCompanyLabel)
            Text(destination(for: post))
            if let hold = post.hold { Text(hold.line) }
            if !post.text.isEmpty { Text(post.text).textSelection(.enabled) }
            ForEach(Array(review.preview.enumerated()), id: \.offset) { index, file in
                if review.previewImages.indices.contains(index), let image = review.previewImages[index] {
                    Image(uiImage: image).resizable().scaledToFit().accessibilityLabel(file.name)
                } else { Text(file.name) }
            }
            if !review.previewComplete { Text("This draft contains a missing or unsupported attachment. It cannot be sent here.") }
        }
    }

    var body: some View {
        NavigationStack {
            List {
                if review.hasPhotoRequest {
                    Section {
                        Button { review.loadPhoto(model: model) } label: {
                            if review.loading {
                                HStack(spacing: 10) { AutarkLoader(size: 24, label: nil); Text("Loading…") }
                            } else { Text("Load newest screenshot") }
                        }
                            .disabled(review.loading || !review.sceneActive)
                    }
                }
                if let post = review.selected, review.sceneActive {
                    previewSection(for: post)
                    Section {
                        if review.approved {
                            if review.sending {
                                HStack(spacing: 10) { AutarkLoader(size: 24, label: nil); Text("Sending approved drafts…") }
                            } else { Text("Approved and waiting for Autark") }
                            Button("Cancel send", role: .destructive) { review.cancelApproved() }.disabled(review.sending)
                        } else {
                            Button(review.authenticating ? "Authenticating…" : "Send") { review.sendTapped(model) }
                                .disabled(review.sending || review.authenticating || !review.previewComplete || model.storeDraftCompanyID == nil)
                                .accessibilityIdentifier("store-draft-send")
                        }
                        Button("Delete draft", role: .destructive) { discardID = post.id; confirmDiscard = true }
                            .disabled(review.sending)
                    }
                }
                if !review.line.isEmpty { Text(review.line) }
                if review.sceneActive && !review.posts.isEmpty {
                    Section("Saved drafts") {
                        ForEach(review.posts) { item in
                            Button {
                                review.select(item, company: model.storeDraftCompanyID)
                            } label: {
                                VStack(alignment: .leading) {
                                    Text(item.chat?.title ?? "New task")
                                    Text(item.text.isEmpty ? (item.files.first?.name ?? "Draft") : item.text).lineLimit(1)
                                }
                            }.accessibilityIdentifier("store-draft-" + item.id)
                        }
                    }
                }
            }
            .navigationTitle("Autark drafts")
            .confirmationDialog("Delete this draft from your iPhone?", isPresented: $confirmDiscard, titleVisibility: .visible) {
                Button("Delete draft", role: .destructive) { review.discardSelected(id: discardID) }
                Button("Keep draft", role: .cancel) {}
            }
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Done") { dismiss() } } }
        }
    }
}
#endif
