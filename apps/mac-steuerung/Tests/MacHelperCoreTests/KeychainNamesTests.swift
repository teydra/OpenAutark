// The Keychain item names the migration helper looks up and writes (KeychainNames.swift). They must be Electron's own:
// service "<app> Safe Storage", account "<app> Key"; the account "<app>" alone is only the older fallback.
import XCTest
@testable import MacHelperCore

final class KeychainNamesTests: XCTestCase {
    func testOldInstallIsFoundByElectronsRealNames() {
        let old = KeychainNames(app: KeychainNames.legacyApp)
        XCTAssertEqual(old.service, "Proactive Agent Workforce Safe Storage")
        XCTAssertEqual(old.account, "Proactive Agent Workforce Key")
        XCTAssertEqual(old.accounts, ["Proactive Agent Workforce Key", "Proactive Agent Workforce"])
    }

    func testTargetIsWhatElectronReadsForAutark() {
        let own = KeychainNames(app: KeychainNames.currentApp)
        XCTAssertEqual(own.service, "Autark Safe Storage")
        XCTAssertEqual(own.account, "Autark Key") // written here; "Autark" alone is only probed
        XCTAssertEqual(own.olderAccount, "Autark")
    }
}
