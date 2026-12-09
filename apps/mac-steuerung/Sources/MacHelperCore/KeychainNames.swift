// How Electron's safeStorage names its macOS Keychain item – the one place that spells it (no second copy of these strings).
// Source: Electron v45.4.1 (apps/desktop/package.json)
//   shell/browser/electron_browser_main_parts.cc:  KeychainPassword::GetServiceName() = app_name + " Safe Storage";
//                                                  KeychainPassword::GetAccountName() = app_name;
//   patches/chromium/feat_ensure_mas_builds_of_the_same_application_can_use_safestorage.patch (since Electron 22, 2022):
//     components/os_crypt/common/keychain_password_mac.mm looks up account GetAccountName() + " Key"; only when that is
//     missing it falls back to the older account GetAccountName() (no suffix), copies it to "<app> Key" and deletes the old one.
// So a current item is service "<app> Safe Storage" + account "<app> Key"; an older one has the account "<app>" alone.
// The names are fixed here, in the signed helper, and not passed as --from/--to: a helper that copies Keychain secrets must not
// take which item to copy from its command line.
// Owns: these names. Never: touch the Keychain.

import Foundation

public struct KeychainNames: Equatable {
    /// The product name of the old install whose data folder carries the keyring-name marker (OLD_FOLDER in old-profile.ts).
    public static let legacyApp = "Proactive Agent Workforce"
    public static let currentApp = "Autark"

    public let service: String
    /// What Electron reads and writes today.
    public let account: String
    /// What an Electron before 22 wrote; Electron moves such an item to `account` itself.
    public let olderAccount: String

    public init(app: String) {
        service = app + " Safe Storage"
        account = app + " Key"
        olderAccount = app
    }

    /// Newest first: the order Electron looks them up in.
    public var accounts: [String] { [account, olderAccount] }
}
