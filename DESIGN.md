---
name: Atlas Portfolio
description: Evidence-led portfolio decisions for investors and analysts.
colors:
  canvas: "#f2f6f7"
  surface: "#ffffff"
  surface-muted: "#f7fafb"
  ink: "#172b36"
  muted-ink: "#526872"
  line: "#e0e8ea"
  input-border-light: "#a2b2b8"
  accent: "#0e817a"
  accent-hover: "#09655f"
  accent-soft: "#e3f3f0"
  accent-ink: "#ffffff"
  positive: "#21775f"
  positive-surface: "#e5f3ed"
  negative: "#a64e49"
  negative-surface: "#f7e9e6"
  nav-surface: "#112732"
  nav-ink: "#e9f1f3"
  nav-muted: "#a9b8bd"
  nav-active: "#1b4145"
  nav-active-ink: "#9fe3d7"
  canvas-dark: "#10191e"
  surface-dark: "#17252d"
  surface-muted-dark: "#1b2b33"
  ink-dark: "#e7eff1"
  muted-ink-dark: "#b4c2c7"
  line-dark: "#2c3e46"
  input-border-dark: "#597079"
  accent-dark: "#53c3b5"
  accent-hover-dark: "#8be0d4"
  accent-soft-dark: "#183a39"
  accent-ink-dark: "#102127"
  positive-dark: "#69d1a3"
  positive-surface-dark: "#193a32"
  negative-dark: "#f08c84"
  negative-surface-dark: "#3e292a"
  nav-surface-dark: "#0b171d"
  nav-ink-dark: "#e8f0f2"
  nav-muted-dark: "#a1b1b6"
  nav-active-dark: "#173b3e"
  nav-active-ink-dark: "#9fe3d7"
typography:
  display:
    fontFamily: "IBM Plex Sans, sans-serif"
    fontSize: "clamp(42px, 6.1vw, 76px)"
    fontWeight: 700
    lineHeight: 1.03
    letterSpacing: "-0.04em"
  headline:
    fontFamily: "IBM Plex Sans, sans-serif"
    fontSize: "clamp(27px, 3.1vw, 37px)"
    fontWeight: 640
    lineHeight: 1.13
    letterSpacing: "-0.035em"
  title:
    fontFamily: "IBM Plex Sans, sans-serif"
    fontSize: "24px"
    fontWeight: 600
    lineHeight: 1.2
    letterSpacing: "-0.035em"
  body:
    fontFamily: "IBM Plex Sans, sans-serif"
    fontSize: "14px"
    fontWeight: 400
    lineHeight: 1.6
  label:
    fontFamily: "IBM Plex Sans, sans-serif"
    fontSize: "10px"
    fontWeight: 600
    letterSpacing: "0.055em"
rounded:
  sm: "7px"
  md: "12px"
  lg: "16px"
spacing:
  sm: "8px"
  md: "12px"
  lg: "16px"
  xl: "24px"
components:
  button-primary:
    backgroundColor: "{colors.accent}"
    textColor: "{colors.accent-ink}"
    typography: "{typography.body}"
    rounded: "{rounded.sm}"
    padding: "9px 14px"
    height: "39px"
  button-primary-hover:
    backgroundColor: "{colors.accent-hover}"
  card:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    rounded: "{rounded.md}"
    padding: "21px"
  text-field:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    typography: "{typography.body}"
    rounded: "{rounded.sm}"
    padding: "8px 10px"
    height: "41px"
---

# Design System: Atlas Portfolio

## Overview

**Creative North Star: "The Portfolio Decision Center"**

Atlas Portfolio makes the evidence behind an investment decision easy to inspect: portfolio activity, dated data, reconciliation, and a hypothetical trade sit in one clear workflow. Its voice is analytical and technical, serving investors and analysts equally. The Atlas Core identity should feel calm and specific to portfolio work, without generic fintech decoration or unsupported performance claims.

Use the same Atlas mark and self-hosted IBM Plex Sans in the web application and Keycloak login. Keep the interface localized in `en-US`, `pt-BR`, and `es`; tell users when a value or example is fictional or hypothetical.

**Key Characteristics:**
- Evidence is visible beside the value or result it supports.
- The petrol turquoise accent is purposeful and restrained.
- Flat surfaces, fine borders, and precise controls carry the interface.
- Financial data remains readable and tabular across screen sizes.

## Colors

The light palette pairs blue-petrol ink and cool neutral surfaces with a sober petrol turquoise accent. The dark theme uses the same semantic roles with lighter text and accent values.

### Primary
- **Sober Petrol Turquoise** (`#0e817a`): Primary actions, selected controls, links, and visible keyboard focus in the light theme.
- **Light Petrol Turquoise** (`#53c3b5`): The corresponding dark-theme accent; use `#8be0d4` for hover and emphasis.

### Neutral
- **Blue-Petrol Ink** (`#172b36`): Primary text on light surfaces.
- **Cool Mist Canvas** (`#f2f6f7`): The light application canvas.
- **White Surface** (`#ffffff`) and **Mist Surface** (`#f7fafb`): Content and secondary surfaces.
- **Slate Muted Text** (`#526872`) and **Fine Divider** (`#e0e8ea`): Secondary text and borders in the light theme.
- **Deep Petrol Canvas** (`#10191e`), **Night Surface** (`#17252d`), and **Night Muted Surface** (`#1b2b33`): Dark-theme backgrounds.
- **Pale Ice Text** (`#e7eff1`), **Mist Text** (`#b4c2c7`), and **Night Divider** (`#2c3e46`): Dark-theme text and borders.

### Named Rules
**The Evidence Before Accent Rule.** Keep color subordinate to labels, sources, dates, and explicit status text. Positive and negative states use their own semantic colors and never rely on color alone.

## Typography

**Display Font:** IBM Plex Sans Variable (self-hosted WOFF2; sans-serif fallback)
**Body Font:** IBM Plex Sans Variable (self-hosted WOFF2; sans-serif fallback)
**Label/Mono Font:** IBM Plex Sans; use tabular numerals for financial values. Use monospace only for hashes, identifiers, or code.

**Character:** IBM Plex Sans gives the interface a measured, analytical voice while keeping long financial labels legible. The same family is used across Atlas and Keycloak so authentication feels like part of the product.

### Hierarchy
- **Display** (700, `clamp(42px, 6.1vw, 76px)`, 1.03): Public-home value statement.
- **Headline** (640, `clamp(27px, 3.1vw, 37px)`, 1.13): Workspace page titles.
- **Title** (600, 24px, 1.2): Authentication and grouped-section titles. Larger workspace card headings use 14–31px within the same type family.
- **Body** (400, 14–19px, 1.6–1.65): Explanations and supporting copy; keep long descriptions near 65–75ch per line.
- **Label** (600, 10–12px, about `0.055em`): Table headings, field labels, and compact context.

### Named Rules
**The Numeric Evidence Rule.** Apply tabular numerals to amounts and quantities so values align without changing their precision or meaning.

## Layout

The web canvas spans the viewport and caps public content at 1440px. The public home uses a two-column composition with a readable explanation beside the sign-in action; it stacks the columns on narrow screens. The authenticated workspace keeps a 246px navigation rail and flexible content area on wide screens, then uses a modal drawer on mobile. At 320px, forms and metric groups stack and wide tables remain in named, keyboard-focusable scroll regions.

Use a compact spacing rhythm around 8, 12, 16, and 24px. Public sections use fluid `clamp()` padding and gaps; workspace content uses 21–24px panel and page padding. Keep financial tables dense enough to compare rows while preserving a clear label/value hierarchy.

## Elevation & Depth

Atlas uses flat layers with subtle borders. Cards and panels rely on surface contrast and a 1px line rather than drop shadows. Reserve shadows for floating controls that must read above content, such as the mobile navigation drawer and its tooltip. The sticky workspace bar uses a lightly translucent surface and blur only to keep scrolling content legible beneath it.

**The Flat Surface Rule.** Do not add card shadows to compensate for weak hierarchy; use a clear title, spacing, surface tone, or border.

## Shapes

Workspace panels use a 12px radius; the public sign-in card and Keycloak login surface use 16px. Inputs and buttons use a 7px radius. Borders are fine and complete, including error and incomplete states. Keep focus rings outside the component edge and preserve enough spacing so controls do not merge into one another.

## Components

### Buttons
- **Shape:** 7px radius.
- **Primary:** Petrol turquoise with white text in light mode and deep ink text in dark mode; workspace actions are at least 39px high and the public sign-in action is 48px high.
- **Hover / Focus:** Hover changes the accent surface; keyboard focus uses a visible 3px accent outline. Do not move the control to signal hover.
- **Secondary:** Quiet actions use a transparent surface and a line border.

### Cards / Containers
- **Corner Style:** 12px workspace panels and 16px public/authentication cards.
- **Background:** Light or dark surface tokens, with a 1px semantic border.
- **Shadow Strategy:** Flat at rest; overlays alone use depth shadows.
- **Internal Padding:** 21px in workspace panels; fluid 24–38px in the public sign-in card.

### Inputs / Fields
- **Style:** Surface background, full input border, 7px radius, and 41px minimum height in the workspace.
- **Focus:** 3px accent outline with a 2px offset; keep the browser focus visible for keyboard users.
- **Error / Disabled:** Errors use the negative color and a complete border plus associated text. Disabled controls remain visibly disabled and retain their labels.

### Navigation

The desktop sidebar uses the deep petrol surface, pale text, and a tinted active-route row. Mobile navigation opens as a modal drawer, retains its close control, and returns focus to the menu trigger when dismissed. Ordinary route changes do not move focus to the page heading. The public page includes a visible-on-focus skip link.

### Status and data states

Loading skeletons match the structure of the destination. Empty, unavailable, incomplete, stale, and failed states remain distinct and include text; positive and negative hues are supplemental cues. Keep disclosure text beside fictional data and synthetic examples.

### Atlas mark and wordmark

Use the official vector mark with the Atlas wordmark. Keep the wordmark legible in both themes and at mobile widths; do not substitute emoji or generic market imagery.

## Do's and Don'ts

### Do:
- **Do** put the source, date, version, or limitation near the financial value it qualifies.
- **Do** use IBM Plex Sans and the semantic light/dark palette for new product surfaces.
- **Do** preserve visible keyboard focus, reduced-motion behavior, and responsive table alternatives.
- **Do** keep all user-facing copy in the `en-US`, `pt-BR`, and `es` catalogs.

### Don't:
- **Don't** invent returns, market coverage, customer proof, or investment performance claims.
- **Don't** make a hypothetical trade look like a confirmed ledger transaction.
- **Don't** rely on color alone to identify success, failure, or incomplete data.
- **Don't** add generic fintech gradients, decorative card shadows, or small uppercase kickers above headings.
