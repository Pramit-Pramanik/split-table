# Ponytail Audit

What this repo does: calculate item-by-item settlements for a real group bill, with one shared workspace saved in MySQL. Reviewed for a local portfolio demo with a small group.

## Fixed in the TypeScript version

1. The browser-only prototype could silently overwrite another tab's changes. The Fastify and MySQL path compares versions instead; a stale save returns 409, and the screen keeps the unsaved draft.
2. The prototype maintained a second amount parser and converted large values to floating-point rupees for display. The TypeScript screen uses the shared parser and formats exact whole rupees and paise.

## Boundaries

The settlement engine is not a payment system and does not promise the globally smallest number of transfers. The workspace does not authenticate users. A public or multi-user release would need an access model and separate workspace records first. Browser layout and cluster rollout are separate from build, API, and database checks.

Verdict: keep one workspace and the existing version check; don't add login or payment infrastructure to this demo.
