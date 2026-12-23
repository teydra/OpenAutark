// Throwaway (never merged): takes one check at a time out of the Swift proof and runs ProofVectorTests: each has to go red.
// node break-swift.mjs <worktree/apps/ios> <new dir>   - a small package of the five files, so that a case builds in seconds.
// The vectors would notice almost any change, so they are left out, unless a case says 'vectors'.
import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';

const [, , from, copy] = process.argv;
const src = path.join(copy, 'Sources/AutarkCore'), tests = path.join(copy, 'Tests/CoreTests');
mkdirSync(src, { recursive: true });
mkdirSync(tests, { recursive: true });
for (const n of ['Crypto', 'Json', 'Elligator', 'Cpace', 'DigitProof']) cpSync(path.join(from, 'Autark/Core', `${n}.swift`), path.join(src, `${n}.swift`));
for (const n of ['ProofVectorTests', 'ProofVectors']) cpSync(path.join(from, 'Tests/CoreTests', `${n}.swift`), path.join(tests, `${n}.swift`));
writeFileSync(path.join(tests, 'Support.swift'), '@testable import AutarkCore\nfunc hexBytes(_ text: String) -> Bytes { Crypto.fromHex(text) }\n');
writeFileSync(path.join(copy, 'Package.swift'), `// swift-tools-version:5.9
import PackageDescription
let package = Package(name: "Proof", dependencies: [.package(url: "https://github.com/apple/swift-crypto.git", from: "3.0.0")], targets: [
  .target(name: "AutarkCore", dependencies: [.product(name: "Crypto", package: "swift-crypto")]),
  .testTarget(name: "CoreTests", dependencies: ["AutarkCore"]),
])
`);
const read = (f) => readFileSync(path.join(src, `${f}.swift`), 'utf8');
const write = (f, t) => writeFileSync(path.join(src, `${f}.swift`), t);

const proof = 'DigitProof', cpace = 'Cpace', crypto = 'Crypto';
const ownZero = [crypto, '        if out.allSatisfy({ $0 == 0 }) { throw AutarkError("weak key") }\n', ''];
const cases = [
  ['nothing (has to stay green)', proof, 'public enum DigitProof {', 'public enum DigitProof { '],
  ['new device does not compare the proof', proof, 'guard Crypto.constantEquals(done.oldProof, proof) else { throw NoMatch() }', '_ = proof'],
  ['old device does not compare the proof', proof, 'guard try Crypto.constantEquals(own.newProof, field(end, "proof", 32)) else { throw NoMatch() }', '_ = try field(end, "proof", 32)'],
  ['a wrong proof does not close the request', proof, '                over = true\n                throw NoMatch()', '                throw NoMatch()'],
  ['answers are not looked at one after another', proof, 'throws -> Checked {\n            lock.lock()\n            defer { lock.unlock() }\n', 'throws -> Checked {\n'],
  ['an answer can be checked twice', proof, '            asked.scalar = nil\n', ''],
  ['a closed request still checks', proof, 'guard let scalar = own, !over else', 'guard let scalar = own else'],
  ['a closed request still asks', proof, '            if over { throw AutarkError("this request is over") }\n', ''],
  ['digits can be typed twice for one ask', proof, 'if typed || closed {', 'if closed {'],
  ['a closed ask still takes digits', proof, 'if typed || closed {', 'if typed {'],
  ['an end can be sent twice', proof, '            done = nil\n', ''],
  ['closing does not stop the end', proof, 'guard let own = last, !closed else', 'guard let own = last else'],
  ['a wrong mark is let through', proof, 'let proof = read(said, 32), Crypto.constantEquals(mark(value, pair, request, y), proof) else', 'read(said, 32) != nil else'],
  ['a mark on a device without a code is let through as typed', proof, 'guard let said = ask["mark"] else', 'guard scanned != nil, let said = ask["mark"] else'],
  ['the mark does not bind the point', proof, 'pair.names, request, y))', 'pair.names, request))'],
  ['the mark does not bind the request', proof, 'pair.names, request, y))', 'pair.names, y))'],
  ['the mark does not bind the devices', proof, 'Crypto.utf8("wf-person-scan-v1"), pair.names, request', 'Crypto.utf8("wf-person-scan-v1"), request'],
  ['the root key is not bound in', proof, 'Crypto.utf8(root), Crypto.utf8(newKey)', 'Crypto.utf8(newKey)'],
  ["the new device's key is not bound in", proof, 'Crypto.utf8(root), Crypto.utf8(newKey), ', 'Crypto.utf8(root), '],
  ["the old device's key is not bound in", proof, 'Crypto.utf8(newKey), Crypto.utf8(oldKey)', 'Crypto.utf8(newKey)'],
  ['the scanned value is not bound in', proof, 'scanned ?? [])', '[])'],
  ['the digits are not bound in', proof, 'Cpace.lvCat(Crypto.utf8(digits), scanned', 'Cpace.lvCat([], scanned'],
  ['the request is not bound in', [[cpace, 'count: pad), ci, sid)', 'count: pad), ci)'], [cpace, 'lvCat(dsiIsk, sid, k)', 'lvCat(dsiIsk, k)'], [cpace, 'Crypto.utf8("CPaceMac") + sid + isk', 'Crypto.utf8("CPaceMac") + isk']]],
  ['the points are not bound in', cpace, 'var text: Bytes { lvCat(y, ad) }', 'var text: Bytes { lvCat(ad) }'],
  ['both sides carry the same label', proof, 'Crypto.utf8("old")', 'Crypto.utf8("new")'],
  ['only our own all-zero check is out', [ownZero]],
  ["the system's all-zero check and ours are out", [ownZero, [crypto, 'let shared = try? priv.sharedSecretFromKeyAgreement(with: pub) else { throw AutarkError("weak key") }', 'let shared = try? priv.sharedSecretFromKeyAgreement(with: pub) else { return Bytes(repeating: 0, count: 32) }']]],
  ['two bytes of anything count as digits', proof, 'guard digits.utf8.count == 2, digits.utf8.allSatisfy({ $0 >= 48 && $0 <= 57 }) else', 'guard digits.utf8.count == 2 else'],
  ['every digit of the world counts', proof, 'guard digits.utf8.count == 2, digits.utf8.allSatisfy({ $0 >= 48 && $0 <= 57 }) else', 'guard digits.count == 2, digits.allSatisfy({ $0.isNumber }) else'],
  ['another spelling of a value is taken', proof, 'let out = Crypto.fromB64url(text),\n              Crypto.utf8(Crypto.b64url(out)) == Crypto.utf8(text) else', 'let out = Crypto.fromB64url(text) else'],
  ['newDigits takes every byte', proof, 'if value < 200 { return', 'if value < 255 { return'],
  ['a hash is used as the point', cpace, 'try Elligator.map(Bytes(Crypto.sha512(generatorString(prs: prs, ci: ci, sid: sid)).prefix(32)))', 'Bytes(Crypto.sha512(generatorString(prs: prs, ci: ci, sid: sid)).prefix(32))', 'vectors'],
];
const skip = ['testTheDraftsOwnValues', 'testTheMapIsTheDesktops', 'testOurExchangesAreTheDesktops', 'testAll100PairsAreTheDesktops'].flatMap((t) => ['--skip', t]);
let odd = 0;
for (const [name, ...rest] of cases) {
  const edits = Array.isArray(rest[0]) ? rest[0] : [rest.slice(0, 3)];
  const before = new Map();
  for (const [file, a, b] of edits) {
    const text = read(file);
    if (!before.has(file)) before.set(file, text);
    if (text.split(a).length !== 2) throw new Error(`${name}: not once: ${a}`);
    write(file, text.replace(a, () => b));
  }
  const run = spawnSync('swift', ['test', '--package-path', copy, ...(rest.at(-1) === 'vectors' ? [] : skip)], { encoding: 'utf8', maxBuffer: 1 << 28 });
  for (const [file, text] of before) write(file, text);
  const text = run.stdout + run.stderr;
  const ran = /Executed (\d+) tests?, with/.exec(text);
  if (!ran && !/: error: -?\[?CoreTests/.test(text) && !/Test Case/.test(text)) { console.log(`NOT RUN ${name}\n${text.split('\n').filter((l) => l.includes('error')).slice(0, 5).join('\n')}`); odd++; continue; }
  const red = run.status !== 0;
  if (red !== !name.startsWith('nothing')) odd++;
  const why = /error: (?:-\[)?(?:CoreTests\.)?ProofVectorTests[. ](\w+)\]? : (.*)/.exec(text);
  console.log(`${red ? 'RED  ' : 'GREEN'} ${name}${red ? ` <- ${why ? `${why[1]}: ${why[2].slice(0, 120)}` : text.slice(-200)}` : ` (${ran?.[1]} tests)`}`);
}
console.log(odd ? `${odd} not as wanted` : 'every one as wanted');
