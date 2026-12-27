// Owns: the listener of one channel attempt of PhoneConnection. One per attempt: a late `closed` of a refused direct socket never reaches
// the channel that replaces it; frames that arrive before the channel is known wait for it, in their order.
// Never: reads a frame (PhoneConnection's `heard` does).
import Foundation

final class ChannelListener: PeerListener {
    private let heard: (PeerChannel, JSONObject) -> Void
    private let ended: (PeerChannel) -> Void
    private let lock = NSLock()
    private var channelValue: PeerChannel?
    private var early = [JSONObject]()

    init(heard: @escaping (PeerChannel, JSONObject) -> Void, ended: @escaping (PeerChannel) -> Void) { self.heard = heard; self.ended = ended }

    /// The attempt gave `channel`: what came early is heard now.
    func bind(_ channel: PeerChannel) {
        lock.lock(); channelValue = channel; let waiting = early; early = []; lock.unlock()
        for held in waiting { heard(channel, held) }
    }

    func message(_ message: JSONObject) {
        lock.lock()
        guard let channel = channelValue else { early.append(message); lock.unlock(); return }
        lock.unlock()
        heard(channel, message)
    }

    func closed() {
        lock.lock(); let channel = channelValue; lock.unlock()
        if let channel = channel { ended(channel) }
    }
}
