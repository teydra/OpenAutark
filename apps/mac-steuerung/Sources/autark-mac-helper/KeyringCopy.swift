import Foundation
import Security

// Neither the original item nor an existing Autark item is modified. No secret leaves this process.
enum KeyringCopy {
    static func run() -> Int32 {
        // Keep until we stop supporting profiles with the original storage marker.
        let source = "Proactive Agent Workforce"
        func query(_ name: String) -> [String: Any] {
            [kSecClass as String: kSecClassGenericPassword,
             kSecAttrAccount as String: name, kSecAttrService as String: name + " Safe Storage"]
        }
        let target = query("Autark")
        var probe = target
        probe[kSecReturnAttributes as String] = true
        var record: CFTypeRef?
        // The destination may protect a different profile. Do not fetch its actual key.
        guard SecItemCopyMatching(probe as CFDictionary, &record) == errSecItemNotFound else { return 1 }

        // Derive the app path from the packaged layout, never from an argument.
        var contents = URL(fileURLWithPath: CommandLine.arguments[0]).resolvingSymlinksInPath()
        for _ in 0..<6 { contents.deleteLastPathComponent() }
        var trusted: SecTrustedApplication?
        guard SecTrustedApplicationCreateFromPath(contents.appendingPathComponent("MacOS/Autark").path, &trusted) == errSecSuccess,
              let trusted else { return 1 }
        var access: SecAccess?
        guard SecAccessCreate("Autark Safe Storage" as CFString, [trusted] as CFArray, &access) == errSecSuccess,
              let access else { return 1 }

        var original = query(source)
        original[kSecMatchLimit as String] = kSecMatchLimitOne
        original[kSecReturnData as String] = true
        original[kSecReturnAttributes as String] = true
        record = nil
        let status = SecItemCopyMatching(original as CFDictionary, &record)
        if denied(status) { return 2 }
        guard status == errSecSuccess, let item = record as? [String: Any],
              let password = item[kSecValueData as String] as? Data, !password.isEmpty else { return 1 }

        var addition = target
        addition[kSecAttrLabel as String] = "Autark Safe Storage"
        addition[kSecAttrAccess as String] = access
        addition[kSecValueData as String] = password
        let added = SecItemAdd(addition as CFDictionary, nil) // create only; a competing add fails cleanly
        return added == errSecSuccess ? 0 : denied(added) ? 2 : 1
    }

    private static func denied(_ status: OSStatus) -> Bool {
        status == errSecUserCanceled || status == errSecAuthFailed || status == errSecInteractionNotAllowed
    }
}
