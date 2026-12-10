import Foundation
import MacHelperCore
import Security
import Darwin

// Neither the original item nor an existing Autark item is modified. No secret leaves this process.
// Names: MacHelperCore/KeychainNames.swift (Electron's own naming; the old install is "<old name> Safe Storage" + "<old name> Key").
enum KeyringCopy {
    static func run() -> Int32 {
        // Keep the inode for all future invocations. Closing the descriptor releases the lock on exit.
        let lock = migrationLock()
        guard lock >= 0 else { return lock == -2 ? 3 : 1 }
        defer { close(lock) }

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
            // The probe must never ask for access to an existing item's secret.
            probe[kSecUseAuthenticationUI as String] = kSecUseAuthenticationUIFail
            var found: CFTypeRef?
            let status = SecItemCopyMatching(probe as CFDictionary, &found)
            if status == errSecSuccess { return 4 }
            if denied(status) { return 2 }
            guard status == errSecItemNotFound else { return 1 }
        }

        // Derive the app path from the packaged layout, never from an argument.
        var contents = URL(fileURLWithPath: CommandLine.arguments[0]).resolvingSymlinksInPath()
        for _ in 0..<6 { contents.deleteLastPathComponent() }
        var trusted: SecTrustedApplication?
        guard SecTrustedApplicationCreateFromPath(contents.appendingPathComponent("MacOS/Autark").path, &trusted) == errSecSuccess,
              let trusted else { return 1 }
        var access: SecAccess?
        guard SecAccessCreate(target.service as CFString, [trusted] as CFArray, &access) == errSecSuccess,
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

    // A user-scoped macOS temp directory is shared by all of the user's companies.
    // Fail closed on unsafe paths, files, or unexpected locking errors.
    private static func migrationLock() -> Int32 {
        let length = confstr(_CS_DARWIN_USER_TEMP_DIR, nil, 0)
        guard length > 1 else { return -1 }
        var buffer = [CChar](repeating: 0, count: length)
        guard confstr(_CS_DARWIN_USER_TEMP_DIR, &buffer, length) == length else { return -1 }
        let path = (String(cString: buffer) as NSString).standardizingPath
        let dir = open(path, O_RDONLY | O_DIRECTORY | O_NOFOLLOW)
        guard dir >= 0 else { return -1 }
        defer { close(dir) }
        var directory = stat()
        guard fstat(dir, &directory) == 0, directory.st_uid == getuid(),
              (directory.st_mode & S_IFMT) == S_IFDIR,
              (directory.st_mode & 0o022) == 0 else { return -1 }
        let fd = openat(dir, "autark-keyring-migration.lock", O_RDWR | O_CREAT | O_NOFOLLOW, 0o600)
        guard fd >= 0 else { return -1 }
        var file = stat()
        guard fstat(fd, &file) == 0, file.st_uid == getuid(),
              (file.st_mode & S_IFMT) == S_IFREG, file.st_nlink == 1,
              (file.st_mode & 0o077) == 0 else { close(fd); return -1 }
        guard flock(fd, LOCK_EX | LOCK_NB) == 0 else {
            let busy = errno == EWOULDBLOCK || errno == EAGAIN
            close(fd)
            return busy ? -2 : -1
        }
        return fd
    }

    private static func denied(_ status: OSStatus) -> Bool {
        status == errSecUserCanceled || status == errSecAuthFailed || status == errSecInteractionNotAllowed
    }
}
