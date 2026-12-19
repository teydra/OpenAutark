# Carrier forwarding: preserve the old voicemail first

Checked against official carrier pages on 9 Dec 2026. For any country, find the actual mobile operator's official forwarding and tariff page for this SIM, not just the host network. Support can depend on tariff, SIM, roaming, VoLTE and handset. Enter a supported code in the dialer on the correct SIM and press Call. Registering with `**` replaces the destination for that condition.

## Landline and office phone systems

First I identify the source: carrier landline, office phone system, or mobile SIM. The GSM table below is for mobile lines only; a landline uses its own controls below.

- **Telekom IP landline:** Telefoniecenter → the exact business number → Erreichbarkeit → Anrufweiterleitung. I save the previous destination and conditions first. The change itself follows SKILL.md step 5 (only on the owner's yes): no answer (Telekom help shows 25 seconds), the verified destination, save. Busy and immediate are separate conditions.
- **Codes, only where the exact landline supports them:** no answer `*61*TARGET#` (or `*61*TARGET*SECONDS#` with the documented timer), busy `*67*TARGET#`, immediate `*21*TARGET#`. Typed on the landline phone itself, handset lifted. Telekom lists `#67#` (busy) and `#21#` (immediate) to switch off; for no answer I use the portal ([Telekom](https://www.telekom.de/hilfe/internet-telefonie/telefonie/anrufweiterleitungen)).
- **Undo:** I restore the previous destination and timer through the portal or the product's own instructions. I don't use mobile erase codes.
- **Business PBX/SIP products:** I use their own controls. I don't assume the standard Telefoniecenter can schedule forwarding; I confirm scheduling on the installed product.
- **Cost:** I check the forwarding rate for that destination on the landline tariff.

Sources: [Telekom forwarding help](https://www.telekom.de/hilfe/internet-telefonie/telefonie/anrufweiterleitungen) · [Telekom Cloud PBX](https://geschaeftskunden.telekom.de/business/produkte/internet-festnetz/tarife/companyflex/cloud-pbx)

## Standard GSM/UMTS/LTE codes
Service codes: [3GPP TS 22.030 Annex B (ETSI PDF)](https://www.etsi.org/deliver/etsi_ts/122000_122099/122030/18.00.01_60/ts_122030v180001p.pdf#page=24). Inside a code I write the target in 00 form: `**61*0043…**30#`, `**67*0043…#`, `**62*0043…#`. The Samsung dialer silently drops a `+` inside a pre-filled code (`**61*+43…` becomes `**61*43…`, a wrong number; seen on an S9, 10 Dec 2026). A plain number on its own may keep its leading `+`. To dial a code I use `phone.open` with a `tel:` URL (`#` as `%23`): it opens the dialer pre-filled, and the person taps Call – that tap is their confirm.

| Purpose | Set/register | Erase destination | Check |
|---|---|---|---|
| No answer (5–30 sec; 5-sec steps) | `**61*NUMBER**SECONDS#` | `##61#` | `*#61#` |
| Busy | `**67*NUMBER#` | `##67#` | `*#67#` |
| Unreachable | `**62*NUMBER#` | `##62#` | `*#62#` |
| All conditional | `**004*NUMBER#` | `##004#` | Check individually |
| Unconditional (all calls) | `**21*NUMBER#` | `##21#` | `*#21#` |
| Erase all forwarding | — | `##002#` | Check individually |

`#61#` etc. deactivates an existing rule; `##61#` erases its destination. Carriers may document variations in timer/service-class syntax; follow their instructions. Do not erase all rules unless intended.

## Carrier matrix

| Carrier | Codes / setting | Restore mailbox | Cost guidance |
|---|---|---|---|
| **A1 Austria** | A1 documents standard conditional codes in its [forwarding-code PDF](https://cdn3.a1.net/final/de/media/pdf/SLR_Codes_Rufumleitung.pdf). Mein A1 app: Übersicht → Mein Handy → Rufumleitung ([A1](https://www.a1.net/mein-a1-app)). | **UNVERIFIED exact current consumer mailbox target.** A1's PDF shows +43 664 77 plus own 8-digit number. For that line restore each conditional rule to `+4366477<own-number>`; verify. | A1 says forwarding to A1 mobile/MOBILBOX is free; other targets priced like outgoing calls ([terms PDF](https://cdn11.a1.net/m/resources/media/pdf/EB-Mobil-Allgemeiner-Teil.pdf#page=7)). Active mailbox can incur roaming costs outside EU ([A1](https://www.a1.net/faq/telefonie/roaming-1/roaming-kosten-vermeiden)). |
| **Magenta Austria** | Standard codes documented, including status/timer ([GSM FAQ](https://www.magenta.at/faq/entry/~self-service~mein-magenta-mobil~hilfreiche-tools%26services/~GSM_Codes~master)). | Native mailbox `+4367622<7-digit-number>`; ported numbers may differ ([voicebox instructions](https://www.magenta.at/faq/entry/~technische-anfrage~smartphone~sprachbox%26rufumleitung/~Rufumleitung_Sprachbox~master)). | Own Sprachbox forwarding is free; other numbers are charged like outgoing calls / consume allowances ([Magenta FAQ](https://www.magenta.at/faq/entry/~magenta-klax~telering-wertkarte/~RufumleitungRufnummern~master)). Outside EU, mailbox calls may incur incoming and outgoing legs ([Magenta](https://www.magenta.at/content/experience-fragments/magenta-at/faq-entries/b2b_Sprachbox/master.html)). |
| **Drei Austria** | **UNVERIFIED** official confirmation of GSM codes. Set via phone menu or Drei Kundenzone → Einstellungen → Anrufeinstellung; foreign targets require phone menu ([Drei](https://www.drei.at/de/hilfe/vertrag/rufumleitung/was-ist-rufumleitung.html)). | Drei Box short code 333; full number abroad +43 660 303060 ([Drei handset settings](https://www.drei.at/de/hilfe/technische-hilfe/handyeinstellungen.html)). | Other destinations billed according to tariff; Drei Box costs only abroad ([Drei](https://www.drei.at/de/hilfe/vertrag/rufumleitung/kosten.html)). |
| **Lidl Connect Austria** (runs on Drei) | **UNVERIFIED** GSM codes; treat like Drei (phone menu first). Its [FAQ](https://www.lidl-connect.at/faq/) only names forwarding "to another Austrian number": use an Austrian (+43) target number, never a foreign one, until a real check shows otherwise. | Like Drei; **UNVERIFIED** – read it with `*#61#` before changing anything. | Charged by tariff ([Entgeltbestimmungen from 03.12.2026](https://www.lidl-connect.at/wp-content/uploads/2026/12/Entgeltbestimmungen-Lidl-Connect-ab-03.12.2026_bf.pdf)). |
| **Telekom Germany – mobile** | Telekom mobile documents `**61*TARGET#` no answer, `**62*TARGET#` unreachable, `**67*TARGET#` busy, `**61*TARGET**SECONDS#` no-answer timer. Confirm the actual SIM and plan ([code page](https://www.telekom.de/hilfe/mobilfunk/telefonie-nachrichten/steuercodes)). | 3311; restore each wanted condition with `**61*3311#`, `**62*3311#`, `**67*3311#` ([Mobilbox guide](https://www.telekom.de/hilfe/mobilfunk/telefonie-nachrichten/mobilbox-aktivieren)). | Own Mobilbox forwarding free; other numbers cost like a normal call in this tariff ([Telekom](https://www.telekom.de/hilfe/mobilfunk/telefonie-nachrichten/kosten-rufumleitung); Telekom help pages show plain fetch tools an empty or error page, so open them in the browser). |
| **Vodafone Germany** | Vodafone's consumer FAQ lists `**61*TARGET#` no answer, `**62*TARGET#` unreachable, `**67*TARGET#` busy and `**004*TARGET#` all conditional rules ([FAQ](https://www.vodafone.de/hilfe/mobiles-telefonieren-surfen.html)). Its [CorporateVPN sheet](https://www.vodafone.de/business/media/corporatevpn-rufumleitung.pdf) uses `**61*TARGET**SECONDS#` for timed no answer; the [Standard-Mailbox guide](https://www.vodafone.de/infofaxe/314.pdf) uses `**61*5500#`. I don't carry one product's 61 syntax over to another: I use the menu or confirm the exact tariff/SIM's syntax, read the rule back and test. I don't use 004 for a single-condition setup. | 5500 is documented for Standard-Mailbox on eligible contracts. Restore the saved target, state and timer for this SIM; confirm the mailbox target instead of assuming it ([Vodafone](https://www.vodafone.de/hilfe/mobiles-telefonieren-surfen.html)). | 2026 list: German Vodafone network and Vodafone Mailbox free; other destinations according to tariff ([price list](https://www.vodafone.de/infofaxe/100.pdf#page=57)). |
| **O₂ / Telefónica Germany** | O₂ documents `**004*333#` and `##002#`; standard individual codes ([O₂ mailbox help](https://www.o2online.de/service/mailbox-voicemail/)). | 333; `**004*333#` restores all conditional forwarding; verify ([O₂](https://www.o2online.de/service/mailbox-voicemail/)). | **UNVERIFIED universal non-mailbox pricing.** Check tariff; don't assume flat-rate inclusion. |
| **1&1 Germany** | Standard code method; [1&1 handbook](https://control-center.1und1.de/handbuch-mobilfunk/). | Mailbox target 015566000333; conditions `**61*015566000333#`, `**62*015566000333#`, `**67*015566000333#` ([handbook](https://control-center.1und1.de/handbuch-mobilfunk/)). | Own mailbox free; other redirects priced by destination minute rate ([1&1 price info](https://content.1und1.de/vvi/Weitere_Preisinformationen_1und1_Mobilfunk_Datentarife.pdf#page=7)). |
| **MVNOs (spusu, HoT, yesss!, etc.)** | **UNVERIFIED by MVNO.** Host network, tariff, VoLTE and self-care controls can differ; confirm and test. | Don't infer mailbox number from prefix: ported numbers differ. Magenta lists legacy/ported patterns including HoT/spusu, not proof of current MVNO rules ([FAQ](https://www.magenta.at/faq/entry/~magenta-klax~telering-wertkarte/~RufumleitungRufnummern~master)). | **UNVERIFIED by tariff.** Assume outgoing-call charge unless operator confirms otherwise; foreign targets may be costly. |

## Cost rule
Forwarding creates an outgoing leg to the destination. It is often billed like an outgoing call; domestic included minutes cover it only if the tariff says so. A foreign destination (e.g. US Twilio) may incur international rates; roaming can add an incoming leg. Confirm tariff before enabling. Mailbox free pricing does not apply to an AI number.

## Phone settings
- **iPhone:** Settings → Apps → Phone → Call Forwarding. Apple's UI is for forwarding all calls; Apple directs users to carrier for busy/no-answer/unreachable. Select correct line on Dual SIM. [Apple Support](https://support.apple.com/de-de/guide/iphone/iph7405291c4/ios).
- **Android:** names vary. Typical: Phone app → ⋮ → Settings → Calls/Calling accounts → Supplementary services → Call forwarding; choose SIM and condition. Not universal. [Vodafone Android guide](https://www.vodafone.de/featured/article/android-rufumleitung-einrichten-so-gehts-schritt-fuer-schritt-212377).

## Original caller number (CLI)
**Usually expected, not guaranteed. UNVERIFIED per named AT/DE mobile carrier:** official consumer pages found do not promise what caller CLI or SIP Diversion/History-Info headers reach a third-party endpoint. Original CLI may pass if presented and preserved; otherwise forwarding subscriber's number or no CLI may arrive. Test end-to-end and inspect provider metadata; do not promise it. A [Telekom device guide](https://www.telekom.de/hilfe/downloads/europa-20i.pdf#page=23) shows caller number on a forwarded call if transmitted, not a mobile-network guarantee. Provider-side signaling headers are **UNVERIFIED** in these carrier docs.

## Common mistakes
1. **Forgetting to undo a test:** record `*#61#`, `*#62#`, `*#67#`, `*#21#` first. Restore prior rules, don't blindly use `##002#`.
2. **Replacing voicemail:** On a mobile, `**61*AI_NUMBER#` overwrites no-answer mailbox forwarding; a landline no-answer rule replaces the existing mailbox just the same. Save old destinations and restore each condition.
3. **Unconditional 21:** all calls go straight to AI; handset won't ring. Use conditional forwarding for missed calls.
4. **Wrong format:** inside a code, 00 plus country code (0043…/0049…), never a `+` (dropped by Samsung's dialer); don't keep the domestic leading zero after the country code, and never combine + with 00.
5. **Dual-SIM mismatch:** codes apply to the SIM used to dial. Select correct line.
6. **Assuming forwarding is included:** check destination-specific tariff, especially foreign numbers and roaming.
7. **Timer syntax:** usually 5–30 seconds in 5-second steps; service-class syntax can vary. Follow carrier instructions and verify status.
