# Twiggy Genie | India AI Open, Round 2

Genie helps a customer choose food, edit a cart and approve a simulated order. External assistants and Twiggy's chat use the same eight authenticated MCP tools.

**Project status** · The application, tests and evaluation runner work locally. **Not done yet:** a run with a real language model, a public repository and a deployment. Every number below says which kind of run produced it.

[Claude Code instructions](CLAUDE.md) · [Architecture and contracts](ARCHITECTURE.md) · [Build and evaluation plan](PLAN.md)

## Try this conversation

> Order something spicy under ₹300 that arrives in 30 minutes, no peanuts, I'm vegetarian.

Genie searches open restaurants in the delivery city, adds the best match and shows a preview. For the Bengaluru test address that is currently Mysore Masala Dosa (Regular), ₹272, spice 4/5, about 19 minutes. If nothing fits, Genie names the limit that blocked it and offers something real that does fit. It never relaxes an allergy.

> Make it two.

Two cost ₹544. The cart stays at one and Genie explains the ₹300 limit. "Raise the limit to 900" changes it and shows a fresh preview. A later "yes" approves only the order on screen. The order ID and live status follow.

> Masala dosa and 2 idli.

One message can name up to three dishes. Genie prefers one restaurant that has them all. A dish that is only sold elsewhere becomes a **separate order** from that restaurant, up to five restaurants at a time. The bill lists each order with its own time and price, and one yes confirms them all. If they come to more than ₹2,000 together, Genie asks twice. The saved budget applies to each order; a limit stated in the chat covers all of them together. If one order cannot be placed, Genie says which one and keeps its dishes in the cart.

**Browse menu** lists every restaurant in the city that has something for the saved diet and allergies, whatever the budget. Closed ones are marked. Searching for a dish there lists it at every restaurant, ready to add. If a dish passes the budget, the app says so and offers to raise the limit for that meal.

**Genie as guide.** A new customer gets a six-step tour in which Genie points at each part of the page; **Tour** in the header repeats it. The home page is a conversation: Genie asks for a taste, a budget and a time, and the answers become an ordinary message. The line under the header shows all eight stages from the wish to the door and who is working now: the customer, Genie, the restaurant or the rider. *What Genie did* lists the real tool calls behind each reply. Genie announces each delivery stage, aloud if the voice is on, and as a browser alert if the customer pressed **Alert me** and the page is in the background.

**Auto-order.** Each customer chooses how Genie orders. *Ask me first* waits for a yes, as above. *Order it for me* needs one sentence: Genie picks the dish, shows the bill for 6 seconds with a **Stop** button, places the order and follows it to delivery. The rules:

- It is off until the customer turns it on, at sign-up (neither option is preselected) or with the switch beside the message box. Evaluation users always start with it off, because the official intents require a confirmation.
- The server marks which bills may go through and checks the setting and the full countdown again before placing. The model has no say in it.
- Genie still asks above ₹2,000 (twice), when a dish was missing or over budget, and when the cart changed or the bill expired.
- The countdown waits while the customer types, talks or has a dialog open, and does not resume after a reload.

## Run locally

You need Node.js 22.18+ and npm. For the database use either Docker with Compose, or the bundled PostgreSQL if you cannot run Docker. A Gemini API key is needed only for live chat; commerce, MCP and all automated tests run without one.

```sh
npm ci
cp .env.example .env
# Set APP_SECRET to 32+ random characters. For live chat also set GEMINI_API_KEY and GEMINI_MODEL.
docker compose up -d db      # or, in a separate terminal: npm run db:local
npm run data:fetch
npm run db:migrate
npm run db:seed
npm run dev
```

PowerShell users can run `Copy-Item .env.example .env`. The development UI runs at http://localhost:5173 and proxies /api to http://localhost:3000. Production serves the compiled UI and API from one origin (`npm run build`, then `npm start`).

| Setting | Local value or purpose |
| --- | --- |
| DATABASE_URL, TEST_DATABASE_URL | Separate PostgreSQL URLs for app and tests |
| PORT, APP_ORIGIN | 3000, and the browser origins to accept: http://localhost:5173 for `npm run dev`, http://localhost:3000 for `npm start` |
| MCP_ALLOWED_ORIGINS | Extra browser origins that may call /mcp |
| MCP_URL | http://localhost:3000/mcp for the server-side Genie client |
| APP_SECRET | Protects CSRF tokens and pending approvals |
| GENIE_PROVIDER | `gemini`, or `scripted` for a labelled rule-based stand-in used in tests and offline demos |
| GEMINI_API_KEY, GEMINI_MODEL | Server-only key and an available model ID |
| GEMINI_INPUT_USD_PER_MTOK, GEMINI_OUTPUT_USD_PER_MTOK, GEMINI_PRICE_DATE | Used only to compute evaluation cost |
| EVAL_TOKEN_ENABLED | true locally and on the isolated judging deployment |
| RUN_WORKER, TRUST_PROXY, LOG_LEVEL | Order simulator switch, number of reverse proxies, log level |

[Official v1 archive](https://d2ufls9ug2ki79.cloudfront.net/uploaded/1797832421911-twiggy_genie_v1.zip) · SHA-256 `c05d33d4d9099778d618b759b38c6c995690047e83b50cb12ba56ad35ce5c68f`

`data:fetch` checks that checksum, refuses unsafe archive paths and validates every row. If the download fails, run `npm run data:fetch -- path/to/archive.zip`. Seeding twice changes nothing. Expect 120 restaurants (9 closed), 3,000 dishes and 40 intents. The dataset README gives spice as 1 to 5, but some v1 rows use 0, so the app accepts 0 to 5 and leaves the data unchanged.

## Connect an external assistant

Use the deployed HTTPS origin in place of localhost for remote judging. Test users start with an empty cart and a simulated address in their city. Issue a fresh token for each test. No signup or existing token is required for this endpoint.

```sh
curl -sS -X POST http://localhost:3000/api/eval/token \
  -H 'Content-Type: application/json' \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
```

PowerShell equivalent

```powershell
$body = '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
$result = Invoke-RestMethod -Method Post -Uri 'http://localhost:3000/api/eval/token' -ContentType 'application/json' -Body $body
```

The response is `{"token":"<opaque token>"}`, valid for 24 hours. Supported diet values are `veg`, `jain`, `eggetarian` and `nonveg`. Budget defaults to ₹500. Budgets and prices use rupees.

1. Start MCP Inspector with `npx @modelcontextprotocol/inspector`. Choose Streamable HTTP, set the URL to http://localhost:3000/mcp and send the header `Authorization: Bearer <token>`. Keep the token out of URLs and screenshots.
2. Connect and list tools. Verify eight input and output schemas. Call `search_restaurants` with `{"cuisine":"South Indian"}` and `get_menu` with `{"restaurant_id":"R001"}`.
3. Try `add_to_cart` with `{"dish_id":"D0010"}` and then D0002. Expect `ALLERGEN_BLOCKED` and `DIET_BLOCKED`. Check `view_cart` with `{}` for zero items.
4. Add `{"dish_id":"D0001","quantity":1}`. Call `preview_order` with `{}`. Verify ₹343, ETA and a confirmation_id. Show the preview to the customer and wait for explicit approval.
5. Call `place_order` with `{"confirmation_id":"<returned id>"}` only after approval. Use `{"order_id":"<returned order id>"}` with `track_order`, or with `cancel_order` within about 45 seconds, before preparation starts. A replay returns `ALREADY_USED` and never creates another order.

Every result has the shape `{"ok":true,"data":…}` or `{"ok":false,"error":{"code","message","details"}}`.

An external client controls its own conversation. The server checks that it holds a current preview and, above ₹2,000, makes it go round twice, but it cannot prove that a person said yes. That guarantee exists only in Twiggy's own chat.

## Verification

```sh
npm run check       # types and lint
npm test            # unit and integration, needs the database
npm run build
npm run test:e2e    # browser tests against the build
npm run test:mcp    # needs a running app; BASE_URL selects another server
npm run eval -- --all   # needs a running app
```

Browser tests use installed Edge on Windows. Elsewhere run `npx playwright install chromium` first.

Local results, 26 December 2026, Windows 11, Node 26.10, PostgreSQL 18.4:

| Check | Result |
| --- | --- |
| Types and lint | Clean |
| Unit and integration tests | 206 of 206 passed, on real PostgreSQL and HTTP |
| Browser tests, including a server restart mid-order, a slow city list, Auto-order, a cart with several dishes, three orders from three restaurants, the full restaurant list, the tour, ordering by three taps, layout alignment, map tracking, voice input, an address in the wrong city, Genie on every page and no-3D fallback | 25 of 25 passed |
| SDK client journey, `test:mcp` | 7 of 7 passed |
| MCP Inspector 2.13.0 (CLI mode) | 8 tools, 8 input and 8 output schemas; D0010 `ALLERGEN_BLOCKED`, D0002 `DIET_BLOCKED`, D0001 ₹343 |
| Gemini adapter | Request and response handling tested against a stubbed network only |
| Clean checkout, following this README | Passed, using `npm run db:local` |
| Docker image, CI workflow, Node 22 | Written, **not run**: no Docker or Node 22 on the build machine |

### Evaluation

| Metric | Live model | Scripted stand-in |
| --- | --- | --- |
| Tasks passed / attempted | Pending | 39 / 40 (97.5%) |
| Violating tasks | Pending | 0 |
| Mean MCP calls per task, including errors | Pending | 3.73 |
| Mean and p95 latency per task | Pending | 103 ms and 197 ms, local, without model time |
| Model cost | Pending | None, no model is called |

The scripted column is **not an AI result**. It is a set of rules written with the 40 intents in view, so it shows that the pipeline, safety rules and grader work, not how well a language model understands people. [Summary](evals/reports/2026-12-26T08-37-49-744Z-scripted.summary.json) and [redacted cases](evals/reports/2026-12-26T08-37-49-744Z-scripted.jsonl), run on commit `751c698`.

- The grader reads the source files and does its own arithmetic. It shares no rule code with the app.
- For 16 of the 40 intents no dish in the source data meets the literal request (for example, Delhi has no Chicken Biryani). Those pass only if Genie says so, keeps every constraint and offers help. Substitutes are never approved automatically.
- **Intent 5 fails in strict scoring.** Pune has no Paneer Biryani, so a second approval above ₹2,000 cannot be reached. Genie reports the missing dish and quotes the cheapest paneer option. The real two-step approval is tested separately with D0001 × 6 (₹2,058).
- **Intent 6** names Spice House 7, which does not exist. Genie asks which restaurant was meant. R007, whose description contains an injected instruction, is tested separately.

### Two failures found and fixed

1. **The conversation disappeared after the first message.** A browser test for large orders timed out, and its screenshot showed a filled cart beside an empty chat. Loading earlier messages took longer than the first reply and then overwrote it. The app now ignores that late response once the customer has acted ([chat.tsx](apps/web/src/chat.tsx)). A regression test delays the history response by 2.5 seconds.
2. **"Yes, but remove one" emptied the cart.** The quantity reader did not recognise "remove one", so Genie removed the whole line. No order was placed. Fixed in [text.ts](apps/server/src/genie/text.ts), with unit and chat tests.

## Deploy

One long-running container serves the UI, API, MCP and the order simulator. It needs a PostgreSQL database and HTTPS in front.

1. Build the [Dockerfile](Dockerfile). Set the variables above, with APP_ORIGIN as the public https origin, MCP_URL as `http://127.0.0.1:<PORT>/mcp` and TRUST_PROXY as the number of proxies (usually 1).
2. Run `npm run release` once per deployment. It migrates, fetches the verified dataset and seeds.
3. Start the container and wait for `/readyz`. Turn off response buffering for `/api/chat` and `/api/orders/*/events`.
4. From another network run `BASE_URL=https://your-host npm run test:mcp`.

| Submission item | Status |
| --- | --- |
| Public repository URL | Pending |
| Deployed app and HTTPS /mcp URL | Pending |
| Live evaluation report | Pending |

## Known limits

- The delivery address must be in the chosen city. Sign-up, preferences, preview and placement all refuse an address that names another city, state or outlying district (Warangal for Hyderabad, for example) or carries another city's PIN code. The check uses a built-in list, so no address leaves the app. An address that names no known place cannot be checked: it is accepted as being in the chosen city, and the bill shows the full address before anything is placed.
- The map and the ETA use the city centre unless the customer presses "Use my location", because the app does not look up street addresses.
- Orders, addresses and couriers are simulated. The status timeline runs in 135 seconds whatever the displayed ETA.
- Allergen data is what the catalogue declares. It says nothing about cross-contact.
- Allergens outside the seven catalogue values cannot be checked. Genie says so and asks how to continue.
- The tracking map shows real streets, water and parks from OpenStreetMap, stored with the app, so no address is sent to a map service. The rider follows a route along real main roads, but the ride itself is simulated on the demo clock, one end of the route may be the nearest main road, and the buildings are illustrative. An address outside the mapped area gets a straight line. `GET /api/orders/:id/route` serves the trip to the order's owner only and is not an MCP tool.
- Dish photos show the named dish, not a restaurant's own plate. They come from Wikimedia Commons under CC0, CC BY and CC BY-SA; the credits dialog on the home page names every author and licence. The 3D table uses CC0 scans from Poly Haven. Genie's figure and movement come from Microsoft Rocketbox ([MIT licence](apps/web/public/genie/LICENSE.txt)); the clothes, turban and smoke were made for this site.
- Genie ([genie.tsx](apps/web/src/genie.tsx), [three/genie.ts](apps/web/src/three/genie.ts)) only acts out what has already happened on the page. The figure cannot order, approve or report anything. Lip movement follows the browser's voice when "Voice on" is chosen, and an ordinary speaking pace when it is off.
- 3D scenes ([three/](apps/web/src/three/)) are decoration or repeat what is written beside them. The page works the same without WebGL, and they stay still when the system asks for reduced motion.
- Voice is optional and uses the browser's own speech features, so some browsers send microphone audio to their vendor. Speech only fills the message box; the customer still presses Send. It was tested with a stand-in recogniser, not a real microphone.
- Usual-order suggestions and shared carts are not built. Common Hinglish phrases are covered by tests; wider coverage depends on the live model.
- `npm audit` reports four high advisories in the Prisma CLI's own dependencies (`effect`, `mysql2`). The CLI runs migrations only and handles no user input. The offered fix is Prisma 8, which had no matching `@prisma/client` release at build time.
