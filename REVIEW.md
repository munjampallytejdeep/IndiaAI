# Twiggy Genie submission review · 26 December 2026

## Decision

Keep the existing stack and interface. The highest-value work left is live testing and public deployment. Submit only after checking real Gemini behavior, public URLs and repository eligibility. No hidden-test score can be inferred from the local suite.

## Findings by requirement

| Area | Evidence and remaining checks |
| --- | --- |
| M1 identity | Signup, login, profile, cookies, eval tokens and ownership checks are implemented. An original .env had a populated APP_SECRET. Generate a new one before sharing or deploying. Keep only .env.example in Git. |
| M2 commerce | Verified the three local JSON files against the official archive. Seeded 120 restaurants, nine closed, and 3,000 dishes. PostgreSQL tests exercise search, cart, ETA, checkout, cancellation and the worker. City-centre estimates can be inaccurate without a user pin. |
| M3 MCP | Official SDK client passed all seven local HTTP checks. It found the eight tools and both schema types. Run the same test on a publicly reachable HTTPS host. An external client still controls whether it actually asks its human for consent. |
| M4 Genie | An opt-in six-second countdown could previously authorize checkout. The challenge requires fresh approval every time. Removed the controls, rejected legacy timer actions, and covered single and multi-restaurant cases. A spoken transcript only fills the composer. |
| M5 rules | Confirmed peanut and diet blocks, token isolation, replay protection and the ₹2,058 second approval. Intent 6 alone cannot prove injection resistance because the named outlet is absent. Retain the direct R007 test. |
| M6 evaluation | Re-ran all 40 with provider scripted. 39 passed, zero grader-detected violations, 3.73 calls per case, 255 ms mean and 440 ms p95. No model cost was incurred. These numbers exclude live inference. Intent 5 lacks the requested dish in Pune and remains a strict failure. |
| Engineering | Production install and compiled service tested outside Docker. Updated CI to start Compose and test the container. Docker Desktop, hosted CI, HTTPS and deployment are unverified. |
| Extras | Tool trace, live updates, voice controls, common Hinglish phrases, mobile cart, maps and multi-restaurant checkout are present. End-to-end speech recognition with a physical microphone remains unverified. Shared links and usual-order memory are absent. |

## Changes in this copy

- Replaced timer-based spending with an explanation during signup, a permanent consent reminder and a revised tour. Kept database migrations compatible with older accounts. An old auto_order=true preference cannot authorize placement.
- Added a cart budget readout and a combined-delivery warning. The saved budget still applies per restaurant. An explicit chat cap applies across the meal. For the next iteration, consider a single default cap across all restaurants to remove this ambiguity.
- Kept the existing visual design. Narrowed the tour highlight to avoid covering the first question. Reduced shadows, scene assets and continuous animation when a software renderer is detected. The graphics library remains a large lazy-loaded chunk.
- Moved fflate into runtime dependencies. The compiled release script imports it even when the dataset is cached. Fixed a merged .dockerignore entry, excluded nested dependency folders, added a readiness probe, mounted local data and included a compiled MCP smoke test.
- Added scripts/setup-local.mjs, which uses Node built-ins to generate a secret and preserve existing settings. The local HTTP Compose profile overrides NODE_ENV. The Dockerfile retains production defaults for deployment.
- Removed build artifacts, node_modules, generated Prisma code, previous test output, duplicate raw data and private .env from the deliverable. Reinstall with npm ci for Windows development. Keep your own eligible Git history.

## Validation conditions

Linux, Node 24.24, embedded PostgreSQL 18.4 over loopback TCP. The runner disallowed local IPC pipes, so TypeScript commands used node --import tsx instead of the tsx CLI. Production dependencies were installed separately with npm ci --omit=dev. Migrations and seeding completed. The compiled web and server builds, TypeScript, ESLint, 201 tests and seven SDK checks passed. No Docker engine was available. Browser coverage used headless Chromium and separate software-rendered and WebGL-disabled runs.

**Browser results** · The initial WebGL-disabled run passed 19 of 23 scenarios. The tour overlap was fixed and passed a targeted rerun. The tracking map passed with software WebGL. The last focused graphics run still timed out on two scenarios involving the animated guide during signup. The full suite was not rerun as one passing batch. Verify those interactions on a hardware-accelerated browser before presenting. A new separate Lite mode test passed through checkout and live tracking without 3D asset downloads. Use http://localhost:3000/?lite=1 if graphics are slow.

## Next three milestones

1. **Judge rehearsal.** Start from a fresh checkout. Run Compose and the public MCP client. Record the exact commit and collect a clean Inspector trace. Keep the original challenge IDs. Show the peanut block, a corrected dish, an edit, and a fresh confirmation.
2. **Live agent.** Set provider credentials privately. Try ambiguous “make it two”, a quantity edit after a cart exists, a less-spicy swap and a decline. Run all 40 and publish the failed cases and actual usage. Avoid converting missing pricing into a zero-dollar estimate. Capture one failing input before a fix and compare the same input after it.
3. **Product polish.** Add a repeat-last-order button that rechecks city, availability, diet, allergens, current price and ETA before creating a fresh preview. Add a simple list or 2D route fallback when WebGL fails. Defer shared carts until contributor permissions and owner-only payment approval can be tested.

See [Windows instructions](DOCKER-WINDOWS.md) for exact commands. Use the original public repository if eligible. Do not replace its .git directory or publish the uploaded ZIP.
