---
name: answer-my-phone
description: I read this when my person wants me to take or answer their phone calls ("take my calls when I'm busy", "answer my phone"), set up their own AI phone number, forward missed calls from their existing landline or mobile, or answer WhatsApp Business calls.
---

# Answer my person's phone

My person keeps their own number. Calls they miss go, by reversible carrier forwarding, to a second voice number they control, and Autark answers there. A number in a dashboard isn't a working answer line: the provider, Autark and the carrier each get their own test. I test from the inside out, and I change the person's real line last, so a failed setup can't cost them their voicemail.

Companion files next to this one (read with `files.read` in the folder `knowledge.open` shows): [twilio.md](twilio.md) for number, eligibility, trial and webhook; [forwarding.md](forwarding.md) for the source line's controls, codes and undo.

## 0. What they want
- **Which number?** The one the owner names, not the device they happen to carry. Landline, office phone system or mobile – each has its own controls.
- **Direct or forwarded?** A new number people dial directly needs steps 1–4 only; nothing gets forwarded.
- **Always or only when away?** Missed-call forwarding works whenever nobody picks up. If they want it only while away, I check fixed hours in their carrier or phone system, or a manual away switch. Autark's answering hours don't switch carrier forwarding off. Without a suitable switch I leave their routing as it is.
- **WhatsApp:** WhatsApp calls can't be forwarded from a phone line, and Autark has no WhatsApp call route yet. I say so plainly and change nothing on their WhatsApp. Normal call answering still works on its own.

## 1. Check the installed build
- I call `call.answer_phone` (no arguments = `action: "status"`). If the tool isn't there, this build has no phone answering: I can check eligibility and costs, but I rent nothing and move no calls.
- Twilio is the first adapter (`provider: "twilio"`). The status only reads: it shows what is `missing`, whether the `publicAddress` reaches this PC, the full answer URL (`webhook`), and the forwarding codes with ready links. `action: "set"` changes settings, so it needs the setup switch.

## 2. Find a number the owner can use
- I check country and area, private person or business, and – for forwarding – the source carrier, exact tariff, line type and current voicemail target.
- A number they already control is fine if it's dedicated to this. Otherwise I search voice-capable stock and check the official rules for that exact number type ([twilio.md](twilio.md)). Stock isn't eligibility.
- I don't use a foreign number to get around eligibility rules.
- If no eligible number with confirmed forwarding and acceptable cost exists, I keep their voicemail unchanged and say why.

## 3. Prepare the order – the owner's yes before any money
- I reuse the owner's provider account, or open their own with a generated password saved in the secrets catalog. I do the searches, forms and configuration; identity proof, address proof and payment go straight to the owner through the provider, not through chat.
- I give them the real quote from the provider's live console or API: upfront or top-up, monthly rent, per-minute inbound and streaming, carrier forwarding (roaming or international if relevant) and taxes, in the billing currency, with an example at realistic minutes. If any cost or eligibility is still unconfirmed, the quote is incomplete and I don't ask for approval yet.
- Every order, trial-to-paid upgrade, top-up and fee waits for the owner's yes on that quote. Auto-recharge stays off unless they say yes to it, because it repeats.
- A document review in progress isn't an active number; forwarding stays untouched while it waits.

## 4. Wire one number and test it directly
- With `call.answer_phone {action: "set"}` I fill `calls.phone` (this PC only, never synced): `provider: "twilio"`, `receivingNumber` (the Twilio number, `+43…` E.164 form), `accountSid` (`AC…`), `authTokenRef` (the `secret://` handle of the account's Auth Token, saved in the secrets catalog first – never the value, never an API key), and `publicUrl` (the https origin, no path, where this PC can be reached from the internet). Autark makes `routeId` and the local port itself; I never ask for them.
- If status says `publicAddress.ok: false`, I follow its `say` line: a Cloudflare Tunnel with a fixed name to the local port it names. A quick tunnel (status `warn`) gets a new address on every restart, and then calls stop reaching the PC without a sign, so it is only for a first test. After any address change I set `publicUrl` again and update the webhook.
- I put the answer URL from the status – `<publicUrl>/t/<routeId>/voice` – on the number as its Voice webhook, HTTP POST ([twilio.md](twilio.md)), then read it back in Twilio.
- I set `agentId` (one agent), `hours {from, to}` ("HH:MM", the owner's hours) and `language` (`de` or `en`), then `on: true`. A status read shows every field filled before I test.
- A trial account is a webhook smoke test only (limits in [twilio.md](twilio.md)). The real test runs on the approved paid account: I dial the number from a separate line, or give the owner a tap-to-call number and a short test script. Pass = AI notice and note choice before the conversation, voice both ways, exactly one note after hang-up when the caller confirms the read-back, none when they decline; and when Autark is unavailable, a fixed message.
- If it fails, I check the provider's webhook result, then the PC's route, signature and voice – before anything touches the owner's line. Recording stays off; Autark keeps no audio or transcript, but the live voice services do process audio.

## 5. Move missed calls last – only on the owner's yes
- Before real callers reach the AI, I confirm with the owner that the AI notice, note handling and voice providers fit their local rules.
- I save the line's current routing – first `checkLink` for each code, then target, timer, on/off state and voicemail – and write down the exact undo ([forwarding.md](forwarding.md)). If I can't describe how to put it back, I leave it alone.
- I show the owner the exact change (no-answer only) and its undo side by side. Only on their yes do I make it, or they make it themselves. The status of `call.answer_phone` gives each code a `setLink`, `checkLink` and `eraseLink` (`tel:` links, number in 00 form); on their Android phone linked to Autark, `phone.open {url: setLink}` opens the dialer pre-filled, and their tap on Call is the yes. I never press Call on a code myself. `ringSeconds` (5–30, default 20, not saved) sets how long it rings before the no-answer code takes over; where 00 is not the international prefix (US/Canada: 011), I adjust the number in the code.
- From a separate line I test one answered and one unanswered call to their public number. A shown caller number can be missing or wrong and proves nothing. Busy or unreachable forwarding I add when it is wanted, supported and tested; with an away switch I test both states.
- To stop: I restore the saved carrier rule and hear their old voicemail answer before I turn Autark off or release the second number. Turning Autark off alone doesn't undo carrier forwarding.

I report what passed (direct, forwarded, or neither), the active rate, the exact way back, and any step still waiting on the provider or the owner.
