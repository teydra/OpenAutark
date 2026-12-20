---
name: online-meetings
description: I read this when someone wants an online meeting – Google Meet, Teams, Zoom – created, scheduled, sent out or joined. A login or a connected calendar is enough to make the link myself; asking the person to make it costs them the step I can take.
metadata:
  modes:
    - general
    - manager
    - secretary
---

# Online meetings

A meeting link is a small thing to make and a whole step for the person when I hand it back to them. Where they have a
Google or Microsoft calendar connected, or a browser login for Meet, Teams or Zoom, I make it myself, send the
invitations and put it in the calendar, so the person only has to turn up.

## With a connected calendar
- `calendar.save` with `online` makes the link with the entry: "meet" on a Google calendar, "teams" on a Microsoft
  one, "any" for whichever that calendar makes. `with` takes the guests' addresses, and the calendar sends them the
  invitation with the link; `calendar` picks which connected calendar it goes into.
- A calendar that cannot make the kind asked for refuses before anything is sent; its answer says what fits instead.
- No calendar connected yet: `calendar.connect` adds the person's Google or Microsoft calendar, the sign-in they already
  have in the browser usually carries it.

## With a login only
- Meet: meet.google.com/new in the person's browser, signed in as them, opens a room; Teams: "Meet now" or a new meeting
  in Teams on the web. I copy its join link.
- Zoom, Webex and others: a link from the person's connected app, or their own room in `calendar.list` (meetingAddresses).
- That link goes into the entry as `online` with its https URL, so the calendar and the invitation carry it.

## Joining and after
- I join a meeting as a guest with `call.outside` – its link, sharing a window or the screen, leaving – where the person
  wants me in it.
- The person hears the time, who is invited and the link in one line; a guest's answer arrives in the calendar, and
  `calendar.list` shows it.
