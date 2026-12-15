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

## 2. Semantic Color, Elevation & Radius Tokens (`web/src/index.css` + `@theme inline`)

Seluruh komponen React mengonsumsi satu sumber kebenaran token `--msd-*` yang didaftarkan ke Tailwind CSS v4 melalui blok `@theme inline` (tanpa sistem tema paralel).

| Token (`--msd-*`) | Tailwind v4 Utility | Light Mode | Dark Mode (OLED) | Role & Contrast Target |
|---|---|---|---|---|
| `--msd-canvas` | `bg-canvas` | `#eef2f7` | `#060b14` | Page background canvas |
| `--msd-surface` | `bg-surface` | `#ffffff` | `#0c1322` | Primary cards, panels, modals |
| `--msd-surface-elevated` | `bg-surface-elevated` | `#ffffff` | `#121c31` | Active pills, dropdowns, popovers, toasts |
| `--msd-surface-subtle` | `bg-surface-subtle` | `#f5f8fc` | `#080e1a` | Sub-toolbars, table headers, input wells |
| `--msd-surface-glass` | `bg-surface-glass` | `rgba(255,255,255,0.90)` | `rgba(12,19,34,0.88)` | Sticky glass header, bottom nav, sticky drawer footer |
| `--msd-scrim` | `bg-scrim` | `rgba(15,23,42,0.58)` | `rgba(2,6,18,0.78)` | Modal & drawer backdrop scrim |
| `--msd-border` | `border-line` | `#dbe3ee` | `#1b2840` | Default 1px structural divider |
| `--msd-border-strong` | `border-line-strong` | `#bcc9db` | `#2c4063` | Interactive control borders & hover edge |
| `--msd-text-primary` | `text-ink` | `#0b1220` | `#f1f5f9` | Primary headings & body (`>= 14:1` light, `>= 15:1` dark) |
| `--msd-text-secondary` | `text-ink-secondary` | `#475569` | `#94a3b8` | Secondary labels & metadata (`>= 6.5:1` light, `>= 6.8:1` dark) |
| `--msd-text-muted` | `text-ink-muted` | `#64748b` | `#64748b` | Tertiary metadata, timestamps, placeholders |
| `--msd-accent` / `-solid` / `-soft` / `-border` | `text-accent`, `bg-accent-solid`, `bg-accent-soft`, `border-accent-line` | `#0284c7` | `#38bdf8` / `#0284c7` | Primary brand CTA, active tab, focus ring |
| `--msd-live` / `-soft` / `-border` | `text-live`, `bg-live-soft`, `border-live-line` | `#059669` | `#22c55e` | Online, `ACC ON`, True Alarm verified, Safe Driving (`<= 35 km/h`) |
| `--msd-warning` / `-soft` / `-border` | `text-warning`, `bg-warning-soft`, `border-warning-line` | `#b45309` | `#fbbf24` | Medium severity, `ACC OFF` warning, Unvalidated, HD stream |
| `--msd-high` / `-soft` / `-border` | `text-high`, `bg-high-soft`, `border-high-line` | `#ea580c` | `#fb923c` | High severity alarms & escalation |
| `--msd-critical` / `-solid` / `-soft` / `-border` | `text-critical`, `bg-critical-solid`, `bg-critical-soft`, `border-critical-line` | `#e11d48` | `#fb7185` / `#e11d48` | Critical alarms, High Speed `>= 50 km/h`, LIVE broadcast |
| `--msd-shadow-card` / `-elevated` / `-modal` | `shadow-card`, `shadow-elevated`, `shadow-modal` | Crisp slate drop shadow | Deep dark + subtle top-edge rim | 3-tier elevation hierarchy |
| `--msd-radius-md` / `-lg` / `-xl` | `rounded-control`, `rounded-card`, `rounded-modal` | `12px` / `16px` / `20px` | `12px` / `16px` / `20px` | Consistent geometry across controls, cards, and dialogs |
| `.msd-dot-live` / `.msd-dot-critical` | CSS helper class | Subtle halo (`3px`) | OLED telemetry glow (`3px`) | Live telemetry & critical status dot indicators |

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
