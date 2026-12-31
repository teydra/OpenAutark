// App-only libwebrtc adapter. The meeting socket exchanges one description
// each way. Once open, no data or liveness check depends on that socket.
import Foundation
import WebRTC
import AutarkCore

extension URLSessionSocket: DirectDialer {
    func dial(_ fp: String, pairing: Bool, within: TimeInterval, exchange: (String) throws -> String) throws -> LinkPipe {
        let pipe = RTCLink(pairing: pairing)
        do {
            try pipe.open(within: within, exchange)
            return pipe
        } catch {
            pipe.close()
            throw error
        }
    }
}

private final class RTCLink: NSObject, LinkPipe, RTCPeerConnectionDelegate, RTCDataChannelDelegate {
    private static let factory: RTCPeerConnectionFactory = {
        RTCInitializeSSL()
        return RTCPeerConnectionFactory()
    }()
    private let unavailable = AutarkError("No direct connection to this device. Try the same Wi-Fi.")
    private let gathered = Future<Bool>()
    private let opened = Future<Bool>()
    private let reader = DispatchQueue(label: "autark.direct.read")
    private let proved = Locked(false)
    func trusted() { proved.value = true }
    private let closedFlag = Locked(false)
    private let waiting = Locked((count: 0, bytes: 0))
    private let sender = NSLock()
    private var pc: RTCPeerConnection?
    private var channel: RTCDataChannel?
    private weak var listener: PipeListener?
    private var frames: DirectFrames
    let direct = true
    var isClosed: Bool { closedFlag.value }

    init(pairing: Bool) {
        frames = DirectFrames(pairing: pairing)
        super.init()
    }

    // PhoneConnection and Pairing call on worker threads, never WebRTC's thread.
    func open(within: TimeInterval, _ exchange: (String) throws -> String) throws {
        let config = RTCConfiguration()
        config.sdpSemantics = .unifiedPlan
        config.tcpCandidatePolicy = .disabled
        config.iceServers = [RTCIceServer(urlStrings: ["stun:stun.cloudflare.com:3478"])]
        let constraints = RTCMediaConstraints(mandatoryConstraints: nil, optionalConstraints: nil)
        guard let connection = Self.factory.peerConnection(with: config, constraints: constraints, delegate: self) else { throw unavailable }
        pc = connection
        let options = RTCDataChannelConfiguration()
        options.isOrdered = true
        guard let data = connection.dataChannel(forLabel: "autark", configuration: options) else { throw unavailable }
        channel = data
        data.delegate = self
        let offer = Future<RTCSessionDescription>()
        connection.offer(for: constraints) { [unavailable] description, _ in
            if let description { offer.complete(description) } else { offer.fail(unavailable) }
        }
        let local = try offer.get(timeout: 3)
        connection.setLocalDescription(local) { [gathered, unavailable] error in
            if error != nil { gathered.fail(unavailable) }
        }
        _ = try gathered.get(timeout: 6)
        guard !isClosed, let complete = connection.localDescription else { throw unavailable }
        let answer = try exchange(complete.sdp)
        guard !isClosed else { throw unavailable }
        connection.setRemoteDescription(RTCSessionDescription(type: .answer, sdp: answer)) { [opened, unavailable] error in
            if error != nil { opened.fail(unavailable) }
        }
        do { _ = try opened.get(timeout: within) } catch { throw NoDirectPath() }
        if isClosed { throw NoDirectPath() }
    }

    func listen(_ target: PipeListener) {
        reader.sync { listener = target }
    }

    private func send(_ bytes: Bytes, binary: Bool) -> Bool {
        guard !isClosed, let channel, channel.bufferedAmount + UInt64(bytes.count) <= UInt64(DirectFrames.maxBuffered) else { return false }
        return channel.sendData(RTCDataBuffer(data: Data(bytes), isBinary: binary))
    }

    func sendText(_ text: String) {
        sender.lock(); defer { sender.unlock() }
        if text.utf8.count > DirectFrames.piece || !send(Array(text.utf8), binary: false) { close() }
    }

    func sendBinary(_ data: Bytes) {
        sender.lock(); defer { sender.unlock() }
        if !DirectFrames.send(data, using: { send($0, binary: true) }) { close() }
    }

    // Never call a peer listener on the signalling thread or inside a send.
    func close() {
        if closedFlag.with({ old in defer { old = true }; return old }) { return }
        gathered.fail(unavailable)
        opened.fail(unavailable)
        reader.async { [self] in
            channel?.delegate = nil
            channel?.close()
            pc?.close()
            listener?.closed()
        }
    }

    private func ended() { reader.async { [self] in close() } }

    func dataChannelDidChangeState(_ dataChannel: RTCDataChannel) {
        switch dataChannel.readyState {
        case .open: opened.complete(true)
        case .closing, .closed: ended()
        default: break
        }
    }

    func dataChannel(_ dataChannel: RTCDataChannel, didReceiveMessageWith buffer: RTCDataBuffer) {
        let size = buffer.data.count
        guard !isClosed else { return }
        guard (!buffer.isBinary || proved.value), size <= DirectFrames.piece + 1, waiting.with({ backlog -> Bool in
            guard backlog.count < 1024, backlog.bytes + size <= DirectFrames.maxBuffered else { return false }
            backlog.count += 1
            backlog.bytes += size
            return true
        }) else { close(); return }
        reader.async { [self] in
            defer { waiting.with { $0.count -= 1; $0.bytes -= size } }
            guard !isClosed, let listener else { close(); return }
            do {
                if let message = try frames.receive(Array(buffer.data), text: !buffer.isBinary) {
                    listener.message(message, text: !buffer.isBinary)
                }
            } catch { close() }
        }
    }

    func peerConnection(_ pc: RTCPeerConnection, didChange state: RTCIceGatheringState) {
        if state == .complete { gathered.complete(true) }
    }
    func peerConnection(_ pc: RTCPeerConnection, didChange state: RTCIceConnectionState) {
        if state == .failed || state == .closed || state == .disconnected { ended() }
    }
    func peerConnection(_ pc: RTCPeerConnection, didOpen channel: RTCDataChannel) { ended() }
    func peerConnection(_ pc: RTCPeerConnection, didAdd stream: RTCMediaStream) { ended() }
    func peerConnection(_ pc: RTCPeerConnection, didRemove stream: RTCMediaStream) {}
    func peerConnection(_ pc: RTCPeerConnection, didChange state: RTCSignalingState) {}
    func peerConnectionShouldNegotiate(_ pc: RTCPeerConnection) {}
    func peerConnection(_ pc: RTCPeerConnection, didGenerate candidate: RTCIceCandidate) {}
    func peerConnection(_ pc: RTCPeerConnection, didRemove candidates: [RTCIceCandidate]) {}
}
