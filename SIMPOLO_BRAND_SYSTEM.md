# Simpolo Digital Design Studio — Brand & Design System Reference

> **Audit Note**: Chrome remote debugging (`DevToolsActivePort`) was not enabled in this environment, so live computed CSS capture via DevTools was unavailable. Brand specifications below are synthesized from verified public Simpolo Tiles & Bathware assets (`brandfetch.com` and `simpolo.com`).

## 1. Visual Identity & Tone
- **Positioning**: Official digital floor-planning & 3D tile visualisation studio for **Simpolo Tiles & Bathware**.
- **Core Traits**: Architectural restraint, precision engineering, gallery-grade whiteness, high-contrast black/charcoal structure, zero decorative clutter.
- **Avoid**: Generic SaaS gradients, puffy rounded cards, glassmorphism blobs, heavy drop shadows, neon accents, emoji icons.

## 2. Color Palette (Semantic Tokens)

| Token | HEX | Usage |
|---|---|---|
| `--simpolo-black` | `#000000` | Primary brand color, primary CTAs, brand wordmark, active selection |
| `--simpolo-charcoal` | `#141414` | Primary headings, hover state on pure black actions |
| `--simpolo-slate` | `#464649` | Secondary headings, body copy, structural icons |
| `--simpolo-muted` | `#76767A` | Helper text, captions, inactive tabs, metadata |
| `--simpolo-silver` | `#BBBBBB` | Disabled controls, subtle dividers |
| `--simpolo-border` | `#E5E5E2` | Crisp 1px architectural hairline borders |
| `--simpolo-canvas` | `#F6F6F3` | Gallery off-white workspace & page canvas |
| `--simpolo-surface` | `#FFFFFF` | Cards, panels, modals, header, catalog surface |
| `--simpolo-red` | `#C8102E` | Heritage brand mark accent, restrained active indicator |
| `--simpolo-success` | `#1F7A54` | Verified geometry / synced / saved indicator |
| `--simpolo-warning` | `#B87B24` | Review required / uncertain detection notice |
| `--simpolo-error` | `#B42318` | Destructive actions / validation errors |

## 3. Typography
- **Display & UI Sans**: `Plus Jakarta Sans` (fallback: `Inter`, `-apple-system`, `BlinkMacSystemFont`, `Segoe UI`, `sans-serif`) — clean neo-grotesque architectural proportions.
- **Technical Monospace**: `JetBrains Mono` — used strictly for tile sizes (`600×1200 mm`), SKU codes, room dimensions, and floor areas (`m²`).
- **Weights**: `400` (body), `500` (labels/nav), `600` (subheadings/buttons), `700` (display headings/wordmark).
- **Tracking**: Display headings `-0.025em`; uppercase micro-labels & nav `0.08em–0.12em`.

## 4. Shape, Borders & Elevation
- **Radius**: Sharp architectural micro-radius (`2px` buttons/inputs/cards, `0px` structural bars/dividers).
- **Borders**: Crisp `1px solid #E5E5E2` hairline borders instead of heavy shadows.
- **Shadows**: Minimal/none in workspace; subtle `0 1px 3px rgba(0,0,0,0.06)` only on floating viewport HUD overlays and modals.

## 5. Buttons & Interactive States
- **Primary**: `#000000` fill, `#FFFFFF` text, `2px` radius, hover `#262629`, crisp transition `150ms ease`.
- **Secondary**: `#FFFFFF` fill, `1px solid #D4D4D0`, `#141414` text, hover border `#000000`.
- **Active Brand Accent**: `#C8102E` hairline underline or small dot — never full loud neon backgrounds.

## 6. Product / Tile Presentation
- Aspect-square (`aspect-square`) or clean `4:3` tile image frames with `object-cover`, zero stretching, crisp `1px` border, pure black `2px` active selection ring.
- Every tile card shows real catalogue fields: image, name, category/collection, dimensions (`mm`), finish, and price.
