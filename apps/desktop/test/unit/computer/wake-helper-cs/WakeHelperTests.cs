// Unit tests for the pure parts of resources/broker/WakeHelper.cs (the slim wake helper): JSON, Ed25519/X25519/HKDF/AES-GCM against
// the RFC and NIST vectors, the wake file, the wake check (signature, freshness, replay, wrong session), the throttle, the helper's
// decision for every frame it can get (a real wake is taken and answered, everything else is dropped WITHOUT an answer), and the
// small life rules, among them when a closed company is needed, and the meeting server's last address. Compiled in memory by
// test/unit/computer/wake-helper.test.ts through run.ps1. Prints "PASS <name>" or "FAIL <name>: <why>" per case and exits 1 on any
// failure. Never opens a socket (two name lookups are the only thing asked of the network), starts a process or touches a file.

using System;
using System.Collections.Generic;
using System.Globalization;
using System.Text;
using AutarkWake;

namespace AutarkWakeTests
{
    public static class WakeHelperTests
    {
        static int failed;
        const long Now = 1800000000000L;

        static void Case(string name, Func<string> body)
        {
            string why;
            try { why = body(); } catch (Exception e) { why = e.GetType().Name + ": " + e.Message; }
            if (why == null) Console.WriteLine("PASS " + name);
            else { failed++; Console.WriteLine("FAIL " + name + ": " + why); }
        }

        static string Expect(object actual, object expected, string what)
        {
            return Equals(actual, expected) ? null : what + ": expected " + (expected ?? "null") + ", got " + (actual ?? "null");
        }

        static string Ok(bool condition, string what) { return condition ? null : what; }

        static byte[] H(string hex)
        {
            byte[] data = new byte[hex.Length / 2];
            for (int i = 0; i < data.Length; i++) data[i] = byte.Parse(hex.Substring(i * 2, 2), NumberStyles.HexNumber, CultureInfo.InvariantCulture);
            return data;
        }

        static string X(byte[] data) { return B64.Hex(data); }
        static byte[] Utf8(string s) { return Encoding.UTF8.GetBytes(s); }

        static byte[] Random32()
        {
            byte[] data = new byte[32];
            using (System.Security.Cryptography.RandomNumberGenerator rng = System.Security.Cryptography.RandomNumberGenerator.Create()) rng.GetBytes(data);
            return data;
        }

        // ---- when the company is needed ------------------------------------------------------------------------------------------
        static string Work(string open, long? next = null, long at = Now - 62 * 60000) { return "{\"v\":1,\"at\":" + at + ",\"open\":" + open + ",\"next\":" + (next == null ? "null" : next.ToString()) + "}"; }
        static string Run(string state, string by, long at, string more = "") { return "{\"state\":\"" + state + "\",\"at\":" + at + (by == null ? ",\"pid\":7" : ",\"by\":\"" + by + "\"") + more + "}"; }

        static Need NeedOf(string work, double? nextDue, string run, long now, long since)
        {
            return Life.NeedOf(work == null ? null : MiniJson.Parse(work) as Dictionary<string, object>, nextDue, RunStateFile.Parse(run), now, since);
        }

        static string Shown(Need need) { return need == null ? "closed" : need.Why + " " + need.At.ToString("R", CultureInfo.InvariantCulture); }

        static string Needs(string work, long? nextDue, string run, string why, long at, string what)
        {
            return Expect(Shown(NeedOf(work, nextDue, run, Now, Now - 2 * 60000)), why == null ? "closed" : why + " " + at, what);
        }

        // ---- the meeting server's last address -----------------------------------------------------------------------------------
        static Dictionary<string, object> FileOf(string text) { try { return MiniJson.Parse(text) as Dictionary<string, object>; } catch (Exception) { return null; } }
        static string KeptOf(string file) { return string.Join(" ", RelayAddress.Kept(FileOf(file), "a.example").ToArray()); }

        static string Updated(string file, string remote, string found)
        {
            List<string> list = RelayAddress.Update(FileOf(file), "a.example", remote, new List<string>(found.Split(new[] { ' ' }, StringSplitOptions.RemoveEmptyEntries)), Now);
            return list == null ? null : string.Join(" ", list.ToArray());
        }

        static string Chosen(List<string> kept, int waitMs, System.Threading.WaitHandle stop, Func<string, List<string>> lookup)
        {
            List<string> found;
            bool cut;
            List<string> ways = RelayAddress.Choose("a.example", kept, waitMs, stop, lookup, out found, out cut);
            return string.Join(" ", ways.ToArray()) + " | " + string.Join(" ", found.ToArray()) + (cut ? " cut" : "");
        }

        /// The same inputs against both twins: each line is [work-state.json, next-due.json's at, run-state.json, now, since, what needOf in
        /// shared/model/company-need.ts answered]; wake-helper.test.ts writes them and run.ps1 hands them in.
        public static int Twins(string[] lines)
        {
            int differ = 0;
            foreach (string line in lines)
            {
                List<object> row = (List<object>)MiniJson.Parse(line);
                string got = Shown(NeedOf((string)row[0], (double?)row[1], (string)row[2], (long)(double)row[3], (long)(double)row[4]));
                if (got != (string)row[5] && ++differ <= 5) Console.WriteLine("FAIL twins: " + line + " but C# says " + got);
            }
            Console.WriteLine("TWINS " + lines.Length + " cases, " + differ + " differ");
            return differ == 0 ? 0 : 1;
        }

        static readonly byte[] Pkcs8Prefix = H("302e020100300506032b657004220420");

        // ---- a helper file and a waking PC -----------------------------------------------------------------------------------
        sealed class Waker { public byte[] Seed = Random32(); public byte[] Pub; public string Fp; public Waker() { Pub = Ed25519.PublicKey(Seed); Fp = WakeRules.FingerprintOf(Pub); } }

        static string FileText(byte[] helperSeed, params Waker[] pins)
        {
            byte[] der = new byte[48];
            Buffer.BlockCopy(Pkcs8Prefix, 0, der, 0, 16);
            Buffer.BlockCopy(helperSeed, 0, der, 16, 32);
            StringBuilder list = new StringBuilder();
            foreach (Waker pin in pins) list.Append(list.Length > 0 ? "," : "").Append("{\"fp\":\"" + pin.Fp + "\",\"pub\":\"" + B64.Enc(pin.Pub) + "\"}");
            return "{\"v\":1,\"relay\":\"wss://meeting.example/autark\",\"key\":{\"pub\":\"" + B64.Enc(Ed25519.PublicKey(helperSeed)) + "\",\"pkcs8\":\"" + Convert.ToBase64String(der) + "\"},\"pins\":[" + list + "]}";
        }

        /// The sending side of seal.ts toBox: a fresh ephemeral key and the cipher towards the helper's box.
        static string ToBox(string box, out PairCipher cipher)
        {
            byte[] boxRaw = B64.Dec(box);
            byte[] priv = Random32();
            byte[] e = X25519.Public(priv);
            byte[] salt = new byte[64];
            Buffer.BlockCopy(e, 0, salt, 0, 32);
            Buffer.BlockCopy(boxRaw, 0, salt, 32, 32);
            byte[] okm = Kdf.Hkdf(X25519.Scalar(priv, boxRaw), salt, Utf8(PairBox.PairInfo), 64);
            byte[] toOwner = new byte[32], toOpener = new byte[32];
            Buffer.BlockCopy(okm, 0, toOwner, 0, 32);
            Buffer.BlockCopy(okm, 32, toOpener, 0, 32);
            cipher = new PairCipher(toOwner, toOpener);
            return B64.Enc(e);
        }

        static string WakeBody(Waker from, string helperFp, string box, long at, string nonce, string extra = "", bool auto = false)
        {
            string sig = B64.Enc(Ed25519.Sign(from.Seed, Utf8(WakeRules.WakeText(helperFp, box, at.ToString(CultureInfo.InvariantCulture), nonce, auto))));
            return "{\"op\":\"wake\",\"at\":" + at + ",\"nonce\":\"" + nonce + "\",\"sig\":\"" + sig + "\"" + extra + "}";
        }

        static int nonceCounter;
        static string NewNonce() { return "nonce-" + (++nonceCounter).ToString("D12", CultureInfo.InvariantCulture); }

        sealed class World
        {
            public byte[] HelperSeed = Random32();
            public Waker Phone = new Waker();
            public Waker Stranger = new Waker();
            public long Clock = Now;
            public WakeFile File;
            public WakeCore Core;
            public string HelperFp;
            /// What run-state.json says at that moment: whether the company rests.
            public bool Rests;
            public World()
            {
                File = WakeRules.Parse(FileText(HelperSeed, Phone));
                Core = new WakeCore(File, () => Clock, s => { }, () => Rests);
                HelperFp = File.Fp;
                Core.NewSession();
            }

            /// A pair frame as the meeting server forwards it; `cipher` opens the answer.
            public string Pair(string from, string body, out PairCipher cipher, int @ref = 7)
            {
                string e = ToBox(Core.BoxText, out cipher);
                return "{\"t\":\"pair\",\"ref\":" + @ref + ",\"from\":\"" + from + "\",\"e\":\"" + e + "\",\"c\":\"" + cipher.SealText(body) + "\"}";
            }

            public string Valid(out PairCipher cipher, string extra = "") { return Pair(Phone.Fp, WakeBody(Phone, HelperFp, Core.BoxText, Clock, NewNonce(), extra), out cipher); }

            /// A wake that a PC sends by itself: the mark in the body and in the signed text.
            public string ByItself(out PairCipher cipher) { return Pair(Phone.Fp, WakeBody(Phone, HelperFp, Core.BoxText, Clock, NewNonce(), ",\"auto\":true", true), out cipher); }
        }

        /// The answer to a frame, opened – "ok", or the code of its refusal ("none" without an answer) –, and whether it starts the app.
        static string Answer(World w, string frame, PairCipher cipher, out bool woke, out bool restOnly)
        {
            string reply = w.Core.OnFrame(frame, out woke, out restOnly);
            if (reply == null) return "none";
            Dictionary<string, object> said = (Dictionary<string, object>)cipher.OpenJson((string)((Dictionary<string, object>)MiniJson.Parse(reply))["c"]);
            return true.Equals(said["ok"]) ? "ok" : MiniJson.Str((Dictionary<string, object>)said["error"], "code");
        }

        static string Drop(World w, string frame)
        {
            bool woke, restOnly;
            string reply = w.Core.OnFrame(frame, out woke, out restOnly);
            return reply == null && !woke ? null : "expected a silent drop, got " + (woke ? "a wake" : "") + (reply ?? "");
        }

        public static int Main()
        {
            // ---- JSON ------------------------------------------------------------------------------------------------------------
            Case("json: objects, arrays, numbers, escapes and unicode", () =>
            {
                Dictionary<string, object> map = MiniJson.Parse("{\"a\":[1,2.5,-3e2,true,false,null],\"s\":\"x\\n\\u00e4\\\"\\\\\",\"o\":{}}") as Dictionary<string, object>;
                List<object> list = (List<object>)map["a"];
                return Expect(list.Count, 6, "count") ?? Expect(list[2], -300.0, "exp") ?? Expect(map["s"], "x\n\u00e4\"\\", "string") ?? Expect(list[5], null, "null");
            });
            Case("json: broken text is refused", () =>
            {
                foreach (string bad in new string[] { "", "{", "{\"a\":}", "[1,]", "{\"a\":1} x", "'a'", "{\"a\":\"\u0001\"}", "nul", "{1:2}" })
                {
                    try { MiniJson.Parse(bad); return "accepted: " + bad; } catch (FormatException) { }
                }
                return null;
            });
            Case("json: nesting is bounded", () =>
            {
                string deep = new string('[', 200) + new string(']', 200);
                try { MiniJson.Parse(deep); return "accepted"; } catch (FormatException) { return null; }
            });
            Case("json: numbers print like JavaScript for integers; strings are quoted", () =>
                Expect(MiniJson.Number(1800000000000.0), "1800000000000", "int") ?? Expect(MiniJson.Number(1.5), "1.5", "fraction") ?? Expect(MiniJson.Quote("a\"b\\c\n"), "\"a\\\"b\\\\c\\u000a\"", "quote"));

            // ---- Ed25519 (RFC 8032) ----------------------------------------------------------------------------------------------
            Case("ed25519: RFC 8032 test 1 (empty message)", () =>
            {
                byte[] seed = H("9d61b19deffd5a60ba844af492ec2cc44449c5697b326919703bac031cae7f60");
                byte[] pub = Ed25519.PublicKey(seed);
                byte[] sig = Ed25519.Sign(seed, new byte[0]);
                return Expect(X(pub), "d75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a", "public key")
                    ?? Expect(X(sig), "e5564300c360ac729086e2cc806e828a84877f1eb8e5d974d873e065224901555fb8821590a33bacc61e39701cf9b46bd25bf5f0595bbe24655141438e7a100b", "signature")
                    ?? Ok(Ed25519.Verify(pub, new byte[0], sig), "verify");
            });
            Case("ed25519: RFC 8032 test 2 (one byte)", () =>
            {
                byte[] seed = H("4ccd089b28ff96da9db6c346ec114e0f5b8a319f35aba624da8cf6ed4fb8a6fb");
                byte[] pub = Ed25519.PublicKey(seed);
                byte[] sig = Ed25519.Sign(seed, H("72"));
                return Expect(X(pub), "3d4017c3e843895a92b70aa74d1b7ebc9c982ccf2ec4968cc0cd55f12af4660c", "public key")
                    ?? Expect(X(sig), "92a009a9f0d4cab8720e820b5f642540a2b27b5416503f8fb3762223ebdb69da085ac1e43e15996e458f3613d0f11d8c387b2eaeb4302aeeb00d291612bb0c00", "signature")
                    ?? Ok(Ed25519.Verify(pub, H("72"), sig), "verify");
            });
            Case("ed25519: a changed message, signature or key does not verify; S >= L and short input are refused", () =>
            {
                byte[] seed = Random32();
                byte[] pub = Ed25519.PublicKey(seed);
                byte[] msg = Utf8("wake me");
                byte[] sig = Ed25519.Sign(seed, msg);
                if (!Ed25519.Verify(pub, msg, sig)) return "own signature";
                if (Ed25519.Verify(pub, Utf8("wake you"), sig)) return "other message";
                byte[] flipped = (byte[])sig.Clone(); flipped[5] ^= 1;
                if (Ed25519.Verify(pub, msg, flipped)) return "flipped R";
                flipped = (byte[])sig.Clone(); flipped[40] ^= 1;
                if (Ed25519.Verify(pub, msg, flipped)) return "flipped S";
                if (Ed25519.Verify(Ed25519.PublicKey(Random32()), msg, sig)) return "other key";
                byte[] big = (byte[])sig.Clone();
                for (int i = 32; i < 64; i++) big[i] = 0xff;
                if (Ed25519.Verify(pub, msg, big)) return "S >= L";
                if (Ed25519.Verify(pub, msg, new byte[63])) return "short";
                if (Ed25519.Verify(new byte[31], msg, sig)) return "short key";
                byte[] notOnCurve = new byte[32];
                notOnCurve[0] = 2; // y = 2 is no point
                if (Ed25519.Verify(notOnCurve, msg, sig)) return "off-curve key";
                return null;
            });

            // ---- X25519 (RFC 7748), HKDF (RFC 5869), AES-256-GCM -----------------------------------------------------------------
            Case("x25519: RFC 7748 vector and Diffie-Hellman", () =>
            {
                byte[] a = X25519.Scalar(H("a546e36bf0527c9d3b16154b82465edd62144c0ac1fc5a18506a2244ba449ac4"), H("e6db6867583030db3594c1a424b15f7c726624ec26b3353b10a903a6d0ab1c4c"));
                byte[] alice = H("77076d0a7318a57d3c16c17251b26645df4c2f87ebc0992ab177fba51db92c2a");
                byte[] bob = H("5dab087e624a8a4b79e17f8b83800ee66f3bb1292618b6fd1c2f8b27ff88e0eb");
                byte[] alicePub = X25519.Public(alice), bobPub = X25519.Public(bob);
                return Expect(X(a), "c3da55379de9c6908e94ea4df28d084f32eccf03491c71f754b4075577a28552", "scalar mult")
                    ?? Expect(X(alicePub), "8520f0098930a754748b7ddcb43ef75a0dbf3a0d26381af4eba4a98eaa9b4e6a", "alice public")
                    ?? Expect(X(bobPub), "de9edb7d7b7dc1b4d35b61c2ece435373f8343c85b78674dadfc7e146f882b4f", "bob public")
                    ?? Expect(X(X25519.Scalar(alice, bobPub)), "4a5d9d5ba4ce2de1728e3bf480350f25e07e21c947d19e3376f09b3c1e161742", "shared (alice)")
                    ?? Expect(X(X25519.Scalar(bob, alicePub)), "4a5d9d5ba4ce2de1728e3bf480350f25e07e21c947d19e3376f09b3c1e161742", "shared (bob)");
            });
            Case("x25519: a low-order point gives an all-zero secret, which the helper refuses", () =>
            {
                byte[] zero = new byte[32];
                return Ok(X25519.AllZero(X25519.Scalar(Random32(), zero)), "zero point");
            });
            Case("hkdf-sha256: RFC 5869 test case 1", () =>
            {
                byte[] ikm = new byte[22];
                for (int i = 0; i < ikm.Length; i++) ikm[i] = 0x0b;
                return Expect(X(Kdf.Hkdf(ikm, H("000102030405060708090a0b0c"), H("f0f1f2f3f4f5f6f7f8f9"), 42)),
                    "3cb25f25faacd57a90434f64d0362f2a2d2d0a90cf1a5a4c5db02d56ecc4c5bf34007208d5b887185865", "okm");
            });
            Case("digests: SHA-1, SHA-256, SHA-512 of \"abc\" and HMAC-SHA256 (RFC 4231 case 2; an empty key is zeros)", () =>
            {
                byte[] abc = Utf8("abc");
                string r = Expect(X(Digest.Sha1(abc)), "a9993e364706816aba3e25717850c26c9cd0d89d", "sha1");
                if (r != null) return r;
                r = Expect(X(Digest.Sha256(abc)), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad", "sha256");
                if (r != null) return r;
                r = Expect(X(Digest.Sha512(abc)), "ddaf35a193617abacc417349ae20413112e6fa4e89a97ea20a9eeee64b55d39a2192992a274fc1a836ba3c23a3feebbd454d4423643ce80e2a9ac94fa54ca49f", "sha512");
                if (r != null) return r;
                r = Expect(X(Digest.HmacSha256(Utf8("Jefe"), Utf8("what do ya want for nothing?"))), "5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843", "hmac");
                if (r != null) return r;
                return Expect(X(Digest.HmacSha256(new byte[0], abc)), X(Digest.HmacSha256(new byte[32], abc)), "empty key");
            });
            Case("aes-256-gcm: NIST test cases 13 and 14, round trip and tamper", () =>
            {
                byte[] key = new byte[32], nonce = new byte[12];
                byte[] empty = Gcm.Seal(key, nonce, new byte[0]);
                byte[] one = Gcm.Seal(key, nonce, new byte[16]);
                string a = Expect(X(empty), "530f8afbc74536b9a963b4f1c4cb738b", "tc13") ?? Expect(X(one), "cea7403d4d606b6e074ec5d3baf39d18" + "d0d1c8a799996bf0265b98b5d48ab919", "tc14");
                if (a != null) return a;
                byte[] sealedText = Gcm.Seal(Random32(), nonce, Utf8("{\"ok\":true}"));
                byte[] k2 = Random32();
                byte[] boxed = Gcm.Seal(k2, nonce, Utf8("hello"));
                if (Encoding.UTF8.GetString(Gcm.Open(k2, nonce, boxed)) != "hello") return "round trip";
                boxed[0] ^= 1;
                if (Gcm.Open(k2, nonce, boxed) != null) return "tampered ciphertext opened";
                boxed[0] ^= 1; boxed[boxed.Length - 1] ^= 1;
                if (Gcm.Open(k2, nonce, boxed) != null) return "tampered tag opened";
                if (Gcm.Open(k2, nonce, new byte[5]) != null) return "short frame opened";
                return sealedText.Length == 11 + 16 ? null : "length";
            });
            Case("pair cipher: one message each way with counters; a replay of the same frame does not open twice", () =>
            {
                PairBox box = new PairBox();
                PairCipher sender;
                string e = ToBox(box.PubText, out sender);
                PairCipher owner = box.FromSender(e, PairBox.PairInfo);
                if (owner == null) return "no cipher";
                string text = sender.SealText("{\"x\":1}");
                if (owner.OpenJson(text) == null) return "first";
                if (owner.OpenJson(text) != null) return "the same frame opened twice (counter)";
                string reply = owner.SealText("{\"ok\":true}");
                return sender.OpenJson(reply) == null ? "reply" : null;
            });
            Case("pair cipher: a malformed ephemeral key gives no cipher", () =>
            {
                PairBox box = new PairBox();
                return Ok(box.FromSender(null, PairBox.PairInfo) == null && box.FromSender("abc", PairBox.PairInfo) == null && box.FromSender(new string('A', 100), PairBox.PairInfo) == null
                    && box.FromSender(B64.Enc(new byte[32]), PairBox.PairInfo) == null, "malformed e");
            });

            // ---- the helper's file ------------------------------------------------------------------------------------------------
            Case("wake file: a valid file parses; the key must match its public half", () =>
            {
                Waker phone = new Waker();
                byte[] seed = Random32();
                WakeFile ok = WakeRules.Parse(FileText(seed, phone));
                if (ok == null) return "valid file refused";
                if (ok.Pins.Count != 1 || ok.Pins[0].Fp != phone.Fp) return "pins";
                if (ok.Fp != WakeRules.FingerprintOf(Ed25519.PublicKey(seed))) return "fingerprint";
                string other = FileText(seed, phone).Replace(B64.Enc(Ed25519.PublicKey(seed)), B64.Enc(Ed25519.PublicKey(Random32())));
                return Ok(WakeRules.Parse(other) == null, "foreign public key accepted");
            });
            Case("wake file: wrong version, address, key, pins and size are refused", () =>
            {
                Waker phone = new Waker();
                string good = FileText(Random32(), phone);
                string[] bad =
                {
                    good.Replace("\"v\":1", "\"v\":2"), good.Replace("wss://meeting.example/autark", "https://meeting.example"), good.Replace("wss://meeting.example/autark", "wss://a b"),
                    good.Replace("wss://meeting.example/autark", "wss://"), good.Replace("\"pkcs8\":\"", "\"pkcs8\":\"AA"), good.Replace("\"wss://meeting.example/autark\"", "null"), "{}", "[]", "nope",
                    good.Replace("\"pins\":[", "\"pins\":{\"x\":["), good + new string(' ', 70000),
                };
                foreach (string text in bad) if (WakeRules.Parse(text) != null) return "accepted: " + text.Substring(0, Math.Min(60, text.Length));
                return null;
            });

            Case("wake file: without a meeting server or without a valid pin it counts, but nobody could wake this PC", () =>
            {
                Waker phone = new Waker();
                string good = FileText(Random32(), phone);
                WakeFile noServer = WakeRules.Parse(good.Replace("\"relay\":\"wss://meeting.example/autark\",", ""));
                WakeFile noPin = WakeRules.Parse(FileText(Random32()));
                WakeFile foreign = WakeRules.Parse(good.Replace(phone.Fp, new string('0', 64)));
                return Ok(WakeRules.Parse(good).Wakeable, "a full file")
                    ?? Ok(noServer != null && noServer.Relay == null && noServer.Pins.Count == 1 && !noServer.Wakeable, "no meeting server")
                    ?? Ok(noPin != null && noPin.Pins.Count == 0 && !noPin.Wakeable, "no pin")
                    ?? Ok(foreign != null && foreign.Pins.Count == 0 && !foreign.Wakeable, "a pin whose fingerprint is another key's");
            });

            // ---- the wake check -------------------------------------------------------------------------------------------------
            Case("wake check: a signed, fresh wake from a pin passes once; its nonce is then used up", () =>
            {
                World w = new World();
                object body = MiniJson.Parse(WakeBody(w.Phone, w.HelperFp, w.Core.BoxText, Now, "abcdefghijklmnop"));
                Dictionary<string, long> seen = new Dictionary<string, long>();
                return Ok(WakeRules.Check(body, w.Phone.Fp, w.File.Pins, w.HelperFp, w.Core.BoxText, Now, seen), "first")
                    ?? Ok(!WakeRules.Check(body, w.Phone.Fp, w.File.Pins, w.HelperFp, w.Core.BoxText, Now, seen), "replay");
            });
            Case("wake check: wrong sender, stale, future, other session, other helper, bad nonce and bad signature are refused", () =>
            {
                World w = new World();
                Dictionary<string, long> seen = new Dictionary<string, long>();
                Func<string, string, long, string, bool> check = (from, body, now, box) => WakeRules.Check(MiniJson.Parse(body), from, w.File.Pins, w.HelperFp, box, now, seen);
                string box0 = w.Core.BoxText;
                if (check(w.Stranger.Fp, WakeBody(w.Stranger, w.HelperFp, box0, Now, "strangerstrangerstranger"), Now, box0)) return "a key that is no pin";
                if (check(w.Phone.Fp, WakeBody(w.Stranger, w.HelperFp, box0, Now, "foreignsigforeignsig1"), Now, box0)) return "a pin's name with another key's signature";
                if (check(w.Phone.Fp, WakeBody(w.Phone, w.HelperFp, box0, Now - 61000, "stalestalestalestale"), Now, box0)) return "61 s old";
                if (check(w.Phone.Fp, WakeBody(w.Phone, w.HelperFp, box0, Now + 61000, "futurefuturefuture12"), Now, box0)) return "61 s in the future";
                if (check(w.Phone.Fp, WakeBody(w.Phone, w.HelperFp, new PairBox().PubText, Now, "otherboxotherbox1234"), Now, box0)) return "another session's box";
                if (check(w.Phone.Fp, WakeBody(w.Phone, WakeRules.FingerprintOf(Random32()), box0, Now, "otherhelperotherhelp"), Now, box0)) return "another helper's key";
                if (check(w.Phone.Fp, WakeBody(w.Phone, w.HelperFp, box0, Now, "short"), Now, box0)) return "a short nonce";
                if (check(w.Phone.Fp, WakeBody(w.Phone, w.HelperFp, box0, Now, "bad nonce with spaces!"), Now, box0)) return "a nonce with other characters";
                string noSig = "{\"op\":\"wake\",\"at\":" + Now + ",\"nonce\":\"nosignaturenosignature\"}";
                if (check(w.Phone.Fp, noSig, Now, box0)) return "unsigned";
                string junkSig = "{\"op\":\"wake\",\"at\":" + Now + ",\"nonce\":\"junksigjunksigjunksig\",\"sig\":\"AAAA\"}";
                if (check(w.Phone.Fp, junkSig, Now, box0)) return "junk signature";
                string noOp = WakeBody(w.Phone, w.HelperFp, box0, Now, "noopnoopnoopnoopnoop").Replace("\"op\":\"wake\"", "\"op\":\"run\"");
                if (check(w.Phone.Fp, noOp, Now, box0)) return "another op";
                if (check(null, WakeBody(w.Phone, w.HelperFp, box0, Now, "nullfromnullfromnull"), Now, box0)) return "no sender";
                if (!check(w.Phone.Fp, WakeBody(w.Phone, w.HelperFp, box0, Now - 59000, "justinsidethewindow1"), Now, box0)) return "59 s old must pass";
                return null;
            });
            Case("wake check: the signed time must be a number that prints the way the sender printed it", () =>
            {
                World w = new World();
                Dictionary<string, long> seen = new Dictionary<string, long>();
                string body = WakeBody(w.Phone, w.HelperFp, w.Core.BoxText, Now, "texttexttexttexttext").Replace("\"at\":" + Now, "\"at\":\"" + Now + "\"");
                return Ok(!WakeRules.Check(MiniJson.Parse(body), w.Phone.Fp, w.File.Pins, w.HelperFp, w.Core.BoxText, Now, seen), "a time as text");
            });
            Case("wake check: the nonce memory is bounded", () =>
            {
                World w = new World();
                Dictionary<string, long> seen = new Dictionary<string, long>();
                for (int i = 0; i < 1000; i++)
                {
                    string nonce = "bounded-" + i.ToString("D10", CultureInfo.InvariantCulture);
                    WakeRules.Check(MiniJson.Parse(WakeBody(w.Phone, w.HelperFp, w.Core.BoxText, Now, nonce)), w.Phone.Fp, w.File.Pins, w.HelperFp, w.Core.BoxText, Now, seen);
                }
                return Ok(seen.Count <= 256, "grew to " + seen.Count);
            });

            // ---- throttle ------------------------------------------------------------------------------------------------------
            Case("throttle: a burst of 6, then one per 5 s", () =>
            {
                Throttle t = new Throttle(6, 5000);
                for (int i = 0; i < 6; i++) if (!t.Take(Now)) return "burst " + i;
                if (t.Take(Now)) return "7th at once";
                if (t.Take(Now + 4000)) return "after 4 s";
                if (!t.Take(Now + 5000)) return "after 5 s";
                if (t.Take(Now + 5001)) return "again at once";
                return t.Take(Now + 60000) ? null : "after a minute";
            });

            // ---- the helper's decision per frame ------------------------------------------------------------------------------------
            Case("core: a challenge is answered with hello – signed with the helper key, findable, no peers, box signed", () =>
            {
                World w = new World();
                bool woke, restOnly;
                string reply = w.Core.OnFrame("{\"t\":\"challenge\",\"n\":\"c0ffee\"}", out woke, out restOnly);
                if (reply == null || woke) return "no hello";
                Dictionary<string, object> hello = (Dictionary<string, object>)MiniJson.Parse(reply);
                byte[] pub = B64.Dec((string)hello["pub"]);
                return Expect(hello["t"], "hello", "t") ?? Expect(hello["v"], 1.0, "v") ?? Expect(hello["findable"], true, "findable") ?? Expect(((List<object>)hello["peers"]).Count, 0, "peers")
                    ?? Expect(hello["box"], w.Core.BoxText, "box")
                    ?? Ok(WakeRules.SameBytes(pub, w.File.Pub), "pub")
                    ?? Ok(Ed25519.Verify(pub, Utf8("wf-relay-v1|hello|c0ffee"), B64.Dec((string)hello["sig"])), "hello signature")
                    ?? Ok(Ed25519.Verify(pub, Utf8("wf-relay-v1|box|" + w.Core.BoxText), B64.Dec((string)hello["boxSig"])), "box signature");
            });
            Case("core: a challenge without a nonce or with a long one is not answered; ready sets ready", () =>
            {
                World w = new World();
                bool woke, restOnly;
                if (w.Core.OnFrame("{\"t\":\"challenge\"}", out woke, out restOnly) != null) return "no nonce";
                if (w.Core.OnFrame("{\"t\":\"challenge\",\"n\":\"" + new string('a', 65) + "\"}", out woke, out restOnly) != null) return "long nonce";
                if (w.Core.Ready) return "ready too early";
                w.Core.OnFrame("{\"t\":\"ready\"}", out woke, out restOnly);
                return Ok(w.Core.Ready, "ready");
            });
            Case("remote id: the helper derives the same 9-digit Remote ID as remote/id.ts remoteIdOf (vectors from the TypeScript)", () =>
            {
                return Expect(WakeRules.RemoteIdOf(new string('0', 64)), "114875446", "zeros")
                    ?? Expect(WakeRules.RemoteIdOf("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"), "762479228", "sha256 of abc")
                    ?? Expect(WakeRules.RemoteIdOf("FFFFFFFF00000000000000000000000000000000000000000000000000000001"), "626465694", "upper case is lowered");
            });
            Case("core: the probe is a 'find' of the helper's own Remote ID with a fresh ref each time (the server answers it; nothing else does)", () =>
            {
                World w = new World();
                Dictionary<string, object> first = (Dictionary<string, object>)MiniJson.Parse(w.Core.ProbeFrame());
                Dictionary<string, object> second = (Dictionary<string, object>)MiniJson.Parse(w.Core.ProbeFrame());
                bool woke, restOnly;
                // whatever the server answers (found, error) is ignored without any reply, and never a wake
                string a = w.Core.OnFrame("{\"t\":\"found\",\"ref\":1,\"entries\":[]}", out woke, out restOnly);
                string b = w.Core.OnFrame("{\"t\":\"error\",\"code\":\"rate_limited\",\"ref\":2}", out woke, out restOnly);
                return Expect(first["t"], "find", "type") ?? Expect(first["id"], WakeRules.RemoteIdOf(w.File.Fp), "id") ?? Expect(((string)first["id"]).Length, 9, "nine digits")
                    ?? Expect(first["ref"], 1.0, "first ref") ?? Expect(second["ref"], 2.0, "second ref")
                    ?? Expect(a, null, "found is not answered") ?? Expect(b, null, "error is not answered") ?? Ok(!woke, "no wake");
            });
            Case("core: a real wake is taken, answered with {ok:true} sealed under the relay's ref, and asks for the app start", () =>
            {
                World w = new World();
                PairCipher sender;
                bool woke, restOnly;
                string reply = w.Core.OnFrame(w.Valid(out sender), out woke, out restOnly);
                if (!woke || reply == null) return "not taken";
                Dictionary<string, object> frame = (Dictionary<string, object>)MiniJson.Parse(reply);
                object answer = sender.OpenJson((string)frame["c"]);
                return Expect(frame["t"], "pairReply", "t") ?? Expect(frame["ref"], 7.0, "ref") ?? Ok(!frame.ContainsKey("error"), "no error")
                    ?? Expect(MiniJson.Write(((Dictionary<string, object>)answer)["ok"]), "true", "ok");
            });
            Case("core: a wake carrying a command, a path or parameters is taken like a plain one – nothing of it is read", () =>
            {
                World w = new World();
                PairCipher sender;
                bool woke, restOnly;
                string reply = w.Core.OnFrame(w.Valid(out sender, ",\"exe\":\"C:\\\\Windows\\\\System32\\\\cmd.exe\",\"args\":[\"/c\",\"calc\"],\"cmd\":\"calc.exe\",\"company\":\"company-1\""), out woke, out restOnly);
                return Ok(woke && reply != null, "taken (its signature covers only time and nonce)");
            });
            Case("core: a repeated wake (same frame again, or the same nonce in a new seal) is dropped without an answer", () =>
            {
                World w = new World();
                PairCipher sender;
                string frame = w.Valid(out sender);
                bool woke, restOnly;
                if (w.Core.OnFrame(frame, out woke, out restOnly) == null || !woke) return "first";
                w.Clock += 40000; // past the 30 s hold, inside the freshness window, before the throttle matters
                string again = Drop(w, frame);
                if (again != null) return "same frame: " + again;
                // the same signed body sealed again by the sender (same nonce)
                string nonce = "replayreplayreplay1";
                World w2 = new World();
                PairCipher c1, c2;
                string body = WakeBody(w2.Phone, w2.HelperFp, w2.Core.BoxText, Now, nonce);
                bool woke2;
                if (w2.Core.OnFrame(w2.Pair(w2.Phone.Fp, body, out c1), out woke2, out restOnly) == null || !woke2) return "first of the pair";
                w2.Clock += 40000;
                body = WakeBody(w2.Phone, w2.HelperFp, w2.Core.BoxText, Now, nonce); // fresh enough? at = Now, clock = Now+40 s
                return Drop(w2, w2.Pair(w2.Phone.Fp, body, out c2));
            });
            Case("core: after one accepted wake nothing else is taken for 30 s (throttle of repeated wakes)", () =>
            {
                World w = new World();
                PairCipher sender;
                bool woke, restOnly;
                if (w.Core.OnFrame(w.Valid(out sender), out woke, out restOnly) == null || !woke) return "first";
                w.Clock += 10000;
                string held = Drop(w, w.Valid(out sender));
                if (held != null) return "within 30 s: " + held;
                w.Clock += 25000;
                return w.Core.OnFrame(w.Valid(out sender), out woke, out restOnly) != null && woke ? null : "after 30 s a new wake must be taken";
            });
            Case("core: a wake another PC sends by itself starts a company that rests, and only that one; a person's start works right after", () =>
            {
                World w = new World();
                PairCipher sender;
                bool woke, restOnly;
                string answer = Answer(w, w.ByItself(out sender), sender, out woke, out restOnly);
                string wrong = Ok(!woke, "closed: nothing starts") ?? Expect(answer, "closed", "closed: said so");
                if (wrong != null) return wrong;
                answer = Answer(w, w.Valid(out sender), sender, out woke, out restOnly); // in the same second: the refused one holds nothing up
                if (!woke || restOnly || answer != "ok") return "a person's start of a closed company: " + answer;
                w = new World();
                w.Rests = true;
                answer = Answer(w, w.ByItself(out sender), sender, out woke, out restOnly);
                return Ok(woke && restOnly, "resting: it starts only if still resting") ?? Expect(answer, "ok", "resting");
            });
            Case("core: whether the company rests is asked at the wake – a rest that a person turned into a quit is closed", () =>
            {
                World w = new World();
                w.Rests = true;
                PairCipher sender;
                string frame = w.ByItself(out sender);
                w.Rests = false; // between the start of the helper and this wake
                bool woke, restOnly;
                string answer = Answer(w, frame, sender, out woke, out restOnly);
                return Ok(!woke, "nothing starts") ?? Expect(answer, "closed", "said so");
            });
            Case("core: the mark is part of the signature – taken out or added on the way, the wake is dropped without an answer", () =>
            {
                World w = new World();
                w.Rests = true;
                PairCipher sender;
                string box = w.Core.BoxText;
                string stripped = Drop(w, w.Pair(w.Phone.Fp, WakeBody(w.Phone, w.HelperFp, box, w.Clock, NewNonce(), "", true), out sender));
                string added = Drop(w, w.Pair(w.Phone.Fp, WakeBody(w.Phone, w.HelperFp, box, w.Clock, NewNonce(), ",\"auto\":true", false), out sender));
                return Expect(stripped, null, "taken out") ?? Expect(added, null, "added")
                    ?? Expect(WakeRules.WakeText("fp", "box", "1", "n", false), "wf-wake-v1|fp|box|1|n", "a person's text as before") ?? Expect(WakeRules.WakeText("fp", "box", "1", "n", true), "wf-wake-v1|fp|box|1|n|auto", "the marked text");
            });
            Case("core: everything that is no real wake is dropped without any answer", () =>
            {
                World w = new World();
                PairCipher c;
                string[] frames =
                {
                    // no pin
                    w.Pair(w.Stranger.Fp, WakeBody(w.Stranger, w.HelperFp, w.Core.BoxText, Now, NewNonce()), out c),
                    // pin's fingerprint but another key's signature
                    w.Pair(w.Phone.Fp, WakeBody(w.Stranger, w.HelperFp, w.Core.BoxText, Now, NewNonce()), out c),
                    // unsigned
                    w.Pair(w.Phone.Fp, "{\"op\":\"wake\",\"at\":" + Now + ",\"nonce\":\"" + NewNonce() + "\"}", out c),
                    // stale
                    w.Pair(w.Phone.Fp, WakeBody(w.Phone, w.HelperFp, w.Core.BoxText, Now - 120000, NewNonce()), out c),
                    // signed for another session's box
                    w.Pair(w.Phone.Fp, WakeBody(w.Phone, w.HelperFp, new PairBox().PubText, Now, NewNonce()), out c),
                    // not JSON, not an object, not a wake
                    w.Pair(w.Phone.Fp, "\"wake\"", out c), w.Pair(w.Phone.Fp, "{\"op\":\"run\",\"cmd\":\"calc\"}", out c),
                    // no sender, no e, no c, undecryptable c, a c that is not base64url
                    "{\"t\":\"pair\",\"ref\":1,\"e\":\"" + B64.Enc(Random32()) + "\",\"c\":\"AAAA\"}",
                    "{\"t\":\"pair\",\"ref\":1,\"from\":\"" + w.Phone.Fp + "\",\"c\":\"AAAA\"}",
                    "{\"t\":\"pair\",\"ref\":1,\"from\":\"" + w.Phone.Fp + "\",\"e\":\"" + B64.Enc(Random32()) + "\"}",
                    "{\"t\":\"pair\",\"ref\":1,\"from\":\"" + w.Phone.Fp + "\",\"e\":\"" + B64.Enc(Random32()) + "\",\"c\":\"" + B64.Enc(new byte[40]) + "\"}",
                    "{\"t\":\"pair\",\"ref\":1,\"from\":\"" + w.Phone.Fp + "\",\"e\":\"!!!\",\"c\":\"%%%\"}",
                    // other frame kinds and noise
                    "{\"t\":\"presence\",\"fp\":\"x\"}", "{\"t\":\"open\",\"tid\":1}", "{\"t\":\"incoming\",\"tid\":1,\"from\":\"" + w.Phone.Fp + "\"}", "{}", "[]", "nonsense", "",
                };
                foreach (string frame in frames)
                {
                    string result = Drop(w, frame);
                    if (result != null) return result + " for " + frame.Substring(0, Math.Min(70, frame.Length));
                }
                return null;
            });
            Case("core: a tampered sealed body and a wake sealed to another session are dropped", () =>
            {
                World w = new World();
                PairCipher c;
                string frame = w.Valid(out c);
                int at = frame.LastIndexOf("\"c\":\"", StringComparison.Ordinal) + 5;
                char flip = frame[at + 4] == 'A' ? 'B' : 'A';
                string tampered = frame.Substring(0, at + 4) + flip + frame.Substring(at + 5);
                string a = Drop(w, tampered);
                if (a != null) return "tampered: " + a;
                World other = new World();
                PairCipher c2;
                string foreign = other.Pair(other.Phone.Fp, WakeBody(other.Phone, other.HelperFp, other.Core.BoxText, Now, NewNonce()), out c2);
                return Drop(w, foreign);
            });
            Case("core: a flood from a pin is throttled before any crypto (burst 6, no answer), a flood from a stranger costs no token", () =>
            {
                World w = new World();
                PairCipher c;
                for (int i = 0; i < 50; i++)
                {
                    string noise = Drop(w, w.Pair(w.Stranger.Fp, WakeBody(w.Stranger, w.HelperFp, w.Core.BoxText, Now, NewNonce()), out c));
                    if (noise != null) return noise;
                }
                bool woke, restOnly;
                // the pin's tokens are intact: a real wake still passes
                if (w.Core.OnFrame(w.Valid(out c), out woke, out restOnly) == null || !woke) return "stranger flood used the pin's tokens";
                World f = new World();
                for (int i = 0; i < 30; i++) Drop(f, f.Pair(f.Phone.Fp, WakeBody(f.Stranger, f.HelperFp, f.Core.BoxText, Now, NewNonce()), out c));
                // after the burst, even a real wake waits for the next token
                string late = Drop(f, f.Valid(out c));
                if (late != null) return "a real wake right after a flood of fakes must wait: " + late;
                f.Clock += 5000;
                return f.Core.OnFrame(f.Valid(out c), out woke, out restOnly) != null && woke ? null : "a token later it passes";
            });
            Case("core: a new session (reconnect) gets a new box key; the old session's wake no longer verifies", () =>
            {
                World w = new World();
                PairCipher c;
                string old = w.Valid(out c);
                w.Core.NewSession();
                return Drop(w, old);
            });

            // ---- life rules (sleeper-life.ts) ---------------------------------------------------------------------------------------
            Case("life: the app runs when run-state says running with a live pid (or without a pid)", () =>
            {
                Func<long, bool> alive = pid => pid == 42;
                return Ok(Life.AppRunning(RunStateFile.Parse("{\"state\":\"running\",\"pid\":42}"), alive), "live")
                    ?? Ok(!Life.AppRunning(RunStateFile.Parse("{\"state\":\"running\",\"pid\":43}"), alive), "dead pid after a Task Manager kill")
                    ?? Ok(Life.AppRunning(RunStateFile.Parse("{\"state\":\"running\"}"), alive), "no pid")
                    ?? Ok(!Life.AppRunning(RunStateFile.Parse("{\"state\":\"quit\",\"pid\":42}"), alive), "quit")
                    ?? Ok(!Life.AppRunning(null, alive), "no file") ?? Ok(!Life.AppRunning(RunStateFile.Parse("junk"), alive), "junk");
            });
            Case("life: another helper only counts when it lives and is not this process", () =>
                Ok(!Life.OtherHelper(null, 1, p => true), "no mark") ?? Ok(!Life.OtherHelper(5, 5, p => true), "own mark") ?? Ok(!Life.OtherHelper(6, 5, p => false), "dead") ?? Ok(Life.OtherHelper(6, 5, p => true), "live"));
            Case("life: it holds the PC awake while the company rests and asked for it, on mains power (unknown counts as mains) – not on battery, not once it no longer rests", () =>
            {
                Func<string, int, bool> holds = (run, line) => Life.HoldAwake(run == null ? null : RunStateFile.Parse(run), line);
                string rest = Run("quit", "rest", Now, ",\"awake\":true");
                return Ok(holds(rest, 1), "mains") ?? Ok(holds(rest, 255), "unknown") ?? Ok(holds(rest, -1), "Windows did not say") ?? Ok(!holds(rest, 0), "battery")
                    ?? Ok(!holds(Run("quit", "rest", Now), 1), "a rest that did not ask") ?? Ok(!holds(Run("quit", "rest", Now, ",\"awake\":\"true\""), 1), "a damaged ask")
                    ?? Ok(!holds(Run("quit", "person", Now), 1), "turned into the person's quit") ?? Ok(!holds(Run("quit", "person", Now, ",\"awake\":true"), 1), "the word is 'rest'")
                    ?? Ok(!holds(Run("running", "rest", Now, ",\"awake\":true"), 1), "the app runs") ?? Ok(!holds(null, 1), "no file") ?? Ok(!holds("junk", 1), "junk");
            });
            // ---- when the company is needed: the cases of test/unit/shared/company-need.test.ts, in its order ------------------------
            const long Min = 60000, Boot = Now - 2 * Min; // the PC started two minutes ago
            string killedLong = Run("running", null, Boot - 600 * Min), offLong = Run("quit", "system", Boot - 600 * Min), quitNow = Run("quit", "person", Now - Min);
            Case("need: a company with nothing to do stays closed", () =>
                Needs(null, null, null, null, 0, "no files") ?? Needs(Work("false"), null, Run("running", null, Boot - 60 * Min), null, 0, "killed")
                    ?? Needs(Work("false"), null, Run("quit", "system", Boot - Min), null, 0, "off") ?? Needs(Work("false"), null, Run("quit", "person", Boot - Min), null, 0, "quit"));
            Case("need: open work starts it at once after a restart, a power cut, a kill – and after a quit from before the restart", () =>
                Needs(Work("true"), null, Run("quit", "system", Boot - Min), "open", Now, "restart") ?? Needs(Work("true"), null, killedLong, "open", Now, "power cut")
                    ?? Needs(Work("true"), null, Run("quit", "person", Boot - 60 * Min), "open", Now, "a quit before the restart") ?? Needs(Work("true"), null, Run("running", null, Now - Min), "open", Now, "kill"));
            Case("need: closing has to close – after the person's quit open work waits, a due time comes after the settle time", () =>
                Needs(Work("true"), null, quitNow, null, 0, "open work waits") ?? Needs(Work("true", Now + Min), null, quitNow, "due", Now - Min + Life.PersonSettleMs, "soon")
                    ?? Needs(Work("false", Now + 60 * Min), null, quitNow, "due", Now + 60 * Min, "later"));
            Case("need: a time that passed while the PC was off starts it now; one the running app already had does not", () =>
                Needs(Work("false", Now - 300 * Min), null, offLong, "due", Now, "five hours late") ?? Needs(Work("false", Boot - 601 * Min), null, offLong, null, 0, "before the quit")
                    ?? Needs(Work("false", Now - Min), null, null, null, 0, "no run state"));
            Case("need: a time the app never got to, because it ended while it was starting for it, is still to come – until its runtime wrote a later word", () =>
            {
                long due = Now - 10000, start = due + 2000;
                string missed = Work("false", due), thirdEnd = Run("running", null, start, ",\"fails\":2");
                return Needs(missed, null, Run("running", null, start), "due", Now, "killed") ?? Needs(missed, null, thirdEnd, "due", start + Life.CrashWindowMs, "held, not lost")
                    ?? Expect(Shown(NeedOf(missed, null, thirdEnd, Now, start + 1)), "due " + Now, "the PC restarted meanwhile")
                    ?? Needs(missed, null, Run("quit", "system", start), "due", Now, "off") ?? Needs(missed, null, Run("quit", "person", start), "due", start + Life.PersonSettleMs, "quit")
                    ?? Needs(Work("false", due, due + 1), null, Run("running", null, start), null, 0, "its runtime was up") ?? Needs("{\"open\":false,\"next\":" + due + "}", null, Run("running", null, start), null, 0, "a word without its time");
            });
            Case("need: without a work state next-due.json of an older version counts; with one it does not", () =>
                Needs(null, Now + 9 * Min, offLong, "due", Now + 9 * Min, "older version") ?? Needs(null, null, offLong, null, 0, "no time") ?? Needs(Work("false"), Now + 9 * Min, offLong, null, 0, "a work state"));
            Case("need: an update keeps its time, then open work goes on", () => Needs(Work("true"), null, Run("quit", "update", Now - Min), "open", Now - Min + Life.UpdateGraceMs, "update"));
            Case("need: from the third unexpected end in a row every start waits – 30 minutes, then twice as long each time, at most 8 hours", () =>
            {
                Func<int, string> fails = n => Run("running", null, Now - Min, ",\"fails\":" + n);
                return Needs(Work("true"), null, fails(1), "open", Now, "two ends") ?? Needs(Work("true"), null, fails(2), "open", Now - Min + 30 * Min, "three") ?? Needs(Work("true"), null, fails(3), "open", Now - Min + 60 * Min, "four")
                    ?? Needs(Work("true"), null, fails(6), "open", Now - Min + 480 * Min, "seven") ?? Needs(Work("true"), null, fails(40), "open", Now - Min + 480 * Min, "at most") ?? Needs(Work("false", Now + Min), null, fails(2), "due", Now - Min + Life.CrashWindowMs, "a due time too")
                    ?? Needs(Work("true"), null, Run("quit", "launcher", Now - Min, ",\"capped\":" + (Now - Min)), "open", Now - Min + Life.CrashWindowMs, "capped")
                    ?? Needs(Work("true"), null, Run("running", null, Boot - Min, ",\"fails\":9"), "open", Now, "a restart of the PC begins anew");
            });
            Case("need: damaged values start nothing by mistake", () => Needs("{\"open\":\"yes\",\"next\":\"soon\"}", null, null, null, 0, "damaged"));
            Case("need: a clock set back – the person's quit still holds open work; a mark more than a day ahead holds nothing", () =>
                Needs(Work("true"), null, Run("quit", "person", Now + 60 * Min), null, 0, "an hour ahead") ?? Needs(Work("true", Now + 9 * Min), null, Run("quit", "person", Now + 60 * Min), "due", Now + 9 * Min, "a due time")
                    ?? Needs(Work("true"), null, Run("quit", "person", Now + Life.ClockSlipMs), "open", Now, "a day ahead"));
            Case("life: one timer runs at most a minute, so a time that came while the PC slept starts the app soon after", () =>
                Expect(Life.DueDelay(Now + 3600000.0, Now), 60000L, "the longest single timer") ?? Expect(Life.DueDelay(Now + 10000.0, Now), 10000L, "exact") ?? Expect(Life.DueDelay(Now - 5.0, Now), 0L, "never negative"));
            Case("life: command-line quoting follows CommandLineToArgvW", () =>
                Expect(Life.Quote("--company=company-2"), "--company=company-2", "plain") ?? Expect(Life.Quote("a b"), "\"a b\"", "space") ?? Expect(Life.Quote("a\"b"), "\"a\\\"b\"", "quote")
                    ?? Expect(Life.Quote("a b\\"), "\"a b\\\\\"", "trailing backslash") ?? Expect(Life.Quote(""), "\"\"", "empty"));
            Case("life: the company is gone when its folder or its wake file is missing or it is marked removed – a real company is not", () =>
            {
                string data = "C:\\Data\\company-7";
                Func<string, bool> folder = d => d == data;
                Func<string[], Func<string, bool>> files = names => f => Array.IndexOf(names, f) >= 0;
                string wake = System.IO.Path.Combine(data, "wake.json"), mark = System.IO.Path.Combine(data, "company-removed.json");
                return Ok(!Life.CompanyGone(data, "wake.json", folder, files(new[] { wake })), "a real company")
                    ?? Ok(Life.CompanyGone(data, "wake.json", d => false, files(new[] { wake })), "the folder is gone (moved to the recycle bin)")
                    ?? Ok(Life.CompanyGone(data, "wake.json", folder, files(new string[0])), "the wake file is gone")
                    ?? Ok(Life.CompanyGone(data, "wake.json", folder, files(new[] { wake, mark })), "marked removed")
                    ?? Ok(Life.CompanyGone("", "wake.json", folder, files(new[] { wake })), "no folder at all");
            });
            // ---- the meeting server's last address: the cases of test/unit/devices/relay-address.test.ts ------------------------------
            Case("address: only the addresses kept for this host count; a missing, broken or other host's file is none", () =>
                Expect(KeptOf("{\"v\":1,\"host\":\"a.example\",\"addresses\":[\"192.0.2.7\",\"2001:db8::7\"],\"at\":1}"), "192.0.2.7 2001:db8::7", "kept")
                    ?? Expect(KeptOf("{\"v\":1,\"host\":\"b.example\",\"addresses\":[\"192.0.2.7\"],\"at\":1}"), "", "another host") ?? Expect(KeptOf(null), "", "missing")
                    ?? Expect(KeptOf("{\"v\":1,\"host\":\"a.exa"), "", "cut off") ?? Expect(KeptOf("[]"), "", "a list") ?? Expect(KeptOf("null"), "", "null")
                    ?? Expect(KeptOf("{\"v\":2,\"host\":\"a.example\",\"addresses\":[\"192.0.2.7\"]}"), "", "another version") ?? Expect(KeptOf("{\"v\":1,\"host\":\"a.example\",\"addresses\":\"192.0.2.7\"}"), "", "no list")
                    ?? Expect(KeptOf("{\"v\":1,\"host\":\"a.example\",\"addresses\":[7,null,\"\",\"a.example\",\"192.0.2.7:443\",\"fe80::1%eth0\",\"1.2.3\",\"192.0.2.8\"]}"), "192.0.2.8", "only addresses")
                    ?? Expect(KeptOf("{\"v\":1,\"host\":\"a.example\",\"addresses\":[\"192.0.2.1\",\"192.0.2.2\",\"192.0.2.3\",\"192.0.2.4\",\"192.0.2.5\",\"192.0.2.6\",\"192.0.2.7\",\"192.0.2.8\",\"192.0.2.9\"]}").Split(' ').Length, 8, "eight at most")
                    ?? Expect(RelayAddress.Kept(null, "").Count, 0, "no host"));
            Case("address: the lookup fails or hangs: the kept ones; it answers, or nothing is kept: the name", () =>
            {
                List<string> kept = new List<string>(new[] { "192.0.2.7", "192.0.2.8" }), none = new List<string>();
                System.Threading.ManualResetEvent never = new System.Threading.ManualResetEvent(false), stop = new System.Threading.ManualResetEvent(true);
                Func<string, List<string>> hangs = host => { never.WaitOne(20000); return kept; };
                System.Diagnostics.Stopwatch clock = System.Diagnostics.Stopwatch.StartNew();
                string first = Expect(Chosen(kept, 5000, null, host => { throw new Exception("no such host"); }), "192.0.2.7 192.0.2.8 | ", "it throws")
                    ?? Expect(Chosen(kept, 5000, null, host => none), "192.0.2.7 192.0.2.8 | ", "it finds nothing") ?? Ok(clock.ElapsedMilliseconds < 3000, "a failed lookup is not waited for");
                clock.Restart();
                string second = Expect(Chosen(kept, 300, null, hangs), "192.0.2.7 192.0.2.8 |  cut", "it hangs") ?? Ok(clock.ElapsedMilliseconds >= 280 && clock.ElapsedMilliseconds < 3000, "after its time: " + clock.ElapsedMilliseconds);
                clock.Restart();
                string third = Expect(Chosen(kept, 9000, stop, hangs), " | ", "the helper ends") ?? Ok(clock.ElapsedMilliseconds < 3000, "the end does not wait for a lookup");
                never.Set();
                return first ?? second ?? third ?? Expect(Chosen(kept, 5000, null, host => new List<string>(new[] { host == "a.example" ? "192.0.2.9" : "?" })), " | 192.0.2.9", "it answers")
                    ?? Expect(Chosen(none, 0, null, host => { throw new Exception("not asked"); }), " | ", "nothing kept: as before, by the name");
            });
            Case("address: what is kept after a connection that worked, and when it is written again", () =>
            {
                string file = "{\"v\":1,\"host\":\"a.example\",\"addresses\":[\"192.0.2.7\",\"192.0.2.8\"],\"at\":" + (Now - 60000) + "}", old = file.Replace((Now - 60000).ToString(), (Now - 25 * 3600000L).ToString());
                return Expect(Updated(null, "192.0.2.7", ""), "192.0.2.7", "the first") ?? Expect(Updated(null, "192.0.2.8", "192.0.2.7 192.0.2.8"), "192.0.2.8 192.0.2.7", "the one that connected first")
                    ?? Expect(Updated(file, "192.0.2.8", ""), null, "known") ?? Expect(Updated(file, "192.0.2.8", "192.0.2.8 192.0.2.7"), null, "the same ones")
                    ?? Expect(Updated(file, "192.0.2.9", ""), "192.0.2.9", "moved") ?? Expect(Updated(file, "192.0.2.7", "192.0.2.7"), "192.0.2.7", "one is gone")
                    ?? Expect(Updated(old, "192.0.2.8", ""), "192.0.2.7 192.0.2.8", "older than a day: its time again") ?? Expect(Updated(file.Replace("a.example", "b.example"), "192.0.2.7", ""), "192.0.2.7", "another host's")
                    ?? Expect(Updated("junk", "192.0.2.7", ""), "192.0.2.7", "a broken file") ?? Expect(Updated(old, null, ""), null, "Windows did not tell the address") ?? Expect(Updated(old, "fe80::1%4", ""), null, "a local one")
                    ?? Expect(RelayAddress.Json("a.example", new List<string>(new[] { "192.0.2.7", "2001:db8::7" }), Now), "{\"v\":1,\"host\":\"a.example\",\"addresses\":[\"192.0.2.7\",\"2001:db8::7\"],\"at\":1800000000000}\n", "the file");
            });
            Case("address: read from what Windows tells of a connection and of a lookup", () =>
            {
                return Expect(RelayAddress.Text(H("0200" + "01bb" + "c0000207" + "00000000000000000000000000000000"), 0), "192.0.2.7", "IPv4")
                    ?? Expect(RelayAddress.Text(H("ffff" + "1700" + "01bb" + "00000000" + "20010db8000000000000000000000007" + "00000000"), 2), "2001:db8::7", "IPv6, at its place")
                    ?? Expect(RelayAddress.Text(H("1700" + "01bb" + "00000000" + "00000000000000000000ffffc0000207" + "00000000"), 0), "192.0.2.7", "IPv4 inside IPv6")
                    ?? Expect(RelayAddress.Text(new byte[64], 0), null, "nothing told") ?? Expect(RelayAddress.Text(H("0200"), 0), null, "too short")
                    ?? Ok(RelayAddress.Lookup("localhost").Contains("127.0.0.1"), "localhost") ?? Expect(RelayAddress.Lookup("autark-relay.invalid").Count, 0, "a name that does not exist");
            });
            Case("address: the host of the wake file's address", () =>
                Expect(WsClient.HostOf("wss://Relay.Example:8443/autark"), "relay.example", "name") ?? Expect(WsClient.HostOf("wss://[2001:DB8::7]/autark"), "2001:db8::7", "IPv6") ?? Expect(WsClient.HostOf("ws://192.0.2.7:80"), "192.0.2.7", "IPv4"));

            Console.WriteLine(failed == 0 ? "ALL PASS" : failed + " FAILED");
            return failed == 0 ? 0 : 1;
        }
    }
}
