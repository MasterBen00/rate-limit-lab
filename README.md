# Rate Limit Lab

**An interactive sandbox for rate-limiting algorithms.** Pick an algorithm, tune it, then throw traffic at it: one request, a burst, a steady stream or a spiky pattern. Watch each request get allowed or dropped on a live 30-second timeline, next to an animated view of the limiter's internal state.

The limiters are **real**. Every request goes to the Worker, and a Durable Object makes the allow/deny decision. The browser only draws what the server said.

- **Five algorithms:** token bucket, leaky bucket (as a queue), fixed window, sliding window log, sliding window counter
- **Tunable:** capacity / limit, refill or leak rate, window size
- **Traffic:** single request, burst of N (sent in parallel), steady stream at X req/s, spiky (1 req/s plus a burst every 4 s)
- **Live state:** token tank, draining queue, window counters and boundaries, timestamp log, weighted counter estimate
- **Compare mode** (`/compare`): the same request hits two limiters at the same instant, side by side
- **Deterministic replay** (`/replay`): edit timestamps or load recent live requests and replay them locally with step, pause and reset. The fixed-window boundary preset compares two bursts one millisecond apart.
- **Code to copy:** a Redis Lua script and a Spring Boot filter for each algorithm, filled in with the current settings. They are samples only; the lab does not use Redis. Tests run every script against the lab's own limiter
- **Real headers:** `RateLimit-Limit`, `RateLimit-Remaining`, `RateLimit-Reset`, `RateLimit-Policy`, `Retry-After`, and a real `429` when denied
- Light and dark theme, responsive down to 375 px, respects `prefers-reduced-motion`

Everything (Vue SPA and JSON API) ships as **one Cloudflare Worker**.

| Layer    | Tech |
| -------- | ---- |
| Frontend | Vue 3, Vite, TypeScript, Tailwind CSS v4, self-hosted fonts (Fontsource) |
| API      | Hono on Cloudflare Workers (`worker/`) |
| Limiters | Pure functions in `shared/limiter.ts`, executed in one Durable Object (SQLite-backed) per lab session |
| Abuse    | Workers Rate Limiting binding: 250 API requests per 10 s per IP |
| Tooling  | `@cloudflare/vite-plugin`: `npm run dev` runs the SPA and the Worker together in `workerd`; Vitest for the algorithms |

## How it stays honest

1. The browser creates a session id with `crypto.randomUUID()` and keeps it in `localStorage` (falls back to a per-tab id if storage is blocked).
2. Each request is `POST /api/lab/<session>/hit` with the lane config(s). The Worker validates and clamps the config, then calls the session's Durable Object.
3. The Durable Object reads the lane state, runs `decide()` and writes the new state with the **synchronous** SQLite KV API. There is no `await` between read and write, so a burst of parallel requests is strictly serialized (tested: 10 parallel hits on a capacity-5 bucket → exactly five `200`s and five `429`s).
4. The response carries the decision, the new state and the server time. Between responses the UI animates the state with the same pure `advance()` function (refill, drain, window roll-over), corrected for clock offset. It never decides anything itself.
5. Changing an algorithm or parameter starts that lane with a fresh limiter, on both sides.
6. Idle sessions delete their storage after one hour (Durable Object alarm).

## API

All under `/api`, all `Cache-Control: no-store`. `:session` must be a v4 UUID.

| Method & path | Purpose |
| --- | --- |
| `POST /lab/:session/hit` | Body `{ a: {algorithm, params}, b?: {...} }`. → `200` (allowed) or `429` (denied by lane A) with `RateLimit-*` / `Retry-After` headers and `{ seq, serverNow, lanes: { a: {config, decision, state}, b? } }` |
| `GET /lab/:session/state` | Current state of both lanes, advanced to now. Consumes nothing |
| `POST /lab/:session/reset` | Forget limiter state. Optional `?lane=a\|b` |

`algorithm` is one of `token-bucket`, `leaky-bucket`, `fixed-window`, `sliding-log`, `sliding-counter`. `params` is `{ limit, rate, windowMs }` (limit 1–50, rate 0.5–20 per second, window 1–30 s). Out-of-range numbers are clamped.

If the **abuse guard** (not the lab limiters) trips, the API returns `429 {"error":"abuse_limited"}` with `X-Abuse-Guard: 1`. The UI stops any running stream and shows a notice.

```bash
# capacity 3, so the 4th request is denied
for i in 1 2 3 4; do
  curl -si -X POST localhost:5173/api/lab/3f2b8c1e-5a4d-4e6f-9a7b-1c2d3e4f5a6b/hit \
    -H 'Content-Type: application/json' \
    -d '{"a":{"algorithm":"token-bucket","params":{"limit":3,"rate":0.5,"windowMs":1000}}}' | head -1
done
```

## Local development

Requirements: Node 20+ and npm.

```powershell
npm install
npm run dev
```

Open http://localhost:5173. The Vite dev server runs the Vue app with HMR, and the Worker plus Durable Object run in the real `workerd` runtime. Local DO data lives in `.wrangler/state` (git-ignored).

Other scripts:

| Script | What it does |
| --- | --- |
| `npm test` | Vitest unit tests for the five algorithms (`test/limiter.test.ts`) |
| `npm run typecheck` | `vue-tsc -b` over the app, the Worker, the tests and the Vite config |
| `npm run build` | typecheck + production build into `dist/` |
| `npm run preview` | build, then serve the production build locally on workerd |
| `npm run deploy` | build + `wrangler deploy` |
| `npm run cf-typegen` | regenerate `worker-configuration.d.ts` after changing `wrangler.jsonc` |

> npm 11 may ask you to approve install scripts. `esbuild` and `workerd` are already approved in `package.json` (`allowScripts`).

## Deploy to Cloudflare

Uses the free Workers plan (SQLite-backed Durable Objects and the Rate Limiting binding are both available on it).

1. **Log in** (opens a browser):

   ```powershell
   npx wrangler login
   ```

2. **(Optional) choose a rate-limit namespace id.** `ratelimits[0].namespace_id` in `wrangler.jsonc` (`"4311"`) only needs to be a number that's unique within your account.

3. **No storage to create.** The `LabSession` Durable Object class is created by the `migrations` entry on first deploy. No KV, D1 or R2.

4. **Deploy:**

   ```powershell
   npm run deploy
   ```

5. **Custom domain (`ratelimit.baniamin.com`).** The `baniamin.com` zone must be on the same Cloudflare account. Either uncomment the `routes` block at the bottom of `wrangler.jsonc` and deploy again:

   ```jsonc
   "routes": [{ "pattern": "ratelimit.baniamin.com", "custom_domain": true }]
   ```

   or add it in the dashboard: *Workers & Pages → rate-limit-lab → Settings → Domains & Routes → Add → Custom domain*.

6. **Logs:** `npx wrangler tail`, or *Workers → rate-limit-lab → Logs* (observability is enabled).

## Project layout

```
index.html              SPA shell (no inline scripts: CSP-friendly)
public/                 favicon.svg, theme-init.js, _headers (CSP and security headers)
shared/limiter.ts       the five algorithms as pure functions + API types (used by Worker and app)
src/
  lib/useLab.ts         lane state, sending requests, clock offset, counters
  lib/api.ts            fetch wrappers (reads the real RateLimit headers)
  lib/algorithms.ts     explanations, pros/cons, labels
  lib/codeSamples.ts    Redis Lua and Spring Boot versions of each limiter
  lib/session.ts        session id in localStorage
  lib/useNow.ts         animation clock (slows to 2 Hz under prefers-reduced-motion)
  pages/                LabPage (single + compare), NotFoundPage
  components/           StateViz, TimelineChart (canvas), LaneConfigurator, LaneStats, HeadersPanel, ExplainPanel, CodePanel, ...
  style.css             Tailwind v4 + Midnight Signal tokens (dark and light)
worker/
  index.ts              Hono API, validation, abuse guard, RateLimit headers
  lab-session.ts        LabSession Durable Object (serialized decisions, idle cleanup)
test/limiter.test.ts    algorithm unit tests
test/code-samples.test.ts  Lua samples checked against shared/limiter.ts
wrangler.jsonc          Worker, assets, Durable Object and rate-limit bindings
```

---

Made by [Baniamin Shams](https://baniamin.com).

## Licence

The code is open source under the [MIT licence](LICENSE).
