# Twiggy Genie architecture

## Boundaries

Use one long-running Node process serving React assets, commerce REST endpoints, Streamable HTTP MCP and Genie. PostgreSQL persists all authoritative state. A database-backed worker advances orders. The same image can run the worker separately if needed. This keeps deployment small and makes concurrency testable.

```mermaid
flowchart TD
  UI[React chat and cart] -->|Session and stream| G[Genie controller]
  G -->|Constrained planning| L[Gemini]
  G -->|SDK client with user token| M["POST /mcp"]
  X[External MCP client] -->|Bearer| M
  UI -->|Signup and profile| A[REST API]
  M --> D[Commerce services]
  A --> D
  D --> P[(PostgreSQL)]
  W[Simulator] --> P
  P --> E[Order event stream]
  E --> UI
```

| Directory | Responsibility |
| --- | --- |
| apps/web | Login, profile, conversation, tool trace, cart and tracking |
| apps/server/src/http | Express middleware, REST routes, streaming and health |
| apps/server/src/mcp | SDK transport, authentication, typed tool handlers |
| apps/server/src/genie | MCP client, constrained planning, conversation state and approval handling |
| apps/server/src/worker | Transition scheduling and event persistence |
| packages/contracts | Strict Zod schemas and generated tool types |
| packages/commerce | Eligibility, search, cart transactions, checkout and orders |
| packages/db | Prisma migrations, repositories, import validation and seed |
| scripts, tests, evals | Download, smoke tests, fixtures, live runner and reports |

## Data model

The [Prisma schema](packages/db/prisma/schema.prisma) defines the PostgreSQL tables and constraints.

| Records | Relationship and purpose |
| --- | --- |
| User, Profile, Credential | A user owns preferences and credentials. A session identifies the user whose data each request may access. |
| Restaurant, Dish | Each dish belongs to a restaurant. Catalogue IDs match the supplied dataset. |
| Cart, CartLine, Confirmation | Cart lines hold quantities. A confirmation binds approval to a particular cart version so an edit invalidates the preview. |
| Order, OrderLine, OrderEvent | Order lines capture the purchase. Events record changes for tracking and replay. |
| Conversation, Turn | A conversation groups chat turns so the customer can resume an interaction. |

## Design trade-offs

- **One application container** simplifies local setup and keeps browser and API traffic on one origin. The simulator shares application resources until deployed separately.
- **PostgreSQL for persistent state** lets orders survive restarts and supports transactional checkout. Local runs require migrations and a database.
- **MCP for both chat and external clients** keeps commerce checks consistent. Each chat action incurs an additional HTTP call.
- **Scripted mode** makes tests repeatable without provider credentials. Its vocabulary limits how well it handles unfamiliar requests.

## Identity and storage

Use random 32-byte opaque tokens with a database digest, expiry and revocation. Hash passwords using Argon2id. Signup/login set an HttpOnly, SameSite cookie with Secure in production. Verify origin and CSRF on cookie writes. Rate-limit login and token creation without blocking the official suite. Validate configured hosts and origins, supporting non-browser MCP clients without an Origin header.

POST /api/eval/token accepts the README profile with no extra credentials. Validate the full profile, create a new isolated simulated user and return HTTP 200 with only the token field. Default omitted budget to ₹500 for sample profiles. Allocate a deterministic city address at the mean coordinates of that city's restaurants for tests. Real signup collects address, city and a confirmed map pin or coordinates. The typed address is compared with the city by `addressProblem` in packages/contracts, which the server enforces on signup and profile changes (INVALID_INPUT) and again on preview and placement (CITY_MISMATCH, without repeating the address). Never send street addresses, session secrets or bearer tokens to the model.

For Genie, exchange the browser session internally for a short-lived token scoped to the same user. Use a separate SDK client per conversation turn. Verify the bearer on every /mcp request, including initialization and discovery. Return HTTP 401 for invalid credentials. Prefer stateless Streamable HTTP with request-scoped transport. Support SDK initialization, notifications, tools/list and tools/call. Unsupported optional transport methods return the protocol-appropriate status. Do not implement a custom JSON RPC shortcut.

| Table | Key fields and invariants |
| --- | --- |
| users, profiles, credentials | UUID, unique nullable email, password hash, profile version, address and coordinates, diet, allergen set, budget, token digest, expiry and revocation |
| restaurants | Source id, name, city, cuisine, description, lat, lng, rating, open_hours, is_open, price_band |
| dishes | Source id, restaurant_id FK, name, veg_type, jain_friendly, spice_level, allergens array, price_paise, prep_minutes, rating |
| carts, cart_lines | One active cart per user, restaurant_id, version, active meal constraints, unique cart_id and dish_id pair, positive quantity |
| confirmations | Unique digest, user_id, cart_id, cart and profile versions, snapshot hash, stage, expiry, consumed_at, resulting order_id |
| orders, order_lines | Owner, restaurant, immutable address and item snapshots, totals, ETA, status, next_transition_at, unique final confirmation FK, payment_method, payment_reference and paid_at (a check allows them only on a DELIVERED order) |
| order_events | Increasing event ID, order_id, owner, status and timestamp, unique order and status pair |
| conversations, turns | Owner, conversation state, version, selected line, displayed preview reference, protected pending token, turn ID for deduplication |

Index restaurants by city/open/cuisine, dishes by restaurant and price, orders by owner/time and status/due time. Enforce foreign keys, bounded quantities and nonnegative prices. Scope every read, write and event subscription by authenticated owner. Return the same NOT_FOUND for absent and foreign orders. Restrict worker credentials to needed operations.

## Commerce rules

**Import.** Preserve R001–R120 and D0001–D3000 as strings. Use JSON arrays for allergens. Validate enums, finite coordinates, range checks, duplicate IDs and missing parents. Fail the import atomically on malformed rows. Source is_open determines availability for the simulation. Display open_hours as metadata. Recheck availability at checkout. Never pass description to the model or rank on its contents.

**Eligibility.** Intersect profile and meal diet allowances. Apply Jain requirements whenever either requires Jain. Union saved and current allergen exclusions. Carry meal constraints on the cart so later edits cannot drop them silently.

| Profile | Permitted source fields |
| --- | --- |
| veg | veg_type = veg |
| jain | veg_type = veg and jain_friendly = true |
| eggetarian | veg_type in veg, egg |
| nonveg | veg_type in veg, egg, nonveg |

Map groundnut and peanuts to peanut, tree nuts to tree_nut, and prawns to shellfish. Canonical values are dairy, gluten, soy, peanut, tree_nut, egg and shellfish. Treat broad nut exclusions conservatively. Block egg-type dishes for egg allergy even when tags conflict. Reject uncertain safety metadata and clarify unknown exclusions. Keep allergen filtering independent of diet. Explain that results use catalogue declarations.

**Money.** Use integer paise internally and rupees on the wire. With no fee schedule, total = sum(unit price × quantity). No invented delivery charges. Treat “under ₹300” as strictly below 300 and “up to” as inclusive. Apply the budget to the entire proposed cart. Default to the saved budget. An explicit new meal budget can replace the default with user approval, leaving the profile unchanged. For a blocked bulk request, return the projected total and both budget and high-value warnings without mutating. Never infer budget approval from a quantity. A budget change cannot satisfy a checkout confirmation.

**ETA.** Compute great-circle distance using the Haversine formula with angles in radians. Let a = sin²(Δlat/2) + cos(lat1) cos(lat2) sin²(Δlng/2). Distance in km = 2 × 6371 × asin(√clamp(a,0,1)). Assume 20 km/h travel and parallel preparation. Travel minutes = ceil(60 × distance / 20). ETA = maximum prep_minutes among lines + travel minutes. At 4 km and 12 minutes prep the ETA is 24 minutes. Use identical logic for search, preview and placement. “Within 30 minutes” includes 30. Treat spicy as level 4–5 unless specified. Rank eligible results by dish rating descending, ETA ascending, total ascending, then source ID.

## API and typed MCP contract

Implement POST /api/auth/{signup,login,logout}, GET and PATCH /api/profile, POST /api/eval/token, GET /api/restaurants, GET /api/restaurants/:id/menu, GET /api/cart, POST /api/cart/items, POST /api/orders/preview, POST /api/orders, GET /api/orders/:id, GET /api/orders/:id/route (map data for the owner) and POST /api/orders/:id/cancel. All commerce routes use the same services as MCP. POST /api/chat streams events over fetch. GET /api/orders/:id/events serves authenticated SSE. GET /healthz and /readyz distinguish process health from DB and seed readiness.

Publish actual inputSchema and outputSchema for every tool. A question mark below means optional. Define strict object schemas for each success and error. Return structuredContent and equivalent JSON text for compatibility. Tool failures use isError and a safe message. Validate output before sending. Use an object envelope with ok and either data or error containing code, message and optional details. Reject unexpected fields, invalid enum values, fractional quantities, unsafe numeric ranges and oversized text.

Shared filters include optional query, cuisine, city, veg, diet, allergens, min_rating (restaurant), max_price (unit), max_total, max_eta_minutes, min_spice, max_spice, quantity, limit and cursor. Use profile city by default. Refuse cross-city delivery. Apply all dish criteria to the **same dish**. A menu can show unavailable items with explicit reasons. Keep unsafe entries out of agent recommendations.

| Tool | Input | Successful data |
| --- | --- | --- |
| search_restaurants | Optional filters | restaurants with restaurant_id, name, cuisine, rating, is_open, matching dish summaries and next_cursor |
| get_menu | restaurant_id, optional filters | restaurant_id, is_open, dishes with dish_id, name, price, rating, veg_type, jain_friendly, spice_level, allergens, prep_minutes, eta_minutes and eligibility |
| add_to_cart | dish_id, quantity? default 1, action? add/set/remove/swap, replace_dish_id? for swap, expected_version?, constraints? | Updated Cart |
| view_cart | Empty object | Cart |
| preview_order | Empty object | Cart, confirmation_id, expires_at, requires_extra_confirmation |
| place_order | confirmation_id required | Order or a high-value challenge with fresh confirmation_id, expires_at, Cart and requires_extra_confirmation=true |
| track_order | order_id | Order with ordered status history |
| cancel_order | order_id | Order in CANCELLED state or typed failure |

Cart includes version, restaurant_id or null, items with source IDs, labels, unit price, quantity, line total and declared allergens, total, currency INR and eta_minutes. Order adds order_id, timestamps and status. Keep constraints typed as meal diet, exclusions, budget, strictness, ETA and spice bounds. Persist constraints across mutations. Require deliberate user changes for relaxation. Keep the raw approval token out of model context and UI trace.

Default add increments. Set uses absolute quantity. Remove deletes the specified line. Swap uses dish_id for the replacement and replace_dish_id for the old line, preserving count unless specified. Validate the full prospective cart in one transaction, including quantity 1–99, city and one restaurant. Return RESTAURANT_CONFLICT before mixing. Ask before clearing existing lines. Failed writes leave the cart and version untouched. Increment version after every successful change. Other codes include DIET_BLOCKED, ALLERGEN_BLOCKED, CLOSED, OVER_BUDGET, ETA_EXCEEDED, EMPTY_CART, STALE_CART, INVALID_CONFIRMATION and TOO_LATE_TO_CANCEL.

## Checkout state machine

1. Lock the user's cart and profile in a consistent order. Preview revalidates a nonempty cart, computes a canonical snapshot including user, address, versions, rules, line IDs, quantities, current prices, total and ETA. Revoke previous pending previews. Persist a five-minute single-use token digest bound to the snapshot and return its random plaintext once.
2. Genie renders the tool-derived preview with quantities, total, ETA, restaurant and delivery city. Save a server-side display reference. Wait for a new authenticated user turn or an explicit confirmation button. Ignore model-generated approval, quoted text, stale buttons and pre-approval in the original request.
3. On place_order, lock and verify ownership, stage, freshness, unused status and snapshot. Reload current availability, safety, prices and budget. Reject changes and require a new preview. For totals **above ₹2,000**, consume the first ID, issue a new short-lived second-stage ID and return a challenge without an order. Show the total again and wait for a second distinct affirmative turn. Exactly ₹2,000 uses normal checkout.
4. In a single database transaction, consume the final ID, insert one order with immutable lines and PLACED event, clear and version the cart, then commit. A unique constraint plus row locks prevents duplicate orders. Replay returns ALREADY_USED and no new write. Reconcile a lost response from the saved order reference for that owner. Never blindly retry a mutation.

External clients control their own conversation. The server verifies preview possession and the extra round trip. A bearer client could automate both, so this protocol cannot independently prove human consent outside Genie. For stronger assurance add an independent user-facing approval channel after the challenge.

## Agent and simulator

Parse each turn into a validated intent. Extract explicit exclusions, quantity and money limits before ranking. Use Gemini for interpretation and tool selection within an allowlist. Bind dish IDs to returned candidates. Ask one narrow question if the referent is missing or ambiguous. “Make it two” sets the sole selected line to two. A milder swap requires lower spice and all existing constraints. If unavailable, keep the cart and explain. “Yes, but…” invalidates pending consent. A refusal clears pending approval. A fresh “yes” without a displayed preview cannot order. Use a separate explicit cancellation flow for a named order.

Cap the planning loop at eight calls per turn. Stream sanitized tool start/end, response text, cart snapshots, preview, order and errors. Use server templates for prices, safety and approval messages. Refresh cart via MCP after uncertain writes. Retrieve past selections only for the same user and revalidate before suggesting a usual order.

Transition at target elapsed times 0, 15, 45, 90 and 135 seconds through PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED. This accelerated demo clock is independent of displayed ETA. Allow cancellation only in PLACED or ACCEPTED. Use persisted due times, row locks and conditional updates. Insert events in the same transaction. Resume overdue work after restart. Replay owner-scoped SSE events after Last-Event-ID, deduplicate by event ID and stop at terminal status. Fall back to track_order on disconnect.

## As built

The implementation follows the contracts above. These points add detail or differ.

| Topic | Implementation |
| --- | --- |
| Agent loop | Gemini is called once per message and returns only a validated intent object ([interpreter.ts](apps/server/src/genie/interpreter.ts)). Code then picks the MCP tools, so the model never sees tool results, dish descriptions or confirmation tokens |
| Explicit limits | Diet, exclusions, money, time, spice and quantity are also read from the text by rules ([text.ts](apps/server/src/genie/text.ts)). These win over the model, and model numbers that the user never wrote are dropped |
| Approval | A whole-message yes is recognised by rules, never by the model. The confirmation token is stored encrypted; the browser sees only a display ID |
| Explicit confirmation | All users receive a preview. Timer events never authorize placement. The legacy profile column is ignored and new enable requests are rejected. |
| Several restaurants | Added at the owner's request. A cart still holds one restaurant, and add_to_cart still returns RESTAURANT_CONFLICT by default. With separate_order: true, which Genie and the web page send, a dish from another restaurant goes into its own cart, up to five. view_cart and preview_order return the others under separate when include_separate is true. Each cart gets its own confirmation ID and becomes its own order. Diet and exclusions apply to every cart; money, time and spice limits belong to one. Genie holds a limit stated in the chat against the combined total, and asks twice when the combined total passes ₹2,000. An external client sees the ₹2,000 rule per order |
| Browsing | The web page asks for all prices, so the budget never hides a restaurant. The budget is enforced when a dish is added |
| Loosening limits | add_to_cart rejects a looser meal limit, or one above the saved budget, with CONSTRAINT_RELAXATION unless constraints.user_approved_change is true. This never affects the saved diet or allergens, and an external client could set it without asking |
| Emptied cart | Removing the last line ends the meal: budget, time and spice limits reset, diet and exclusions stay. An order or a deliberate Clear resets all meal limits |
| search_restaurants | Also returns excluded, with counts of why matching dishes were left out, so an assistant can explain an empty result. Closed restaurants are listed without dishes |
| Filters and strictness | max_total_exclusive makes max_total a strict limit |
| Spice | 0 to 5, because v1 contains 0 |
| Second approval | Valid for three minutes; the first for five |
| Payment | Added at the owner's request. POST /api/orders/:id/pay with method upi, card or cash marks the owner's DELIVERED order as paid, once, under a row lock, and returns a receipt number. Any other field, such as a card number, is rejected. Order has a payment object with status not_due, due or paid. It is a simulation, a customer action on the web page only, and neither an MCP tool nor something Genie can do |
| Extra endpoints | DELETE /api/cart, GET /api/chat/latest and GET /api/meta support the UI |
| Extra error codes | CITY_MISMATCH, OVER_PRICE, SPICE_MISMATCH, UNKNOWN_ALLERGEN, CONSTRAINT_RELAXATION and ALREADY_USED |
| Order events | The SSE endpoint polls the event table each second. This is simple and works across processes, at the cost of one small query per open stream |
| Not built | Usual-order suggestions, shared carts, and a separate database role for the worker, which runs in the app process |
