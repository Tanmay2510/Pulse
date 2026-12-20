# UI guide

How Earth Pulse should look and behave. The two non-negotiables: **responsive** (works great on phone, tablet and desktop) and **interactive** (it responds to everything you do, and updates live).

## 1. Layout and breakpoints

Mobile-first Tailwind breakpoints: `sm` 640 · `md` 768 · `lg` 1024 · `xl` 1280.

| Screen | Width | Navigation | Details / secondary panel |
|---|---|---|---|
| Phone | < 768 px | **Bottom tab bar** (5 icons + labels: Earth, Places, Briefings, Ask, Stats) | **Bottom sheet** with snap points: peek (≈ 96 px), half, full. Drag handle, swipe, and a keyboard-accessible expand button |
| Tablet | 768–1023 px | **Icon rail** on the left (tooltips on hover/focus) | Panel slides over the globe from the right (≈ 360 px), with a close button and Esc |
| Desktop | ≥ 1024 px | **Full sidebar** (icons + labels), collapsible | Docked side panel (360–420 px). The globe uses the remaining space |

- **Top bar** (all sizes): app name/logo, connection indicator, search (icon-only on phones, opens full-width), notification bell, theme toggle, user menu.
- **No horizontal scrolling at any width.** Long text wraps or truncates with a tooltip. Tables become card lists on phones.
- **Touch targets** are at least 44 × 44 px. Spacing scales with the screen.
- The phone layout respects safe areas (`env(safe-area-inset-*)`). The chat input stays above the on-screen keyboard.

## 2. Theme and color tokens

Dark theme first (space feels right for a globe), with a light toggle (choice remembered per browser). Tokens are CSS variables on `:root` with dark overrides, used through Tailwind.

| Token | Use |
|---|---|
| `--bg`, `--surface`, `--surface-2` | Page, cards, raised panels (translucent glass panels over the globe) |
| `--text`, `--text-muted` | Primary and secondary text (contrast ≥ 4.5:1) |
| `--accent` | Primary buttons, links, focus ring |
| `--ok`, `--warn`, `--danger` | Status (healthy / warning / error) |

**Severity colors** (always paired with a text label):

| info | minor | moderate | severe | extreme |
|---|---|---|---|---|
| slate `#94a3b8` | yellow `#facc15` | orange `#fb923c` | red `#ef4444` | magenta `#d946ef` |

**Earthquake magnitude ramp** (points on the globe): yellow `#facc15` (M < 3) → orange `#fb923c` (M 4.5) → red `#ef4444` (M 6) → magenta `#d946ef` (M 7+). Point altitude and radius also grow with magnitude.

**Category markers.** Each category has a **color and an icon shape**, so color is never the only signal:

| Category | Color | Icon (lucide) |
|---|---|---|
| earthquakes | magnitude ramp | dot + ripple |
| wildfires | `#ff6b35` | `Flame` |
| severeStorms | `#38bdf8` | `Tornado` (and the track path) |
| volcanoes | `#dc2626` | `Mountain` |
| floods | `#3b82f6` | `Waves` |
| landslides | `#a16207` | `MountainSnow` |
| seaLakeIce / snow | `#a5f3fc` / `#e2e8f0` | `Snowflake` |
| drought | `#d97706` | `Sun` |
| dustHaze | `#d6b98c` | `Wind` |
| tempExtremes | `#fb7185` | `Thermometer` |
| weather | `#818cf8` | `CloudLightning` |
| airQuality | `#a3e635` | `Factory` |
| manmade / waterColor | `#94a3b8` / `#2dd4bf` | `TriangleAlert` / `Droplets` |
| my places | `#22c55e` | `MapPin` + translucent radius circle |
| alert arc | `#f43f5e` | animated dashed arc, event → place |

## 3. The 3D globe (Live Earth)

Built with `react-globe.gl` and lazy-loaded so the first page paint is fast.

- **Look:**
  - Blue Marble day texture blended with night lights by a **day/night shader**, driven by the real sun position (updated every minute).
  - Bump map, atmosphere glow and a starfield background.
- **Motion:** slow auto-rotate that pauses on interaction and resumes after 10 s idle.
- **Layers:**
  - **Points** for quakes, merged into one mesh for speed.
  - **Rings** as ripples for new quakes (radius by magnitude, about 2 s).
  - **HTML / object markers** for EONET categories.
  - **Paths** for storm tracks.
  - **Polygons** for place radius circles (generated geodesic circles).
  - **Arcs** for alerts.
  - **Labels** for selected items.
- **Interactions:**
  - Drag or touch to rotate, scroll or pinch to zoom.
  - Hover shows a tooltip (title, magnitude/severity, time ago).
  - Click flies the camera there (about 1 s) and opens the details panel.
  - Clicking empty globe in "pick" mode (My Places) drops a pin.
- **Sync with the event list:** hover a list row to highlight the object on the globe (bigger and outlined). Hover an object to highlight the row and scroll it into view.
- **Low-power mode** (width < 768 or `navigator.hardwareConcurrency <= 4`): smaller textures, no bump map or atmosphere, fewer point segments, ripples capped at 10 at once.
- **Reduced motion** (`prefers-reduced-motion: reduce`): no auto-rotate, no ripples, no arc dash animation, and the camera jumps instead of flying.
- **Not color-only:** the event list beside the globe is the accessible, non-3D way to browse the same data.
- **As built in F3:**
  - The camera distance is worked out from the screen shape (`overviewAltitude`), so the whole globe fits on tall phones.
  - On phones the globe shifts up while the bottom sheet covers part of it.
  - The selected quake is in the URL (`/?event=<id>`), so links can open it directly.
  - Points are merged only above 4,000, to keep hover and click.
- **As built in F9:**
  - Briefings page: cards with status (Waiting / Writing… / Ready / Failed / Skipped), severity, the biggest alert, live progress steps while writing, and a "Read the briefing" toggle that shows the Markdown report (links open in a new tab) and marks it read. Filters: place, severity, unread. A banner explains when the AI is switched off. `?id=` opens and scrolls to one briefing.
  - Reports end with a note that an AI on this computer wrote them and can make mistakes.
  - "Briefing" buttons on place-card alerts, and "Read the AI briefing for …" on Live Earth's event details.
- **As built in F8:**
  - Place cards show the current conditions (temperature, weather in words, gusts, an AQI chip coloured by the EPA band) and three sparklines for the last 48 h (Recharts, loaded only when needed). Each chart has a text description for screen readers ("from 6 to 14 °C, now 10.4 °C"); tooltips follow the light/dark theme.
  - "Extreme weather" and "Air quality" are new hazard chips for places (on by default for new places).
  - Credit line "Weather data by Open-Meteo.com" on My Places.
- **As built in F7:**
  - The bell shows a live unread badge (screen readers hear "Notifications, N unread"); its popover lists the latest 20 with unread dots, "Mark all read" (optimistic) and links to the event.
  - Each live alert shows a toast ("M5.4 quake 20 km SW of Wajima") with a View action.
  - Alert arcs: a dashed red line from the event to the place for 30 seconds (static when reduced motion is on). Short distances make short arcs.
  - Place cards: "All quiet" or "N alerts in 24 h", and a foldable "Recent alerts" list.
- **As built in F6:**
  - My Places reuses the same globe component as a preview (lighter textures on small machines). Places are green pins plus a translucent geodesic circle; the one being edited is brighter and redraws as the radius slider moves.
  - "Pick on globe" is a toggle (`aria-pressed`) with a crosshair cursor; one click drops the pin and switches it off.
  - Desktop: list and form on the left (440 px), globe on the right. Phone: one column, globe preview folds away ("Hide globe", remembered).
  - Delete shows a 6-second Undo toast. Every change is optimistic and rolls back with an error toast if the server says no.
  - On Live Earth, logged-in users see their places as pins with circles; clicking one opens My Places.
- **As built in F5:**
  - Natural events are HTML markers (a coloured circle with the category's lucide icon). Storm tracks are paths that fade from white (oldest) to the category colour (newest).
  - Natural events are ongoing, so the quake time window doesn't apply to them: they show while open (updated in the last 30 days). The list mixes both, latest activity first.
  - Category chips are toggle buttons (`aria-pressed`) with counts; a switched-off kind stays as a dashed, struck-through chip so it can be switched back on. Remembered with the other filters.
  - The globe's wrapper uses `isolation: isolate`, because the marker library gives every marker its own z-index; without it, markers drew over the tablet panel.

## 4. Pages and their interactions

| Page | Key interactions |
|---|---|
| **Live Earth** `/` | Category filter chips (multi-select, remembered), time window (1h / 24h / 7d segmented control), magnitude slider, search with fly-to, live ticker of the latest 5 events (click → fly), event list ↔ globe hover sync, details panel / bottom sheet, timeline scrubber (F12: "Replay the last 24 h" button → play/pause, native range slider over the day (arrows 5 min, Page Up/Down 1 h, Home/End), time + "−3 h 45 min" + quake count, close = back to live; bottom-centre of the globe on tablet/desktop, under the ticker on phones; ~20 s for the day, ripples as quakes happen, none with reduced motion), "Watch this area" (F6) |
| **My Places** `/places` | Autocomplete search (debounced 250 ms, arrow keys / Enter / Esc), "Pick on globe" mode, radius slider redrawing the circle live, min-magnitude slider, hazard toggle chips, inline edit, delete with **Undo** toast, status badge (All quiet / N alerts 24 h), weather/AQ sparklines (F8), place alerts list |
| **Briefings** `/briefings` | Filter by place / severity / unread, cards with live progress steps ("Checking quake history…"), expand to the full markdown report, source links, **Approve / Deny cards** (F10: amber card with the plain-words action, name/circle/centre, 44 px buttons side by side on phones, loading state on the clicked button, then a one-line result; status chip "Needs your OK"; a toast with "Review" anywhere in the app), mark as read |
| **Ask** `/ask`, `/ask/:chatId` | Desktop: chat list (w-72) + thread. Phone: list OR thread (back arrow), thread fills the height above the bottom tabs. Progressive answer bubble with bouncing dots + current step ("Checking the weather…"), suggested-question chips (empty state), app links as small globe buttons, approval cards in time order, composer (Enter sends, Shift+Enter new line, 44 px Send, disabled while answering), AI-off note. Live Earth reads `?at=lat,lon` and `?place=id` to fly there. |
| **Stats** `/stats` | 4 stat cards (2×2 on phones), "Events by kind" as HTML bars that are real buttons (24 h / 7 days switch; a bar opens Live Earth with `?category=…&window=…`, which shows only that kind), quakes-per-hour Recharts bars with tooltips + a screen-reader table, top-10 quakes (button → `/?event=`), source health cards (status chip Healthy / Failing / No recent data / Waiting, refresh every 30 s). Public page. |
| **Login / Register** | Inline validation, show/hide password, friendly errors (wrong password, email taken, too many attempts) |

**Everywhere:**
- Notification bell (live count, popover list, mark all read).
- Toasts (sonner) for alerts and actions.
- Connection indicator: ● **Live** (green) / ● **Reconnecting** (amber, pulsing) / ● **Offline** (gray), always with a text label.

## 5. States every data view must have

| State | Pattern |
|---|---|
| Loading | Skeletons shaped like the real content (no full-page spinners). The globe shows a soft glowing placeholder sphere |
| Empty | Friendly message plus the next action ("No places yet. Add your first place" button) |
| Error | What went wrong, in plain words, plus a **Retry** button. The rest of the page keeps working |
| Offline / reconnecting | Indicator in the top bar. Data stays visible and refreshes when back |
| Optimistic | Changes show instantly and roll back with an error toast if the server says no |
| Destructive | Undo toast for about 6 s instead of an "are you sure?" dialog |

## 6. Motion

- `motion` (motion/react) for panel slides, sheet drags, list item enter/exit and tab transitions. Keep them short (150–250 ms) and ease-out.
- Live arrivals: a brief highlight flash on new list rows, plus the ripple on the globe.
- Everything respects `prefers-reduced-motion`: fades instead of movement, or no animation at all.

## 7. Accessibility checklist (checked per feature)

- [ ] Everything reachable and usable with the keyboard alone. Visible focus ring (`--accent`). Logical tab order.
- [ ] Icon-only buttons have `aria-label`. Live regions (`aria-live="polite"`) announce new alerts.
- [ ] Dialogs, sheets, popovers and tooltips use Radix primitives (focus trapping, Esc to close).
- [ ] Text contrast ≥ 4.5:1. Meaning never carried by color alone.
- [ ] Charts have text alternatives (summary text or data table toggle).
- [ ] Works at 200% browser zoom without horizontal scrolling.

## 8. Responsive test checklist (run for every UI feature)

1. In the browser preview, check widths **375**, **768** and **1280**.
2. No horizontal scrollbar. Nothing is cut off or overlapping.
3. Navigation switches correctly: bottom tabs, then rail, then sidebar.
4. Panels switch correctly: bottom sheet, then overlay panel, then docked panel.
5. Touch: rotate and pinch the globe, drag the sheet, use the sliders.
6. Keyboard-only pass, plus a reduced-motion pass.
