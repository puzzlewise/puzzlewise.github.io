# Cut style piece outlines design, 2026-12-25

Issue: #834

## Why

The cut style buttons in the New Game dialog tell the styles apart only by name and one line of small, dimmed text. A picture of a typical piece makes them self-explanatory without reading.

## Decided with the owner

- Each button shows the outline of a real piece from that style, stored as a fixed SVG path.
- The outline has the same color as the button's text.
- The outline replaces the visible description line.
- Composable is dev-only and has no typical piece, so it gets no picture.
- The pieces, from 12x8 puzzles on a 1080x722 image, trace set 2:

| Style | Seed | Piece id |
|---|---|---|
| Classic | 1 | 47 |
| Fractal | 1 | 53 |
| Wavy | 3 | 75 |
| Triangles | 3 | 71 |

## Settled while designing

- The picture is 48 px, above the name.
- The description stays available to screen readers through `aria-description`. The picture itself is hidden from them.
- Composable keeps its visible description, since it has no picture to replace it.

## Non-goals

- Updating a picture automatically when a style's look changes. It is replaced by hand.
- Any change to puzzle generation, or to which styles are offered.

## Approaches

1. **Stored paths of real pieces (chosen).** Accurate, about 5 KB, and nothing to generate when the dialog opens.
2. **Generate a piece when the dialog opens.** Always current, but it needs the lazily loaded traced tab library and delays the dialog.
3. **Hand-drawn icons.** Smaller, but they only resemble the real pieces.
