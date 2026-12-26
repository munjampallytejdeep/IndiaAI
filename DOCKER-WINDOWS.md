# Run Twiggy Genie with Docker Desktop on Windows

Open the extracted project folder in VS Code. In Terminal → New Terminal choose PowerShell. Run each block from the directory containing Dockerfile, compose.yaml and package.json. Never run commands inside the ZIP viewer.

## How the pieces connect

Docker packages the app with its Linux runtime. The Dockerfile builds React and the Node server, then installs production dependencies in a smaller runtime image. Compose starts that image and PostgreSQL on one private network. Prisma creates tables and imports the catalogue. The worker in the app simulates orders. Gemini is a separate online service. Docker supplies neither the model key nor a public HTTPS address.

| Where the caller runs | Destination |
| --- | --- |
| Browser with full Compose | http://localhost:3000 |
| Browser in development mode | http://localhost:5173 |
| Node, Prisma or a DB viewer running on Windows | 127.0.0.1 port 5433, database twiggy |
| App container | db port 5432, database twiggy |
| Genie inside the app container | http://127.0.0.1:3000/mcp |
| MCP Inspector on Windows | http://localhost:3000/mcp |

Local PostgreSQL user and password are both postgres. These are local-only defaults. The separate twiggy_test database is for automated tests. The named db-data volume retains database records when containers are recreated. The local data directory holds catalogue JSON. Extracting to another folder can change the Compose project name and therefore the volume. Do not point this demo at a real production database.

**Lite mode** · For a slower laptop, open http://localhost:3000/?lite=1 or http://localhost:5173/?lite=1 during development. The cart, conversation, approvals and live text tracking work without loading the 3D avatar or map. Remove the query string to return to the full view.

## 1. Prepare once

Install [Docker Desktop for Windows](https://docs.docker.com/desktop/setup/install/windows-install/) with the WSL 2 backend and Linux containers. Open Docker Desktop and wait for the engine. If WSL is missing, use an administrator terminal for `wsl --install` and restart Windows when prompted. Install Node.js 22.18+ for local development. Full Compose can also run without host Node.

```powershell
wsl --status
docker version
docker compose version
Get-ChildItem Dockerfile,compose.yaml,package.json
```

Docker version should show both Client and Server. If the Server is missing, start Docker Desktop. For an old WSL installation, run `wsl --update` and restart Docker Desktop.

Create a fresh local configuration. The helper generates APP_SECRET, selects scripted demo mode, and preserves any existing .env. With Node installed use the following command.

```powershell
node scripts/setup-local.mjs
```

Without host Node run the helper in a temporary container instead.

```powershell
docker run --rm --mount "type=bind,source=$($PWD.Path),target=/app" -w /app node:22-bookworm-slim node scripts/setup-local.mjs
```

If you previously copied .env.example manually, check .env in VS Code. APP_SECRET must contain at least 32 random characters. Generate a local value with `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"` and paste it into .env only. Keep GENIE_PROVIDER=scripted for the first smoke test. Leave EVAL_TOKEN_ENABLED=true on the isolated judging instance.

## 2. Run the whole demo

```powershell
docker compose --profile app config --quiet
docker compose --profile app up -d --build --wait --wait-timeout 240
docker compose --profile app ps
Invoke-RestMethod http://localhost:3000/healthz
Invoke-RestMethod http://localhost:3000/readyz
(Invoke-RestMethod http://localhost:3000/api/meta).model
Start-Process http://localhost:3000
```

First startup needs internet for Docker images and dependencies. This revised ZIP includes verified JSON. A clean Git clone downloads the official archive during release if the data directory is empty. Compose starts the database, waits for health, applies migrations, seeds 120 restaurants and 3,000 dishes and starts the application. Readiness should show ok, database and seeded as true. Create a demo account, choose Bengaluru, vegetarian and peanut exclusion. Try “Mysore masala dosa”, then “yes”. No payment or real delivery occurs.

## 3. Test the judge connection

```powershell
docker compose exec -T app node apps/server/dist/test-mcp.js
$body = '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
$result = Invoke-RestMethod -Method Post -Uri http://localhost:3000/api/eval/token -ContentType 'application/json' -Body $body
$result.token | Set-Clipboard
```

Expect seven checks to pass. The last command copies a fresh test credential. If using MCP Inspector, start it on the host with `npx @modelcontextprotocol/inspector`, select Streamable HTTP, enter the MCP URL from the table and use Authorization with the value Bearer followed by a space and the token. Clear the clipboard afterward. Opening /mcp as an ordinary browser page is not an MCP test.

## 4. Develop with live reload

Use this alternative when editing code. Stop the app container first to free port 3000. Start the database only. Keep Docker Desktop open.

```powershell
docker compose --profile app stop app
docker compose up -d --wait db
npm ci
npm run data:fetch
npm run db:migrate
npm run db:seed
npm run dev
```

Visit http://localhost:5173. Keep this terminal running. In another terminal run the following commands. Browser tests use installed Edge on Windows by default.

```powershell
npm run check
npm test
npm run build
npm run test:e2e
npm run test:mcp
npm run eval -- --all
```

Run npm test before browser tests so the dedicated test database is prepared. Avoid running db:local and the Docker database together. Both use 5433. If you prefer bundled PostgreSQL, start npm run db:local in another terminal after stopping Compose. Its storage is separate.

## 5. Enable live Gemini

Open .env locally. Set GENIE_PROVIDER=gemini, GEMINI_API_KEY and GEMINI_MODEL to a working key and an available model ID in your provider account. Fill the two per-million-token pricing variables and GEMINI_PRICE_DATE for cost reporting. Never prefix these keys with VITE_ or commit .env. Use a fresh key if the previous one was shared.

Restart npm run dev, or use the following for full Compose.

```powershell
docker compose --profile app up -d --force-recreate --no-deps --wait app
(Invoke-RestMethod http://localhost:3000/api/meta).model
```

The provider should be gemini. The ready flag checks configuration presence only. Verify a real chat response and quota before a paid run. With host Node and npm ci installed, use `npm run eval -- --ids 1-3` first, then `npm run eval -- --all`. Inspect evals/reports and publish measured results with cost coverage. Scripted responses are for development.

## 6. Maintenance and common problems

```powershell
docker compose --profile app logs --tail 100 app db
docker compose exec db psql -U postgres -d twiggy -c "SELECT count(*) FROM dishes;"
docker compose --profile app down
```

The last command stops the demo and removes containers. Leave off the volumes flag to retain orders and users. To restart after a source edit, repeat Step 2. A plain restart does not rebuild the source.

| Symptom | What to check |
| --- | --- |
| Only db appears | Use --profile app for the full stack |
| Port already in use | Run Get-NetTCPConnection -LocalPort 3000,5433 and stop the conflicting project |
| App unhealthy | Read app logs. Check APP_SECRET, data directory permissions and database readiness |
| Dataset download unavailable | Restore the verified data folder from this ZIP. On a clean clone run npm run data:fetch with internet |
| Missing twiggy_test on an old database volume | Check databases with docker compose exec db psql -U postgres -l. If missing, run docker compose exec db createdb -U postgres twiggy_test |
| Browser origin rejected | Use localhost and the exact port above. Check APP_ORIGIN in development |
| Connection refused inside app | Compose sets DATABASE_URL to db:5432. Keep the host .env on 127.0.0.1:5433 |
| Credentials fail after restart | Preserve APP_SECRET. Confirm the same Compose project and .env are in use |
| Script execution disabled for npm.ps1 | Use npm.cmd and npx.cmd in PowerShell |

For remote judging deploy the Dockerfile with a private managed PostgreSQL database and HTTPS. Keep NODE_ENV=production there. The local Compose configuration uses development mode for local HTTP. Do not expose port 5433, local credentials or the Docker daemon. Follow the README release steps and verify the public endpoint from another network.

References include [Compose networking](https://docs.docker.com/compose/how-tos/networking/) and [Compose down](https://docs.docker.com/reference/cli/docker/compose/down/).
