# F1: Auth, the gateway and the app shell 🔐

> **In one sentence:** you can now create an account, log in and out, and see the Earth Pulse website, which fits phones, tablets and desktops and keeps a live connection open to the server.
> **Time to read:** ~20 min · **New words:** client/server, API, REST, status code, gateway, proxy, hash, JWT, access token, refresh token, rotation, denylist, rate limit, WebSocket, room, React component, hook, context, protected route, responsive, breakpoint, ARIA, toast (all in the [glossary](../GLOSSARY.md))

---

## 1. What we built and why

Open **http://localhost:5180** and you'll see the first real piece of Earth Pulse:

- **A website** with a sidebar on desktop, a slim icon rail on tablets and a bottom tab bar on phones. It has a dark/light switch, and a **● Live** badge that shows the live connection is open.
- **Accounts:** register, log in and log out. Pages like *My Places* need a login; *Live Earth* and *Stats* don't.
- **auth-service** (port 4001), the "ID desk": it stores users, checks passwords and hands out passes (tokens).
- **The gateway** (port 4000), the "reception desk": the **only** door the browser uses. It checks passes, stops floods of requests, sends each request to the right service, and pushes live messages to browsers.

Everything later (the globe, alerts, the AI) plugs into this frame.

---

## 2. The ideas behind it

### 🗣️ Client, server, API and status codes

- 🧠 **Analogy:** a restaurant. You (the **client**) order from a **menu** (the **API**); the kitchen (the **server**) answers. Every answer starts with a short code: "here you go", "we don't have that", "please wait".
- ⚙️ **The real thing:** the browser sends HTTP requests like `POST /api/auth/login`. Every answer has a **status code**:

  | Code | Meaning |
  |---|---|
  | 200 | OK |
  | 201 | Created |
  | 400 | Your request is wrong |
  | 401 | Log in first |
  | 409 | Conflict, e.g. the email is taken |
  | 429 | Too many requests |
  | 502 | A service behind the door didn't answer |

  Our errors always look the same: `{"error": {"code": "...", "message": "..."}}`.

### 🛎️ The gateway, our only door

- 🧠 **Analogy:** hotel reception. Guests never wander into the kitchen. Reception checks your key card, then sends a porter with your request to the right room.
- ⚙️ **The real thing:** every request to `/api/...` goes through [the gateway](../../services/gateway/src/app.ts), in this order:
  1. **Rate limit by IP address**: too many tries in a minute → 429.
  2. **Who are you?** It checks the access token. It also **deletes** any `x-user-id` header the browser sent, because a browser could fake one. Only the gateway sets it, after checking the token.
  3. **Rate limit by user.**
  4. **Proxy:** it forwards the request to the right service (`/api/auth/login` → auth-service `/auth/login`) together with the secret `x-internal-token`, which auth-service demands.

  The routing rules sit in plain lists in [`policy.ts`](../../services/gateway/src/policy.ts): which paths are public, which service owns which path, and how many requests per minute are allowed.
- 🌍 **Why it matters:** services don't each re-check logins or limits. And a service can't be reached around the gateway, because without the internal token it says 401.

### 🔑 Passwords: hashing with bcrypt

- 🧠 **Analogy:** a meat grinder. You can turn steak into mince, but never mince back into steak. To check a password we grind what you typed and compare the mince.
- ⚙️ **The real thing:** we store only a **bcrypt hash** like `$2b$10$TSL…`, never your password ([`app.ts`](../../services/auth-service/src/app.ts)). bcrypt is deliberately *slow*, so guessing millions of passwords takes forever.
- **Two quiet safety details:**
  - A wrong email and a wrong password get the *exact same* answer ("Email or password is incorrect"), so nobody can find out which emails have accounts.
  - We even run a fake bcrypt check for unknown emails, so both cases take the same time.

### 🎫 Tokens: access, refresh and rotation

- 🧠 **Analogy:** at a festival you get a **wristband** (valid 15 minutes) and a **ticket stub** (valid 30 days). Guards only look at the wristband. When it expires, you show your stub at the booth: they tear up the old stub and give you a *new* wristband and a *new* stub.
- ⚙️ **The real thing:**
  - The **access token** is a **JWT**: signed text that says "user 6b25…, valid until 20:52". The gateway checks the signature with a secret only our servers know, so nobody can forge or edit one ([`jwt.ts`](../../packages/common/src/auth/jwt.ts)). It lives in the browser's **memory** only.
  - The **refresh token** is a long random string, saved in the browser. In Redis we store only its **SHA-256 fingerprint** (`refresh:{hash}`) ([`token-store.ts`](../../services/auth-service/src/token-store.ts)).
  - **Rotation:** using a refresh token *deletes* it (Redis `GETDEL`) and creates a new one. A stolen old stub is useless.
- **Logging out** deletes the refresh token and puts the access token's id on a **denylist** (`deny:jti:…`) until it would have expired anyway. Until then the gateway refuses it ("This session was logged out").
- **In the browser** ([`api.ts`](../../apps/web/src/lib/api.ts)): if a request gets 401, the app quietly uses the refresh token, gets a new access token and retries. If several requests fail at once, they **share one** refresh.

### 🚦 Rate limiting

- 🧠 **Analogy:** a bouncer with a clicker. Each person gets 20 clicks a minute at the login door; the 21st waits.
- ⚙️ **The real thing:** for each request, Redis adds 1 to a counter named after you and the current minute, e.g. `rl:auth:203.0.113.7:29960078`. That key deletes itself after 60 s. Past the limit you get **429** with a `Retry-After` header saying how many seconds to wait.
- 🌍 **Limits:** 300 requests a minute in general, and 20 logins/registrations a minute per IP address. There are also limits ready for geocoding (F6) and chat (F11).

### 📞 Live connection: WebSocket, Socket.IO and rooms

- 🧠 **Analogy:** instead of you phoning the restaurant every minute ("is my food ready?"), the restaurant keeps a line open and tells you the moment it's ready.
- ⚙️ **The real thing:** the browser opens a **Socket.IO** connection to the gateway ([`live.ts`](../../services/gateway/src/live.ts)). Every connection joins the room `global`. A logged-in one also joins `user:{yourId}`.
- **How services talk to browsers:** they never do directly. A service **publishes** a message on a Redis channel:
  - `live:global` reaches everyone;
  - `live:user:{id}` reaches only that person.

  The gateway, listening on those channels, forwards each message to the matching room.
- 🌍 **Why it matters:** in F2, new earthquakes will arrive exactly this way. For now there's a demo message type, `notice`, which shows a toast.

### 🖼️ React: components, context, hooks and protected routes

- ⚙️ The website is built from **components**: small functions that return a piece of screen ([`AppShell.tsx`](../../apps/web/src/layout/AppShell.tsx), [`Sidebar.tsx`](../../apps/web/src/layout/Sidebar.tsx), [`LoginPage.tsx`](../../apps/web/src/pages/auth/LoginPage.tsx)…).
- **Shared things live in Providers (context):**
  - who's logged in, in [`AuthProvider`](../../apps/web/src/auth/AuthProvider.tsx);
  - the live connection, in [`LiveProvider`](../../apps/web/src/live/LiveProvider.tsx);
  - the theme, in [`ThemeProvider`](../../apps/web/src/theme/ThemeProvider.tsx).

  Any component reads them with a **hook**, such as `useAuth()` or `useLive()`.
- **Protected routes:** [`RequireAuth`](../../apps/web/src/auth/RequireAuth.tsx) wraps the private pages. If you're not logged in, it sends you to `/login?from=/places` and brings you back afterwards.
- **Responsive:** Tailwind classes like `md:flex` ("from 768 px up, show this") switch the layout at our **breakpoints**: 768 px (phone → tablet) and 1024 px (tablet → desktop).
- **Accessible:**
  - a "Skip to content" link for keyboard users;
  - `aria-label` on icon-only buttons;
  - `aria-current="page"` on the active nav link;
  - error messages wired to their fields;
  - the Live badge always has words, not just a coloured dot.

---

## 3. How the data flows

**Logging in:**

```
 browser ── POST /api/auth/login {email,password} ──► Vite (5180) ──► gateway (4000)
   1. rate limit (IP)   2. remove fake headers, add x-internal-token
                                                          │
                                                          ▼
                                              auth-service (4001)
   3. find user in MongoDB (ep_auth.users)   4. bcrypt.compare(password, hash)
   5. sign access token (JWT, 15 min)        6. new refresh token → Redis refresh:{sha256}
                                                          │
 browser ◄────────────────── {user, accessToken, refreshToken} ◄──┘
   access token → memory    refresh token → localStorage    then opens the live connection
```

**A live message:**

```
 redis-cli publish live:user:<id> '{"event":"notice","data":{"message":"Hi!"}}'
        │  (later: alert-service, agent-service…)
        ▼
 gateway (listening on live:*) ──► Socket.IO room "user:<id>" ──► your browser shows a toast
```

---

## 4. The files we touched

| File | What it does |
|---|---|
| [`services/auth-service/src/app.ts`](../../services/auth-service/src/app.ts) | Register, login, refresh, logout, me. **Start reading here** |
| [`services/auth-service/src/users.ts`](../../services/auth-service/src/users.ts) | Users in MongoDB (unique email index) |
| [`services/auth-service/src/token-store.ts`](../../services/auth-service/src/token-store.ts) | Refresh tokens (hashed) and the denylist in Redis |
| [`packages/common/src/auth/jwt.ts`](../../packages/common/src/auth/jwt.ts) | Making and checking access tokens, shared by auth and gateway |
| [`services/gateway/src/policy.ts`](../../services/gateway/src/policy.ts) | The rules: routes, public paths, rate limits |
| [`services/gateway/src/middleware.ts`](../../services/gateway/src/middleware.ts) | `rateLimit` and `authenticate` |
| [`services/gateway/src/app.ts`](../../services/gateway/src/app.ts) | Puts it together: limits → auth → health → proxy |
| [`services/gateway/src/live.ts`](../../services/gateway/src/live.ts) | Socket.IO + forwarding Redis `live:*` messages |
| [`apps/web/src/lib/api.ts`](../../apps/web/src/lib/api.ts) | The browser's API client: tokens, auto-refresh, errors |
| [`apps/web/src/auth/AuthProvider.tsx`](../../apps/web/src/auth/AuthProvider.tsx) | Login state and restoring a session on reload |
| [`apps/web/src/live/LiveProvider.tsx`](../../apps/web/src/live/LiveProvider.tsx) | The live connection and the Live / Reconnecting badge |
| [`apps/web/src/layout/`](../../apps/web/src/layout) | Sidebar, rail, bottom tabs, top bar |
| [`apps/web/src/pages/auth/`](../../apps/web/src/pages/auth) | Login and register forms with instant validation |
| Tests | [`auth.test.ts`](../../services/auth-service/test/auth.test.ts), [`gateway.test.ts`](../../services/gateway/test/gateway.test.ts), [`api.test.ts`](../../apps/web/test/api.test.ts), [`jwt.test.ts`](../../packages/common/test/jwt.test.ts) |

The refresh endpoint, read line by line:

```ts
const { refreshToken } = refreshSchema.parse(req.body);            // check the body has a token
const userId = await tokens.takeRefresh(hashToken(refreshToken));  // fingerprint it, read AND delete it in Redis
const user = userId ? await users.findById(userId) : null;         // who did it belong to?
if (!user) throw unauthorized("Your session has expired…");        // unknown, used before, or expired → 401
const session = await startSession(user);                          // brand-new access + refresh tokens
```

---

## 5. Testing for real caught 3 bugs 🐛

The 74 automated tests all passed, yet clicking through the real website still found three problems. That's why we always test both ways:

| What we saw | Why it happened | Fix |
|---|---|---|
| On phones the logo's globe was missing | Every logo used the same SVG gradient id. The first logo sat inside the *hidden* sidebar, and browsers don't draw a gradient defined inside a hidden element | Each logo gets its own id ([`Logo.tsx`](../../apps/web/src/components/Logo.tsx)) |
| On tablets the icon rail lost its spacing and highlight | The tooltip wrapper merges class names as plain text, which broke NavLink's "class depends on active" function | Static classes, with the active style keyed on `aria-current="page"` ([`Sidebar.tsx`](../../apps/web/src/layout/Sidebar.tsx)) |
| After restarting the servers, the page showed you as logged out | The website restarted ~1 s before auth-service. The page asked to restore your session, got "service not responding", and gave up | Keep retrying (1 s, 2 s, 4 s… for ~30 s) and give up only if the server *says* the session is over |

We also had to move the website to port **5180**, because another project on this computer (ipl-auction-dashboard) already uses Vite's default 5173.

---

## 6. Try it yourself

PowerShell, in `C:\Users\hp\Desktop\earth-pulse`, with Docker Desktop open:

1. Start the infrastructure, then the app (leave the second window open):

   ```powershell
   npm run infra:up
   ```

   ```powershell
   npm run dev
   ```

2. Open **http://localhost:5180**. Click **My Places**: you're sent to the login page. Create an account and you land back on My Places, with a welcome toast.
3. Make the browser narrow, then wide. Watch the bottom tabs turn into an icon rail, then a sidebar.
4. See your session in Redis (only a fingerprint, not the token):

   ```powershell
   docker exec ep-redis redis-cli --scan --pattern "refresh:*"
   ```

5. Find your user id (replace the email with yours), then send yourself a live message and watch it pop up as a toast:

   ```powershell
   docker exec ep-mongo mongosh ep_auth --quiet --eval "db.users.findOne({email:'you@example.com'})._id.toString()"
   ```

   ```powershell
   'PUBLISH live:user:PASTE_ID_HERE "{\"event\":\"notice\",\"data\":{\"message\":\"Hello from Redis!\"}}"' | docker exec -i ep-redis redis-cli
   ```

   (We pipe the command into `redis-cli` because Windows PowerShell mangles quotes inside JSON when they're passed as arguments.) Use `live:global` instead of `live:user:…` to message every open browser, even logged-out ones.

6. Stop the app with **Ctrl+C** in the `npm run dev` window and watch the badge turn to **Reconnecting**. Start it again and the badge goes back to **Live**, still logged in.
7. Press **Tab** repeatedly from the top of the page. "Skip to content" appears first, then each nav item.
8. Run the tests:

   ```powershell
   npm test
   ```

---

## 7. What can go wrong (and how you'd notice)

| Symptom | Cause | Fix |
|---|---|---|
| `Error: Port 5180 is already in use` | Another copy of the app is still running | Close the other `npm run dev` window, or stop that program |
| Badge stuck on **Reconnecting** | The gateway isn't running or crashed | Look at the `[gateway]` lines in the `npm run dev` window; check `npm run infra:status` |
| *"The auth service isn't responding"* (502) | auth-service crashed or is still starting | Check the `[auth]` lines. Usually Mongo or Redis isn't up: run `npm run infra:up` |
| *Invalid configuration: JWT_ACCESS_SECRET…* | `.env` is missing the new F1 settings | Copy the new lines from `.env.example` into `.env` and use a long random secret |
| *"Too many requests. Please wait 42 seconds"* | 20+ login attempts in a minute from your computer | Wait. The counter resets every minute |

---

## 8. Check yourself

1. Why does the gateway delete an `x-user-id` header that comes from the browser?
2. Why do we keep the access token short (15 min) and in memory, but the refresh token longer and saved?
3. What happens if someone steals an old refresh token that was already used?
4. You log out, but you'd copied your access token. Why doesn't it still work for the next 15 minutes?
5. How does a message published to Redis end up as a toast in only *your* browser?

<details>
<summary>Answers</summary>

1. Services trust `x-user-id` to know who's calling. If a browser could send its own, anyone could pretend to be anyone. Only the gateway sets it, after verifying the token.
2. The access token is sent with every request, so it's the most exposed. Being short-lived and memory-only limits the damage if it leaks. The refresh token is used rarely and only to get new access tokens, so it can live longer, and it rotates on every use.
3. Nothing useful: reading it deletes it from Redis (`GETDEL`), so a second use finds nothing and gets 401.
4. Logout puts the token's id (`jti`) on the denylist in Redis until it would have expired. The gateway checks the denylist on every request.
5. The gateway listens to `live:user:*` and forwards each message to the Socket.IO room `user:{id}`. Only connections that logged in as that user joined that room.

</details>

---

## 9. Words to know

[Access token](../GLOSSARY.md#a) · [API gateway](../GLOSSARY.md#a) · [ARIA](../GLOSSARY.md#a) · [bcrypt](../GLOSSARY.md#b) · [Breakpoint](../GLOSSARY.md#b) · [Denylist](../GLOSSARY.md#d) · [Hash function](../GLOSSARY.md#h) · [Hook](../GLOSSARY.md#h) · [HTTP status code](../GLOSSARY.md#h) · [JWT](../GLOSSARY.md#j) · [Protected route](../GLOSSARY.md#p) · [Proxy](../GLOSSARY.md#p) · [Pub/Sub](../GLOSSARY.md#p) · [Rate limiting](../GLOSSARY.md#r) · [React Context](../GLOSSARY.md#r) · [Refresh token](../GLOSSARY.md#r) · [Room](../GLOSSARY.md#r) · [Skip link](../GLOSSARY.md#s) · [Socket.IO](../GLOSSARY.md#s) · [Toast](../GLOSSARY.md#t)

**Next:** F2, the live earthquake pipeline (real quakes flowing from USGS through Kafka into MongoDB).
