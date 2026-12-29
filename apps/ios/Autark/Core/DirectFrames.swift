// Same ordered data channel as desktop rendezvous/rtc-socket.ts. Only one
// text reply (welcome or pairReply), followed by encrypted binary frames.
import Foundation

public struct DirectFrames {
    public static let piece = 16_384
    public static let maxMessage = 8 * 1024 * 1024 + 1024
    public static let maxBuffered = 16 * 1024 * 1024
    private let pairing: Bool
    private var first = true
    private var parts = Bytes()

    public init(pairing: Bool) { self.pairing = pairing }

    public mutating func receive(_ data: Bytes, text: Bool) throws -> Bytes? {
        let bad = AutarkError("Invalid direct message.")
        if first {
            guard text, !data.isEmpty, data.count <= (pairing ? Self.piece : 4096) else { throw bad }
            first = false
            return data
        }
        let count = data.count - 1
        guard !text, !pairing, (1...Self.piece).contains(count), data[0] == 0 || data[0] == 1 && count == Self.piece,
              parts.count + count <= Self.maxMessage else { throw bad }
        parts.append(contentsOf: data.dropFirst())
        if data[0] == 1 { return nil }
        defer { parts = [] }
        return parts
    }

    public static func send(_ data: Bytes, using write: (Bytes) -> Bool) -> Bool {
        guard !data.isEmpty, data.count <= maxMessage else { return false }
        for start in stride(from: 0, to: data.count, by: piece) {
            let end = min(start + piece, data.count)
            var message: Bytes = [end == data.count ? 0 : 1]
            message.append(contentsOf: data[start..<end])
            if !write(message) { return false }
        }
        return true
    }
}
