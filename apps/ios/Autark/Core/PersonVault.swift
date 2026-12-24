// The place for the private half of this phone's person key (My ID), as the core sees it. The app gives the keychain
// (Platform/PersonPlace.swift), a test its own. It is another place than the one for the companies' secrets (StringStore), because it
// has to say one thing more: whether a key is not there, or whether nobody can tell right now. Whoever takes the second for the first
// makes a new key, and then all other devices of this person list a phone that is no longer there.
// Owns: that question and its three answers. Never: a value in a log, the key of a company.
import Foundation

public enum PersonVaultLook: Equatable {
    case here(String)
    /// Said only when the place was open and has no such value.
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
