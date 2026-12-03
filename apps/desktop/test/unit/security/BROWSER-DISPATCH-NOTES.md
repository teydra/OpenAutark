# Synthetic browser dispatch seam

This branch is not production protection. Production side-driver passes no boundary and own-browser callers do not set one. No approval UI, policy routing, controlled website adapter, or real website proof exists. Generic eval and other input routes (including side paths outside this loop), Chrome, shell, phone and remote paths are not protected. Do not enable or advertise this as protection.

The seam can be supplied only by a synthetic harness. In protected mode it does not dispatch the original action; it asks an adapter to prepare a typed binding, waits for consent, rechecks the adapter's current binding and policy, consumes once, then invokes its typed commit. Unknown preparation fails closed. Adapter current-state checking and atomicity relative to an actual website remain unproven; a production adapter must solve that and reject secure payments, invalidation, navigation, takeover and unknown outcomes. The side test exercises the same function called from the driver, not a fully constructed SideDriver. No live actions were performed.

The synthetic policy source is supplied by the harness, not wired to the authoritative settings service in production. Approval UI/routing and alternate agent inputs remain unimplemented; adapter-controlled policy is not a security boundary.
