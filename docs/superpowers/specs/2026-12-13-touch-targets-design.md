# Touch targets of at least 44 px (#787)

## Why

On a phone, several controls are smaller than the 44 px touch-target guideline.
The 140-colour swatch grid is the worst case: at a 390 px width each swatch is
about 14 px wide, so picking a particular colour takes several tries.

## Goals

- Every control #787 lists has a tap area of at least 44×44 CSS px on touch
  devices, and no two neighbouring tap areas overlap.
- The swatch pickers (background, and the piece outline in Settings) keep
  showing which colour is selected.

## Non-goals and anti-goals

- The visible toolbar must not grow. It already covers the top row of pieces
  on phones.
- Desktop (fine pointer) keeps today's 20×7 swatch grid, where you can see
  every colour at once.
- Other Settings and modal controls not named in #787 are out of scope.

## Approaches considered

- **Hue first, then shade, in one panel.** No scrolling, but every pick takes
  two taps and it's a new interaction to learn.
- **Transposed scrolling grid:** 7 shade columns × 20 hue rows. Picking stays
  one tap. You can't see every colour at once.
- **Bigger swatches on phones only:** keep the desktop grid and switch layouts
  by input type.

**Picked: transposed scrolling grid, phones only (B+C).** The player chose it:
picking stays one tap, and desktop loses nothing.

## Design

**Toolbar and tool buttons.** The New Game, Gather Pieces, Background, Help,
Settings, Multi-select and Marquee buttons stay 40×40 to look at. An invisible
`::before` with `inset: -2px` extends each tap area to 44×44. The buttons are
6 px apart, so 2 px stays free between neighbouring tap areas. This applies
regardless of pointer type, because it changes nothing visible. The outline
colour button in Settings is 36×36 and gets the same treatment with
`inset: -4px`.

**Short screens (`max-height: 400px`, phone landscape).** The toolbar and tool
buttons grow from 34×34 to 40×40. The 4 px gap and 8 px inset stay. Each tap
area is then exactly 44 px, so neighbours touch but do not overlap (the player
chose this over dropping the short-screen sizing). The marquee button moves to
`top: 52px`. The rotate buttons (36 px) and deselect button (40 px) also shrink
on short screens, so they get invisible borders that bring them to 44 px. The
rotate buttons sit 8 px from the piece, so their extra tap area stays clear of
it.

**Swatch grid, under `@media (pointer: coarse)`:**
- 7 columns of 44 px; rows are hues.
- Pure CSS, with no change to the DOM order. `PALETTE_SWATCHES` is tone-major,
  so `grid-auto-flow: column` with 20 rows puts each tone in its own column.
- The panel has a `max-height` that fits the viewport, including phone
  landscape (`max-height: 400px`), and scrolls vertically (`overflow-y: auto`).
  The outline panel needs its own limit, because it is absolutely positioned
  inside a modal that is already capped at 80vh.
- When the panel opens, the selected swatch is scrolled into view
  (`scrollIntoView({ block: 'nearest' })`). That keeps the selection visible
  even when it is below the fold.
- The hover `scale(1.15)` doesn't matter on touch, so it is left alone.

## Left to the builder

- The exact `max-height` values.
- The gap size within the 44 px columns.
- How tests pin this: CSS assertions in `style.test.ts`, plus a jsdom test for
  scroll-into-view.
- Checking the result in Chromium at 390×844 and at 844×390 landscape.
