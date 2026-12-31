# iPhone control from a Windows PC (preview)

Settings → Devices → the iPhone’s own row → iPhone control. The person installs the
separate GPL-3.0 helper with one button; Autark keeps a pinned Python and packages in
its own folder. No Apple login, runner or seven-day signature. Needs iOS 27+, USB
Trust and Developer Mode; the person answers the phone’s prompts. Wi-Fi on the same
network is optional after USB setup.

Never tried on a real iPhone. Show a screenshot first with the usual phone tools,
explicitly naming its device number. Then one harmless tap, in portrait. No second
screen: the person sees the actions. Do not use it during a call or while camera or
microphone are in use. Typing supports printable ASCII, tabs and newlines only.

`phone.ui_tree` separately asks for accessibility captions and moves inspector
focus; it is not automatic with a picture, may take seconds, and returns no bounds.
Use screenshot coordinates, not imagined element positions. Unlock on the phone.
Turn control off in its device row; Remove helper removes only this helper’s files.
