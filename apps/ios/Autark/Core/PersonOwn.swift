// This phone's own person key while the app runs (My ID): made here, kept in the vault, opened again. A new key counts only once the vault
// gave it back whole, so a phone whose keychain does not work gets no key instead of one that is gone tomorrow. Each key has its own name in
// the vault, its public half: a new one never overwrites the one the list knows. Why a key could not be opened stays unsaid.
// Owns: making, opening and using a private half, and clearing out those that no record names. Never: hands one out, writes one into a file.
import Foundation

struct PersonOwn {
    let key: PersonKey
    private let seed: Bytes

    private init(key: PersonKey, seed: Bytes) { self.key = key; self.seed = seed }

    private init(seed: Bytes) throws {
        guard let key = PersonKey(Crypto.b64url(Crypto.ed25519Public(seed: seed))) else { throw PersonOwn.none }
        self.init(key: key, seed: seed)
    }

    private static let none = AutarkError("This phone cannot keep a key safely right now. Try again.")

    /// A key that is kept nowhere: R, which signs the first device and is gone after that.
    static func passing() throws -> PersonOwn { try PersonOwn(seed: Crypto.newSeed()) }

    /// A new key that this phone can open again.
    static func made(in vault: PersonVault) throws -> PersonOwn {
        let own = try passing()
        guard vault.keep(own.key.text, Crypto.b64url(own.seed)), case .own(let again) = opened(own.key, in: vault), again.seed == own.seed else { throw none }
        return own
    }

    enum Opened {
        case own(PersonOwn)
        /// It does not open right now: the same key is tried again later, and none is made in its place.
        case sealed
        /// The vault was open and this key is not in it, as when the files came here from another phone.
        case copied
    }

    static func opened(_ key: PersonKey, in vault: PersonVault) -> Opened {
        switch vault.read(key.text) {
        case .shut: return .sealed
        case .none: return .copied
        case .here(let value):
            guard let seed = PersonText.bytes(value, count: 32), let own = try? PersonOwn(seed: seed), own.key == key else { return .copied }
            return .own(own)
        }
    }

    /// Drops every key that is none of `named`: one that was replaced, one of a start that was cut off, one from before the app was deleted.
    static func clear(_ vault: PersonVault, but named: [PersonKey]) {
        let stay = Set(named.map(\.text))
        for name in vault.names() ?? [] where !stay.contains(name) { vault.drop(name) }
    }

    func sign(_ bytes: Bytes) -> String { Crypto.b64url(Crypto.sign(seed: seed, message: bytes)) }

    func signed(_ text: String) throws -> PersonSignature {
        guard let signature = PersonSignature(sign(Crypto.utf8(text))) else { throw AutarkError("This phone cannot sign right now. Try again.") }
        return signature
    }
}
