// Slim wake helper for Windows (Autark 0.3.22): the small program the desktop broker keeps alive for the signed-in person while
// the app is closed, instead of Autark.exe running as Node on app/sleeper.mjs (113 MB working set, 54 MB private bytes).
// It speaks exactly the protocol of runtime/devices/sleeper.ts + sleeper-main.ts and reads the same files:
//   <data>\wake.json      the meeting server's address, the helper's own Ed25519 key (low value: it can only stand at the meeting
//                         server and hear wakes) and the pins (the public keys of my own linked PCs and paired phones)
//   <data>\run-state.json the app's own mark ('running' + a live pid ends this helper; the app is up). Its 'quit' by 'rest' is a company
//                         that stands still (shared/model/company-rest.ts); with awake:true this PC is to stay awake meanwhile
//   <data>\work-state.json whether AI work was still open and when the next due time comes (12.1.3, 23.12.2026)
//   <data>\next-due.json  the next due time alone: read only when an older version left no work-state.json
//   <data>\relay-address.json  the meeting server's addresses of the last connection that worked, for a PC whose name lookup fails (12.1.8,
//                         23.12.2026; the runtime writes and reads the same file: class RelayAddress)
//   <data>\sleeper.json  this helper's pid while it runs (one helper per data folder; the broker reads it)
//   <data>\logs\sleeper.log  its few lines, never a key.
// One outbound WebSocket to the meeting server under the helper's key: signed challenge -> hello (findable, no peers) -> ready;
// then it takes one kind of message: a sealed 'pair' request from a pinned key that carries a wake – fresh (60 s), once per nonce,
// with the pin's Ed25519 signature over this helper's key, this session's box key, the time and the nonce (wf-wake-v1|...), and over the
// mark `auto` of a wake that no person asked for.
// Without a wake it starts the app when its company is needed (Life.NeedOf, the twin of shared/model/company-need.ts): AI work was still
// open, or a due time came, also one that passed while the PC was off. It looks at its start and when work-state.json or run-state.json
// changes, and arms one timer. Every start is one in the background (--background): no window jumps up on a PC someone works on.
// While run-state.json says 'rest' with awake:true it holds this PC awake (12.1.3, 24.12.2026) by the app's own rule (runtime/day/keep-awake.ts):
// a power request on mains power, an unknown power line counting as mains; the screen may turn off. It looks whenever it looks at something
// else (a change of those files, each probe, each reconnect), so a change of the power line shows within about a minute, and lets go when
// the run state says anything else and when it ends.
// 12.1.21 (24.12.2026): a wake file without a meeting server or without pins is a company nobody could wake (WakeFile.Wakeable). Its helper
// opens no connection: it keeps the time for what is open or due (Program.Watch) and looks at everything else once a minute.
// Command line: AutarkWakeHelper.exe <data>\wake.json --app <path to Autark.exe> -- <the app's own start arguments>
// Exit code (the broker's Waker.cs reads it): 0 for every end that is meant – the app already runs (every logon with autostart), a wake
// was taken and the app started, another helper took over (4009), the single-instance mutex is held, nothing to wait for (no wake file,
// no app), its company is gone – and 1 for an exception. Only a code other than 0 counts as a failure of the helper (two quick ones: back to the Node helper).
//
// What a wake can do (Konrad's rules, 27.11.2026):
//  1. Exactly one thing: start THE registered app (--app, set by the broker from the registration) for the signed-in person,
//     with the registered arguments and --background (--rest-only for automatic wakes). Only op, at, nonce, sig and auto are
//     read, and auto can only keep it from starting: a PC that asks by itself starts a company that rests, never one a person closed.
//  2. Only real wakes count: a sender that is no pin, a body that does not open, a bad or foreign signature, a stale or repeated
//     wake is dropped WITHOUT any answer (the old helper answered 'forbidden'/'stale'). Work for pinned senders is throttled
//     (a burst of 6, then one per 5 s), and after a person's wake nothing else is taken for 30 s. A wake with auto never holds up a
//     person's Start: a closed company answers 'closed', and even a start for a resting one can still be declined by Quit.
//  3. Windows only. Mac and Linux have no broker and keep the Node helper (launchd / systemd --user); the broker falls back to
//     the Node helper when this program is missing or does not start.
// Memory: no JSON/crypto package, no ClientWebSocket, no regex, no LINQ; one thread reads the socket, a timer for the next
// needed start, a directory watch on <data>. Ed25519/X25519 are done with System.Numerics.BigInteger (the .NET Framework has neither),
// AES-256-GCM, SHA-1/256 and HMAC with CNG (bcrypt.dll).
// The watchdog: a connection that delivers no message for 90 s is dropped. The server's own protocol pings (every 30 s) do NOT count:
// winhttp.dll answers them and WinHttpWebSocketReceive never reports them. So every 60 s the helper asks the server something it
// answers (a 'find' of its own Remote ID: 'found' without entries) and that answer is the message that re-arms the watchdog; a
// server that falls silent is still noticed after 90 s. Test switches (timing only): AUTARK_WAKE_WATCHDOG_MS, AUTARK_WAKE_PROBE_MS.
// A removed company (21.12.2026: helpers still running after "Remove company" brought its folder back with only logs\sleeper.log):
// the helper ends quietly (exit 0) once its company is gone – <data> or the wake file missing, or company-removed.json there
// (Life.CompanyGone). It looks at its start, on every change of those files, before each connection and each wait, at each probe and
// before the app is started; and a log line never creates <data> (logs\ is made only inside a <data> that exists).
// Ed25519 and X25519 here are not constant-time: the helper signs only its own hello at the meeting server and never a message
// chosen by someone else's timing.
//
// Owns: the helper process (its file reading, mark, relay connection, wake decision, app start and end).
// Never: runs elevated or as SYSTEM, opens a port, runs a command from a wake, starts anything but the registered app, writes
// outside <data>, or logs a key.

using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Numerics;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Threading;

namespace AutarkWake
{
    // =============================================================== JSON (just enough)

    public static class MiniJson
    {
        const int MaxDepth = 24;

        /// Objects -> Dictionary&lt;string,object&gt;, arrays -> List&lt;object&gt;, numbers -> double, plus string, bool, null. Throws FormatException.
        public static object Parse(string text)
        {
            if (text == null) throw new FormatException("null");
            int i = 0;
            object value = Value(text, ref i, 0);
            Space(text, ref i);
            if (i != text.Length) throw new FormatException("trailing");
            return value;
        }

        static void Space(string s, ref int i) { while (i < s.Length && (s[i] == ' ' || s[i] == '\t' || s[i] == '\n' || s[i] == '\r')) i++; }

        static object Value(string s, ref int i, int depth)
        {
            if (depth > MaxDepth) throw new FormatException("deep");
            Space(s, ref i);
            if (i >= s.Length) throw new FormatException("end");
            char c = s[i];
            if (c == '{')
            {
                i++;
                Dictionary<string, object> map = new Dictionary<string, object>();
                Space(s, ref i);
                if (i < s.Length && s[i] == '}') { i++; return map; }
                while (true)
                {
                    Space(s, ref i);
                    if (i >= s.Length || s[i] != '"') throw new FormatException("key");
                    string key = Str(s, ref i);
                    Space(s, ref i);
                    if (i >= s.Length || s[i] != ':') throw new FormatException("colon");
                    i++;
                    map[key] = Value(s, ref i, depth + 1);
                    Space(s, ref i);
                    if (i >= s.Length) throw new FormatException("end");
                    if (s[i] == ',') { i++; continue; }
                    if (s[i] == '}') { i++; return map; }
                    throw new FormatException("object");
                }
            }
            if (c == '[')
            {
                i++;
                List<object> list = new List<object>();
                Space(s, ref i);
                if (i < s.Length && s[i] == ']') { i++; return list; }
                while (true)
                {
                    list.Add(Value(s, ref i, depth + 1));
                    Space(s, ref i);
                    if (i >= s.Length) throw new FormatException("end");
                    if (s[i] == ',') { i++; continue; }
                    if (s[i] == ']') { i++; return list; }
                    throw new FormatException("array");
                }
            }
            if (c == '"') return Str(s, ref i);
            if (Word(s, ref i, "true")) return true;
            if (Word(s, ref i, "false")) return false;
            if (Word(s, ref i, "null")) return null;
            int start = i;
            if (i < s.Length && s[i] == '-') i++;
            while (i < s.Length && ((s[i] >= '0' && s[i] <= '9') || s[i] == '.' || s[i] == 'e' || s[i] == 'E' || s[i] == '+' || s[i] == '-')) i++;
            double number;
            if (i == start || !double.TryParse(s.Substring(start, i - start), NumberStyles.Float, CultureInfo.InvariantCulture, out number)) throw new FormatException("value");
            return number;
        }

        static bool Word(string s, ref int i, string word)
        {
            if (string.CompareOrdinal(s, i, word, 0, word.Length) != 0) return false;
            i += word.Length;
            return true;
        }

        static string Str(string s, ref int i)
        {
            i++; // the opening quote
            StringBuilder sb = new StringBuilder();
            while (true)
            {
                if (i >= s.Length) throw new FormatException("string");
                char c = s[i++];
                if (c == '"') return sb.ToString();
                if (c < ' ') throw new FormatException("control");
                if (c != '\\') { sb.Append(c); continue; }
                if (i >= s.Length) throw new FormatException("escape");
                char e = s[i++];
                switch (e)
                {
                    case '"': sb.Append('"'); break;
                    case '\\': sb.Append('\\'); break;
                    case '/': sb.Append('/'); break;
                    case 'b': sb.Append('\b'); break;
                    case 'f': sb.Append('\f'); break;
                    case 'n': sb.Append('\n'); break;
                    case 'r': sb.Append('\r'); break;
                    case 't': sb.Append('\t'); break;
                    case 'u':
                        if (i + 4 > s.Length) throw new FormatException("unicode");
                        int code;
                        if (!int.TryParse(s.Substring(i, 4), NumberStyles.AllowHexSpecifier, CultureInfo.InvariantCulture, out code)) throw new FormatException("unicode");
                        sb.Append((char)code);
                        i += 4;
                        break;
                    default: throw new FormatException("escape");
                }
            }
        }

        public static string Quote(string s)
        {
            StringBuilder sb = new StringBuilder("\"");
            foreach (char c in s)
            {
                if (c == '"') sb.Append("\\\"");
                else if (c == '\\') sb.Append("\\\\");
                else if (c < ' ') sb.Append("\\u").Append(((int)c).ToString("x4", CultureInfo.InvariantCulture));
                else sb.Append(c);
            }
            return sb.Append('"').ToString();
        }

        /// A parsed value back to text (used to echo the relay's own `ref`).
        public static string Write(object value)
        {
            if (value == null) return "null";
            string text = value as string;
            if (text != null) return Quote(text);
            if (value is bool) return (bool)value ? "true" : "false";
            if (value is double) return Number((double)value);
            return "null";
        }

        /// A number the way JavaScript prints it for the integers that matter here (no exponent, no fraction).
        public static string Number(double d)
        {
            if (double.IsNaN(d) || double.IsInfinity(d)) return "null";
            if (d == Math.Floor(d) && Math.Abs(d) < 9e15) return ((long)d).ToString(CultureInfo.InvariantCulture);
            return d.ToString("R", CultureInfo.InvariantCulture);
        }

        public static string Str(Dictionary<string, object> map, string key)
        {
            object v;
            return map != null && map.TryGetValue(key, out v) ? v as string : null;
        }

        public static double? Num(Dictionary<string, object> map, string key)
        {
            object v;
            if (map != null && map.TryGetValue(key, out v) && v is double) return (double)v;
            return null;
        }
    }

    // =============================================================== base64url

    public static class B64
    {
        public static string Enc(byte[] data) { return Convert.ToBase64String(data).TrimEnd('=').Replace('+', '-').Replace('/', '_'); }

        public static bool Charset(string s)
        {
            if (s == null || s.Length == 0) return false;
            foreach (char c in s) if (!((c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') || c == '-' || c == '_')) return false;
            return true;
        }

        /// Strict: only the base64url alphabet; throws FormatException otherwise.
        public static byte[] Dec(string s)
        {
            if (!Charset(s) || s.Length % 4 == 1) throw new FormatException("base64url");
            string t = s.Replace('-', '+').Replace('_', '/');
            while (t.Length % 4 != 0) t += "=";
            return Convert.FromBase64String(t);
        }

        public static string Hex(byte[] data)
        {
            StringBuilder sb = new StringBuilder(data.Length * 2);
            foreach (byte b in data) sb.Append(b.ToString("x2", CultureInfo.InvariantCulture));
            return sb.ToString();
        }
    }

    // =============================================================== Ed25519 (RFC 8032) and X25519 (RFC 7748)

    public static class Ed25519
    {
        static readonly BigInteger P = BigInteger.Pow(2, 255) - 19;
        static readonly BigInteger L = BigInteger.Pow(2, 252) + BigInteger.Parse("27742317777372353535851937790883648493", CultureInfo.InvariantCulture);
        static readonly BigInteger D = Mod(-121665 * Inv(121666));
        static readonly BigInteger SqrtM1 = BigInteger.ModPow(2, (P - 1) / 4, P);
        static readonly Pt G = Base();

        sealed class Pt
        {
            public BigInteger X, Y, Z, T;
            public Pt(BigInteger x, BigInteger y, BigInteger z, BigInteger t) { X = x; Y = y; Z = z; T = t; }
        }

        static BigInteger Mod(BigInteger a) { a = a % P; return a.Sign < 0 ? a + P : a; }
        static BigInteger Inv(BigInteger a) { return BigInteger.ModPow(Mod(a), P - 2, P); }

        static BigInteger Le(byte[] data, int offset, int count)
        {
            byte[] tmp = new byte[count + 1];
            Buffer.BlockCopy(data, offset, tmp, 0, count);
            return new BigInteger(tmp);
        }

        static byte[] Le32(BigInteger v)
        {
            byte[] raw = v.ToByteArray();
            byte[] outBytes = new byte[32];
            Buffer.BlockCopy(raw, 0, outBytes, 0, Math.Min(raw.Length, 32));
            return outBytes;
        }

        static BigInteger? RecoverX(BigInteger y, int sign)
        {
            if (y >= P) return null;
            BigInteger x2 = Mod((y * y - 1) * Inv(D * y * y + 1));
            if (x2.IsZero) return sign == 1 ? (BigInteger?)null : BigInteger.Zero;
            BigInteger x = BigInteger.ModPow(x2, (P + 3) / 8, P);
            if (!Mod(x * x - x2).IsZero) x = Mod(x * SqrtM1);
            if (!Mod(x * x - x2).IsZero) return null;
            if ((x.IsEven ? 0 : 1) != sign) x = P - x;
            return x;
        }

        static Pt Base()
        {
            BigInteger gy = Mod(4 * Inv(5));
            BigInteger gx = RecoverX(gy, 0).Value;
            return new Pt(gx, gy, 1, Mod(gx * gy));
        }

        static Pt Add(Pt p, Pt q)
        {
            BigInteger a = Mod((p.Y - p.X) * (q.Y - q.X));
            BigInteger b = Mod((p.Y + p.X) * (q.Y + q.X));
            BigInteger c = Mod(p.T * 2 * D * q.T);
            BigInteger d = Mod(p.Z * 2 * q.Z);
            BigInteger e = b - a, f = d - c, g = d + c, h = b + a;
            return new Pt(Mod(e * f), Mod(g * h), Mod(f * g), Mod(e * h));
        }

        static Pt Mul(BigInteger s, Pt p)
        {
            Pt q = new Pt(0, 1, 1, 0);
            while (s.Sign > 0)
            {
                if (!s.IsEven) q = Add(q, p);
                p = Add(p, p);
                s >>= 1;
            }
            return q;
        }

        static bool Equal(Pt p, Pt q)
        {
            return Mod(p.X * q.Z - q.X * p.Z).IsZero && Mod(p.Y * q.Z - q.Y * p.Z).IsZero;
        }

        static byte[] Compress(Pt p)
        {
            BigInteger zinv = Inv(p.Z);
            BigInteger x = Mod(p.X * zinv), y = Mod(p.Y * zinv);
            byte[] bytes = Le32(y);
            if (!x.IsEven) bytes[31] |= 0x80;
            return bytes;
        }

        static Pt Decompress(byte[] data)
        {
            if (data == null || data.Length != 32) return null;
            byte[] copy = (byte[])data.Clone();
            int sign = copy[31] >> 7;
            copy[31] &= 0x7f;
            BigInteger y = Le(copy, 0, 32);
            BigInteger? x = RecoverX(y, sign);
            if (x == null) return null;
            return new Pt(x.Value, y, 1, Mod(x.Value * y));
        }

        static byte[] Sha512(params byte[][] parts)
        {
            MemoryStream all = new MemoryStream();
            foreach (byte[] part in parts) all.Write(part, 0, part.Length);
            return Digest.Sha512(all.ToArray());
        }

        static BigInteger Scalar(byte[] hash) { return Le(hash, 0, hash.Length) % L; }

        static BigInteger Secret(byte[] h)
        {
            byte[] a = new byte[32];
            Buffer.BlockCopy(h, 0, a, 0, 32);
            a[0] &= 248; a[31] &= 127; a[31] |= 64;
            return Le(a, 0, 32);
        }

        /// The public key (32 bytes) of a 32-byte seed.
        public static byte[] PublicKey(byte[] seed) { return Compress(Mul(Secret(Sha512(seed)), G)); }

        /// A signature (64 bytes, RFC 8032 pure Ed25519).
        public static byte[] Sign(byte[] seed, byte[] message)
        {
            byte[] h = Sha512(seed);
            BigInteger a = Secret(h);
            byte[] prefix = new byte[32];
            Buffer.BlockCopy(h, 32, prefix, 0, 32);
            byte[] pub = Compress(Mul(a, G));
            BigInteger r = Scalar(Sha512(prefix, message));
            byte[] rEnc = Compress(Mul(r, G));
            BigInteger k = Scalar(Sha512(rEnc, pub, message));
            BigInteger s = (r + k * a) % L;
            byte[] sig = new byte[64];
            Buffer.BlockCopy(rEnc, 0, sig, 0, 32);
            Buffer.BlockCopy(Le32(s), 0, sig, 32, 32);
            return sig;
        }

        /// True only for a valid signature by `pub` (canonical encodings, S below the group order).
        public static bool Verify(byte[] pub, byte[] message, byte[] sig)
        {
            try
            {
                if (pub == null || pub.Length != 32 || sig == null || sig.Length != 64) return false;
                Pt a = Decompress(pub);
                byte[] rBytes = new byte[32];
                Buffer.BlockCopy(sig, 0, rBytes, 0, 32);
                Pt r = Decompress(rBytes);
                if (a == null || r == null) return false;
                BigInteger s = Le(sig, 32, 32);
                if (s >= L) return false;
                BigInteger h = Scalar(Sha512(rBytes, pub, message));
                return Equal(Mul(s, G), Add(r, Mul(h, a)));
            }
            catch (Exception) { return false; }
        }
    }

    public static class X25519
    {
        static readonly BigInteger P = BigInteger.Pow(2, 255) - 19;

        static BigInteger Mod(BigInteger a) { a = a % P; return a.Sign < 0 ? a + P : a; }

        /// k * u on Curve25519 (RFC 7748); 32 bytes in, 32 bytes out.
        public static byte[] Scalar(byte[] k, byte[] u)
        {
            byte[] kk = (byte[])k.Clone();
            kk[0] &= 248; kk[31] &= 127; kk[31] |= 64;
            byte[] ub = (byte[])u.Clone();
            ub[31] &= 127;
            BigInteger kn = new BigInteger(Concat0(kk));
            BigInteger x1 = Mod(new BigInteger(Concat0(ub)));
            BigInteger x2 = 1, z2 = 0, x3 = x1, z3 = 1;
            bool swap = false;
            BigInteger a24 = 121665;
            for (int t = 254; t >= 0; t--)
            {
                bool kt = !((kn >> t) & 1).IsZero;
                if (swap != kt) { BigInteger tmp = x2; x2 = x3; x3 = tmp; tmp = z2; z2 = z3; z3 = tmp; }
                swap = kt;
                BigInteger a = Mod(x2 + z2), aa = Mod(a * a), b = Mod(x2 - z2), bb = Mod(b * b), e = Mod(aa - bb);
                BigInteger c = Mod(x3 + z3), d = Mod(x3 - z3), da = Mod(d * a), cb = Mod(c * b);
                BigInteger s = Mod(da + cb), df = Mod(da - cb);
                x3 = Mod(s * s);
                z3 = Mod(x1 * Mod(df * df));
                x2 = Mod(aa * bb);
                z2 = Mod(e * Mod(aa + a24 * e));
            }
            if (swap) { BigInteger tmp = x2; x2 = x3; x3 = tmp; tmp = z2; z2 = z3; z3 = tmp; }
            BigInteger result = Mod(x2 * BigInteger.ModPow(Mod(z2), P - 2, P));
            byte[] raw = result.ToByteArray();
            byte[] outBytes = new byte[32];
            Buffer.BlockCopy(raw, 0, outBytes, 0, Math.Min(raw.Length, 32));
            return outBytes;
        }

        static byte[] Concat0(byte[] data)
        {
            byte[] tmp = new byte[data.Length + 1];
            Buffer.BlockCopy(data, 0, tmp, 0, data.Length);
            return tmp;
        }

        public static byte[] Public(byte[] priv)
        {
            byte[] nine = new byte[32];
            nine[0] = 9;
            return Scalar(priv, nine);
        }

        public static bool AllZero(byte[] data)
        {
            byte acc = 0;
            foreach (byte b in data) acc |= b;
            return acc == 0;
        }
    }

    // =============================================================== HKDF and AES-256-GCM

    public static class Kdf
    {
        /// HKDF-SHA256 (RFC 5869): `length` bytes.
        public static byte[] Hkdf(byte[] ikm, byte[] salt, byte[] info, int length)
        {
            byte[] prk = Digest.HmacSha256(salt, ikm);
            byte[] okm = new byte[length];
            byte[] previous = new byte[0];
            int done = 0;
            byte counter = 1;
            while (done < length)
            {
                MemoryStream block = new MemoryStream();
                block.Write(previous, 0, previous.Length);
                block.Write(info, 0, info.Length);
                block.WriteByte(counter++);
                previous = Digest.HmacSha256(prk, block.ToArray());
                int take = Math.Min(previous.Length, length - done);
                Buffer.BlockCopy(previous, 0, okm, done, take);
                done += take;
            }
            return okm;
        }
    }

    /// SHA-1/256/512 and HMAC-SHA256 through CNG (bcrypt.dll). Not the framework's classes: since .NET 4.7 every one of them loads
    /// System.Core.dll (3.3 MB of private memory in a process that otherwise never needs it).
    public static class Digest
    {
        [DllImport("bcrypt.dll", CharSet = CharSet.Unicode)] static extern uint BCryptOpenAlgorithmProvider(out IntPtr alg, string id, string impl, uint flags);
        [DllImport("bcrypt.dll")] static extern uint BCryptCloseAlgorithmProvider(IntPtr alg, uint flags);
        [DllImport("bcrypt.dll")] static extern uint BCryptCreateHash(IntPtr alg, out IntPtr hash, IntPtr hashObject, int hashObjectSize, byte[] secret, int secretSize, uint flags);
        [DllImport("bcrypt.dll")] static extern uint BCryptHashData(IntPtr hash, byte[] input, int size, uint flags);
        [DllImport("bcrypt.dll")] static extern uint BCryptFinishHash(IntPtr hash, byte[] output, int size, uint flags);
        [DllImport("bcrypt.dll")] static extern uint BCryptDestroyHash(IntPtr hash);

        static byte[] Run(string algorithm, int size, byte[] key, byte[] data)
        {
            IntPtr alg;
            if (BCryptOpenAlgorithmProvider(out alg, algorithm, null, key != null ? 8u : 0u) != 0) throw new CryptographicException("hash");
            IntPtr hash = IntPtr.Zero;
            try
            {
                byte[] secret = key == null ? null : key.Length == 0 ? new byte[size] : key; // an empty HMAC key is the same as zeros
                if (BCryptCreateHash(alg, out hash, IntPtr.Zero, 0, secret, secret == null ? 0 : secret.Length, 0) != 0) throw new CryptographicException("hash");
                if (BCryptHashData(hash, data, data.Length, 0) != 0) throw new CryptographicException("hash");
                byte[] output = new byte[size];
                if (BCryptFinishHash(hash, output, size, 0) != 0) throw new CryptographicException("hash");
                return output;
            }
            finally
            {
                if (hash != IntPtr.Zero) BCryptDestroyHash(hash);
                BCryptCloseAlgorithmProvider(alg, 0);
            }
        }

        public static byte[] Sha1(byte[] data) { return Run("SHA1", 20, null, data); }
        public static byte[] Sha256(byte[] data) { return Run("SHA256", 32, null, data); }
        public static byte[] Sha512(byte[] data) { return Run("SHA512", 64, null, data); }
        public static byte[] HmacSha256(byte[] key, byte[] data) { return Run("SHA256", 32, key, data); }
    }

    /// AES-256-GCM through CNG (bcrypt.dll): 12-byte nonce, 16-byte tag, no associated data.
    public static class Gcm
    {
        [StructLayout(LayoutKind.Sequential)]
        struct AuthInfo
        {
            public int cbSize, dwInfoVersion;
            public IntPtr pbNonce; public int cbNonce;
            public IntPtr pbAuthData; public int cbAuthData;
            public IntPtr pbTag; public int cbTag;
            public IntPtr pbMacContext; public int cbMacContext;
            public int cbAAD; public long cbData; public int dwFlags;
        }

        [DllImport("bcrypt.dll", CharSet = CharSet.Unicode)] static extern uint BCryptOpenAlgorithmProvider(out IntPtr alg, string id, string impl, uint flags);
        [DllImport("bcrypt.dll")] static extern uint BCryptCloseAlgorithmProvider(IntPtr alg, uint flags);
        [DllImport("bcrypt.dll", CharSet = CharSet.Unicode)] static extern uint BCryptSetProperty(IntPtr obj, string property, byte[] input, int size, uint flags);
        [DllImport("bcrypt.dll")] static extern uint BCryptGenerateSymmetricKey(IntPtr alg, out IntPtr key, IntPtr keyObject, int keyObjectSize, byte[] secret, int secretSize, uint flags);
        [DllImport("bcrypt.dll")] static extern uint BCryptDestroyKey(IntPtr key);
        [DllImport("bcrypt.dll")] static extern uint BCryptEncrypt(IntPtr key, byte[] input, int inputSize, ref AuthInfo info, byte[] iv, int ivSize, byte[] output, int outputSize, out int result, uint flags);
        [DllImport("bcrypt.dll")] static extern uint BCryptDecrypt(IntPtr key, byte[] input, int inputSize, ref AuthInfo info, byte[] iv, int ivSize, byte[] output, int outputSize, out int result, uint flags);

        static IntPtr Key(byte[] key, out IntPtr alg)
        {
            alg = IntPtr.Zero;
            IntPtr handle = IntPtr.Zero;
            if (BCryptOpenAlgorithmProvider(out alg, "AES", null, 0) != 0) throw new CryptographicException("aes");
            byte[] mode = Encoding.Unicode.GetBytes("ChainingModeGCM\0");
            if (BCryptSetProperty(alg, "ChainingMode", mode, mode.Length, 0) != 0 || BCryptGenerateSymmetricKey(alg, out handle, IntPtr.Zero, 0, key, key.Length, 0) != 0)
            {
                BCryptCloseAlgorithmProvider(alg, 0);
                throw new CryptographicException("gcm");
            }
            return handle;
        }

        /// ciphertext || tag.
        public static byte[] Seal(byte[] key, byte[] nonce, byte[] plain)
        {
            IntPtr alg, handle = Key(key, out alg);
            GCHandle n = GCHandle.Alloc(nonce, GCHandleType.Pinned);
            byte[] tag = new byte[16];
            GCHandle t = GCHandle.Alloc(tag, GCHandleType.Pinned);
            try
            {
                AuthInfo info = new AuthInfo();
                info.cbSize = Marshal.SizeOf(typeof(AuthInfo)); info.dwInfoVersion = 1;
                info.pbNonce = n.AddrOfPinnedObject(); info.cbNonce = nonce.Length;
                info.pbTag = t.AddrOfPinnedObject(); info.cbTag = 16;
                byte[] cipher = new byte[plain.Length];
                int written;
                if (BCryptEncrypt(handle, plain, plain.Length, ref info, null, 0, cipher, cipher.Length, out written, 0) != 0) throw new CryptographicException("seal");
                byte[] all = new byte[cipher.Length + 16];
                Buffer.BlockCopy(cipher, 0, all, 0, cipher.Length);
                Buffer.BlockCopy(tag, 0, all, cipher.Length, 16);
                return all;
            }
            finally { n.Free(); t.Free(); BCryptDestroyKey(handle); BCryptCloseAlgorithmProvider(alg, 0); }
        }

        /// The plain bytes, or null when the tag does not match.
        public static byte[] Open(byte[] key, byte[] nonce, byte[] frame)
        {
            if (frame == null || frame.Length < 16) return null;
            IntPtr alg, handle = Key(key, out alg);
            byte[] cipher = new byte[frame.Length - 16];
            byte[] tag = new byte[16];
            Buffer.BlockCopy(frame, 0, cipher, 0, cipher.Length);
            Buffer.BlockCopy(frame, cipher.Length, tag, 0, 16);
            GCHandle n = GCHandle.Alloc(nonce, GCHandleType.Pinned);
            GCHandle t = GCHandle.Alloc(tag, GCHandleType.Pinned);
            try
            {
                AuthInfo info = new AuthInfo();
                info.cbSize = Marshal.SizeOf(typeof(AuthInfo)); info.dwInfoVersion = 1;
                info.pbNonce = n.AddrOfPinnedObject(); info.cbNonce = nonce.Length;
                info.pbTag = t.AddrOfPinnedObject(); info.cbTag = 16;
                byte[] plain = new byte[cipher.Length];
                int written;
                return BCryptDecrypt(handle, cipher, cipher.Length, ref info, null, 0, plain, plain.Length, out written, 0) == 0 ? plain : null;
            }
            finally { n.Free(); t.Free(); BCryptDestroyKey(handle); BCryptCloseAlgorithmProvider(alg, 0); }
        }
    }

    // =============================================================== sealing (the link core, shared/link/seal.ts)

    /// The helper's per-session box key and the one cipher of a sealed 'pair' request (counters: one message each way).
    public sealed class PairBox
    {
        public const string PairInfo = "wf-relay-pair-v1";
        readonly byte[] priv = new byte[32];
        public readonly byte[] Pub;
        public readonly string PubText;

        public PairBox()
        {
            using (RandomNumberGenerator rng = new RNGCryptoServiceProvider()) rng.GetBytes(priv);
            Pub = X25519.Public(priv);
            PubText = B64.Enc(Pub);
        }

        /// The cipher for a sender's ephemeral key `e`, or null when `e` is malformed.
        public PairCipher FromSender(string e, string info)
        {
            try
            {
                if (e == null || e.Length > 64) return null;
                byte[] eRaw = B64.Dec(e);
                if (eRaw.Length != 32) return null;
                byte[] shared = X25519.Scalar(priv, eRaw);
                if (X25519.AllZero(shared)) return null;
                byte[] salt = new byte[64];
                Buffer.BlockCopy(eRaw, 0, salt, 0, 32);
                Buffer.BlockCopy(Pub, 0, salt, 32, 32);
                byte[] okm = Kdf.Hkdf(shared, salt, Encoding.UTF8.GetBytes(info), 64);
                byte[] toOwner = new byte[32], toOpener = new byte[32];
                Buffer.BlockCopy(okm, 0, toOwner, 0, 32);
                Buffer.BlockCopy(okm, 32, toOpener, 0, 32);
                return new PairCipher(toOpener, toOwner);
            }
            catch (Exception) { return null; }
        }
    }

    public sealed class PairCipher
    {
        readonly byte[] sendKey, receiveKey;
        long sent, received;
        public PairCipher(byte[] sendKey, byte[] receiveKey) { this.sendKey = sendKey; this.receiveKey = receiveKey; }

        static byte[] Nonce(long counter)
        {
            byte[] n = new byte[12];
            for (int i = 0; i < 8; i++) n[11 - i] = (byte)(counter >> (8 * i));
            return n;
        }

        public byte[] Seal(byte[] plain) { return Gcm.Seal(sendKey, Nonce(sent++), plain); }

        public byte[] Open(byte[] frame)
        {
            if (frame == null || frame.Length < 16) return null;
            byte[] plain = Gcm.Open(receiveKey, Nonce(received), frame);
            if (plain != null) received++;
            return plain;
        }

        /// The JSON body of a sealed text, or null (too long, tampered, not JSON).
        public object OpenJson(string sealedText)
        {
            if (sealedText == null || sealedText.Length > 22000) return null;
            try
            {
                byte[] plain = Open(B64.Dec(sealedText));
                return plain == null ? null : MiniJson.Parse(Encoding.UTF8.GetString(plain));
            }
            catch (Exception) { return null; }
        }

        public string SealText(string json) { return B64.Enc(Seal(Encoding.UTF8.GetBytes(json))); }
    }

    // =============================================================== the file and the decision

    public sealed class WakePin { public string Fp; public byte[] Pub; }

    public sealed class WakeFile
    {
        public string Relay;
        public byte[] Seed;
        public string PubText;
        public byte[] Pub;
        public string Fp;
        public List<WakePin> Pins = new List<WakePin>();

        /// Somebody could wake this PC: a meeting server (Relay is null while none is set) and a device of mine (wake-sign.ts wakeable).
        public bool Wakeable { get { return Relay != null && Pins.Count > 0; } }
    }

    public static class WakeRules
    {
        public const long FreshMs = 60000;
        public const int MaxPins = 64;
        public const int MaxFileBytes = 64 * 1024;
        static readonly byte[] Pkcs8Prefix = new byte[] { 0x30, 0x2e, 0x02, 0x01, 0x00, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x04, 0x22, 0x04, 0x20 };

        public static string FingerprintOf(byte[] pub)
        {
            return B64.Hex(Digest.Sha256(pub));
        }

        /// The 9-digit Remote ID of a fingerprint (apps/desktop/src/runtime/remote/id.ts remoteIdOf: 8 digits of its hash + a Luhn check digit).
        public static string RemoteIdOf(string fingerprint)
        {
            byte[] d = Digest.Sha256(Encoding.UTF8.GetBytes("wf-remote-id-v1|" + fingerprint.ToLowerInvariant()));
            ulong n = ((ulong)d[0] << 24 | (ulong)d[1] << 16 | (ulong)d[2] << 8 | d[3]) * 4UL + (ulong)(d[4] & 3);
            string payload = n.ToString(CultureInfo.InvariantCulture).PadLeft(10, '0');
            payload = payload.Substring(payload.Length - 8);
            int sum = 0;
            for (int i = 0; i < payload.Length; i++)
            {
                int digit = payload[payload.Length - 1 - i] - '0';
                if (i % 2 == 0) { digit *= 2; if (digit > 9) digit -= 9; }
                sum += digit;
            }
            return payload + ((10 - sum % 10) % 10).ToString(CultureInfo.InvariantCulture);
        }

        static bool IsFp(string s)
        {
            if (s == null || s.Length != 64) return false;
            foreach (char c in s) if (!((c >= '0' && c <= '9') || (c >= 'a' && c <= 'f'))) return false;
            return true;
        }

        static byte[] Key32(object value)
        {
            string s = value as string;
            if (s == null || s.Length > 64 || !B64.Charset(s)) return null;
            try { byte[] raw = B64.Dec(s); return raw.Length == 32 ? raw : null; } catch (Exception) { return null; }
        }

        /// ^wss?://\S{1,300}$
        public static bool IsRelayUrl(string s)
        {
            if (s == null) return false;
            int at = s.StartsWith("wss://", StringComparison.Ordinal) ? 6 : s.StartsWith("ws://", StringComparison.Ordinal) ? 5 : -1;
            if (at < 0) return false;
            int rest = s.Length - at;
            if (rest < 1 || rest > 300) return false;
            for (int i = at; i < s.Length; i++) if (char.IsWhiteSpace(s[i])) return false;
            return true;
        }

        /// The helper's file as far as it is valid (null: no wake helper for this PC); without a meeting server or pins it still counts
        /// (WakeFile.Wakeable). Same rules as wake-sign.ts parseWakeFile; on top the private key must be Ed25519 and belong to the public key it names.
        public static WakeFile Parse(string text)
        {
            if (text == null || text.Length > MaxFileBytes) return null;
            Dictionary<string, object> map;
            try { map = MiniJson.Parse(text) as Dictionary<string, object>; } catch (Exception) { return null; }
            if (map == null) return null;
            double? version = MiniJson.Num(map, "v");
            string relay = MiniJson.Str(map, "relay");
            if (version != 1 || (map.ContainsKey("relay") && !IsRelayUrl(relay))) return null;
            object keyObject;
            Dictionary<string, object> key = map.TryGetValue("key", out keyObject) ? keyObject as Dictionary<string, object> : null;
            if (key == null) return null;
            object pubObject;
            key.TryGetValue("pub", out pubObject);
            byte[] pub = Key32(pubObject);
            string pkcs8 = MiniJson.Str(key, "pkcs8");
            if (pub == null || pkcs8 == null || pkcs8.Length > 200) return null;
            byte[] der;
            try { der = Convert.FromBase64String(pkcs8); } catch (Exception) { return null; }
            if (der.Length != 48) return null;
            for (int i = 0; i < Pkcs8Prefix.Length; i++) if (der[i] != Pkcs8Prefix[i]) return null;
            byte[] seed = new byte[32];
            Buffer.BlockCopy(der, 16, seed, 0, 32);
            byte[] derived = Ed25519.PublicKey(seed);
            if (!SameBytes(derived, pub)) return null;
            object pinsObject;
            List<object> pinList = map.TryGetValue("pins", out pinsObject) ? pinsObject as List<object> : null;
            if (pinList == null) return null;
            WakeFile file = new WakeFile();
            file.Relay = relay; file.Seed = seed; file.Pub = pub; file.PubText = B64.Enc(pub); file.Fp = FingerprintOf(pub);
            foreach (object item in pinList)
            {
                Dictionary<string, object> pin = item as Dictionary<string, object>;
                if (pin == null) continue;
                string fp = MiniJson.Str(pin, "fp");
                object pinPub;
                pin.TryGetValue("pub", out pinPub);
                byte[] raw = Key32(pinPub);
                if (!IsFp(fp) || raw == null || FingerprintOf(raw) != fp) continue;
                WakePin entry = new WakePin();
                entry.Fp = fp; entry.Pub = raw;
                file.Pins.Add(entry);
                if (file.Pins.Count >= MaxPins) break;
            }
            return file;
        }

        public static bool SameBytes(byte[] a, byte[] b)
        {
            if (a == null || b == null || a.Length != b.Length) return false;
            int diff = 0;
            for (int i = 0; i < a.Length; i++) diff |= a[i] ^ b[i];
            return diff == 0;
        }

        /// What a waker signs (shared/model/wake.ts wakeText). `auto`: no person asked for this wake.
        public static string WakeText(string wakeFp, string box, string at, string nonce, bool auto) { return "wf-wake-v1|" + wakeFp + "|" + box + "|" + at + "|" + nonce + (auto ? "|auto" : ""); }

        /// The PC that sent this wake asked by itself (wake-sign.ts byItself): it may start a company that rests, not one that was closed.
        public static bool ByItself(object body)
        {
            Dictionary<string, object> o = body as Dictionary<string, object>;
            object flag;
            return o != null && o.TryGetValue("auto", out flag) && flag is bool && (bool)flag;
        }

        static bool NonceOk(string nonce)
        {
            if (nonce == null || nonce.Length < 16 || nonce.Length > 64) return false;
            return B64.Charset(nonce);
        }

        /// The helper's check (wake-sign.ts checkWake): a wake body from the relay's sender `from`, signed by that pin's key over this
        /// session (`wakeFp`, `box`), fresh, with a nonce not seen before. Records the nonce when it passes. `seen`: nonce -> time.
        public static bool Check(object body, string from, IList<WakePin> pins, string wakeFp, string box, long nowMs, Dictionary<string, long> seen)
        {
            Dictionary<string, object> o = body as Dictionary<string, object>;
            if (o == null || from == null) return false;
            WakePin pin = null;
            foreach (WakePin candidate in pins) if (string.Equals(candidate.Fp, from, StringComparison.Ordinal)) { pin = candidate; break; }
            if (pin == null || MiniJson.Str(o, "op") != "wake") return false;
            double? at = MiniJson.Num(o, "at");
            if (at == null || double.IsNaN(at.Value) || double.IsInfinity(at.Value) || Math.Abs(nowMs - at.Value) > FreshMs) return false;
            string nonce = MiniJson.Str(o, "nonce");
            string sig = MiniJson.Str(o, "sig");
            if (!NonceOk(nonce) || seen.ContainsKey(nonce)) return false;
            if (sig == null || sig.Length > 128 || !B64.Charset(sig)) return false;
            byte[] sigBytes;
            try { sigBytes = B64.Dec(sig); } catch (Exception) { return false; }
            byte[] text = Encoding.UTF8.GetBytes(WakeText(wakeFp, box, MiniJson.Number(at.Value), nonce, ByItself(body)));
            if (!Ed25519.Verify(pin.Pub, text, sigBytes)) return false;
            Prune(seen, nowMs);
            seen[nonce] = nowMs;
            return true;
        }

        const int MaxSeen = 256;

        static void Prune(Dictionary<string, long> seen, long nowMs)
        {
            if (seen.Count < 32) return;
            List<string> old = new List<string>();
            foreach (KeyValuePair<string, long> pair in seen) if (nowMs - pair.Value > 3 * FreshMs) old.Add(pair.Key);
            foreach (string key in old) seen.Remove(key);
            if (seen.Count >= MaxSeen) seen.Clear(); // only a pinned sender can fill this, and then the 30 s hold after an accepted wake and the nonce window still bound it
        }
    }

    /// A token bucket: `burst` immediately, then one more every `refillMs`.
    public sealed class Throttle
    {
        readonly int burst;
        readonly long refillMs;
        double tokens;
        long last;
        bool started;

        public Throttle(int burst, long refillMs) { this.burst = burst; this.refillMs = refillMs; tokens = burst; }

        public bool Take(long nowMs)
        {
            if (!started) { started = true; last = nowMs; }
            long elapsed = Math.Max(0, nowMs - last);
            last = nowMs;
            tokens = Math.Min(burst, tokens + (double)elapsed / refillMs);
            if (tokens < 1) return false;
            tokens -= 1;
            return true;
        }
    }

    /// One connection's decisions (sleeper.ts Sleeper.control/pair): what to answer to a frame of the meeting server, and whether a
    /// wake was taken. Pure: no socket, no process, no file.
    public sealed class WakeCore
    {
        public const long HoldAfterWakeMs = 30000;
        /// The answer to a wake a PC sent by itself while the company does not rest (sleeper.ts CLOSED).
        const string Closed = "{\"ok\":false,\"error\":{\"code\":\"closed\",\"message\":\"Autark was closed there, so only a person starts it.\"}}";
        readonly WakeFile file;
        readonly Func<long> now;
        readonly Action<string> log;
        readonly Func<bool> rests;
        readonly Dictionary<string, long> seen = new Dictionary<string, long>();
        readonly Throttle throttle = new Throttle(6, 5000);
        PairBox box = new PairBox();
        long lastWake = -1;

        public volatile bool Ready;
        public int Dropped;
        int probeRef;

        /// `rests`: whether the company rests right now, asked at each wake that carries the mark.
        public WakeCore(WakeFile file, Func<long> now, Action<string> log, Func<bool> rests) { this.file = file; this.now = now; this.log = log ?? (s => { }); this.rests = rests; }

        /// A new connection: a new box key (the old session's wakes no longer verify) and not ready until the server says so.
        public void NewSession() { box = new PairBox(); Ready = false; }

        public string BoxText { get { return box.PubText; } }

        /// A message the meeting server answers at once and without a side effect (relay.ts find: the asker itself is never listed, so
        /// 'found' comes back empty; a refused one comes back as 'error'): a 'find' of this helper's own Remote ID. Any answer re-arms the watchdog.
        public string ProbeFrame()
        {
            int reference = Interlocked.Increment(ref probeRef) & 0x3fffffff;
            return "{\"t\":\"find\",\"ref\":" + reference.ToString(CultureInfo.InvariantCulture) + ",\"id\":\"" + WakeRules.RemoteIdOf(file.Fp) + "\"}";
        }

        string Sign(string text) { return B64.Enc(Ed25519.Sign(file.Seed, Encoding.UTF8.GetBytes(text))); }

        /// The text to send back (or null), for one text frame from the meeting server. `wake` is true when a valid wake was taken: the
        /// caller sends the answer, then starts the app once. `restOnly` carries the automatic wake restriction into that start.
        public string OnFrame(string text, out bool wake, out bool restOnly)
        {
            wake = restOnly = false;
            Dictionary<string, object> frame;
            try { frame = MiniJson.Parse(text) as Dictionary<string, object>; } catch (Exception) { return null; }
            if (frame == null) return null;
            string type = MiniJson.Str(frame, "t");
            if (type == "challenge")
            {
                string n = MiniJson.Str(frame, "n");
                if (n == null || n.Length > 64) return null;
                return "{\"t\":\"hello\",\"v\":1,\"pub\":" + MiniJson.Quote(file.PubText) + ",\"sig\":" + MiniJson.Quote(Sign("wf-relay-v1|hello|" + n))
                    + ",\"box\":" + MiniJson.Quote(box.PubText) + ",\"boxSig\":" + MiniJson.Quote(Sign("wf-relay-v1|box|" + box.PubText)) + ",\"peers\":[],\"findable\":true}";
            }
            if (type == "ready") { Ready = true; log("waiting for a wake at the meeting server"); return null; }
            if (type == "pair") return Pair(frame, out wake, out restOnly);
            return null;
        }

        string Pair(Dictionary<string, object> frame, out bool wake, out bool restOnly)
        {
            wake = restOnly = false;
            long t = now();
            string from = MiniJson.Str(frame, "from");
            bool pinned = false;
            if (from != null) foreach (WakePin pin in file.Pins) if (string.Equals(pin.Fp, from, StringComparison.Ordinal)) { pinned = true; break; }
            string e = MiniJson.Str(frame, "e"), c = MiniJson.Str(frame, "c");
            // Everything that is no real wake is dropped without an answer: not from a pin, not throttled in, not opened, not signed.
            if (!pinned || e == null || c == null || (lastWake >= 0 && t - lastWake < HoldAfterWakeMs) || !throttle.Take(t)) { Dropped++; return null; }
            PairCipher cipher = box.FromSender(e, PairBox.PairInfo);
            object body = cipher == null ? null : cipher.OpenJson(c);
            if (body == null || !WakeRules.Check(body, from, file.Pins, file.Fp, box.PubText, t, seen)) { Dropped++; return null; }
            restOnly = WakeRules.ByItself(body);
            wake = !restOnly || rests();
            if (wake && !restOnly) lastWake = t;
            log(wake ? "woken by a linked PC: starting the app" : "a linked PC asked by itself, and this company was closed: it stays closed");
            object reference;
            frame.TryGetValue("ref", out reference);
            return "{\"t\":\"pairReply\"" + (frame.ContainsKey("ref") ? ",\"ref\":" + MiniJson.Write(reference) : "") + ",\"c\":" + MiniJson.Quote(cipher.SealText(wake ? "{\"ok\":true}" : Closed)) + "}";
        }
    }

    // =============================================================== the helper's own life (sleeper-life.ts)

    public sealed class RunStateFile
    {
        public string State;
        public double? At, Pid;
        public string By;
        public double? Fails; // unexpected ends in a row the app counted at its starts
        public bool Awake; // a rest on a PC the person set to stay awake

        public static RunStateFile Parse(string text)
        {
            Dictionary<string, object> map;
            try { map = MiniJson.Parse(text) as Dictionary<string, object>; } catch (Exception) { return null; }
            if (map == null) return null;
            RunStateFile state = new RunStateFile();
            state.State = MiniJson.Str(map, "state");
            state.At = MiniJson.Num(map, "at");
            state.Pid = MiniJson.Num(map, "pid");
            state.By = MiniJson.Str(map, "by");
            state.Fails = MiniJson.Num(map, "fails");
            object flag;
            state.Awake = map.TryGetValue("awake", out flag) && flag is bool && (bool)flag;
            return state;
        }
    }

    /// When to start the company (now or later) and why: "open" work or a "due" time.
    public sealed class Need
    {
        public readonly double At;
        public readonly string Why;
        public Need(double at, string why) { At = at; Why = why; }
    }

    public static class Life
    {
        /// The longest single timer: timers stand still while the PC sleeps and the clock does not, so the helper looks at the clock
        /// again this often and a time that came during the sleep starts the company at most this long after it.
        public const long DueTickMs = 60000;
        public const long PersonSettleMs = 5 * 60000;
        public const long UpdateGraceMs = 10 * 60000;
        public const int CrashEnds = 3;
        public const long CrashWindowMs = 30 * 60000;
        public const long ClockSlipMs = 24 * 60 * 60000;

        /// run-state.json says 'running' and its process is alive (no pid at all counts as running).
        public static bool AppRunning(RunStateFile state, Func<long, bool> alive)
        {
            if (state == null || state.State != "running") return false;
            return state.Pid == null || alive((long)state.Pid.Value);
        }

        /// The app ended because its company stands still (sleeper-life.ts resting); an unreadable run state is no rest.
        public static bool Resting(RunStateFile run) { return run != null && run.State == "quit" && run.By == "rest"; }

        /// This PC is held awake for a resting company: the person set it to stay awake, and it is not on battery (`acLine`: 0 = battery,
        /// 1 = mains, anything else = unknown and counts as mains, as in runtime/day/keep-awake.ts).
        public static bool HoldAwake(RunStateFile run, int acLine) { return Resting(run) && run.Awake && acLine != 0; }

        /// sleeper.json names another live helper.
        public static bool OtherHelper(long? markPid, long self, Func<long, bool> alive) { return markPid != null && markPid.Value != self && alive(markPid.Value); }

        static double? Time(double? value) { return value != null && !double.IsNaN(value.Value) && !double.IsInfinity(value.Value) ? value : null; }
        static double Count(double? value) { return Math.Max(0, Math.Floor(Time(value) ?? 0)); }

        /// How long the start after `fails` unexpected ends in a row (CrashEnds or more) waits, from the last start on.
        public static double CrashHoldMs(double fails) { return CrashWindowMs * Math.Pow(2, Math.Min(fails - CrashEnds, 4)); }

        /// The unexpected ends in a row, the one just found among them (failsOf in company-need.ts).
        public static double FailsOf(RunStateFile run, double? stopped, long since)
        {
            if (run == null || stopped == null || stopped.Value < since) return 0; // it ended with the PC or the session
            if (run.State == "running") return Count(run.Fails) + 1;
            return run.State == "quit" && run.By == "launcher" ? Math.Max(Count(run.Fails), CrashEnds) : 0; // the launcher's own cap
        }

        /// When this company is needed, null = it stays closed: word for word needOf in shared/model/company-need.ts, where the reasons stand
        /// (the same cases run against both: company-need.test.ts and WakeHelperTests.cs). The caller has already seen that the app does not
        /// run. `work` is work-state.json, `nextDue` next-due.json's at (only without a work state), `since` when the person signed in or
        /// this PC started.
        public static Need NeedOf(Dictionary<string, object> work, double? nextDue, RunStateFile run, long now, long since)
        {
            double? marked = Time(run == null ? null : run.At);
            double? stopped = marked != null && marked.Value <= now ? marked : null; // a mark from the future (a clock set back) is no time to count from
            bool held = run != null && run.State == "quit" && run.By == "person" && marked != null && marked.Value >= since && marked.Value - now < ClockSlipMs;
            double from = Math.Max(now, HoldUntil(run, stopped, since));

            object flag;
            if (work != null && work.TryGetValue("open", out flag) && flag is bool && (bool)flag && !held) return new Need(from, "open");
            double? next = Time(work != null ? MiniJson.Num(work, "next") : nextDue);
            // due before the last start or quit: the running app had it already – unless its word is older than that time: it never got to it
            double? word = Time(work != null ? MiniJson.Num(work, "at") : null);
            bool fresh = next != null && (stopped == null ? next.Value > now : next.Value > stopped.Value || (word != null && word.Value < next.Value));
            Need due = fresh ? new Need(Math.Max(Math.Max(next.Value, from), held && stopped != null ? stopped.Value + PersonSettleMs : 0), "due") : null;
            if (!Resting(run) || work == null || (work.TryGetValue("removed", out flag) && flag is bool && (bool)flag)) return due;
            double? filesAt = Time(MiniJson.Num(work, "filesAt"));
            if (filesAt == null) return due;
            double at = Math.Max(filesAt.Value, from);
            return due != null && due.At <= at ? due : new Need(at, "files");
        }

        /// Until when nothing starts it: an update still installing, or too many unexpected ends in a row.
        static double HoldUntil(RunStateFile run, double? stopped, long since)
        {
            if (run == null || stopped == null) return 0;
            if (run.State == "quit" && run.By == "update") return stopped.Value + UpdateGraceMs;
            double fails = FailsOf(run, stopped, since);
            return fails < CrashEnds ? 0 : stopped.Value + CrashHoldMs(fails);
        }

        public static long DueDelay(double startAt, long now) { return (long)Math.Max(0, Math.Min(startAt - now, DueTickMs)); }

        /// The mark "Remove company" writes into a company's folder before it goes to the recycle bin (shared/model/companies.ts REMOVED_FILE).
        public const string RemovedFile = "company-removed.json";

        /// The company this helper waits for is gone: its data folder or its wake file is missing, or it is marked removed.
        public static bool CompanyGone(string dir, string wakeName, Func<string, bool> dirExists, Func<string, bool> fileExists)
        {
            if (string.IsNullOrEmpty(dir) || !dirExists(dir)) return true;
            return !fileExists(Path.Combine(dir, wakeName)) || fileExists(Path.Combine(dir, RemovedFile));
        }

        /// One command-line argument by the CommandLineToArgvW rules.
        public static string Quote(string arg)
        {
            if (arg == null) arg = "";
            if (arg.Length > 0 && arg.IndexOfAny(new char[] { ' ', '\t', '\n', '\v', '"' }) < 0) return arg;
            StringBuilder sb = new StringBuilder("\"");
            int i = 0;
            while (i < arg.Length)
            {
                int backslashes = 0;
                while (i < arg.Length && arg[i] == '\\') { backslashes++; i++; }
                if (i == arg.Length) { sb.Append('\\', backslashes * 2); break; }
                if (arg[i] == '"') { sb.Append('\\', backslashes * 2 + 1); sb.Append('"'); }
                else { sb.Append('\\', backslashes); sb.Append(arg[i]); }
                i++;
            }
            return sb.Append('"').ToString();
        }
    }

    // =============================================================== the meeting server's last address (twin of runtime/devices/relay-address.ts)
    // 12.1.8 (23.12.2026): on a notebook whose VPN's name server did not answer, every lookup of the meeting server failed after 7 to 12 s
    // while its IP address answered in 0.2 s, so no wake could reach it. The addresses of a connection that worked stay in
    // <data>\relay-address.json; when a lookup fails, or has given nothing after 2 s, the connection goes to those – only for the host they
    // were kept for. Only the lookup is replaced: the TLS name and the certificate check stay on the host name.

    public static class RelayAddress
    {
        public const string FileName = "relay-address.json";
        /// A lookup gets this long before the kept addresses are tried.
        public const int WaitMs = 2000;
        /// The same after an attempt at the kept addresses that did not connect: the server may have moved and the lookup only be slow.
        public const int PatientMs = 8000;
        const int Max = 8, Inet = 2, Inet6 = 23;
        const long FreshMs = 24 * 60 * 60000;

        [DllImport("ws2_32.dll")] static extern int WSAStartup(ushort version, byte[] data);
        [DllImport("ws2_32.dll", CharSet = CharSet.Unicode)] static extern int GetAddrInfoW(string node, string service, IntPtr hints, out IntPtr result);
        [DllImport("ws2_32.dll")] static extern void FreeAddrInfoW(IntPtr info);
        [DllImport("ws2_32.dll", CharSet = CharSet.Unicode)] static extern int InetPtonW(int family, string text, byte[] address);
        [DllImport("ws2_32.dll", CharSet = CharSet.Unicode)] static extern IntPtr InetNtopW(int family, byte[] address, StringBuilder text, IntPtr size);

        public static bool IsAddress(string text)
        {
            return !string.IsNullOrEmpty(text) && text.IndexOf('%') < 0 && (InetPtonW(Inet, text, new byte[16]) == 1 || InetPtonW(Inet6, text, new byte[16]) == 1);
        }

        /// The addresses kept for `host`; none when the file is missing, broken or another host's.
        public static List<string> Kept(Dictionary<string, object> file, string host)
        {
            List<string> kept = new List<string>();
            object value;
            if (file == null || MiniJson.Num(file, "v") != 1 || string.IsNullOrEmpty(host) || MiniJson.Str(file, "host") != host || !file.TryGetValue("addresses", out value)) return kept;
            List<object> list = value as List<object>;
            if (list == null) return kept;
            foreach (object entry in list) if (kept.Count < Max && IsAddress(entry as string)) kept.Add((string)entry);
            return kept;
        }

        /// What the file should list now, the one that connected first; null when it says so already. `found`: the lookup's answer, if any.
        public static List<string> ToKeep(List<string> kept, string worked, List<string> found)
        {
            if (!IsAddress(worked)) return null;
            List<string> list = new List<string>();
            list.Add(worked);
            foreach (string address in found) if (list.Count < Max && address != worked && IsAddress(address)) list.Add(address);
            bool known = kept.Contains(worked);
            if (found.Count > 0) known = known && kept.Count == list.Count && list.TrueForAll(kept.Contains);
            return known ? null : list;
        }

        /// The list to write after a connection to `host` that worked at `remote`: something changed, or the file is older than a day (its `at`
        /// tells when the addresses last worked); null = nothing to write.
        public static List<string> Update(Dictionary<string, object> file, string host, string remote, List<string> found, long now)
        {
            if (!IsAddress(remote)) return null;
            List<string> kept = Kept(file, host);
            double? at = MiniJson.Num(file, "at");
            return ToKeep(kept, remote, found) ?? (at != null && now - at.Value < FreshMs ? null : kept);
        }

        public static string Json(string host, List<string> addresses, long at)
        {
            StringBuilder sb = new StringBuilder("{\"v\":1,\"host\":").Append(MiniJson.Quote(host)).Append(",\"addresses\":[");
            for (int i = 0; i < addresses.Count; i++) sb.Append(i > 0 ? "," : "").Append(MiniJson.Quote(addresses[i]));
            return sb.Append("],\"at\":").Append(MiniJson.Number(at)).Append("}\n").ToString();
        }

        /// The address in a SOCKADDR as text (an IPv4 one inside IPv6 as IPv4), null when it holds none.
        public static string Text(byte[] sockaddr, int offset)
        {
            if (offset + 24 > sockaddr.Length) return null;
            int family = sockaddr[offset] | sockaddr[offset + 1] << 8;
            if (family != Inet && family != Inet6) return null;
            byte[] address = new byte[16];
            Array.Copy(sockaddr, offset + (family == Inet ? 4 : 8), address, 0, family == Inet ? 4 : 16);
            bool mapped = family == Inet6 && address[10] == 0xff && address[11] == 0xff;
            for (int i = 0; mapped && i < 10; i++) mapped = address[i] == 0;
            if (mapped) { Array.Copy(address, 12, address, 0, 4); family = Inet; }
            StringBuilder text = new StringBuilder(64);
            return InetNtopW(family, address, text, (IntPtr)text.Capacity) == IntPtr.Zero ? null : text.ToString();
        }

        /// The name lookup of Windows; it takes as long as it takes (WinHTTP's own time limit for it does not hold for a synchronous request).
        public static List<string> Lookup(string host)
        {
            List<string> found = new List<string>();
            WSAStartup(0x0202, new byte[512]);
            IntPtr first;
            if (GetAddrInfoW(host, null, IntPtr.Zero, out first) != 0) return found;
            try
            {
                // ADDRINFOW: four ints, ai_addrlen (as wide as a pointer), then the pointers ai_canonname, ai_addr, ai_next
                for (IntPtr at = first; at != IntPtr.Zero; at = Marshal.ReadIntPtr(at, 16 + 3 * IntPtr.Size))
                {
                    int length = Marshal.ReadInt32(at, 16);
                    IntPtr address = Marshal.ReadIntPtr(at, 16 + 2 * IntPtr.Size);
                    if (address == IntPtr.Zero || length < 16 || length > 128) continue;
                    byte[] bytes = new byte[128];
                    Marshal.Copy(address, bytes, 0, length);
                    string text = Text(bytes, 0);
                    if (text != null && !found.Contains(text)) found.Add(text);
                }
            }
            finally { FreeAddrInfoW(first); }
            return found;
        }

        /// The addresses to connect to; none = by the name. Without kept ones that is always the name. `found` is the lookup's answer, `cut`
        /// that it had given nothing in time. `stop` ends the wait early.
        public static List<string> Choose(string host, List<string> kept, int waitMs, WaitHandle stop, Func<string, List<string>> lookup, out List<string> found, out bool cut)
        {
            found = new List<string>();
            cut = false;
            if (kept.Count == 0) return new List<string>();
            List<string> answer = null;
            ManualResetEvent done = new ManualResetEvent(false); // left to the collector: a lookup that hangs sets it long after this returned
            Thread asking = new Thread(delegate () { try { answer = lookup(host); } catch (Exception) { /* no answer */ } done.Set(); }, 128 * 1024);
            asking.IsBackground = true;
            asking.Start();
            int first = WaitHandle.WaitAny(stop == null ? new WaitHandle[] { done } : new WaitHandle[] { done, stop }, waitMs);
            if (first == 1) return new List<string>();
            cut = first == WaitHandle.WaitTimeout;
            if (cut || answer == null || answer.Count == 0) return kept;
            found = answer;
            return new List<string>();
        }
    }

    // =============================================================== WebSocket client (WinHTTP)
    // Why WinHTTP and not System.Net: the first System.Net class (Socket, TcpClient, SslStream) starts the framework's trace
    // configuration, which loads System.Configuration, System.Xml and System.Core – about 5 MB of private memory in a process that
    // otherwise never needs them. winhttp.dll does TLS, the HTTP upgrade, the framing, ping/pong (it answers the server's pings and
    // sends its own every 30 s, which also finds a dead connection) and the close handshake. No proxy (the Node helper takes one from
    // the environment).

    public sealed class WsClosed : Exception
    {
        public readonly int Code;
        public WsClosed(int code) : base("closed " + code) { Code = code; }
    }

    public sealed class WsClient
    {
        public const int MaxPayload = 70 * 1024;

        [DllImport("winhttp.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern IntPtr WinHttpOpen(string agent, uint accessType, string proxy, string bypass, uint flags);
        [DllImport("winhttp.dll", SetLastError = true)] static extern bool WinHttpSetTimeouts(IntPtr handle, int resolve, int connect, int send, int receive);
        [DllImport("winhttp.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern IntPtr WinHttpConnect(IntPtr session, string server, ushort port, uint reserved);
        [DllImport("winhttp.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern IntPtr WinHttpOpenRequest(IntPtr connection, string verb, string path, string version, string referrer, IntPtr acceptTypes, uint flags);
        [DllImport("winhttp.dll", SetLastError = true)] static extern bool WinHttpSetOption(IntPtr handle, uint option, ref uint value, uint size);
        [DllImport("winhttp.dll", EntryPoint = "WinHttpSetOption", SetLastError = true)] static extern bool WinHttpSetOptionNone(IntPtr handle, uint option, IntPtr value, uint size);
        [DllImport("winhttp.dll", EntryPoint = "WinHttpSetOption", CharSet = CharSet.Unicode, SetLastError = true)] static extern bool WinHttpSetOptionText(IntPtr handle, uint option, string value, uint length);
        [DllImport("winhttp.dll", SetLastError = true)] static extern bool WinHttpQueryOption(IntPtr handle, uint option, byte[] value, ref uint size);
        [DllImport("winhttp.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern bool WinHttpSendRequest(IntPtr request, string headers, uint headersLength, IntPtr optional, uint optionalLength, uint totalLength, IntPtr context);
        [DllImport("winhttp.dll", SetLastError = true)] static extern bool WinHttpReceiveResponse(IntPtr request, IntPtr reserved);
        [DllImport("winhttp.dll", SetLastError = true)] static extern bool WinHttpQueryHeaders(IntPtr request, uint level, string name, ref uint buffer, ref uint length, IntPtr index);
        [DllImport("winhttp.dll", SetLastError = true)] static extern IntPtr WinHttpWebSocketCompleteUpgrade(IntPtr request, IntPtr context);
        [DllImport("winhttp.dll")] static extern bool WinHttpCloseHandle(IntPtr handle);
        [DllImport("winhttp.dll")] static extern uint WinHttpWebSocketSend(IntPtr socket, int type, byte[] buffer, uint length);
        [DllImport("winhttp.dll")] static extern uint WinHttpWebSocketReceive(IntPtr socket, byte[] buffer, uint length, out uint read, out int type);
        [DllImport("winhttp.dll")] static extern uint WinHttpWebSocketShutdown(IntPtr socket, ushort status, byte[] reason, uint length);
        [DllImport("winhttp.dll")] static extern uint WinHttpWebSocketQueryCloseStatus(IntPtr socket, out ushort status, byte[] reason, uint length, out uint reasonLength);

        const int Utf8Message = 2, BinaryMessage = 0, CloseBuffer = 4;

        IntPtr session, connection, socket;
        System.Threading.Timer watchdog;
        int readMs;
        volatile bool dead;
        /// The address this connection reached, null when Windows did not tell it.
        public string Remote;
        readonly object sendGate = new object();

        static IOException Fail(string what) { return new IOException("winhttp " + what + " " + Marshal.GetLastWin32Error()); }
        static bool SetNumber(IntPtr handle, uint option, uint value) { return WinHttpSetOption(handle, option, ref value, 4); }

        /// False once this Windows did not take an address of its own for a connection (older than Windows 10 21H1): by the name only, as before.
        public static volatile bool ByAddress = true;

        static void Split(string url, out bool secure, out string host, out int port, out string path)
        {
            secure = url.StartsWith("wss://", StringComparison.Ordinal);
            if (!secure && !url.StartsWith("ws://", StringComparison.Ordinal)) throw new IOException("address");
            string rest = url.Substring(secure ? 6 : 5);
            int slash = rest.IndexOf('/');
            string authority = slash < 0 ? rest : rest.Substring(0, slash);
            path = slash < 0 ? "/" : rest.Substring(slash);
            host = authority;
            port = secure ? 443 : 80;
            int colon = authority.LastIndexOf(':');
            if (colon > 0 && authority.IndexOf(']') < colon)
            {
                host = authority.Substring(0, colon);
                if (!int.TryParse(authority.Substring(colon + 1), NumberStyles.None, CultureInfo.InvariantCulture, out port) || port < 1 || port > 65535) throw new IOException("address");
            }
            host = host.Trim('[', ']');
            if (host.Length == 0) throw new IOException("address");
        }

        /// The host of a ws(s) address in small letters, without the brackets of an IPv6 one.
        public static string HostOf(string url)
        {
            bool secure;
            string host, path;
            int port;
            Split(url, out secure, out host, out port, out path);
            return host.ToLowerInvariant();
        }

        /// Connects (connect, TLS and the HTTP upgrade each take at most 10 s); afterwards the connection is dropped when
        /// no message arrives for `readMs` (protocol pings do not count – see the watchdog note at the top; the 30 s keep-alive pings
        /// of winhttp.dll find a dead connection sooner). With an `address` the connection goes there without a lookup and has 5 s to
        /// stand; the TLS name and the certificate check stay on the host of `url`.
        public static WsClient Connect(string url, string address, int readMs)
        {
            bool secure;
            string host, path;
            int port;
            Split(url, out secure, out host, out port, out path);

            WsClient client = new WsClient();
            client.readMs = readMs;
            try
            {
                client.session = WinHttpOpen("AutarkWakeHelper", 1u, null, null, 0);
                if (client.session == IntPtr.Zero) throw Fail("open");
                WinHttpSetTimeouts(client.session, 10000, address == null ? 10000 : 5000, 10000, 10000);
                if (secure && !SetNumber(client.session, 84u, 0x800u | 0x2000u)) SetNumber(client.session, 84u, 0x800u); // TLS 1.2 and 1.3 (84 = secure protocols)
                client.connection = WinHttpConnect(client.session, host, (ushort)port, 0);
                if (client.connection == IntPtr.Zero) throw Fail("connect");
                IntPtr request = WinHttpOpenRequest(client.connection, "GET", path, null, null, IntPtr.Zero, secure ? 0x00800000u : 0u);
                if (request == IntPtr.Zero) throw Fail("request");
                try
                {
                    if (!WinHttpSetOptionNone(request, 114u, IntPtr.Zero, 0)) throw Fail("upgrade option"); // 114 = upgrade to web socket
                    if (address != null && !WinHttpSetOptionText(request, 165u, address, (uint)address.Length)) ByAddress = false; // 165 = the address in place of a lookup
                    if (!WinHttpSendRequest(request, null, 0, IntPtr.Zero, 0, 0, IntPtr.Zero)) throw Fail("send");
                    if (!WinHttpReceiveResponse(request, IntPtr.Zero)) throw Fail("response");
                    uint status = 0, size = 4;
                    if (!WinHttpQueryHeaders(request, 19u | 0x20000000u, null, ref status, ref size, IntPtr.Zero) || status != 101) throw new IOException("upgrade refused");
                    // 93 = WINHTTP_CONNECTION_INFO: its size, then two SOCKADDR_STORAGE of 128 bytes, the local and the remote address
                    byte[] info = new byte[IntPtr.Size + 256];
                    info[0] = (byte)info.Length; info[1] = (byte)(info.Length >> 8);
                    uint length = (uint)info.Length;
                    if (WinHttpQueryOption(request, 93u, info, ref length)) client.Remote = RelayAddress.Text(info, IntPtr.Size + 128);
                    client.socket = WinHttpWebSocketCompleteUpgrade(request, IntPtr.Zero);
                    if (client.socket == IntPtr.Zero) throw Fail("upgrade");
                }
                finally { WinHttpCloseHandle(request); }
                SetNumber(client.socket, 116u, 30000u); // 116 = keep-alive ping interval
                SetNumber(client.socket, 6u, 0u);       // 6 = receive timeout: none once connected (the watchdog below and the pings decide)
                client.watchdog = new System.Threading.Timer(delegate { client.Abort(); }, null, readMs, Timeout.Infinite);
                return client;
            }
            catch (Exception) { client.Abort(); throw; }
        }

        /// The next text message (fragments joined) or null for something to ignore (binary); winhttp.dll answers pings itself. Throws
        /// WsClosed on a close frame and IOException on a dead or silent connection (any message re-arms the watchdog; a protocol ping
        /// is answered by winhttp.dll and never returned here).
        public string ReadText()
        {
            MemoryStream message = new MemoryStream();
            byte[] buffer = new byte[8192];
            while (true)
            {
                IntPtr handle = socket;
                if (handle == IntPtr.Zero) throw new IOException("closed");
                uint read;
                int type;
                uint error = WinHttpWebSocketReceive(handle, buffer, (uint)buffer.Length, out read, out type);
                if (error != 0) throw new IOException(dead ? "ended" : "receive " + error);
                try { watchdog.Change(readMs, Timeout.Infinite); } catch (Exception) { }
                if (type == CloseBuffer)
                {
                    ushort code;
                    uint reasonLength;
                    int status = WinHttpWebSocketQueryCloseStatus(handle, out code, new byte[123], 123, out reasonLength) == 0 ? code : 1005;
                    throw new WsClosed(status);
                }
                if (message.Length + read > MaxPayload) { Close(1009); throw new IOException("too large"); }
                message.Write(buffer, 0, (int)read);
                if (type == Utf8Message) return Encoding.UTF8.GetString(message.ToArray());
                if (type == BinaryMessage) return null;
            }
        }

        /// One sender at a time: the reading thread answers a wake while the probe timer sends its own message.
        public void SendText(string text)
        {
            byte[] bytes = Encoding.UTF8.GetBytes(text);
            lock (sendGate)
            {
                IntPtr handle = socket;
                if (handle == IntPtr.Zero) return;
                uint error = WinHttpWebSocketSend(handle, Utf8Message, bytes, (uint)bytes.Length);
                if (error != 0) throw new IOException("send " + error);
            }
        }

        /// A close frame (best effort), then the connection goes.
        public void Close(int code)
        {
            IntPtr handle = socket;
            if (handle != IntPtr.Zero) { try { WinHttpWebSocketShutdown(handle, (ushort)code, null, 0); } catch (Exception) { } }
            Abort();
        }

        public void Abort()
        {
            dead = true;
            try { if (watchdog != null) watchdog.Dispose(); } catch (Exception) { }
            IntPtr s = Interlocked.Exchange(ref socket, IntPtr.Zero);
            IntPtr c = Interlocked.Exchange(ref connection, IntPtr.Zero);
            IntPtr o = Interlocked.Exchange(ref session, IntPtr.Zero);
            if (s != IntPtr.Zero) WinHttpCloseHandle(s);
            if (c != IntPtr.Zero) WinHttpCloseHandle(c);
            if (o != IntPtr.Zero) WinHttpCloseHandle(o);
        }
    }


    // =============================================================== processes (Win32)

    static class Procs
    {
        const uint PROCESS_QUERY_LIMITED_INFORMATION = 0x1000;
        const uint STILL_ACTIVE = 259;
        [DllImport("kernel32.dll", SetLastError = true)] static extern IntPtr OpenProcess(uint access, bool inherit, uint pid);
        [DllImport("kernel32.dll", SetLastError = true)] static extern bool CloseHandle(IntPtr handle);
        [DllImport("kernel32.dll", SetLastError = true)] static extern bool GetExitCodeProcess(IntPtr process, out uint code);
        [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)] static extern bool QueryFullProcessImageName(IntPtr process, uint flags, StringBuilder name, ref int size);
        [DllImport("kernel32.dll")] static extern bool SetProcessWorkingSetSize(IntPtr process, IntPtr min, IntPtr max);
        [DllImport("kernel32.dll")] static extern IntPtr GetCurrentProcess();

        /// The process lives and its image is one of `images` (file names); an image that cannot be read counts as a match (like kill(pid, 0)).
        public static bool Alive(long pid, params string[] images)
        {
            if (pid <= 0 || pid > uint.MaxValue) return false;
            IntPtr process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, (uint)pid);
            if (process == IntPtr.Zero) return Marshal.GetLastWin32Error() == 5; // access denied: it lives
            try
            {
                uint code;
                if (!GetExitCodeProcess(process, out code) || code != STILL_ACTIVE) return false;
                StringBuilder name = new StringBuilder(1024);
                int size = name.Capacity;
                if (!QueryFullProcessImageName(process, 0, name, ref size)) return true;
                string image = Path.GetFileName(name.ToString());
                foreach (string wanted in images) if (string.Equals(image, wanted, StringComparison.OrdinalIgnoreCase)) return true;
                return false;
            }
            finally { CloseHandle(process); }
        }

        [DllImport("wtsapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern bool WTSQuerySessionInformationW(IntPtr server, int session, int what, out IntPtr buffer, out int bytes);
        [DllImport("wtsapi32.dll")] static extern void WTSFreeMemory(IntPtr buffer);
        [DllImport("kernel32.dll")] static extern ulong GetTickCount64();

        /// When the person signed in to this Windows session (epoch ms), else when the PC started. With Fast Startup a shutdown only ends the
        /// session and the system's uptime runs on through it, so the sign-in is the better word for "since the PC was switched on".
        public static long Since(long now)
        {
            try
            {
                IntPtr buffer;
                int bytes;
                // 24 = WTSSessionInfo: a WTSINFOW of 216 bytes, its LogonTime (a FILETIME) at 200; -1 = this process's own session
                if (WTSQuerySessionInformationW(IntPtr.Zero, -1, 24, out buffer, out bytes))
                {
                    try
                    {
                        long signedIn = bytes >= 216 ? (Marshal.ReadInt64(buffer, 200) - 116444736000000000L) / 10000 : 0;
                        if (signedIn > 0 && signedIn <= now) return signedIn;
                    }
                    finally { WTSFreeMemory(buffer); }
                }
            }
            catch (Exception) { /* not told: the uptime below */ }
            return now - (long)GetTickCount64();
        }

        // REASON_CONTEXT with a simple string (Flags 1); 32 bytes with the larger half of its union
        [StructLayout(LayoutKind.Sequential, Size = 32)]
        struct ReasonContext
        {
            public uint Version, Flags;
            [MarshalAs(UnmanagedType.LPWStr)] public string Reason;
        }
        const int SystemRequired = 1; // PowerRequestSystemRequired: the PC does not fall asleep by itself, its screen still turns off
        [DllImport("kernel32.dll", SetLastError = true)] static extern IntPtr PowerCreateRequest(ref ReasonContext reason);
        [DllImport("kernel32.dll", SetLastError = true)] static extern bool PowerSetRequest(IntPtr request, int type);
        [DllImport("kernel32.dll", SetLastError = true)] static extern bool PowerClearRequest(IntPtr request, int type);
        [DllImport("kernel32.dll")] static extern bool GetSystemPowerStatus([Out] byte[] status);
        static IntPtr request = IntPtr.Zero;

        /// The power line as Windows tells it: 0 = battery, 1 = mains, 255 = unknown (also when it cannot say).
        public static int AcLine()
        {
            byte[] status = new byte[12]; // SYSTEM_POWER_STATUS, its first byte is ACLineStatus
            return GetSystemPowerStatus(status) ? status[0] : 255;
        }

        /// Holds this PC awake, or lets it sleep again; false = Windows refused the request. One caller at a time (Program.StayAwake).
        public static bool StayAwake(bool on)
        {
            if (on && request == IntPtr.Zero)
            {
                ReasonContext reason = new ReasonContext();
                reason.Flags = 1;
                reason.Reason = "Autark keeps this device awake"; // what `powercfg /requests` shows, the app's own words (keep-awake.ts)
                IntPtr made = PowerCreateRequest(ref reason);
                if (made == IntPtr.Zero || made == (IntPtr)(-1)) return false;
                if (!PowerSetRequest(made, SystemRequired)) { CloseHandle(made); return false; }
                request = made;
            }
            else if (!on && request != IntPtr.Zero)
            {
                PowerClearRequest(request, SystemRequired);
                CloseHandle(request);
                request = IntPtr.Zero;
            }
            return true;
        }

        /// Hands back the pages this process does not need right now (they come back from the standby list when touched).
        public static void Trim()
        {
            GC.Collect(2, GCCollectionMode.Forced, true);
            SetProcessWorkingSetSize(GetCurrentProcess(), (IntPtr)(-1), (IntPtr)(-1));
        }
    }

    // =============================================================== the program

    public static class Program
    {
        const string AppImage = "Autark.exe";
        static readonly int[] BackoffMs = { 1000, 2000, 5000, 15000, 30000, 60000 };
        static string dir = "", appExe = "", ownImage = "AutarkWakeHelper.exe", wakeName = "wake.json";
        static List<string> appArgs = new List<string>();
        static volatile bool ended;
        static readonly ManualResetEvent endSignal = new ManualResetEvent(false);
        static WsClient client;
        static string markFile = "";
        static long startedAt, since;
        static Mutex single;
        static FileSystemWatcher watcher;
        const int ChangedMs = 200; // one change of a file comes as several events
        static readonly object lookGate = new object();
        static System.Threading.Timer lookTimer;
        static Need armed;
        static string armedWhat = "", planned = "";
        static bool starting;
        static long retryFilesAt;
        static readonly object awakeGate = new object(); // taken last: nothing below it takes another
        static bool awake, refused;

        static long NowMs() { return (long)(DateTime.UtcNow - new DateTime(1970, 1, 1, 0, 0, 0, DateTimeKind.Utc)).TotalMilliseconds; }

        static string Read(string name)
        {
            try
            {
                string file = Path.Combine(dir, name);
                FileInfo info = new FileInfo(file);
                if (!info.Exists || info.Length > WakeRules.MaxFileBytes) return "";
                using (FileStream stream = new FileStream(file, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete))
                using (StreamReader reader = new StreamReader(stream, Encoding.UTF8)) return reader.ReadToEnd();
            }
            catch (Exception) { return ""; }
        }

        static Dictionary<string, object> Map(string text)
        {
            try { return MiniJson.Parse(text) as Dictionary<string, object>; } catch (Exception) { return null; }
        }

        [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern bool CreateDirectoryW(string path, IntPtr security);

        [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern bool MoveFileExW(string from, string to, uint flags);

        /// A file of <data> written whole: a reader sees the old one or the new one.
        static void Write(string name, string text)
        {
            string file = Path.Combine(dir, name), temp = file + "." + Process.GetCurrentProcess().Id + ".tmp";
            try
            {
                File.WriteAllText(temp, text, new UTF8Encoding(false));
                if (!MoveFileExW(temp, file, 1)) throw new IOException("rename " + Marshal.GetLastWin32Error()); // 1 = in place of the old one
            }
            catch (Exception) { try { File.Delete(temp); } catch (Exception) { } throw; }
        }

        /// The company is gone (Life.CompanyGone): nothing is logged, started or waited for any more.
        static bool Gone() { return Life.CompanyGone(dir, wakeName, Directory.Exists, File.Exists); }

        static void Log(string line)
        {
            try
            {
                if (Gone()) return;
                string folder = Path.Combine(dir, "logs");
                // one level only (not Directory.CreateDirectory): a <data> moved to the recycle bin meanwhile is never made again
                if (!Directory.Exists(folder) && !CreateDirectoryW(folder, IntPtr.Zero) && !Directory.Exists(folder)) return;
                string file = Path.Combine(folder, "sleeper.log");
                FileInfo info = new FileInfo(file);
                if (info.Exists && info.Length > 256 * 1024) File.Delete(file);
                File.AppendAllText(file, DateTime.UtcNow.ToString("yyyy-MM-dd'T'HH:mm:ss.fff'Z'", CultureInfo.InvariantCulture) + " " + line + "\n", new UTF8Encoding(false));
            }
            catch (Exception) { }
        }

        static bool AppAlive(long pid) { return Procs.Alive(pid, Path.GetFileName(appExe), AppImage); }
        static bool HelperAlive(long pid) { return Procs.Alive(pid, ownImage, AppImage); }
        static RunStateFile RunState() { return RunStateFile.Parse(Read("run-state.json")); }
        static bool Running() { return Life.AppRunning(RunState(), AppAlive); }

        /// Holds this PC awake, or lets go, as the run state and the power line say now (Life.HoldAwake). A change is logged, a refusal once.
        static void StayAwake()
        {
            lock (awakeGate)
            {
                bool want = !ended && Life.HoldAwake(RunState(), Procs.AcLine());
                if (want == awake) return;
                if (Procs.StayAwake(want)) { awake = want; refused = false; Log(want ? "keeping this PC awake" : "this PC may sleep again"); }
                else if (!refused) { refused = true; Log("Windows did not let this PC be kept awake"); }
            }
        }

        static long? MarkPid()
        {
            return (long?)MiniJson.Num(Map(Read("sleeper.json")), "pid");
        }

        static void Unmark()
        {
            try
            {
                long? pid = MarkPid();
                if (markFile.Length > 0 && pid != null && pid.Value == Process.GetCurrentProcess().Id) File.Delete(markFile);
            }
            catch (Exception) { }
        }

        /// True only for an unconditional start: the caller can then end this helper. The timer and the relay share one retry limit.
        static bool StartApp(bool restOnly)
        {
            lock (lookGate)
            {
                if (ended || starting) return false;
                if (Running() || Gone()) { End(); return false; }
                if (restOnly)
                {
                    long now = NowMs();
                    if (now < retryFilesAt) return false;
                    retryFilesAt = now + Life.DueTickMs;
                    lookTimer.Change(ChangedMs, Timeout.Infinite); // Quit can decline this start: re-arm for the next task or retry
                }
                else starting = true;
            }
            try
            {
                StringBuilder args = new StringBuilder();
                foreach (string arg in appArgs) args.Append(Life.Quote(arg)).Append(' ');
                args.Append("--background");
                if (restOnly) args.Append(" --rest-only"); // Quit may replace rest before the app gets the single-instance lock
                ProcessStartInfo info = new ProcessStartInfo(appExe, args.ToString());
                info.UseShellExecute = false;
                info.WorkingDirectory = Path.GetDirectoryName(appExe);
                info.EnvironmentVariables.Remove("ELECTRON_RUN_AS_NODE"); // the app starts as the app
                // the helper's own GC settings (set by whoever started it) are not the app's: its .NET children (PowerShell …) keep their defaults
                if (info.EnvironmentVariables["COMPlus_gcConcurrent"] == "0") info.EnvironmentVariables.Remove("COMPlus_gcConcurrent");
                if (info.EnvironmentVariables["COMPlus_GCgen0size"] == "100000") info.EnvironmentVariables.Remove("COMPlus_GCgen0size");
                Process.Start(info).Dispose();
            }
            catch (Exception e) { Log("app launch failed: " + e.GetType().Name); }
            return !restOnly;
        }

        static void End()
        {
            if (ended) return;
            ended = true;
            StayAwake();
            Log("ending");
            endSignal.Set();
            WsClient current = client;
            if (current != null) current.Abort();
        }

        public static int Main(string[] argv)
        {
            try { return Run(argv); }
            catch (Exception e) { Log("failed: " + e.GetType().Name); return 1; }
        }

        static int Run(string[] argv)
        {
            string file = argv.Length > 0 ? argv[0] : "";
            for (int i = 1; i < argv.Length; i++)
            {
                if (argv[i] == "--") { for (int j = i + 1; j < argv.Length; j++) appArgs.Add(argv[j]); break; }
                if (argv[i] == "--app" && i + 1 < argv.Length) appExe = argv[++i];
            }
            if (file.Length == 0 || !Path.IsPathRooted(file)) return 0;
            dir = Path.GetDirectoryName(Path.GetFullPath(file));
            wakeName = Path.GetFileName(file);
            if (Gone()) return 0;
            ownImage = Path.GetFileName(Process.GetCurrentProcess().MainModule.FileName);
            startedAt = NowMs();
            since = Procs.Since(startedAt);
            WakeFile wake = WakeRules.Parse(Read(wakeName));
            bool appOk = appExe.Length >= 7 && appExe[1] == ':' && (appExe[2] == '\\' || appExe[2] == '/') && appExe.EndsWith(".exe", StringComparison.OrdinalIgnoreCase) && File.Exists(appExe);
            if (wake == null || !appOk || Running()) return 0;
            bool created;
            string tag = B64.Hex(Digest.Sha1(Encoding.UTF8.GetBytes(dir.ToLowerInvariant()))).Substring(0, 16);
            single = new Mutex(true, "Local\\AutarkWakeHelper-" + tag, out created);
            if (!created || Life.OtherHelper(MarkPid(), Process.GetCurrentProcess().Id, HelperAlive)) return 0;
            markFile = Path.Combine(dir, "sleeper.json");
            try { Write("sleeper.json", "{\"pid\":" + Process.GetCurrentProcess().Id + ",\"at\":" + startedAt + "}\n"); }
            catch (Exception) { /* no mark: the broker may start a second helper, which the mutex and the meeting server's key handover (4009) end */ }
            AppDomain.CurrentDomain.ProcessExit += (s, a) => Unmark();

            lookTimer = new System.Threading.Timer(delegate { Look(); }, null, Timeout.Infinite, Timeout.Infinite);
            try
            {
                // run-state.json (the app starts), work-state.json (what is needed), the wake file and the removal mark (the company goes): one
                // watch on <data> itself
                watcher = new FileSystemWatcher(dir);
                watcher.NotifyFilter = NotifyFilters.FileName | NotifyFilters.LastWrite | NotifyFilters.Size;
                FileSystemEventHandler changed = (s, a) => Seen(a.Name);
                watcher.Changed += changed; watcher.Created += changed; watcher.Deleted += changed;
                watcher.Renamed += (s, a) => { Seen(a.OldName); Seen(a.Name); };
                watcher.Error += (s, a) => { if (Gone()) End(); };
                watcher.EnableRaisingEvents = true;
            }
            catch (Exception) { /* no watch: the helper waits on; a wake while the app runs changes nothing (single instance, in the background) */ }
            Log("started (pid " + Process.GetCurrentProcess().Id + ")");
            Look();
            if (wake.Wakeable) Connections(wake); else Watch();
            Unmark();
            return 0;
        }

        /// A file in <data> changed: the app's run state ends the helper while the app runs, a new run or work state is looked at, and the wake
        /// file or the mark ends it once the company is gone.
        static void Seen(string name)
        {
            if (string.IsNullOrEmpty(name)) return;
            bool run = string.Equals(name, "run-state.json", StringComparison.OrdinalIgnoreCase);
            if (run && Running()) End();
            else if (run || string.Equals(name, "work-state.json", StringComparison.OrdinalIgnoreCase)) lookTimer.Change(ChangedMs, Timeout.Infinite);
            else if (string.Equals(name, wakeName, StringComparison.OrdinalIgnoreCase) || string.Equals(name, Life.RemovedFile, StringComparison.OrdinalIgnoreCase)) { if (Gone()) End(); }
        }

        static string Iso(double at)
        {
            if (!(Math.Abs(at) < 2.5e14)) return at.ToString("R", CultureInfo.InvariantCulture); // no date (DateTime ends with the year 9999)
            return new DateTime(1970, 1, 1, 0, 0, 0, DateTimeKind.Utc).AddMilliseconds(at).ToString("yyyy-MM-dd'T'HH:mm:ss.fff'Z'", CultureInfo.InvariantCulture);
        }

        /// Is the company needed (Life.NeedOf)? Only an unconditional start ends the wait without a running mark.
        static void Look()
        {
            bool restOnly;
            lock (lookGate)
            {
                if (ended || starting) return;
                if (Running() || Gone()) { End(); return; }
                StayAwake();
                long now = NowMs();
                // a start whose time has come is kept: without a run state the rule takes a time that just passed for an old one
                if (armed == null || now < armed.At || armed.Why == "files") // recheck rest even at the file slot: Quit cancels it
                {
                    Dictionary<string, object> work = Map(Read("work-state.json"));
                    // Hold back only the file slot in this snapshot: earlier scheduled work must still win.
                    if (now < retryFilesAt && MiniJson.Num(work, "filesAt") < retryFilesAt) work["filesAt"] = (double)retryFilesAt;
                    double? nextDue = MiniJson.Num(Map(Read("next-due.json")), "at");
                    armed = Life.NeedOf(work, nextDue, RunState(), now, since);
                    if (armed == null)
                    {
                        // A missed change or failed read after a conditional start need not be followed by another change.
                        if (retryFilesAt > 0) lookTimer.Change(Life.DueTickMs, Timeout.Infinite);
                        return;
                    }
                    armedWhat = armed.Why == "open" ? "open work" : armed.Why == "files" ? "files" : "scheduled work of " + Iso((work != null ? MiniJson.Num(work, "next") : nextDue).Value);
                }
                if (now < armed.At)
                {
                    string plan = armedWhat + " starts the app at " + Iso(armed.At);
                    if (plan != planned) Log(plan);
                    planned = plan;
                    lookTimer.Change(Life.DueDelay(armed.At, now), Timeout.Infinite);
                    return;
                }
                restOnly = armed.Why == "files";
                Log(armedWhat + ": starting the app");
            }
            if (!StartApp(restOnly)) return;
            Thread.Sleep(1000);
            End();
        }

        /// A timing in ms from the environment (tests shorten it), else `fallback`; only 200 ms to 1 h are taken.
        static int TimingSwitch(string name, int fallback)
        {
            int value;
            string text = Environment.GetEnvironmentVariable(name);
            return text != null && int.TryParse(text, NumberStyles.None, CultureInfo.InvariantCulture, out value) && value >= 200 && value <= 3600000 ? value : fallback;
        }

        // The name lookup of the meeting server: it gets longer after a cut one, its failure is logged once until it answers again, and `found`
        // is the last one's answer.
        static bool patient, told;
        static List<string> found = new List<string>();

        /// The host whose addresses are kept: of a wss:// address only (a plain ws:// has no certificate that would refuse an address that is
        /// someone else's by now), and a name only (an address in the wake file needs no lookup); "" = none.
        static string KeptHost(string url)
        {
            string host = url.StartsWith("wss://", StringComparison.Ordinal) ? WsClient.HostOf(url) : "";
            return RelayAddress.IsAddress(host) ? "" : host;
        }

        /// A connection to the meeting server: by its name, or by the addresses of the last one that worked when the lookup fails or hangs
        /// (RelayAddress).
        static WsClient Dial(string url, int readMs)
        {
            string host = KeptHost(url);
            List<string> kept = WsClient.ByAddress ? RelayAddress.Kept(Map(Read(RelayAddress.FileName)), host) : new List<string>(), answer;
            bool cut;
            List<string> ways = RelayAddress.Choose(host, kept, patient ? RelayAddress.PatientMs : RelayAddress.WaitMs, endSignal, RelayAddress.Lookup, out answer, out cut);
            found = answer;
            if (cut) patient = !patient;
            if (ways.Count > 0 && !told) Log("the name lookup of the meeting server gave nothing: connecting to its last address");
            told = ways.Count > 0;
            if (ways.Count == 0) ways.Add(null); // by the name
            IOException last = null;
            foreach (string address in ways)
            {
                if (ended || (last != null && !WsClient.ByAddress)) break;
                try { return WsClient.Connect(url, address, readMs); }
                catch (IOException e) { last = e; }
            }
            throw last ?? new IOException("ended");
        }

        /// The meeting server took this connection ('ready'): its address is kept when the file does not say so yet.
        static void Worked(string url, string remote)
        {
            patient = false;
            string host = KeptHost(url);
            if (host.Length == 0 || Gone()) return;
            long now = NowMs();
            List<string> list = RelayAddress.Update(Map(Read(RelayAddress.FileName)), host, remote, found, now);
            try { if (list != null) Write(RelayAddress.FileName, RelayAddress.Json(host, list, now)); }
            catch (Exception) { /* not kept: the next connection tries again */ }
        }

        /// Nobody could wake this PC: no connection, only a look once a probe interval at what a watch may miss – the company is gone, the app
        /// runs, something is needed, the power line changed. Work that is due has its own timer (Look).
        static void Watch()
        {
            int probeMs = TimingSwitch("AUTARK_WAKE_PROBE_MS", 60000);
            Procs.Trim();
            while (!endSignal.WaitOne(probeMs)) Look();
        }

        static void Connections(WakeFile wake)
        {
            WakeCore core = new WakeCore(wake, NowMs, Log, () => Life.Resting(RunState()));
            int attempt = 0;
            int watchdogMs = TimingSwitch("AUTARK_WAKE_WATCHDOG_MS", 90000);
            int probeMs = TimingSwitch("AUTARK_WAKE_PROBE_MS", 60000);
            while (!ended)
            {
                if (Gone()) { End(); break; }
                System.Threading.Timer probe = null;
                try
                {
                    core.NewSession();
                    WsClient ws = Dial(wake.Relay, watchdogMs);
                    client = ws;
                    Procs.Trim();
                    // The server's protocol pings never reach ReadText (winhttp.dll answers them), so an idle connection would be dropped by
                    // the watchdog every `watchdogMs` and come back with a new box key (a wake between find and request is then lost): the
                    // helper itself sends something the server answers, and the answer re-arms the watchdog.
                    probe = new System.Threading.Timer(delegate
                    {
                        if (!ended && Gone()) { End(); return; } // a <data> moved to the recycle bin sends the watch nothing
                        StayAwake(); // the power line may have changed
                        try { if (core.Ready && !ended) ws.SendText(core.ProbeFrame()); }
                        catch (Exception) { /* a dead connection: the watchdog or the reader notices */ }
                    }, null, probeMs, probeMs);
                    bool noted = false;
                    while (!ended)
                    {
                        string text = ws.ReadText();
                        if (text == null) continue;
                        bool woke, restOnly;
                        string reply = core.OnFrame(text, out woke, out restOnly);
                        if (core.Ready)
                        {
                            attempt = 0;
                            if (!noted) Worked(wake.Relay, ws.Remote);
                            noted = true;
                        }
                        if (reply != null) ws.SendText(reply);
                        if (woke && StartApp(restOnly))
                        {
                            Thread.Sleep(500); // the answer is on its way
                            ws.Close(1000);
                            End();
                        }
                    }
                }
                catch (WsClosed closed)
                {
                    if (closed.Code == 4009) { Log("another wake helper took over"); End(); }
                    else Log("the meeting server closed the connection (" + closed.Code + ")");
                }
                catch (Exception e)
                {
                    // the connection is gone: reconnect with backoff (the kind of failure only – never a message that could carry data)
                    Log("connection ended: " + e.GetType().Name + (e is IOException ? ": " + e.Message : ""));
                }
                finally { if (probe != null) probe.Dispose(); }
                client = null;
                if (ended) break;
                if (Gone()) { End(); break; }
                StayAwake();
                int delay = BackoffMs[Math.Min(attempt, BackoffMs.Length - 1)];
                attempt++;
                Procs.Trim();
                endSignal.WaitOne(delay);
            }
        }
    }
}
