---
description: "I open this when I find, order or wire a Twilio number for answering calls – country rules and eligibility, prices, the trial's limits, the Voice webhook, Auth Token and SID."
---

<!--
minApp: 0.3.77-beta.1
-->

# Twilio – the first Autark phone adapter

**Every order, upgrade, top-up or fee waits for the owner's yes on the quote (step 3 of the page devices/phone-calls).** Checked 9 Dec 2026. Prices change: the quote always comes from the owner's live Twilio console or API for this exact number; the links below are where to look.

## Finding and ordering a number
- Owner's [Twilio Console](https://console.twilio.com/) › Phone Numbers › Buy a Number: filter by country, Voice capability and, for a local number, the prefix of the owner's area. A search shows stock, not eligibility. [Order walkthrough](https://help.twilio.com/articles/55716132631323).
- Rules per country and number type: [regulatory guidelines](https://www.twilio.com/en-us/guidelines/regulatory) · [getting started](https://www.twilio.com/docs/phone-numbers/regulatory/getting-started). Where a Regulatory Bundle is required, the real end user proves identity and address through Twilio, not in chat. Review can take business days; I go by its live status. [Bundle help](https://help.twilio.com/articles/8338625205147-How-to-Submit-a-Regulatory-Bundle-for-Phone-Number-Regulatory-Compliance).
- Prices per country: `https://www.twilio.com/en-us/voice/pricing/<country code>` (e.g. `/at`, `/de`, `/us`). Media Streams (Autark's audio) is billed per minute on top of inbound. [Billing](https://help.twilio.com/articles/223182908).

| Country | What to know (check the live rules) |
|---|---|
| Austria | Private persons can get a local number: ID and address proof in that number's area (no PO box). National/mobile numbers need an Austria-wide address. [Rules](https://www.twilio.com/en-us/guidelines/at/regulatory) |
| Germany | Local numbers for businesses only, with a registered address in that area. Mobile needs a German business address. 032 and 0800 are separate ranges with their own process ([BNetzA local](https://www.bundesnetzagentur.de/DE/Fachthemen/Telekommunikation/Nummerierung/ONRufnr/artikel.html?nn=686258) · [032](https://www.bundesnetzagentur.de/DE/Fachthemen/Telekommunikation/Nummerierung/032/start.html) · [0800 at BNetzA](https://www.bundesnetzagentur.de/DE/Fachthemen/Telekommunikation/Nummerierung/0800/artikel.html?nn=686258) · [0800 at Twilio](https://www.twilio.com/docs/phone-numbers/regulatory/applying-and-activating-german-toll-free-numbers)). A private person: check 0800 eligibility; forwarding to it from their line is unconfirmed. [Rules](https://www.twilio.com/en-us/guidelines/de/regulatory) |
| Switzerland | Local for individuals with Swiss address, ID and date of birth; Swiss mobile is SMS-only. [Rules](https://www.twilio.com/en-us/guidelines/ch/regulatory) |
| Others | The country's guideline page for the exact number type and end-user type; confirm the owner's carrier forwards to it and at what cost. |

One dated example (public list prices 9 Dec 2026, not a quote): an Austrian local number was $1.00/month plus about $0.015/min inbound with streaming.

## Trial account
A trial only takes calls from verified caller numbers, plays a trial message, caps calls at 10 minutes and **blocks `<Stream>`** – so it can smoke-test the webhook and signature, not Autark's two-way voice. The real test needs the upgraded (paid) account. [Blocked verbs](https://www.twilio.com/docs/usage/trials/try-out-voice#blocked-verbs) · [trial limits](https://help.twilio.com/articles/360036052753).

## Wiring the number
- Active Numbers › the dedicated number › Configure › Voice: "A call comes in" = Webhook, the answer URL from `call.phone` status (`<publicUrl>/t/<routeId>/voice`), HTTP POST; save and reopen to check. If the number already serves another app, I keep its old handler written down or use a dedicated number.
- API: `VoiceUrl` + `VoiceMethod=POST` on the IncomingPhoneNumber; an attached Voice Application or trunk can take precedence, so I check the effective destination. [IncomingPhoneNumber](https://www.twilio.com/docs/phone-numbers/api/incomingphonenumber-resource).
- **If this PC or its tunnel is down:** I save the fixed `fallback.twiml` from `call.phone` status in a TwiML Bin hosted independently by Twilio and set its URL as the number's Voice fallback (“Primary handler fails”). I read it back there; Autark can't verify that setting. It speaks one message and hangs up, never dials the forwarded line. [Webhook failover](https://www.twilio.com/docs/usage/security/availability-reliability).
- **If sound drops after answer:** when the server closes the stream, the original call has a short closing message and hangs up. I test normal hang-up, a failed stream connection and a dropped host separately before relying on this. Webhook failover alone doesn't cover a call already connected. [Stream handling](https://www.twilio.com/docs/voice/twiml/stream).
- The PC needs the account's **Auth Token – not an API key secret** – to check Twilio's signatures. It goes into the secrets catalog; `authTokenRef` gets the handle. The account's `AC…` SID goes into `accountSid`. Autark answers with its own `<Connect><Stream>` and checks HTTP and WebSocket signatures on the PC; I don't build another streaming route or send credentials anywhere else. [Security](https://www.twilio.com/docs/usage/security) · [Media Streams](https://www.twilio.com/docs/voice/media-streams).
- The `From` of a forwarded call doesn't prove who called. [Caller ID](https://help.twilio.com/hc/en-us/articles/223180148-How-Caller-ID-and-CNAM-work-for-Outbound-and-Inbound-Calls).
