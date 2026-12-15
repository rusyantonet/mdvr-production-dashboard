# MineSafeDrive — Design System Master (`MASTER.md`)

> **Generated & Calibrated With:** `ui-ux-pro-max` Design Intelligence Skill (`.agents/skills/ui-ux-pro-max/`)  
> **Target Product:** **MineSafeDrive** — 24/7 Mining Fleet Safety, Fatigue Monitoring & Live MDVR Command Center  
> **Matched Reasoning Profiles:** `Status Page / Incident Management` (`0.94`) + `Smart Home/IoT Real-Time Monitoring` + `Data-Dense Analytics Dashboard`  
> **Stack:** React 19 + TypeScript 5.8 + Tailwind CSS v4 + Recharts + Leaflet + Lucide SVG Icons  
> **Last Updated:** 2026-12-15

---

## 1. Visual Identity & Aesthetic Direction

- **Primary Style:** **OLED-Ready Dark Operations Command Center** (default Dark Mode) paired with a crisp **High-Contrast Daylight Slate** Light Mode.
- **Core Aesthetic Principles:**
  1. **Instant State Recognition:** Safety dispatchers must distinguish `Critical`, `High`, `Medium`, `Low`, `ACC ON`, `ACC OFF`, `Online`, and `Offline` within `< 500 ms` — never by color alone (always paired with icon + text label).
  2. **Elevated Surface Hierarchy (No Flat Washout):** Clear 3-tier surface separation in both Dark & Light modes (`canvas` → `surface` → `elevated/interactive`) with crisp 1px borders (`border-slate-200/90` in Light, `border-slate-800/90` in Dark) and subtle top highlight in dark cards.
  3. **100% White-Label Brand Discipline:** Strictly **MineSafeDrive** brand assets (`web/public/icons/logo.png`, `label-light.png`, `label-dark.png`). Zero `MS06` / `Meitrack` / upstream server strings in user-facing UI or CSV.
  4. **Zero Decorative Noise:** No gratuitous purple/pink AI gradients, no emojis as UI icons (strictly Lucide SVG icons with consistent stroke weight), no layout-shifting hover transforms.

---

## 2. Semantic Color & Surface Tokens (`web/src/index.css`)

| Token | Light Mode | Dark Mode | Role & Contrast Target |
|---|---|---|---|
| `--msd-canvas` | `#f1f5f9` (`slate-100`) | `#020617` (`slate-950`) | Page background canvas |
| `--msd-surface` | `#ffffff` | `#0f172a` (`slate-900`) | Primary cards, panels, modals |
| `--msd-surface-subtle` | `#f8fafc` (`slate-50`) | `#091124` | Sub-toolbars, table headers, input wells |
| `--msd-border` | `#e2e8f0` (`slate-200`) | `#1e293b` (`slate-800`) | Default 1px structural divider |
| `--msd-border-strong` | `#cbd5e1` (`slate-300`) | `#334155` (`slate-700`) | Interactive control borders & hover edge |
| `--msd-text-primary` | `#0f172a` (`slate-900`) | `#f8fafc` (`slate-50`) | Primary headings & body (`>= 12:1`) |
| `--msd-text-secondary` | `#475569` (`slate-600`) | `#94a3b8` (`slate-400`) | Secondary labels & metadata (`>= 4.5:1`) |
| `--msd-accent` | `#0284c7` (`sky-600`) | `#38bdf8` (`sky-400`) | Primary brand CTA, active tab, focus ring |
| `--msd-critical` | `#e11d48` (`rose-600`) | `#fb7185` (`rose-400`) | Critical safety alarms, High Speed `>= 50 km/h`, LIVE dot |
| `--msd-high` | `#ea580c` (`orange-600`) | `#fb923c` (`orange-400`) | High severity alarms & Fatigue Escalation |
| `--msd-medium` | `#d97706` (`amber-600`) | `#fbbf24` (`amber-400`) | Medium severity alarms & ACC OFF warning |
| `--msd-low` | `#0284c7` (`sky-600`) | `#38bdf8` (`sky-400`) | Low severity / Normal speed (`35–50 km/h`) |
| `--msd-safe` | `#059669` (`emerald-600`) | `#34d399` (`emerald-400`) | Online, `ACC ON`, True Alarm verified, Safe Driving (`<= 35 km/h`) |

---

## 3. Typography & Numeric Discipline

- **UI Sans:** `"Plus Jakarta Sans", Inter, system-ui, sans-serif` — clean geometric legibility on 24/7 command monitors.
- **Telemetry Mono:** `"JetBrains Mono", ui-monospace, monospace` with `.tabular-nums` **mandatory** on all KPI counters, timestamps, speeds (`km/h`), coordinates, IMEIs, FPS/kbps counters, and table figures to prevent horizontal digit jitter.
- **Heading Polish:** Use `text-balance` on multi-line headings; use `min-w-0` + `truncate` (with `title` full-value tooltip) on compact badges and unit names; never use `word-break: break-all` on prose.
- **Minimum Readability:** Never below `10px` uppercase micro-badges; primary interactive controls `12px–14px`; form inputs `14px–16px` (`text-sm` / `text-base` on mobile to prevent iOS auto-zoom).

---

## 4. Spacing, Elevation & Motion Tokens

- **Spatial Rhythm:** Strict 4px / 8px Tailwind spacing grid (`gap-2`, `gap-3`, `gap-4`, `p-3.5`, `p-4`, `p-5`).
- **Hybrid Fluid-with-Guardrail Shell:** `w-full max-w-[2400px] mx-auto px-4 sm:px-6 xl:px-8` (scales gracefully from `375px` mobile through `1440px` laptop to `2K/4K` command center screens).
- **Safe-Area Mobile Compliance:** Bottom navigation bar respects `env(safe-area-inset-bottom)` with adequate `pb-24 md:pb-6` content clearance so lists are never obscured.
- **Motion & Reduced-Motion:**
  - Micro-interactions: `150ms–200ms` (`transition-colors`, `transition-all duration-150`, `cubic-bezier(0.16, 1, 0.3, 1)`).
  - Never animate `width`/`height`; only `transform` & `opacity`.
  - Global `@media (prefers-reduced-motion: reduce)` disables all pulse/flash/slide/pop animations cleanly.

---

## 5. Accessibility (WCAG 2.2 AA) & Interaction Guardrails

1. **Skip-to-Content Link:** Keyboard-accessible skip link (`Lewati ke konten utama`) in `App.tsx` so keyboard users bypass header chrome immediately.
2. **Visible Focus Rings (`focus-visible`):** Global crisp `2px` sky focus ring (`outline: 2px solid var(--msd-focus-ring); outline-offset: 2px`) on all keyboard-focused buttons, links, inputs, and custom controls — without ugly click rings on pointer clicks.
3. **Icon-Only Buttons:** Every icon-only button MUST have both `aria-label` (for screen readers) and `title` (for pointer hover), plus `aria-hidden="true"` on decorative icons beside visible text.
4. **Touch Ergonomics:** `touch-action: manipulation` globally on interactive buttons/links (eliminates 300ms tap delay) and generous `min-h-10` / `min-h-11` hit areas on mobile nav and primary controls.
5. **Semantic States:** Expose `aria-current="page"` on active navigation tabs, `aria-pressed` on toggle controls (Dark Mode, Alarm Sound, Audio Mute, Filter pills), and `role="status"` / `aria-live="polite"` on live telemetry badges.

---

## 6. Anti-Patterns Strictly Forbidden in MineSafeDrive

- ❌ Raw emojis as UI icons (always use Lucide SVG).
- ❌ Native `<select>` dropdowns (always use `SelectDropdown.tsx`).
- ❌ Unreadable dark labels on Dark Mode charts/tooltips (always use `ChartTheme` explicit contrast colors).
- ❌ Unlabeled icon-only buttons or `focus:outline-none` without a visible `focus-visible` replacement.
- ❌ Color-only status indicators (always pair dot/tint with label or icon).
- ❌ Horizontal overflow on `375px` mobile viewports.
- ❌ Blocking `FullScreenLoader` triggered by silent SSE refreshes (strictly keep blocking vs silent separation per `AGENTS.md`).

---

## 7. Pre-Delivery Audit Checklist (Every Frontend Change)

- [ ] Zero TypeScript & Vite build errors (`npm --prefix web run build`).
- [ ] Verified Dark Mode & Light Mode contrast (`>= 4.5:1` body text, crisp card borders in both modes).
- [ ] All icon-only buttons have `aria-label` + `title`; interactive elements have `cursor-pointer` and `focus-visible` ring.
- [ ] `prefers-reduced-motion` respected globally in `web/src/index.css`.
- [ ] Mobile viewport (`375px`) has safe bottom clearance, comfortable touch targets, and zero unintended horizontal scroll.
- [ ] 100% White-Label MineSafeDrive compliance & all `AGENTS.md` business invariants preserved.
