---
name: ANCHORLINE — The Signal Ledger
description: Every decision has a signal. Every signal has a reason.
colors:
  midnight-navy: "#0b1b34"
  deep-harbour: "#13294b"
  warm-ivory: "#f6f1e7"
  ivory-paper: "#fffdf8"
  bronze: "#b87333"
  bronze-deep: "#8f5726"
  charcoal-slate: "#575f6c"
  rule-sand: "#ddd4c2"
  ledger-green: "#1f7a4d"
  ledger-red: "#b3322b"
  caution-amber: "#b7791f"
  reference-blue: "#1d4e89"
typography:
  display:
    fontFamily: "Iowan Old Style, Palatino Linotype, Palatino, Georgia, serif"
    fontSize: "clamp(2.25rem, 5.4vw, 4.25rem)"
    fontWeight: 500
    lineHeight: 1.04
    letterSpacing: "-0.02em"
  headline:
    fontFamily: "Iowan Old Style, Palatino Linotype, Palatino, Georgia, serif"
    fontSize: "1.875rem"
    fontWeight: 600
    lineHeight: 1.15
    letterSpacing: "-0.01em"
  title:
    fontFamily: "Iowan Old Style, Palatino Linotype, Palatino, Georgia, serif"
    fontSize: "1.25rem"
    fontWeight: 600
    lineHeight: 1.25
  body:
    fontFamily: "ui-sans-serif, -apple-system, Segoe UI, Roboto, Helvetica Neue, Arial, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 400
    lineHeight: 1.5
  label:
    fontFamily: "ui-sans-serif, -apple-system, Segoe UI, Roboto, Helvetica Neue, Arial, sans-serif"
    fontSize: "0.6875rem"
    fontWeight: 600
    letterSpacing: "0.1em"
  figure:
    fontFamily: "ui-sans-serif, -apple-system, Segoe UI, Roboto, Helvetica Neue, Arial, sans-serif"
    fontSize: "0.8125rem"
    fontWeight: 400
    fontFeature: "tnum"
rounded:
  sharp: "0px"
  sm: "2px"
  md: "3px"
  pill: "999px"
spacing:
  xs: "6px"
  sm: "10px"
  md: "14px"
  lg: "18px"
  xl: "34px"
components:
  button-primary:
    backgroundColor: "{colors.midnight-navy}"
    textColor: "#ffffff"
    rounded: "{rounded.md}"
    padding: "10px 16px"
  button-ghost:
    backgroundColor: "transparent"
    textColor: "{colors.midnight-navy}"
    rounded: "{rounded.md}"
    padding: "6px 11px"
  chip:
    backgroundColor: "#ffffff"
    textColor: "{colors.midnight-navy}"
    rounded: "{rounded.pill}"
    padding: "5px 12px"
  chip-selected:
    backgroundColor: "{colors.midnight-navy}"
    textColor: "#ffffff"
  figure-tile:
    backgroundColor: "transparent"
    textColor: "{colors.midnight-navy}"
    rounded: "{rounded.sharp}"
    padding: "10px 2px 8px"
---

# Design System: ANCHORLINE — The Signal Ledger

## Overview

**Creative North Star: "The Night Ledger"**

The product is read in the morning as an audit of what happened while the office slept. The look therefore borrows from the private-bank ledger and the trading terminal at once: a midnight-navy instrument rail, a warm ivory page, and numerals that line up. Bronze is the only warm accent and is used sparingly — as the underline of the current location, the baseline on a chart, the primary action on the dark public page.

The system is Operate-first: density and scanability beat expression. Editorial character lives in a few serif headings and in the way figures are set (hairline-ruled, flat, tabular) rather than in cards, gradients or motion. Status is always carried by a word as well as a colour. Demo data is never allowed to look like live data: a quiet bronze “Demo replay · not the live pilot” tag beside the page title and a faint diagonal watermark mark every demo page (no full-width alarm bar).

**Key Characteristics:**
- Navy rail, ivory page, bronze for location and baseline only.
- Figures are flat, top-ruled, tabular — not boxed hero-metric cards.
- Tables are the main surface: sortable, filterable, exportable, with honest empty states.
- Green and red mean direction of money only; amber means attention; blue means a link.
- The public landing page inverts to navy for contrast but uses the same type and tokens.

## Colors

A restrained navy/ivory/bronze palette with financial green and red held back for numbers and status.

### Primary
- **Midnight Navy** (#0b1b34): instrument rail, primary text, primary buttons, public landing ground.
- **Deep Harbour** (#13294b): hover and active navy surfaces, chart lines.

### Secondary
- **Bronze** (#b87333): current-location underline, chart baseline, landing primary action. **Bronze Deep** (#8f5726) for bronze text on ivory.

### Neutral
- **Warm Ivory** (#f6f1e7): page ground. **Ivory Paper** (#fffdf8): table and panel surface.
- **Charcoal Slate** (#575f6c): secondary text (≥ 4.5:1 on ivory). **Rule Sand** (#ddd4c2): hairlines and table borders.

### Status
- **Ledger Green** (#1f7a4d) gains, ok. **Ledger Red** (#b3322b) losses, blocked. **Caution Amber** (#b7791f) watch, warning. **Reference Blue** (#1d4e89) links.

### Named Rules
**The Two-Word Status Rule.** Colour never carries status alone; every pill spells its state.
**The One Warm Voice Rule.** Bronze appears at most once per region (a location marker, a baseline, a primary action).

## Typography

**Display / Headline / Title:** Iowan Old Style → Palatino → Georgia (system serif, no web font).
**Body / Label:** system UI sans stack.
**Figures:** the UI sans with `font-variant-numeric: tabular-nums` for money, percentages, quantities, scores and times; monospace is kept for identifiers (order and trade IDs) only.

**Character:** a printed ledger set in a quiet serif, with a neutral instrument sans whose tabular numerals make columns of figures line up.

### Hierarchy
- **Display** (500, clamp 2.25–4.25rem, 1.04): public landing hero only.
- **Headline** (600, 30px): page titles.
- **Title** (600, 20px): section headings; 16px for sub-sections.
- **Body** (400, 14px, 1.5): tables and prose; prose capped near 62ch.
- **Label** (600, 11px, +0.1em, uppercase): column headers and figure labels.

### Named Rules
**The Tabular Rule.** Every number a person might compare is tabular and right-aligned in tables.

## Layout

A 230px navy rail plus a content column (max 1280px, 34px padding). Figures sit in a 4-up grid that collapses to 2 then 1; tables take full width inside a scrollable, keyboard-focusable region. Below 980px the rail becomes a top strip and the journey strip wraps to two columns. The Owner and Family pages drop the rail entirely and use a single centred column (max 1100px). Spacing rhythm: 6 / 10 / 14 / 18 / 34px; more space above a heading than below.

## Elevation & Depth

Flat by default. Depth comes from hairlines (1px Rule Sand), a 2px navy top rule on figures and tonal steps (ivory page → ivory-paper table). No shadows, no blur, no glass.

## Shapes

Near-square: 2–3px corners on panels, buttons and inputs; pills only for chips and status labels; the chart and tables are rectangular with hairline borders.

## Components

### Buttons
- **Primary:** navy fill, white text, 3px radius. **Ghost:** transparent, navy text, 1px sand border, ≥32px tall. Both show a 2px bronze focus ring with 2px offset.
### Chips
- Filter chips are pills; the selected chip is navy with white text and `aria-current="true"`.
### Tables
- Uppercase label headers on a sand tint, hairline rows, hover tint. Headers are keyboard-operable sort controls with `aria-sort`; a toolbar offers filter, live row count and CSV export.
### Figure tiles
- Label (11px caps), value (serif, 26px, tabular), note (12px). Flat with a 2px navy top rule.
### Decision Ledger journey
- Eight steps in one strip (News discovered → Source learning). Done = pale-blue fill, failed = red, not-yet = ivory with muted text. It is the product's signature component and appears on every ledger entry.
### Charts
- Single navy line, bronze dashed baseline for starting capital, labelled axes, stated period, empty state instead of a fake curve.

## Do's and Don'ts

### Do:
- **Do** label demo data with the title-side DEMO tag and the watermark everywhere it appears.
- **Do** show “Not configured” or “Estimate unavailable” instead of $0 when a cost cannot be measured.
- **Do** keep status as words plus colour, and tables sortable and exportable.

### Don't:
- **Don't** use purple gradients, glass, heavy shadows, large rounded cards or decorative charts.
- **Don't** put a coloured side stripe on cards or callouts.
- **Don't** show any figure that does not come from a database or broker record.
- **Don't** let one family's data reach another family's page — the family page takes no id from the URL.
