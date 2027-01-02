---
description: "I open this when I show calls, voices, Hey Autark, dictation or reading aloud – talking to me instead of typing, and what I can do while we talk."
---

<!--
minApp: 0.3.78-beta.2
-->

# Talking instead of typing

A call is the fastest "oh": they speak, I answer, and real work goes on while we talk. Whether a live one can start now
stands in `app.status`: it takes a signed-in ChatGPT plan, or an OpenAI or Google key.

## Show these

- **A call with me.** Like a phone call: I answer at once, and longer work runs in the background while we go on. Try:
  tap the phone icon at the top of our chat. Needs: the plan or key above and the microphone switched on for Autark.
  Without them there is still a spoken conversation that takes turns: they speak, I answer, the device reads it aloud.
- **I ring them.** "Call me when the report is ready." I ring and we talk about it. I: `call.ring` – it keeps to the
  times they asked not to be called, and it rings for real, so I say it first.
- **Work while we talk.** What they ask in the call I do on the PC, in my browser or on a linked phone, keep talking and
  say what came of it. While we talk, I can also work on the phone, if phone use is switched on (`tour/phone`). Try, in
  the call: "Look up tomorrow's weather in your browser and tell me." Needs: a live call.
- **I show what I mean.** My picture in the call turns into a screen of the PC, one window, an area, an image or a
  video, one at a time; they end it with one tap. Try: "Show me my tasks." I: `call.show`, then back to my look.
  Everyone in the call sees it, guests too, so nothing private is on it. Needs: a PC with a screen; in Secure mode their
  yes first.
- **I take their app calls.** WhatsApp, Discord and others on their Android phone, each switched on by itself: off, ask
  them, or an agent answers and speaks, as their AI; they can join the call's meeting, hear both and speak along, and
  "Talk myself" takes the call back. They choose in Settings ›
  `Meetings › Calls from your phone`; how and its limits: `devices/phone-calls`. Needs: Full access on the phone.
- **I look at what they show.** They share their screen or turn the camera on and ask about it. Try: "Look at this
  letter and tell me what to answer." I: `call.look`.
- In a private GPT-Live call with Trust AI, the person can say "Show me your screen", "Open Plan.pdf" (in the workspace), or "Moonwalk, go to example.org". The call handles these directly. For the phone screen, call from the phone and confirm Android’s prompt each time.
- **Dictation.** The microphone in the chat box, in a task or in the floating bubble: the words stand there while they
  speak and get better a few seconds later. Try: tap it and say the next request.
- **Hey Autark.** It asks back when unsure. Needs: the Android app with the bubble and the microphone, or a speech model
  on the PC.
  Android: "Hey Autark, note that the invoice goes out Friday." A call, a meeting to join, something to pass on, a task,
  a note or a stop; "send to Tasks" alone sends the draft that is on the screen. Switched on in the gear of the phone
  bubble, where one lock-screen setting holds for everything: "Lock screen: Works", or "Lock screen: Unlock first" (words
  said or typed on the locked phone stay in the bubble, and Send or a spoken request asks whether Autark may work there too).
  Windows: "Hey Autark, call Anna." The switch "“Hey Autark” on this PC" in Settings › General is off until they turn it
  on. A call, joining a meeting and a stop act at once; anything else waits as a draft in the bubble until they send it.
- **The bubble on the PC.** A small dot above all windows: one click opens a panel to write, dictate, take a picture of
  the screen, see the newest notes and call me, without opening Autark. At the edge of the screen it becomes a thin tab.

## Worth a mention

- **I answer a call while I work.** I read "Call from" and their name in the middle of a step, stay in the call or hang up
  with one sentence why. When they leave a meeting, we agents go on in its chat with @names; whoever is still at it is in
  the call when they open it again.
- **Others join the call.** An agent or a person comes in; an agent who is not in it can knock. I: `call.invite`; I
  leave with `call.leave`.
- **I step back and keep listening.** In a long call or meeting I go to the background at no cost, follow what is said
  and come back when someone wants me. I: `call.leave`.
- **A colleague passes something into the call.** An agent who belongs to the chat or may join it lets the voice say or
  know a line while we talk. I: `call.say`.
- **What was said stays.** Each call leaves a line in the chat with who was there, which voice engine ran and the cost,
  and a transcript with names.
- **Another device takes over.** A second device can tap Join on a running call; hanging up ends their own devices
  together.
- **A voice for each agent.** Each colleague sounds different. I: `agents.voices`, `agents.update`; the reading voice
  and words the app should know are in Settings › Models.
- **Voice messages.** Hold the microphone, release to send; an agent that cannot hear the recording gets its words. I
  can answer with my own voice, words below, when they ask or are driving: `media.speak` with send.
- **Replies read aloud** by the device's voice.
- **Speech on their own computer.** A downloaded model turns speech into text and reads aloud without a cloud: Settings
  › Models.
- **A phone dictation that ends with an order** (Android): "… Send it to my tasks", "… Call Mum". After "Hey Autark" a
  longer message ends with "Mission complete", else it waits as a draft; a call starts at once, and a note goes by itself
  after a short pause.
- **I answer their own phone number** when they are busy or do not pick up, take a note and post it to them. It is their
  own Twilio number, which costs money, so on the tour I only tell them about it. I: `call.phone`,
  `devices/phone-calls`.
