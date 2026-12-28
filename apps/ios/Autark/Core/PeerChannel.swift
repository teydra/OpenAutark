// Owns: the dialing side of Autark's peer handshake (the desktop's shared/link/handshake.ts – ephemeral X25519, both device keys sign the
// transcript, HKDF into one AES-256-GCM key per direction) and the encrypted JSON channel after it (devices/channel.ts:
// [u64 counter][ciphertext‖tag], counters strictly increasing), over one LinkPipe: a direct data channel or a direct socket – the
// same handshake and frames either way. Byte for byte as the desktop's link core (DesktopVectors, CompanyVectors). Ported from
// relay/PeerChannel.java. identity-sync P8: the hello names link protocol 3 – this app speaks the one frame set (PageLink) – and
// the welcome's `p` is kept (peerProtocol: a device below 3 speaks no frames and is told to update, PhoneConnection); P5: the hello
// carries this phone's signed list row (`rows: [row]`) once it has one (Membership), so a device that has not heard of it takes it.
// Never: accepts a device key other than the pinned one, or a text frame after the handshake.
import Foundation

public protocol PeerListener: AnyObject {
    func message(_ message: JSONObject)
    func closed()
}

public final class PeerChannel: PipeListener {
    private enum Handshake { case text(String), closed }

    private static let maxFrame = 8 * 1024 * 1024

    /// How long the device gets to answer the hello.
    public static let welcomeSeconds: TimeInterval = 15

    /// The device (or its way) ended the handshake instead of answering it – what one that has removed this phone does.
    static let turnedAway = AutarkError("The device closed the handshake.")

    private let tunnel: LinkPipe
    private let handshake = BlockingQueue<Handshake>()
    private let lock = NSRecursiveLock() // send() holds it while the tunnel writes; a failed write may end this channel on the same thread
    private var sendKey = Bytes()
    private var receiveKey = Bytes()
    private var sendCounter: UInt64 = 0
    private var receiveCounter: Int64 = -1
    private var ready = false
    private let end = NSLock() // the two below, apart from `lock`: whoever asks whether this channel stands never waits for a write
    private var closedFlag = false
    private var broken = false
    private var listener: PeerListener?
    private var peerProtocolValue = 1

    private init(tunnel: LinkPipe) { self.tunnel = tunnel }

    /// Runs the handshake as the dialing side over `tunnel`; the device must prove the key `pcPublicKey`. `row`: this phone's signed
    /// list row for the hello (nil: no `rows` field at all – a phone paired before has none until it re-enrolled). `welcomeSeconds`: a
    /// shorter time for the answer (Door).
    public static func connect(tunnel: LinkPipe, seed: Bytes, deviceId: String, pcPublicKey: Bytes, listener: PeerListener?, row: JSONObject? = nil,
                               welcomeSeconds: TimeInterval = PeerChannel.welcomeSeconds) throws -> PeerChannel {
        try connect(tunnel: tunnel, seed: seed, deviceId: deviceId, pcPublicKey: pcPublicKey, listener: listener, row: row, eph: Crypto.x25519Pair(), nonce: Crypto.random(16),
                    welcomeSeconds: welcomeSeconds)
    }

    /// With a given ephemeral pair and nonce (the link vectors).
    static func connect(tunnel: LinkPipe, seed: Bytes, deviceId: String, pcPublicKey: Bytes, listener: PeerListener?, row: JSONObject?,
                        eph: (secret: Bytes, pub: Bytes), nonce: Bytes, welcomeSeconds: TimeInterval = PeerChannel.welcomeSeconds) throws -> PeerChannel {
        let channel = PeerChannel(tunnel: tunnel)
        channel.listener = listener
        tunnel.listen(channel)
        if tunnel.isClosed { throw AutarkError("The connection closed.") }
        let pub = Crypto.ed25519Public(seed: seed)
        tunnel.sendText(Json.write(PeerHandshake.hello(deviceId: deviceId, pub: pub, eph: eph.pub, nonce: nonce, row: row)))
        let reply = channel.handshake.poll(timeout: welcomeSeconds)
        guard case .text(let welcomeText)? = reply else {
            tunnel.close()
            throw reply == nil ? AutarkError("The device did not answer the handshake.") : turnedAway
        }
        guard let welcome = try? Json.object(welcomeText) else { tunnel.close(); throw AutarkError("Bad handshake answer.") }
        let result: PeerHandshake.Result
        do { result = try PeerHandshake.finish(seed: seed, ephSecret: eph.secret, ephPub: eph.pub, nonce: nonce, welcome: welcome, pcPublicKey: pcPublicKey) }
        catch { tunnel.close(); throw error }
        let p = Json.num(welcome, "p", 1)
        channel.lock.lock()
        channel.sendKey = result.sendKey
        channel.receiveKey = result.receiveKey
        channel.peerProtocolValue = p > 0 && p < 1_000 ? p : 1
        channel.ready = true
        channel.lock.unlock()
        tunnel.trusted()
        tunnel.sendText(Json.write(result.auth))
        return channel
    }

    public var isClosed: Bool { end.guarded { closedFlag } }

    /// The device's link protocol from its welcome (1 when it named none) – below PeerHandshake.linkProtocol it speaks no frames.
    public var peerProtocol: Int { lock.lock(); defer { lock.unlock() }; return peerProtocolValue }

    /// True while this channel runs straight to the PC (not through the meeting server).
    public var direct: Bool { tunnel.direct }
    /// Only a few messages a minute get through (LinkPipe.small).
    var small: Bool { tunnel.small }

    /// Pings the PC now over a direct socket (nothing for a tunnel: its server link is probed itself).
    public func probe() { tunnel.probe() }

    /// A direct socket silent for a while is probed (nothing for a tunnel).
    public func checkAlive() { tunnel.checkAlive() }

    /// The PC owes the answer to a probe for a while; the channel still stands (LinkPipe.late).
    var late: Bool { !isClosed && tunnel.late }

    /// Why this channel ended, in the words of ``Ended``.
    var why: String { end.guarded { broken } ? Ended.broken : tunnel.why ?? Ended.here }

    public func send(_ message: JSONObject) {
        lock.lock()
        if isClosed { lock.unlock(); return }
        let counter = sendCounter
        guard let body = try? Crypto.seal(key: sendKey, counter: counter, plain: Crypto.utf8(Json.write(message))) else { lock.unlock(); close(); return }
        var frame = Bytes()
        frame.reserveCapacity(8 + body.count)
        for i in 0..<8 { frame.append(UInt8((counter >> UInt64(56 - 8 * i)) & 0xff)) }
        frame.append(contentsOf: body)
        sendCounter += 1
        tunnel.sendBinary(frame) // under the lock: frames leave in counter order
        lock.unlock()
    }

    public func close() {
        tunnel.close()
        closed()
    }

    private func spoiled() {
        end.guarded { broken = true }
        close()
    }

    // MARK: PipeListener

    public func message(_ data: Bytes, text: Bool) {
        lock.lock()
        let isReady = ready
        lock.unlock()
        if !isReady {
            if !text || data.count > 4096 { tunnel.close(); return }
            handshake.offer(.text(Crypto.string(data)))
            return
        }
        if text || data.count < 24 || data.count > PeerChannel.maxFrame { spoiled(); return }
        var counter: UInt64 = 0
        for i in 0..<8 { counter = (counter << 8) | UInt64(data[i]) }
        lock.lock()
        let last = receiveCounter
        let key = receiveKey
        lock.unlock()
        if last >= 0 && counter <= UInt64(last) { spoiled(); return }
        guard let plain = Crypto.open(key: key, counter: counter, sealed: data, offset: 8, length: data.count - 8) else { spoiled(); return }
        lock.lock()
        receiveCounter = Int64(truncatingIfNeeded: counter)
        let target = listener
        lock.unlock()
        guard let message = try? Json.object(Crypto.string(plain)) else { return }
        target?.message(message)
    }

    public func closed() {
        if end.guarded({ () -> Bool in defer { closedFlag = true }; return closedFlag }) { return }
        lock.lock()
        let target = listener
        listener = nil // breaks the reference cycle with whoever listens
        lock.unlock()
        handshake.offer(.closed)
        target?.closed()
    }
}

/// The handshake's math (the desktop's shared/link/handshake.ts), apart from the channel so a test can run it with fixed keys.
enum PeerHandshake {
    struct Result {
        let auth: JSONObject
        let sendKey: Bytes
        let receiveKey: Bytes
        let hash: Bytes
    }

    /// The link protocol this app names in its hello (shared/api/protocol.ts LINK_PROTOCOL, shared/link/frames.ts FRAMES_PROTOCOL):
    /// 3 – the one frame set; a device below it is an older Autark that has to update.
    public static let linkProtocol = 3

    static func hello(deviceId: String, pub: Bytes, eph: Bytes, nonce: Bytes, row: JSONObject? = nil) -> JSONObject {
        var hello: JSONObject = ["t": "hello", "v": 1, "p": linkProtocol, "id": deviceId, "pub": Crypto.b64url(pub), "eph": Crypto.b64url(eph), "n": Crypto.b64url(nonce)]
        if let row = row { hello["rows"] = [row] as [Any] }
        return hello
    }

    private static func key32(_ value: String?) -> Bytes? {
        guard let value = value, let raw = Crypto.fromB64url(value), raw.count == 32 else { return nil }
        return raw
    }

    /// Verifies the PC's welcome (its key must be `pcPublicKey`) and derives the keys and the auth message.
    static func finish(seed: Bytes, ephSecret: Bytes, ephPub: Bytes, nonce: Bytes, welcome: JSONObject, pcPublicKey: Bytes) throws -> Result {
        let pub = Crypto.ed25519Public(seed: seed)
        guard welcome["t"] as? String == "welcome", let pubS = key32(Json.str(welcome, "pub")), let ephS = key32(Json.str(welcome, "eph")),
              let sig = Json.str(welcome, "sig"), pubS == pcPublicKey else {
            throw AutarkError("This is not the paired device.")
        }
        let hash = Crypto.sha256(Crypto.concat(Crypto.utf8("wf-peer-v1"), pub, ephPub, nonce, pubS, ephS))
        guard Crypto.verify(publicKey: pubS, message: Crypto.concat(Crypto.utf8("server"), hash), signature: Crypto.fromB64url(sig)) else {
            throw AutarkError("The device's signature is not valid.")
        }
        let shared: Bytes
        do { shared = try Crypto.x25519(secret: ephSecret, peerPublic: ephS) } catch { throw AutarkError("The device's key is not valid.") }
        let okm = Crypto.hkdf(ikm: shared, salt: hash, info: "wf-peer-v1 keys", length: 64)
        let auth: JSONObject = ["t": "auth", "sig": Crypto.b64url(Crypto.sign(seed: seed, message: Crypto.concat(Crypto.utf8("client"), hash)))]
        return Result(auth: auth, sendKey: Bytes(okm[0..<32]), receiveKey: Bytes(okm[32..<64]), hash: hash)
    }
}
