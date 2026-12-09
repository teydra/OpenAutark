import Foundation
import MacHelperCore
import Security

// Neither the original item nor an existing Autark item is modified. No secret leaves this process.
// Names: MacHelperCore/KeychainNames.swift (Electron's own naming; the old install is "<old name> Safe Storage" + "<old name> Key").
enum KeyringCopy {
    static func run() -> Int32 {
        // Keep until we stop supporting profiles with the original storage marker.
        let source = KeychainNames(app: KeychainNames.legacyApp)
        let target = KeychainNames(app: KeychainNames.currentApp)
        func query(_ names: KeychainNames, account: String) -> [String: Any] {
            [kSecClass as String: kSecClassGenericPassword,
             kSecAttrAccount as String: account, kSecAttrService as String: names.service]
        }

        // The destination may protect a different profile. Do not fetch its actual key. An item under Electron's current
        // account, or under the older one (which Electron moves itself, e.g. one our helper 0.3.36-0.3.42 made), is left alone.
        for account in target.accounts {
            var probe = query(target, account: account)
            probe[kSecReturnAttributes as String] = true
            var found: CFTypeRef?
            guard SecItemCopyMatching(probe as CFDictionary, &found) == errSecItemNotFound else { return 1 }
        }

        // The app that must read the new item without a question: found from where THIS helper really lives
        // (…/Autark.app/Contents/Resources/app.asar.unpacked/resources/computer/darwin/autark-mac-helper), never from an argument.
        guard let appBinary = installedAppBinary() else { return 1 }
        var trustedApp: SecTrustedApplication?
        var trustedSelf: SecTrustedApplication?
        guard SecTrustedApplicationCreateFromPath(appBinary, &trustedApp) == errSecSuccess, let trustedApp,
              SecTrustedApplicationCreateFromPath(nil, &trustedSelf) == errSecSuccess, let trustedSelf else { return 1 }
        var access: SecAccess?
        guard SecAccessCreate(target.service as CFString, [trustedApp, trustedSelf] as CFArray, &access) == errSecSuccess,
              let access else { return 1 }

        // The original item as Electron wrote it: newest account first, then the one from before Electron 22.
        var password: Data?
        for account in source.accounts {
            var original = query(source, account: account)
            original[kSecMatchLimit as String] = kSecMatchLimitOne
            original[kSecReturnData as String] = true
            original[kSecReturnAttributes as String] = true
            var record: CFTypeRef?
            let status = SecItemCopyMatching(original as CFDictionary, &record)
            if status == errSecItemNotFound { continue }
            if denied(status) { return 2 }
            guard status == errSecSuccess, let item = record as? [String: Any],
                  let data = item[kSecValueData as String] as? Data, !data.isEmpty else { return 1 }
            password = data
            break
        }
        guard let password else { return 1 }

        var addition = query(target, account: target.account)
        addition[kSecAttrLabel as String] = target.service
        addition[kSecAttrAccess as String] = access
        addition[kSecValueData as String] = password
        let added = SecItemAdd(addition as CFDictionary, nil) // create only; a competing add fails cleanly
        return added == errSecSuccess ? 0 : denied(added) ? 2 : 1
    }

    /// The real path (no symlink) of Contents/MacOS/Autark of the app this helper sits in, or nil when the layout is not the packaged one.
    private static func installedAppBinary() -> String? {
        var size: UInt32 = 0
        _NSGetExecutablePath(nil, &size)
        var buffer = [CChar](repeating: 0, count: Int(size))
        guard _NSGetExecutablePath(&buffer, &size) == 0, let me = realpath(buffer, nil) else { return nil }
        defer { free(me) }
        var contents = URL(fileURLWithPath: String(cString: me))
        for _ in 0..<6 { contents.deleteLastPathComponent() }
        guard contents.lastPathComponent == "Contents",
              let binary = realpath(contents.appendingPathComponent("MacOS/Autark").path, nil) else { return nil }
        defer { free(binary) }
        return String(cString: binary)
    }

    private static func denied(_ status: OSStatus) -> Bool {
        status == errSecUserCanceled || status == errSecAuthFailed || status == errSecInteractionNotAllowed
    }
}
