// Where My ID lies on an iPhone, apart from everything of a company:
// - its private key in the keychain under a service of its own, for this device only, never in iCloud or a backup, open after the first
//   unlock. Unlike KeychainStore it tells "not there" (the keychain's own word for it) from every other failure;
// - its files in a folder of the app that no backup takes along and that opens at the same moment as that key. So whoever could read the
//   record can also open the key, and "not there" is then really so.
// The keychain stays when the app is deleted and the folder goes; so a new install begins anew (PersonRecord), and drops the old key then.
// An unsigned simulator build has no keychain entitlement (errSecMissingEntitlement); there files in that folder stand in, as in KeychainStore.
// Owns: those two places. Never: what stands in them, a value in a log.
import Foundation
import Security
import AutarkCore

public final class PersonKeychain: PersonVault {
    private let service: String
    private let stand: PersonFolder
    private let standPath: String

    public init(service: String = "com.teydralab.autark.my-id", folder: URL = PersonPlace.folder) {
        self.service = service
        standPath = folder.appendingPathComponent("keys", isDirectory: true).path
        stand = PersonFolder(standPath)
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
        switch SecItemCopyMatching(query as CFDictionary, &out) {
        case errSecSuccess:
            guard let data = out as? Data, let value = String(data: data, encoding: .utf8) else { return .shut }
            return .here(value)
        case errSecItemNotFound:
            return .none
        case errSecMissingEntitlement:
            do { return try stand.read(name).map { .here(Crypto.string($0)) } ?? .none } catch { return .shut }
        default:
            return .shut
        }
    }

    public func keep(_ name: String, _ value: String) -> Bool {
        var new = item(name)
        new[kSecValueData as String] = Data(value.utf8)
        new[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        new[kSecAttrSynchronizable as String] = false
        switch SecItemAdd(new as CFDictionary, nil) {
        case errSecSuccess:
            return true
        case errSecDuplicateItem: // the name is a key's public half, so what is there is the same key
            return read(name) == .here(value)
        case errSecMissingEntitlement:
            do { try stand.write(name, Crypto.utf8(value)); return true } catch { return false }
        default:
            return false
        }
    }

    public func drop(_ name: String) {
        if SecItemDelete(item(name) as CFDictionary) == errSecMissingEntitlement { try? stand.remove(name) }
    }

    public func names() -> [String]? {
        var query = item(nil)
        query[kSecReturnAttributes as String] = true
        query[kSecMatchLimit as String] = kSecMatchLimitAll
        var out: CFTypeRef?
        switch SecItemCopyMatching(query as CFDictionary, &out) {
        case errSecSuccess: return (out as? [[String: Any]])?.compactMap { $0[kSecAttrAccount as String] as? String }
        case errSecItemNotFound: return []
        case errSecMissingEntitlement: return try? FileManager.default.contentsOfDirectory(atPath: standPath)
        default: return nil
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
