// Owns: which public relays the app uses (RelayList, written from apps/desktop/src/shared/link/find/relays-v1.json) and how much of
// them (29.12.2026), as apps/android/.../relay/find/Relays.java: at how many an inbox stands, to how many a message goes, how fast. All
// of these numbers stand only here.
// Never: a connection (Lines).

extension Find {
    enum Relays {
        /// The number of the list a `hello` names.
        static let list = 1
        /// An inbox stands at the first 3 of its order that answer; whoever writes to it sends to the first 5 that answer.
        static let stand = 3, send = 5
        /// Other people's free servers: one event per second (in ms) and server, 60 a minute.
        static let every = 1_000, minute = 60_000
        static let perMinute = 60
        /// More than this on one topic in a minute is a flood: the rest of it is dropped unread.
        static let flood = 60
        /// Events a minute opened per topic at one relay. Far above `flood`: who only watches a topic must not crowd out a real knock.
        static let opened = 600
        static let topicsPerFilter = 100
    }
}
