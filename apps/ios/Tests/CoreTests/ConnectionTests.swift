// Owns: the phone's whole path in this process – the meeting server's protocol 2 (RelayLink: the certificate in the hello, the company's
// devices shown, find by Company ID or My ID with each certificate checked), pairing as after a scanned link (PhonePairing, RemotePair: the 4
// digits on both screens, the grant, the wait that survives a lost socket; which company it takes, and nine digits typed: PairCompanyTests),
// then PhoneConnection holding a channel to every device of the company
// and the page's frames on one of them, and what happens when the server, a device or the link goes away; a device below link protocol 3
// and a phone paired before (it enrols once). The meeting server and the devices are stand-ins written from the desktop sources
// (TestSupport); what only a real PC, relay and device can prove is listed in apps/ios/README.md.
import XCTest
@testable import AutarkCore

private final class Events: RelayEvents {
    let lock = NSLock()
    var presence = [Bool](), downs = [String]()
    func presence(online: Bool) { lock.lock(); presence.append(online); lock.unlock() }
    func down(reason: String) { lock.lock(); downs.append(reason); lock.unlock() }
    var seen: [Bool] { lock.lock(); defer { lock.unlock() }; return presence }
}

final class RelayLinkTests: XCTestCase {
    func testRegistersAndSeesAPinnedPcOnline() throws {
        let relay = FakeRelay()
        let pc = FakeRelay.Pc(seed: Bytes(repeating: 0x22, count: 32), company: nil)
        let phoneSeed = Bytes(repeating: 0x11, count: 32)
        let phoneFp = Crypto.fingerprint(Crypto.ed25519Public(seed: phoneSeed))
        pc.peers.insert(phoneFp)
        relay.addPc(pc)
        let events = Events()
        let link = RelayLink(seed: phoneSeed, pins: [(pc.fingerprint, pc.publicKey)], connector: relay, events: events)
        try link.connect(url: "wss://relay.test/autark")
        XCTAssertTrue(link.isUp)
        XCTAssertTrue(link.online(pc.fingerprint))
        XCTAssertTrue(link.pcOnline)
        XCTAssertFalse(link.online(String(repeating: "0", count: 64)))
        XCTAssertEqual(link.fingerprint, phoneFp)
        XCTAssertEqual(Json.num(relay.hellos[0], "v", 0), 1, "without a certificate: protocol 1")
        relay.removePcOnline(pc)
        eventually(3, "presence off") { !link.online(pc.fingerprint) }
        XCTAssertEqual(events.seen, [true, false])
        link.close()
        eventually(3, "link down") { !link.isUp }
    }

    func testWithItsCertificateThePhoneRegistersWithProtocol2AndSeesTheCompanysDevices() throws {
        let relay = FakeRelay()
        let company = FakeCompany()
        let pinned = FakeRelay.Pc(seed: Bytes(repeating: 0x22, count: 32), company: company)
        let mate = FakeRelay.Pc(seed: Bytes(repeating: 0x23, count: 32), company: company, device: 2, name: "Laptop")
        let stranger = FakeRelay.Pc(seed: Bytes(repeating: 0x24, count: 32), company: FakeCompany())
        relay.addPc(pinned); relay.addPc(mate); relay.addPc(stranger)
        let phoneSeed = Bytes(repeating: 0x11, count: 32)
        let member = try XCTUnwrap(company.membership(phoneSeed: phoneSeed))
        let link = RelayLink(seed: phoneSeed, pins: [(pinned.fingerprint, pinned.publicKey)], company: member, connector: relay, events: nil)
        try link.connect(url: "wss://relay.test/autark")
        let hello = relay.hellos[0]
        XCTAssertEqual(Json.num(hello, "v", 0), 2)
        XCTAssertEqual(Json.write(hello["cert"]), Json.write(member.cert.json))
        XCTAssertEqual(Json.write(hello["users"]), "[2]")
        XCTAssertEqual(Json.write(hello["removed"]), "[]")
        XCTAssertEqual(Json.write(hello["peers"]), "[\"\(pinned.fingerprint)\"]", "the pins stay")
        XCTAssertTrue(link.online(pinned.fingerprint) && link.online(mate.fingerprint))
        XCTAssertEqual(link.mates.map { $0.0 }, [mate.fingerprint], "the unpinned device of the company, its key checked against its certificate")
        XCTAssertEqual(link.mates.first?.1, mate.publicKey)
        XCTAssertFalse(link.online(stranger.fingerprint), "another company's device is never seen")
        // an entry whose certificate is another company's, or for another key, is not taken
        let forged: JSONObject = ["t": "presence", "online": true, "fp": stranger.fingerprint, "box": stranger.boxPub, "boxSig": stranger.boxSig,
                                  "pub": stranger.pubText, "cert": company.cert(key: mate.pubText, device: 5, user: 1)]
        link.text(Json.write(forged))
        XCTAssertFalse(link.online(stranger.fingerprint))
        relay.removePcOnline(mate)
        eventually(3, "the mate left") { link.mates.isEmpty }
        link.close()
        // a server of protocol 1 gets protocol 1 although the phone has its certificate
        relay.max = 1
        let old = RelayLink(seed: phoneSeed, pins: [], company: member, connector: relay, events: nil)
        try old.connect(url: "wss://relay.test/autark")
        XCTAssertEqual(Json.num(relay.hellos.last!, "v", 0), 1)
        XCTAssertNil(relay.hellos.last!["cert"])
        old.close()
    }

    func testAPresenceFromAPcThatIsNotPinnedOrWithAForgedBoxIsIgnored() throws {
        let relay = FakeRelay()
        let pc = FakeRelay.Pc(seed: Bytes(repeating: 0x22, count: 32), company: nil)
        let other = FakeRelay.Pc(seed: Bytes(repeating: 0x23, count: 32), company: nil)
        let phoneSeed = Bytes(repeating: 0x11, count: 32)
        let phoneFp = Crypto.fingerprint(Crypto.ed25519Public(seed: phoneSeed))
        pc.peers.insert(phoneFp)
        other.peers.insert(phoneFp)
        let link = RelayLink(seed: phoneSeed, pins: [(pc.fingerprint, pc.publicKey)], connector: relay, events: nil)
        try link.connect(url: "wss://relay.test/autark")
        XCTAssertFalse(link.online(pc.fingerprint))
        relay.pcCameOnline(other) // not pinned
        let forged = ["t": "presence", "fp": pc.fingerprint, "box": pc.boxPub, "boxSig": Crypto.b64url(Crypto.sign(seed: Bytes(repeating: 9, count: 32), message: Crypto.utf8("wf-relay-v1|box|" + pc.boxPub))), "online": true] as JSONObject
        link.text(Json.write(forged))
        XCTAssertFalse(link.online(pc.fingerprint))
        XCTAssertFalse(link.online(other.fingerprint))
        relay.pcCameOnline(pc)
        eventually(3, "genuine presence") { link.online(pc.fingerprint) }
        link.close()
    }

    func testFindByCodeTakesOnlyCertificatesThatProveItThatPersonsOwnDevicesFirst() throws {
        let relay = FakeRelay()
        let company = FakeCompany()
        let ceo = FakeRelay.Pc(seed: Bytes(repeating: 0x21, count: 32), company: company, device: 1, user: 1, name: "CEO PC")
        ceo.remote.answersFor = [2] // a CEO's device answers for user 2's My ID too
        let anas = FakeRelay.Pc(seed: Bytes(repeating: 0x22, count: 32), company: company, device: 2, user: 2, name: "Ana's PC")
        let old = FakeRelay.Pc(seed: Bytes(repeating: 0x23, count: 32), company: nil) // a device from before: no certificate
        relay.addPc(ceo); relay.addPc(anas); relay.addPc(old)
        let link = RelayLink(seed: Bytes(repeating: 0x11, count: 32), pins: [], connector: relay, events: nil)
        try link.connect(url: "wss://relay.test/autark")
        let byCompany = try link.find(code: company.companyId)
        XCTAssertEqual(Set(byCompany.map { $0.fingerprint }), [ceo.fingerprint, anas.fingerprint])
        XCTAssertTrue(byCompany.allSatisfy { $0.cert?.company == company.pub })
        let byMyId = try link.find(code: company.personalId(2))
        XCTAssertEqual(byMyId.map { $0.fingerprint }, [anas.fingerprint, ceo.fingerprint], "the person's own device before the CEO's that answers for it")
        XCTAssertEqual(try link.find(code: old.remoteId).count, 0, "a device without a certificate answers no code")
        XCTAssertEqual(try link.find(code: "123456782").count, 0)
        XCTAssertNotNil(try link.findKey(old.publicKey), "a wake helper is found by its own key")
        XCTAssertNil(try link.findKey(Crypto.ed25519Public(seed: Bytes(repeating: 0x99, count: 32))))
        link.close()
    }

    func testTheServerNotAnsweringFailsConnect() {
        let relay = FakeRelay()
        relay.down = true
        let link = RelayLink(seed: Bytes(repeating: 0x11, count: 32), pins: [], connector: relay, events: nil)
        XCTAssertThrowsError(try link.connect(url: "wss://relay.test/autark"))
        XCTAssertFalse(link.isUp)
    }

    func testProbeKillsAConnectionThatDoesNotAnswerAndSparesOneThatDoes() throws {
        let relay = FakeRelay()
        let link = RelayLink(seed: Bytes(repeating: 0x11, count: 32), pins: [], connector: relay, events: nil)
        try link.connect(url: "wss://relay.test/autark")
        link.probe()
        Thread.sleep(forTimeInterval: 5.5)
        XCTAssertTrue(link.isUp, "an answering server stays")
        let silent = RelayLink(seed: Bytes(repeating: 0x12, count: 32), pins: [], connector: relay, events: nil)
        try silent.connect(url: "wss://relay.test/autark")
        relay.lastSocket?.answerPings = false
        silent.probe()
        eventually(7, "the silent connection ends within seconds") { !silent.isUp }
        link.close()
    }

    func testTheDailyLimitIsWordedWithItsEnd() {
        XCTAssertEqual(RelayLink.limitEnds(86_400_000 + 5), 2 * 86_400_000, "the next 00:00 UTC")
        XCTAssertTrue(RelayLink.limitText(2 * 86_400_000).hasPrefix("The meeting server's daily limit is used up. Through it, this works normally again by "))
        XCTAssertEqual(PhoneConnection.limitUntil(0, now: 5), 0)
        XCTAssertEqual(PhoneConnection.limitUntil(86_400_000 + 5, now: 86_400_000 + 10), 2 * 86_400_000)
        XCTAssertEqual(PhoneConnection.limitUntil(5, now: 86_400_000 + 10), 0, "a limit of yesterday is over")
    }
}

final class PairingAndConnectionTests: XCTestCase {
    private struct World {
        let relay: FakeRelay
        let company: FakeCompany
        let pc: FakeRelay.Pc
    }

    private func world() -> World {
        let relay = FakeRelay()
        let company = FakeCompany()
        let pc = FakeRelay.Pc(seed: Bytes(repeating: 0x22, count: 32), company: company)
        relay.addPc(pc)
        relay.attachPcs = [pc.attachRow]
        return World(relay: relay, company: company, pc: pc)
    }

    /// Pairs the way the app does with a scanned link (the code, accept on a device of the company) and returns what the app would keep.
    private func pair(_ w: World, code: String? = nil, accept: Bool = true, pairing: Pairing = Pairing()) throws -> Paired {
        let codes = Locked([String]())
        let done = Future<Paired>()
        let typed = code ?? w.company.companyId
        spawn("pair-test") {
            do {
                done.complete(try PhonePairing.pair(relay: "wss://relay.test/autark", code: " \(typed.prefix(3)) \(typed.dropFirst(3).prefix(3))-\(typed.suffix(3)) ",
                                                    company: w.company.pub, name: "Alex' iPhone", pairing: pairing, connector: w.relay,
                                                    codes: { code, name, joining, _ in codes.with { $0.append("\(code ?? "-")|\(name)|\(joining)") } }))
            } catch { done.fail(error) }
        }
        eventually(5, "code shown") { !codes.value.isEmpty }
        XCTAssertEqual(codes.value.first, "\(w.pc.remote.code)|Studio PC|Joining Teydra Lab as a new person", "both screens show the same code")
        w.pc.remote.decision.complete(accept)
        return try done.get(timeout: 10)
    }

    func testPairingByTheCompanyIdGivesTheKeyTheCompanyAndItsPcs() throws {
        let w = world()
        let laptop = FakeRelay.Pc(seed: Bytes(repeating: 0x26, count: 32), company: w.company, device: 3, name: "Laptop")
        w.relay.addPc(laptop)
        let paired = try pair(w)
        XCTAssertEqual(paired.deviceId, "dev_phoneaccepted0001")
        XCTAssertEqual(paired.relay, "wss://relay.test/autark")
        XCTAssertEqual(Set(paired.pcs.map { $0.fingerprint }), [w.pc.fingerprint, laptop.fingerprint], "every PC of the company is a pin")
        XCTAssertEqual(paired.pcs.first(where: { $0.fingerprint == w.pc.fingerprint })?.name, "Studio PC")
        XCTAssertEqual(paired.company?.companyId, w.company.companyId)
        XCTAssertEqual(paired.company?.cert.key, Crypto.b64url(Crypto.ed25519Public(seed: Crypto.fromB64url(paired.seed)!)))
        XCTAssertEqual(Crypto.fromB64url(paired.seed)?.count, 32)
        XCTAssertEqual(w.pc.remote.phoneDeviceIdSeen.value?.hasPrefix("dev_"), true)
        XCTAssertEqual(Paired.pcsOf(try Json.parse(paired.pcsJson)), paired.pcs, "storage JSON round trip")
    }

    func testDeclinedOnTheOtherDevice() {
        let w = world()
        XCTAssertThrowsError(try pair(w, accept: false)) { XCTAssertEqual(($0 as? AutarkError)?.message, "The person declined on the other device.") }
    }

    func testNoDeviceOnlineUnderThatCodeAndATypo() {
        let w = world()
        let pairing = Pairing()
        XCTAssertThrowsError(try PhonePairing.pair(relay: "wss://relay.test/autark", code: FakeCompany().companyId, name: "x", pairing: pairing, connector: w.relay, codes: { _, _, _, _ in })) {
            XCTAssertEqual(($0 as? AutarkError)?.message, PhonePairing.notFound)
        }
        XCTAssertThrowsError(try PhonePairing.pair(relay: "wss://relay.test/autark", code: "12345", name: "x", pairing: pairing, connector: w.relay, codes: { _, _, _, _ in })) {
            XCTAssertEqual(($0 as? AutarkError)?.message, "Enter the 9-digit Company ID or My ID.")
        }
    }

    func testCancellingTheWaitTellsTheOtherDevice() throws {
        let w = world()
        let pairing = Pairing()
        let codes = Locked([String]())
        let done = Future<Bool>()
        spawn("pair-cancel") {
            do { _ = try PhonePairing.pair(relay: "wss://relay.test/autark", code: w.company.companyId, company: w.company.pub, name: "x", pairing: pairing, connector: w.relay, codes: { c, _, _, _ in codes.with { $0.append(c ?? "-") } }); done.complete(true) }
            catch { done.complete(false) }
        }
        eventually(5, "code shown") { !codes.value.isEmpty }
        pairing.cancel()
        XCTAssertEqual(try done.get(timeout: 10), false)
        XCTAssertTrue(w.pc.remote.wasCancelled, "the PC heard it before the link closed")
    }

    /// iPhone: the phone locks while the person walks to the other device, iOS ends its socket – the wait registers again and asks for
    /// the same session; the acceptance arrives on the new connection.
    func testTheWaitForAcceptSurvivesALostSocket() throws {
        let w = world()
        let pairing = Pairing()
        let codes = Locked([String]())
        let done = Future<Paired>()
        spawn("pair-lost") {
            do { done.complete(try PhonePairing.pair(relay: "wss://relay.test/autark", code: w.company.companyId, company: w.company.pub, name: "x", pairing: pairing, connector: w.relay, codes: { c, _, _, _ in codes.with { $0.append(c ?? "-") } })) }
            catch { done.fail(error) }
        }
        eventually(5, "code shown") { !codes.value.isEmpty }
        let before = w.relay.helloCount
        w.relay.killAllSockets() // the lock screen
        eventually(10, "registered again") { w.relay.helloCount > before }
        w.pc.remote.decision.complete(true)
        let paired = try done.get(timeout: 15)
        XCTAssertEqual(paired.company?.companyPub, w.company.pub)
    }

    /// Back while the wait registers again: the closed link cannot carry the cancel, so a fresh one does, and nothing is asked after it.
    func testBackWhileTheWaitRegistersAgainStillTellsTheOtherDevice() throws {
        let w = world()
        let pairing = Pairing()
        let codes = Locked([String]())
        let done = Future<Bool>()
        spawn("pair-lost-cancel") {
            do { _ = try PhonePairing.pair(relay: "wss://relay.test/autark", code: w.company.companyId, company: w.company.pub, name: "x", pairing: pairing, connector: w.relay, codes: { c, _, _, _ in codes.with { $0.append(c ?? "-") } }); done.complete(true) }
            catch { done.complete(false) }
        }
        eventually(5, "code shown") { !codes.value.isEmpty }
        w.relay.killAllSockets()
        pairing.cancel()
        XCTAssertEqual(try done.get(timeout: 15), false)
        XCTAssertTrue(w.pc.remote.wasCancelled, "the PC heard it over a fresh link")
    }

    func testAPairingIsFreedOnceItEnded() throws {
        let w = world()
        weak var left: Pairing?
        do {
            let pairing = Pairing()
            left = pairing
            XCTAssertThrowsError(try pair(w, accept: false, pairing: pairing))
        }
        eventually(5, "nothing holds it") { left == nil }
    }

    func testAMyIdOnACeosDeviceJoinsAsThatPerson() throws {
        let w = world()
        w.pc.remote.answersFor = [2]
        let codes = Locked([String]())
        let done = Future<Paired>()
        spawn("pair-myid") {
            do { done.complete(try PhonePairing.pair(relay: "wss://relay.test/autark", code: w.company.personalId(2), company: w.company.pub, name: "x", pairing: Pairing(), connector: w.relay, codes: { _, _, joining, _ in codes.with { $0.append(joining) } })) }
            catch { done.fail(error) }
        }
        eventually(5, "code shown") { !codes.value.isEmpty }
        XCTAssertEqual(codes.value.first, "Joining Teydra Lab as Ana's device")
        w.pc.remote.decision.complete(true)
        XCTAssertNotNil(try done.get(timeout: 10).company)
    }

    // MARK: the connection

    private func connect(_ w: World, paired: Paired) throws -> (PhoneConnection, Locked<[String]>) {
        let statuses = Locked([String]())
        let connection = PhoneConnection(paired: paired, connector: w.relay, status: { text, connected in statuses.with { $0.append((connected ? "+" : "-") + text) } })
        _ = try connection.start(port: 0, gate: "gate-secret", ui: UiFiles(source: MemoryUi(["index.html": Crypto.utf8("<html>own</html>")])))
        return (connection, statuses)
    }

    /// One call of the app over the page's channel; its result, or the refusal's message.
    private func ping(_ connection: PhoneConnection) -> String {
        let answer = Future<String>()
        connection.pageLink.appCall("ping", [:]) { result in
            switch result {
            case .success(let value): answer.complete(((value as? JSONObject).flatMap { Json.str($0, "pc") }) ?? "?")
            case .failure(let refusal): answer.complete("refused: " + refusal.message)
            }
        }
        return (try? answer.get(timeout: 5)) ?? "no answer"
    }

    func testUpdateRequiredReachesPairingWithoutShowingACode() {
        let w = world()
        w.relay.legacyPeer.value = true
        XCTAssertThrowsError(try PhonePairing.pair(relay: "wss://relay.test/autark", code: w.company.companyId,
            company: w.company.pub, name: "Phone", pairing: Pairing(), connector: w.relay,
            codes: { _, _, _, _ in XCTFail("No compatible device") })) {
            XCTAssertEqual($0 as? AutarkError, RelayLink.updateDevices)
        }
    }

    func testAnExistingCompanyDistinguishesOldDeviceFromOldServer() throws {
        for oldServer in [false, true] {
            let w = world()
            let paired = try pair(w)
            w.relay.directOnly = !oldServer
            w.relay.legacyPeer.value = !oldServer
            let (connection, statuses) = try connect(w, paired: paired)
            defer { connection.stop() }
            let expected = oldServer ? RelayLink.updateServer : RelayLink.updateDevices
            eventually(10, "show the right update instruction") { statuses.value.contains("-" + expected.message) }
            XCTAssertEqual(connection.linkedCount, 0)
            XCTAssertEqual(w.relay.hellos.last?["directOnly"] as? Bool, true)
            XCTAssertEqual(RelayLink.connectionHint(expected.message), expected.message)
            XCTAssertNil(RelayLink.connectionHint("Connection failed."))
            if !oldServer {
                w.relay.legacyPeer.value = false
                eventually(15, "reconnect without re-pairing") { connection.pc == w.pc.fingerprint }
            }
        }
    }

    func testAfterPairingTheAppLinksAndThePagesFramesReachTheDevice() throws {
        let w = world()
        let paired = try pair(w)
        let (connection, statuses) = try connect(w, paired: paired)
        defer { connection.stop() }
        eventually(10, "connected") { statuses.value.contains("+Connected to Studio PC.") }
        XCTAssertEqual(connection.pcName, "Studio PC")
        XCTAssertEqual(connection.pc, w.pc.fingerprint)
        XCTAssertEqual(connection.linkedCount, 1)
        XCTAssertEqual(ping(connection), "Studio PC", "an app call went over the link and its answer came back")
        let page = FakePage()
        connection.pageLink.attach(page)
        XCTAssertEqual(page.states.last?.up, true)
        XCTAssertEqual(page.states.last?.pc, "Studio PC")
        connection.pageLink.fromPage(["id": 7.0, "method": "ping"])
        eventually(5, "the page's answer") { page.frames.contains { PageLink.id($0["id"]) == 7 } }
        let peer = try XCTUnwrap(w.relay.peers.first)
        XCTAssertEqual(Json.num(peer.hello ?? [:], "p", 0), 3)
        XCTAssertEqual((peer.hello?["rows"] as? [Any])?.count, 1, "the hello carries this phone's row")
        XCTAssertEqual(Json.num(w.relay.hellos.last ?? [:], "v", 0), 2, "registered with its certificate")
        XCTAssertTrue(statuses.value.contains("-Reaching the meeting server…"))
        XCTAssertEqual(w.relay.frameSides.first?.enrolAsked, 0, "a phone with its certificate never enrols")
    }

    func testTheLinkComingBackAfterTheServerDroppedIt() throws {
        let w = world()
        let paired = try pair(w)
        let (connection, statuses) = try connect(w, paired: paired)
        defer { connection.stop() }
        let linked = Locked(0)
        connection.onLinked { linked.with { $0 += 1 } }
        eventually(10, "connected") { statuses.value.contains("+Connected to Studio PC.") }
        let before = w.relay.helloCount
        w.relay.killAllSockets()
        eventually(15, "reconnected through a new server connection") { w.relay.helloCount > before && connection.pc != nil && connection.linkedCount == 1 }
        XCTAssertEqual(ping(connection), "Studio PC")
        XCTAssertGreaterThanOrEqual(linked.value, 1, "the page hears of the new channel (it then refreshes its data)")
    }

    func testTheDeviceGoingOfflineAndComingBack() throws {
        let w = world()
        let paired = try pair(w)
        let (connection, statuses) = try connect(w, paired: paired)
        defer { connection.stop() }
        eventually(10, "connected") { statuses.value.contains("+Connected to Studio PC.") }
        w.relay.removePcOnline(w.pc)
        w.relay.closeTunnels()
        eventually(10, "offline notice") { statuses.value.contains("-No device of the company is online. Autark has to be running on at least one of them.") }
        XCTAssertNil(connection.pc)
        XCTAssertTrue(ping(connection).hasPrefix("refused: Autark is not reachable right now."), "a call never hangs without a channel")
        w.relay.pcCameOnline(w.pc)
        eventually(15, "connected again") { connection.pc == w.pc.fingerprint }
        XCTAssertEqual(ping(connection), "Studio PC")
    }

    func testCheckAfterReturningToTheAppProbesAndReconnectsAtOnce() throws {
        let w = world()
        let paired = try pair(w)
        let (connection, statuses) = try connect(w, paired: paired)
        defer { connection.stop() }
        eventually(10, "connected") { statuses.value.contains("+Connected to Studio PC.") }
        Thread.sleep(forTimeInterval: 0.3)
        w.relay.lastSocket?.answerPings = false // the server connection died silently (airplane mode)
        let before = w.relay.helloCount
        connection.check()
        eventually(10, "dead link found and replaced") { w.relay.helloCount > before }
        eventually(10, "connected again") { connection.pc != nil && connection.linkedCount == 1 }
    }

    func testStopFreesTheEntrance() throws {
        let w = world()
        let paired = try pair(w)
        let statuses = Locked([String]())
        let connection = PhoneConnection(paired: paired, connector: w.relay, status: { text, connected in statuses.with { $0.append((connected ? "+" : "-") + text) } })
        let origin = try connection.start(port: 0, gate: "gate-secret", ui: UiFiles(source: MemoryUi([:])))
        eventually(10, "connected") { statuses.value.contains("+Connected to Studio PC.") }
        connection.stop()
        eventually(5, "no more connections") { TcpConnection.connect(port: Int(origin.split(separator: ":").last!)!) == nil }
        let spoken = statuses.value.count
        Thread.sleep(forTimeInterval: 0.5)
        XCTAssertEqual(statuses.value.count, spoken, "a stopped connection never speaks again")
    }

    func testWhenTheDeviceRefusesThePageAnotherDeviceOfTheCompanyServes() throws {
        let w = world()
        let second = FakeRelay.Pc(seed: Bytes(repeating: 0x24, count: 32), company: w.company, device: 3, name: "Laptop")
        w.relay.addPc(second)
        let paired = try pair(w)
        XCTAssertEqual(paired.pcs.count, 2)
        let (connection, statuses) = try connect(w, paired: paired)
        defer { connection.stop() }
        let moves = Locked(0)
        connection.onLinked { moves.with { $0 += 1 } }
        eventually(15, "both linked") { connection.linkedCount == 2 }
        let first = connection.pc
        XCTAssertNotNil(first)
        XCTAssertTrue(statuses.value.contains { $0.hasPrefix("+Connected to") && $0.hasSuffix("(+1).") })
        connection.refused()
        eventually(10, "the page moved to the other device") { connection.pc != nil && connection.pc != first }
        eventually(5, "the move was told") { moves.value >= 1 }
        let onNow = connection.pc
        connection.refused()
        Thread.sleep(forTimeInterval: 0.6)
        XCTAssertEqual(connection.pc, onNow, "every linked device refused: the page stays where it is, nobody picks")
    }

    func testADeviceBelowLinkProtocol3IsToldToUpdate() throws {
        let w = world()
        w.pc.linkProtocol = 2
        let paired = try pair(w)
        let (connection, statuses) = try connect(w, paired: paired)
        defer { connection.stop() }
        eventually(10, "the reason") { statuses.value.contains("-Update Autark on Studio PC – it is older than this app.") }
        XCTAssertNil(connection.pc, "no channel to a device that speaks no frames")
    }

    func testTheCompanysUnpinnedDeviceServesWhileNoPinnedPcIsOnline() throws {
        let w = world()
        let paired = try pair(w)
        let laptop = FakeRelay.Pc(seed: Bytes(repeating: 0x27, count: 32), company: w.company, device: 4, name: "Laptop")
        w.relay.removePcOnline(w.pc)
        w.relay.addPc(laptop) // a device the phone does not pin (it came after the pairing)
        let (connection, statuses) = try connect(w, paired: paired)
        defer { connection.stop() }
        eventually(10, "linked to the company's other device") { connection.pc == laptop.fingerprint }
        XCTAssertTrue(statuses.value.contains("+Connected to a device of the company."))
        XCTAssertEqual(ping(connection), "Laptop")
    }

    func testAttachsAnswerPinsTheCompanysPcs() throws {
        let w = world()
        let paired = try pair(w)
        let laptop = FakeRelay.Pc(seed: Bytes(repeating: 0x28, count: 32), company: w.company, device: 5, name: "Laptop")
        let (connection, statuses) = try connect(w, paired: paired)
        defer { connection.stop() }
        eventually(10, "connected") { statuses.value.contains("+Connected to Studio PC.") }
        let next = connection.updatePcs(Paired.pcsOf([w.pc.attachRow, laptop.attachRow]))
        XCTAssertEqual(next?.pcs.count, 2, "the caller stores the new pins")
        XCTAssertNil(connection.updatePcs(Paired.pcsOf([w.pc.attachRow, laptop.attachRow])), "nothing new: nothing to store")
        XCTAssertNil(connection.updatePcs([]))
        XCTAssertEqual(connection.pcs.count, 2)
    }

    func testPendingEnrolmentFollowsTheCurrentPcList() throws {
        let w = world()
        let rig = try makeLinkRig()
        defer { rig.channel.close() }
        let seed = Bytes(repeating: 0x11, count: 32)
        let before = Paired(relay: "wss://relay.test/autark", seed: Crypto.b64url(seed), deviceId: "dev_x", pcs: Paired.pcsOf([w.pc.attachRow]))
        let laptop = FakeRelay.Pc(seed: Bytes(repeating: 0x33, count: 32), company: w.company, device: 2, name: "Laptop")
        let current = before.withPcs(Paired.pcsOf([laptop.attachRow]))
        XCTAssertEqual(current.pcs.first?.fingerprint, laptop.fingerprint)
        var answer = w.company.grant(phonePub: Crypto.b64url(Crypto.ed25519Public(seed: seed)), phoneId: "dev_x",
                                     device: 8, user: 2, by: w.pc.pubText, devices: [w.pc.row, laptop.row])
        answer["t"] = "enrolled"
        let enrol = Enrol(seed: seed)
        enrol.opened(rig.channel, member: false)
        XCTAssertTrue(enrol.heard(rig.channel, w.pc.fingerprint, answer))
        XCTAssertNil(enrol.apply(current, keepingPcs: true))
        XCTAssertNil(enrol.apply(before, keepingPcs: false), "the old answer was consumed")
        enrol.opened(rig.channel, member: false)
        XCTAssertTrue(enrol.heard(rig.channel, w.pc.fingerprint, answer))
        let fromGrant = try XCTUnwrap(enrol.apply(before, keepingPcs: false))
        XCTAssertEqual(fromGrant.company?.device, 8)
        XCTAssertEqual(fromGrant.pcs.map { $0.fingerprint }, [w.pc.fingerprint, laptop.fingerprint])
        enrol.opened(rig.channel, member: false)
        XCTAssertTrue(enrol.heard(rig.channel, w.pc.fingerprint, answer))
        let desk = FakeRelay.Pc(seed: Bytes(repeating: 0x44, count: 32), company: w.company, device: 3, name: "Desk")
        let newer = before.withPcs(Paired.pcsOf([w.pc.attachRow, desk.attachRow]))
        let result = try XCTUnwrap(enrol.apply(newer, keepingPcs: true))
        XCTAssertEqual(result.company?.device, 8)
        XCTAssertEqual(result.pcs, newer.pcs, "Studio still belongs, but its old list must not bring Laptop back or lose Desk")
    }

    func testDirectEnrolmentHonoursAttachEvenWhenTheListDidNotChange() throws {
        for changed in [false, true] {
            let at = "192.168.1.20:47812"
            let r = DirectRig(addresses: ["http://" + at])
            r.relay.down = true
            r.direct.host(at, pc: r.pc)
            let company = FakeCompany()
            let laptop = FakeRelay.Pc(seed: Bytes(repeating: 0x33, count: 32), company: company, device: 2, name: "Laptop")
            let desk = FakeRelay.Pc(seed: Bytes(repeating: 0x44, count: 32), company: company, device: 3, name: "Desk")
            let current = r.paired.pcs + Paired.pcsOf([desk.attachRow])
            let initial = changed ? r.paired.pcs + Paired.pcsOf([laptop.attachRow]) : current
            let grant = Future<JSONObject>()
            r.direct.enrolAnswer = { try? grant.get(timeout: 10) }
            let kept = Future<Paired>()
            let nets = [try XCTUnwrap(Net(address: try XCTUnwrap(Net.ipv4(Substring("192.168.1.5"))), prefix: 24))]
            let (connection, _) = try r.start { saved, connector, status in
                let link = PhoneConnection(paired: saved.withPcs(initial), connector: connector, again: DirectAgain(),
                                           door: Door(nets: { nets }), status: status)
                link.onEnrolled { kept.complete($0) }
                return link
            }
            defer { connection.stop() }
            eventually(5, "the phone asked its PC directly") { r.direct.frameSides.first?.enrolAsked == 1 }
            XCTAssertEqual(connection.updatePcs(current) != nil, changed)
            let seed = try XCTUnwrap(Crypto.fromB64url(r.paired.seed))
            grant.complete(company.grant(phonePub: Crypto.b64url(Crypto.ed25519Public(seed: seed)), phoneId: r.paired.deviceId,
                                         device: 8, user: 2, by: r.pc.pubText, devices: [r.pc.row, laptop.row]))
            let saved = try kept.get(timeout: 5)
            XCTAssertEqual(saved.company?.device, 8)
            XCTAssertEqual(saved.pcs, current, "the current PCs and their direct addresses were kept without the meeting server")
            XCTAssertEqual(connection.paired.pcs, current)
            XCTAssertEqual(DirectRig.ping(connection), "Studio PC")
        }
    }

    func testAPhonePairedBeforeEnrolsOnceAndKeepsItsCertificate() throws {
        let w = world()
        let phoneSeed = Crypto.newSeed()
        let phonePub = Crypto.b64url(Crypto.ed25519Public(seed: phoneSeed))
        w.pc.peers.insert(Crypto.fingerprint(Crypto.ed25519Public(seed: phoneSeed))) // the PC pinned it at its old pairing
        w.relay.addPc(w.pc)
        let before = Paired(relay: "wss://relay.test/autark", seed: Crypto.b64url(phoneSeed), deviceId: "dev_old",
                            pcs: [Pc(fingerprint: w.pc.fingerprint, publicKey: w.pc.pubText, name: "Studio PC", deviceId: w.pc.remote.deviceId)])
        w.pc.onPeer = { _, frames in
            frames.enrolAnswer = { w.company.grant(phonePub: phonePub, phoneId: "dev_old", device: 8, user: 2, by: w.pc.pubText, devices: [w.pc.row]) }
        }
        let enrolled = Future<Paired>()
        let statuses = Locked([String]())
        let connection = PhoneConnection(paired: before, connector: w.relay, status: { text, connected in statuses.with { $0.append((connected ? "+" : "-") + text) } })
        connection.onEnrolled { enrolled.complete($0) }
        _ = try connection.start(port: 0, gate: "g", ui: UiFiles(source: MemoryUi([:])))
        defer { connection.stop() }
        let after = try enrolled.get(timeout: 10)
        XCTAssertEqual(after.company?.companyPub, w.company.pub)
        XCTAssertEqual(after.company?.device, 8)
        XCTAssertEqual(after.seed, before.seed)
        XCTAssertEqual(w.relay.frameSides.first?.enrolAsked, 1)
        eventually(10, "registered again with protocol 2") { w.relay.hellos.contains { Json.num($0, "v", 0) == 2 } }
        eventually(10, "linked again") { connection.pc == w.pc.fingerprint }
        XCTAssertEqual(w.relay.frameSides.map { $0.enrolAsked }.reduce(0, +), 1, "it asks once")
    }
}
