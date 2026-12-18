# F3: The 3D Live Earth 🌍

> **In one sentence:** the home page is now a spinning 3D Earth, lit by the real Sun, showing every earthquake of the past week as a coloured spike, with a list you can search and filter, and new quakes appearing live.
> **Time to read:** ~20 min · **New words:** WebGL, three.js, mesh, camera, texture, shader, subsolar point, lazy loading, query cache, combobox, bottom sheet, device pixel ratio, FPS (all in the [glossary](../GLOSSARY.md))

---

## 1. What we built and why

Open **http://localhost:5180** and you see:

- **A 3D globe** made from NASA's Blue Marble photo, with mountains in relief, a blue atmosphere glow and stars behind.
- **Real day and night:** the side facing the Sun is in daylight, the other side shows city lights, and the line between them moves with the clock.
- **Every quake of the past 7 days** (1,931 when we tested) as a spike. **Colour, height and thickness all grow with magnitude**: yellow for small, orange, red, then magenta for M7+.
- **A list** beside the globe, linked to it:
  - hover a row and a marker pulses on the globe;
  - click a row (or a spike) and the camera flies there and opens the details.
- **Controls:** time window (1 hour / 24 hours / 7 days), minimum size, place search, and a strip of the 5 latest quakes.
- **Live updates:** when a new quake arrives it appears at once with a **NEW** tag and a ripple on the globe, without refreshing the page.
- **Any screen:** a side panel on desktop, a slide-over panel on tablets, and a **bottom sheet** you drag up on phones.

This is the screen everything else builds on: places (F6), alerts (F7) and AI briefings (F9) will all show up on this globe.

---

## 2. The ideas behind it

### 🎥 3D in a browser: WebGL, three.js, meshes and the camera

- 🧠 **Analogy:** a film set. You build **props** (a big ball for the Earth, little sticks for quakes), **paint** them, put up **lights**, and film it all with a **camera** you can move around.
- ⚙️ **The real thing:**
  - **WebGL** lets a web page use your graphics card.
  - **three.js** turns "a ball here, a camera there" into the graphics card's language.
  - **react-globe.gl** builds a ready-made globe on top of three.js.
  - Each prop is a **mesh** (a shape made of tiny triangles).
  - **Dragging** the globe actually moves the **camera** around it; the Earth itself stays still.
- 🌍 **In our code** ([`EarthGlobe.tsx`](../../apps/web/src/earth/EarthGlobe.tsx)) we give the library data and rules:
  - `pointsData` is the list of quakes.
  - `pointColor`, `pointAltitude` and `pointRadius` say how each quake should look ([`style.ts`](../../apps/web/src/earth/style.ts)).
  - The library does the 3D work.

### 🖼️ Textures and the day/night shader

- 🧠 **Analogy:** wrapping paper. A **texture** is a flat photo wrapped around the ball. We have two wrappings, a daytime Earth and a night-lights Earth, and a painter who decides, *dot by dot*, how much of each to show.
- ⚙️ **The real thing:** that painter is a **shader**: a tiny program that runs on the graphics card for every pixel ([`dayNightMaterial.ts`](../../apps/web/src/earth/dayNightMaterial.ts)). For each dot it asks "is this point facing the Sun?":
  - facing it: day photo;
  - facing away: city lights;
  - in between: a soft twilight blend.

  It also uses a height map to shade mountains on the sunlit side.

### ☀️ Where is the Sun? The subsolar point

- 🧠 **Analogy:** a torch shining on a ball. The spot where the torch points straight down is the brightest.
- ⚙️ **The real thing:** [`sun.ts`](../../apps/web/src/earth/sun.ts) works out the **subsolar point**, where the Sun is directly overhead right now. Then:
  - Its **latitude** follows the seasons: 23.4° N in June, 23.4° S in December.
  - Its **longitude** moves **15° west every hour** as the Earth turns.
  - The shader gets a new Sun position every minute.
- 🌍 **Checked for real:** at 19:12 UTC the Sun was over 23.4° S, 108.8° W (the Pacific off Mexico). On screen, the Americas were lit while Japan and China showed night lights. That's correct: it was about 4 am in Japan.

### 📦 Lazy loading

- 🧠 A furniture shop doesn't deliver the wardrobe until you go to the bedroom.
- ⚙️ The 3D code is big (three.js). [`LiveEarthPage.tsx`](../../apps/web/src/pages/LiveEarthPage.tsx) loads it with `lazy(() => import("../earth/EarthGlobe"))`, so it's downloaded **only when you open Live Earth**. Login and the other pages stay quick.

### 🗃️ One download, then live updates in place

- 🧠 **Analogy:** a newspaper delivered once, plus someone who writes corrections straight onto your copy whenever news breaks.
- ⚙️ **The real thing** ([`useQuakes.ts`](../../apps/web/src/earth/useQuakes.ts)):
  - The page fetches **the last 7 days once** (`/api/events?window=7d`) into the **query cache** (TanStack Query).
  - The time-window and size filters run **in the browser**, so switching is instant.
  - When the live connection (F1) receives `event:upserted` (sent by F2's event-service), `mergeEvent` ([`data.ts`](../../apps/web/src/earth/data.ts)) puts the quake into the cached list: it **replaces** it if it was revised, or **inserts** it in time order if it's new.
  - A brand-new quake also triggers a ripple and a NEW tag.

### 🔗 The selected quake lives in the address

Picking a quake changes the address to `/?event=usgs:us7000u727`. Copy that link and anyone who opens it lands on the same quake. In F11, the AI chat will use exactly this to make links that fly the globe.

### 📱 Responsive: side panel, slide-over and bottom sheet

- **Desktop** (≥ 1024 px): the list is a panel docked on the right.
- **Tablet** (768–1023 px): the globe gets the full width, and a **List** button slides the panel over it.
- **Phone** (< 768 px): a [**bottom sheet**](../../apps/web/src/earth/BottomSheet.tsx) peeks up from the bottom. Drag its handle (or tap it, or use ↑ ↓) to switch between *peek*, *half* and *full*.

Two phone-only tricks came straight from testing:

- **Camera distance follows the screen shape:** a tall, narrow screen needs the camera further back, or the globe is cut off at the sides (`overviewAltitude` in [`style.ts`](../../apps/web/src/earth/style.ts)).
- **The globe moves up** when the sheet covers the bottom, so the quake you picked stays visible.

### ♿ Accessible and kind

- The **list** is the non-3D way to browse the same quakes, and it works fully with the keyboard.
- **Search** is a combobox: type, use ↑ ↓, press Enter.
- **Never colour alone:** each quake shows its magnitude as text as well as colour.
- **Reduced motion:** if your device asks for less motion, the globe doesn't spin and new quakes don't ripple.

---

## 3. How the data flows

```
 USGS ─► ingest ─► Kafka ─► event-service ─► MongoDB          (F2)
                                  │
                                  └─► Redis live:global ─► gateway ─► Socket.IO ─┐
                                                                                 ▼
 Browser opens Live Earth
   1. lazy-load the 3D globe code
   2. GET /api/events?window=7d  ──► query cache (one list of ~1,900 quakes)
   3. filters (window, size) + search run in the browser ──► list + globe spikes
   4. "event:upserted" arrives ──► mergeEvent: replace or insert ──► list, ticker, spikes update
                                    └─ new quake? ──► ripple on the globe + NEW tag
   5. click / search / ticker ──► ?event=<id> ──► camera flies there + details panel
   6. every minute: move the Sun ──► day/night shader repaints the Earth
```

---

## 4. The files we touched

| File | What it does |
|---|---|
| [`pages/LiveEarthPage.tsx`](../../apps/web/src/pages/LiveEarthPage.tsx) | The page: picks the desktop / tablet / phone layout and connects everything. **Start here** |
| [`earth/EarthGlobe.tsx`](../../apps/web/src/earth/EarthGlobe.tsx) | The 3D globe: spikes, ripples, marker, camera, auto-rotate |
| [`earth/dayNightMaterial.ts`](../../apps/web/src/earth/dayNightMaterial.ts) | The day/night shader and texture loading |
| [`earth/sun.ts`](../../apps/web/src/earth/sun.ts) | Where the Sun is overhead (pure maths, tested) |
| [`earth/style.ts`](../../apps/web/src/earth/style.ts) | Magnitude → colour, height, size; camera distance; safe tooltips |
| [`earth/data.ts`](../../apps/web/src/earth/data.ts) | Merge live updates, filter, search (pure, tested) |
| [`earth/useQuakes.ts`](../../apps/web/src/earth/useQuakes.ts) | Load the week once and merge live updates into the cache |
| [`earth/EventList.tsx`](../../apps/web/src/earth/EventList.tsx), [`EventDetails.tsx`](../../apps/web/src/earth/EventDetails.tsx), [`Controls.tsx`](../../apps/web/src/earth/Controls.tsx), [`Ticker.tsx`](../../apps/web/src/earth/Ticker.tsx), [`BottomSheet.tsx`](../../apps/web/src/earth/BottomSheet.tsx) | The pieces around the globe |
| [`scripts/copy-textures.mjs`](../../apps/web/scripts/copy-textures.mjs) | Copies the Earth photos out of the `three-globe` package |
| [`ingest-service/src/index.ts`](../../services/ingest-service/src/index.ts) | Backfill changed from the last day to the **last week** |
| [`test/earth.test.ts`](../../apps/web/test/earth.test.ts) | 21 tests: Sun position, colours, camera distance, merging, filters, search, formatting |

The heart of the live update, line by line:

```ts
queryClient.setQueryData(QUAKES_KEY, (old) => {     // edit the cached copy of the week…
  arrived = isNewArrival(old.events, incoming);      // …was this quake already in the list?
  return { ...old, events: mergeEvent(old.events, incoming) }; // replace or insert, keep newest first
});
if (arrived) onArrivalRef.current(incoming);         // brand-new → ripple + NEW tag
```

---

## 5. What we saw when we tested it

| Check | Result |
|---|---|
| Weekly backfill | 1,960 USGS events fetched → **1,931 quakes** stored, lag 0 |
| Day/night | Matches the computed Sun position (Americas lit, Asia at night at 19:12 UTC) |
| Hover / click / fly | Tooltip "M 7.1 East of Hokkaido, Japan · 6 hours ago"; row hover moves the marker; clicking flies there and opens the details; Esc closes |
| Filters and search | 24 h → 181 quakes, 7 d → 1,931; "japan" + Enter → the M7.1 Hokkaido quake |
| Tablet | Icon rail plus a slide-over list; open and close work |
| Phone | Whole globe fits; the sheet drags and taps between peek, half and full; picking a quake keeps it visible above the sheet; no sideways scrolling |
| Live | Test quakes appeared instantly (count +1, NEW tag, first in the ticker); deleted afterwards |
| Smoothness | **53 frames per second** rotating with 1,931 quakes |

**Five bugs caught by testing in the real browser, and fixed:**

1. Ticker chips broke "M 1.1" onto two lines.
2. Long values in the details panel were cut off.
3. On phones the globe was wider than the screen.
4. The globe's marker drew *on top of* the bottom sheet.
5. Picking a quake on a phone hid the globe behind a full-height sheet.

**Honest gaps:**

- The 2.5-second ripple wasn't caught on a screenshot (the testing tool is too slow), though the arrival logic and ring colours were checked.
- "Reduce motion" couldn't be switched on in the testing browser.
- Pinch-zoom on a real touch screen wasn't tested.

---

## 6. Try it yourself

PowerShell in `C:\Users\hp\Desktop\earth-pulse`, Docker Desktop open:

1. Start everything (leave this window open). Wait about a minute for the week of quakes:

   ```powershell
   npm run infra:up
   ```

   ```powershell
   npm run dev
   ```

2. Open **http://localhost:5180**. Drag the globe, scroll to zoom, and wait 10 s to watch it start spinning again.
3. Click **7d**, then drag the size slider to **M4.5+**. Watch the Pacific "Ring of Fire" appear.
4. Type **japan** in the search, press ↓ and Enter. Then press **Esc**.
5. Copy the address while a quake is open, and paste it into a new tab: it opens the same quake.
6. Make the browser window narrow (or press **F12** and turn on the phone view with **Ctrl+Shift+M**), then drag the bottom sheet up and down.
7. Find the Sun: the lit side of the globe should face the part of the world where it's daytime right now.
8. Run the tests:

   ```powershell
   npm test
   ```

---

## 7. What can go wrong (and how you'd notice)

| Symptom | Cause | Fix |
|---|---|---|
| A glowing ball that never turns into the Earth | Textures missing from `apps/web/public/textures` | `npm run textures -w @earth-pulse/web` |
| The globe is there but the "7d" view is nearly empty | The weekly backfill hasn't run (ingest isn't the leader yet, or USGS is unreachable) | Check `/api/sources`; wait up to 90 s for the leader lock |
| Animations feel slow or frozen | The browser tab is in the background (browsers slow hidden tabs down) or the computer is busy | Bring the tab to the front |
| No live updates | The badge says Reconnecting: the gateway or event-service is down | Look at the `[gateway]` and `[event]` lines in the `npm run dev` window |

---

## 8. Check yourself

1. Why does the page download the last 7 days **once** instead of asking the server every time you change the filter?
2. What decides which half of the globe shows city lights?
3. Why is the 3D code "lazy-loaded"?
4. What happens to the list when the server pushes a *revised* quake, compared with a *new* one?
5. Why does a phone need the camera further away than a laptop?

<details>
<summary>Answers</summary>

1. Filtering ~2,000 quakes in the browser is instant, so switching windows needs no network trip. Live updates keep the one copy current.
2. The shader compares each point's direction with the direction of the Sun (from the subsolar point). Points facing away get the night-lights photo.
3. three.js is large. Loading it only when Live Earth opens keeps the login and other pages fast.
4. A revised quake **replaces** its old entry (same id). A new quake is **inserted** in time order and also gets a ripple and a NEW tag.
5. The camera's view is narrowest across the short side of the screen. On a tall, narrow phone that side is the width, so the camera must back off for the whole globe to fit.

</details>

---

## 9. Words to know

[Camera](../GLOSSARY.md#c) · [Combobox](../GLOSSARY.md#c) · [Device pixel ratio](../GLOSSARY.md#d) · [FPS](../GLOSSARY.md#f) · [Lazy loading](../GLOSSARY.md#l) · [Mesh](../GLOSSARY.md#m) · [Query cache](../GLOSSARY.md#s) · [Shader](../GLOSSARY.md#s) · [Subsolar point](../GLOSSARY.md#s) · [Terminator](../GLOSSARY.md#t) · [Texture](../GLOSSARY.md#t) · [three.js / WebGL](../GLOSSARY.md#t) · [Bottom sheet](../GLOSSARY.md#b) · [Reduced motion](../GLOSSARY.md#r)

**Next:** F4, the replay tool. Replay famous earthquakes, like the 2024 Noto sequence, onto this globe on demand.
