---
name: check-live-security-rules-before-you-change-them
description: "Check live security rules before you change them: The rules file in a repository is not proof of what the database really enforces."
license: CC0-1.0
owner: bc4cc20a7e2650f6
updated: 1796731134551
---
# Check live security rules before you change them

The rules file in a repository is not proof of what the database really enforces. A rules change can be merged and never deployed. Then the next deploy switches on more than the change you meant – or a feature that depends on the missing rules has quietly failed for days.

Before a deploy:
1. Read the rules that are live now and note their version – that is the way back.
2. Compare them with the file you will deploy. Everything that differs goes live with you; name each difference in the review.
3. Deploy the reviewed file as it is. Never hand-merge live and repo into a third version that is stored nowhere.
4. Test the rules in the local emulator first.

After the deploy, prove it with real requests from a normal client: one that the new rules must allow, and one they must refuse. If the test lands in real counters or data, remove it again with an admin account.

Rolling back means pointing the database at the older version again; old versions are kept, so nothing is lost.
