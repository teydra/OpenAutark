// The place for the private half of this phone's person key (My ID), as the core sees it. The app gives the keychain
// (Platform/PersonPlace.swift), a test its own. It is another place than the one for the companies' secrets (StringStore), because it
// has to say one thing more: whether a key is not there, or whether nobody can tell right now. Whoever takes the second for the first
// makes a new key, and then all other devices of this person list a phone that is no longer there.
// Owns: that question and its three answers. Never: a value in a log, the key of a company.
import Foundation

public enum PersonVaultLook: Equatable {
    case here(String)
    /// The place says that it has no such value. It counts at the second look (PersonService).
    case none
    /// It cannot be opened right now, for whatever reason. It says nothing about the value.
    case shut
}

public protocol PersonVault: AnyObject {
    func read(_ name: String) -> PersonVaultLook
    /// True only when the value is held for good, on this device alone and in no backup.
    func keep(_ name: String, _ value: String) -> Bool
    func drop(_ name: String)
    /// The names of all values; nil: it cannot say right now.
    func names() -> [String]?
}

/// What counts after the keychain said something. Here and not beside the keychain, so that it is tested where there is none.
public enum PersonVaultAnswer: Equatable {
    /// The keychain did it, and what it gave counts.
    case done
    /// It was open and has no such value.
    case notThere
    /// A file stands in for it: in the simulator only, where a build that is not signed has no keychain.
    case standIn
    /// Nobody can tell right now. Nothing is kept, dropped or taken for lost.
    case shut

    /// The keychain's word. `noEntitlement`: this build may not use it.
    public enum Said: CaseIterable { case done, notThere, noEntitlement, failed }

    public init(_ said: Said, simulator: Bool) {
        switch said {
        case .done: self = .done
        case .notThere: self = .notThere
        case .noEntitlement: self = simulator ? .standIn : .shut
        case .failed: self = .shut
        }
    }
}
