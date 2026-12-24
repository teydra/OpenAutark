// Where My ID lies on an iPhone, apart from everything of a company:
// - its private key in the keychain under a service of its own, for this device only, never in iCloud or a backup, open after the first
//   unlock. Unlike KeychainStore it tells "not there" (the keychain's own word for it) from every other failure;
// - its files in a folder of the app that no backup takes along and that opens at the same moment as that key. So whoever could read the
//   record can also open the key. The keychain has been seen to say "not there" for a moment all the same; PersonService looks a second time.
// The keychain stays when the app is deleted and the folder goes; so a new install begins anew (PersonRecord), and drops the old key then.
// A simulator build that is not signed has no keychain entitlement (errSecMissingEntitlement). There, and only there, files in that folder stand
// in: a build for a phone does not contain them. On a phone that same answer means that the keychain is shut (PersonVaultAnswer), as every other
// failure does: the private key is never in a file, and a key that does not open right now is not a lost one.
// Owns: those two places. Never: what stands in them, a value in a log.
import Foundation
import Security
import AutarkCore

#if targetEnvironment(simulator)
private let simulator = true
private func standIn(_ folder: URL) -> PersonVault? { StandIn(folder.appendingPathComponent("keys", isDirectory: true).path) }

private final class StandIn: PersonVault {
    private let path: String
    private let files: PersonFolder
    init(_ path: String) { self.path = path; files = PersonFolder(path) }

    func read(_ name: String) -> PersonVaultLook {
        do { return try files.read(name).map { .here(Crypto.string($0)) } ?? .none } catch { return .shut }
    }
    func keep(_ name: String, _ value: String) -> Bool {
        do { try files.write(name, Crypto.utf8(value)); return true } catch { return false }
    }
    func drop(_ name: String) { try? files.remove(name) }
    func names() -> [String]? { try? FileManager.default.contentsOfDirectory(atPath: path) }
}
#else
private let simulator = false
private func standIn(_ folder: URL) -> PersonVault? { nil }
#endif

public final class PersonKeychain: PersonVault {
    private let service: String
    /// nil on every phone.
    private let stand: PersonVault?

    public init(service: String = "com.teydralab.autark.my-id", folder: URL = PersonPlace.folder) {
        self.service = service
        stand = standIn(folder)
    }

    private func answer(_ status: OSStatus) -> PersonVaultAnswer {
        switch status {
        case errSecSuccess: return PersonVaultAnswer(.done, simulator: simulator)
        case errSecItemNotFound: return PersonVaultAnswer(.notThere, simulator: simulator)
        case errSecMissingEntitlement: return PersonVaultAnswer(.noEntitlement, simulator: simulator)
        default: return PersonVaultAnswer(.failed, simulator: simulator)
        }
    }

    private func item(_ name: String?) -> [String: Any] {
        var item: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service]
        if let name = name { item[kSecAttrAccount as String] = name }
        return item
    }

    public func read(_ name: String) -> PersonVaultLook {
        var query = item(name)
        query[kSecReturnData as String] = true
        query[kSecMatchLimit as String] = kSecMatchLimitOne
        var out: CFTypeRef?
        switch answer(SecItemCopyMatching(query as CFDictionary, &out)) {
        case .done:
            guard let data = out as? Data, let value = String(data: data, encoding: .utf8) else { return .shut }
            return .here(value)
        case .notThere:
            return .none
        case .standIn:
            return stand?.read(name) ?? .shut
        case .shut:
            return .shut
        }
    }

    public func keep(_ name: String, _ value: String) -> Bool {
        var new = item(name)
        new[kSecValueData as String] = Data(value.utf8)
        new[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        new[kSecAttrSynchronizable as String] = false
        let status = SecItemAdd(new as CFDictionary, nil)
        if status == errSecDuplicateItem { return read(name) == .here(value) } // the name is a key's public half, so what is there is the same key
        switch answer(status) {
        case .done: return true
        case .standIn: return stand?.keep(name, value) ?? false
        case .notThere, .shut: return false
        }
    }

    public func drop(_ name: String) {
        if answer(SecItemDelete(item(name) as CFDictionary)) == .standIn { stand?.drop(name) }
    }

    public func names() -> [String]? {
        var query = item(nil)
        query[kSecReturnAttributes as String] = true
        query[kSecMatchLimit as String] = kSecMatchLimitAll
        var out: CFTypeRef?
        switch answer(SecItemCopyMatching(query as CFDictionary, &out)) {
        case .done: return (out as? [[String: Any]])?.compactMap { $0[kSecAttrAccount as String] as? String }
        case .notThere: return []
        case .standIn: return stand?.names()
        case .shut: return nil
        }
    }
}

public enum PersonPlace {
    /// The folder of My ID. Asking for its name makes nothing: while My ID is off there is none.
    public static var folder: URL {
        let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first ?? URL(fileURLWithPath: NSTemporaryDirectory())
        return base.appendingPathComponent("my-id", isDirectory: true)
    }

    /// The folder's files. It makes the folder, closed until the first unlock and in no backup; files written there are so too.
    public static func files(_ folder: URL = PersonPlace.folder) throws -> PersonFiles {
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true, attributes: [.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication])
        var place = folder
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        try place.setResourceValues(values)
        return PersonFolder(folder.path)
    }
}
