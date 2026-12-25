# Cut Style Piece Outlines Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Show the outline of a real piece on each cut style button in the New Game dialog, in place of the description line.

**Architecture:** A new module holds one SVG path per style and builds the picture. The cut style picker shows the picture when there is one, and otherwise the description, as today.

**Tech Stack:** TypeScript, DOM SVG, CSS, Vitest with jsdom

**Spec:** `docs/superpowers/specs/2026-12-25-cut-style-piece-outlines-design.md`

## Global Constraints

- No comments in any file under `src/`.
- The outline uses `currentColor`, so it always matches the button's text.
- Composable gets no picture and keeps its visible description.
- Run npm through `/Users/bot/homebrew/bin/fnm exec npm …`.

## Review Focus

- A style added later without a picture: its button shows the description instead of being blank. Covered by the Composable test.
- Screen readers: they still get the description, and nothing for the picture. Tested below.
- A narrow phone: four buttons in two columns, nothing clipped. Checked in the browser in Step 5.

---

### Task 1: Piece outlines on the cut style buttons

**Files:**
- Create: `src/ui/cut-style-outline.ts`
- Modify: `src/ui/cut-style-picker.ts:36-47`, `src/style.css` (after `.cut-style-option--selected:hover`)
- Test: `src/ui/cut-style-picker.test.ts`

**Interfaces:**
- Produces: `createCutStyleOutline(cutStyle: CutStyle): SVGSVGElement | undefined`

- [ ] **Step 1: Write the failing tests**

Add to `describe('createCutStylePicker')`:

```ts
function buttonFor(id: string): HTMLElement {
    const section = createCutStylePicker({ selectedCutStyleId: 'classic', onSelect: vi.fn() });
    return section.querySelector(`[data-cut-style-id="${id}"]`) as HTMLElement;
}

it.each(['classic', 'fractal', 'wavy', 'triangles'])(
    'shows a piece outline in the text color instead of the description for %s',
    (id) => {
        const btn = buttonFor(id);
        const label = CUT_STYLE_OPTIONS.find(o => o.id === id)!.label;
        expect(btn.querySelector('svg')?.getAttribute('stroke')).toBe('currentColor');
        expect(btn.querySelector('svg path')?.getAttribute('d')).toMatch(/^M.*z$/);
        expect(btn.textContent).toBe(label);
    },
);

it('gives screen readers the description and hides the outline from them', () => {
    const btn = buttonFor('fractal');
    expect(btn.getAttribute('aria-description')).toBe('Organic circle-packing');
    expect(btn.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
});

it('keeps the visible description for Composable, which has no typical piece', () => {
    const btn = buttonFor('composable');
    expect(btn.querySelector('svg')).toBeNull();
    expect(btn.querySelector('.cut-style-desc')?.textContent).toBe('Experimental — customizable cuts');
    expect(btn.hasAttribute('aria-description')).toBe(false);
});
```

- [ ] **Step 2: Run them and see the right ones fail**

Run: `/Users/bot/homebrew/bin/fnm exec npm test -- src/ui/cut-style-picker.test.ts`
Expected: the four outline tests and the screen reader test FAIL. The Composable test passes, since it describes today's behavior.

- [ ] **Step 3: Create `src/ui/cut-style-outline.ts`**

`createCutStyleOutline` returns `undefined` when the style has no path. Otherwise it returns an `<svg>` with class `cut-style-outline`, `viewBox="0 0 48 48"`, `fill="none"`, `stroke="currentColor"`, `stroke-width="1.75"`, `stroke-linejoin="round"` and `aria-hidden="true"`, holding one `<path>`. The paths:

```ts
const OUTLINE_PATHS: Partial<Record<CutStyle, string>> = {
    classic: 'M1.2 13.2 7.9 13.4 13.7 13.4 19.4 13.1 20.3 12.9 21.4 12.5 22.5 11.9 22.9 11.5 23.3 11.1 23.4 10.4 23 9.4 21.5 7.3 21 6.4 20.9 5.9 21.1 4.5 21.8 3.4 22.7 2.6 23.9 2 25.2 1.6 26.6 1.3 27.9 1.2 30 1.4 31.4 1.9 32.1 2.6 32.4 3 32.7 4 32.6 5 32.4 5.5 31.3 6.6 29.4 8.3 29.2 8.7 29 9.1 28.9 9.8 29.3 10.5 29.7 10.8 30.5 11.1 32.7 11.6 33.5 11.7 40.4 10.9 40.1 17.1 39.3 25.5 39.3 26.3 39.4 27.1 39.7 28 39.9 28.3 40.2 28.6 40.5 28.7 41.4 28.6 43.3 27.9 44.1 27.8 44.4 27.8 45.4 28.3 46.1 28.9 46.6 29.9 46.9 30.9 47 32 46.8 34.2 46.4 35.6 45.9 36.6 45.4 37.1 45.1 37.3 44.4 37.5 43.6 37.5 42.9 37.1 42.4 36.5 41.2 34.6 40.7 34.1 40.4 34 39.9 33.9 39.3 34.3 38.7 35.2 38 36.9 37 46.8 32.5 46.3 27.5 45.8 26 45.2 25.1 44.6 24.8 44 24.7 43.7 24.9 43 25.4 42.4 27.2 41 27.6 40.4 28 39.6 28 38.7 27.7 37.9 27.5 37.5 26.7 37 25.4 36.4 23.3 36.1 22.2 36.2 21 36.3 20 36.7 19.1 37.3 18.4 38.2 18 39.3 18 40.1 18.7 42.9 18.8 43.6 18.6 44.3 17.9 44.8 17.1 45.1 16.3 45.2 9.5 45.3 2.6 45.6 2 39.5 2.2 38.5 2.6 37.6 3.4 37 3.8 36.9 4.6 36.9 5.4 37.2 6.4 37.8 7.4 38.2 8.4 38.3 8.9 38.2 9.6 37.8 10.4 36.5 10.6 35.7 10.7 34.7 10.5 33.5 9.9 31.9 9.3 30.9 8.9 30.5 8 29.9 7.7 29.9 7.4 30.1 6.5 30.5 4.8 31.8 3.8 32.3 3.1 32.2 2.5 31.8 1.9 31.2 1.5 30.6 1.2 29.4 1 23.7 1 19.4z',
    fractal: 'M29.7 24A5.8 5.8 0 0 1 35.5 18.2A5.8 5.8 0 0 1 41.2 24A5.8 5.8 0 0 1 47 18.2A5.8 5.8 0 0 1 41.2 12.5A5.8 5.8 0 0 0 35.5 6.8A5.8 5.8 0 0 1 29.7 1A5.8 5.8 0 0 1 24 6.8A5.8 5.8 0 0 1 29.7 12.5A5.8 5.8 0 0 1 24 18.2A5.8 5.8 0 0 0 18.2 24A5.8 5.8 0 0 1 12.5 29.7A5.8 5.8 0 0 0 6.8 35.5A5.8 5.8 0 0 1 1 41.2A5.8 5.8 0 0 1 6.8 47A5.8 5.8 0 0 1 12.5 41.2A5.8 5.8 0 0 0 18.2 35.5A5.8 5.8 0 0 1 24 29.7A5.8 5.8 0 0 1 29.7 35.5A5.8 5.8 0 0 1 24 41.2A5.8 5.8 0 0 1 29.7 47A5.8 5.8 0 0 1 35.5 41.2A5.8 5.8 0 0 0 41.2 35.5A5.8 5.8 0 0 0 35.5 29.7A5.8 5.8 0 0 1 29.7 24z',
    wavy: 'M11.2 2.2 13.7 3.2 16.2 4.5 18.7 6.1 21.4 8 22 8.2 23.5 8.3 24.1 8.3 24.7 7.9 25.2 7.1 25.4 6.4 25.2 3.3 25.3 2.5 25.5 1.9 26 1.3 26.7 1 27.1 1 28.1 1.1 29.4 1.5 31.3 2.5 33 3.8 34.1 4.8 34.7 5.5 35.1 6.4 35.2 6.8 35.1 7.8 34.9 8.3 34.4 8.9 33.8 9.3 30.9 10.3 30.3 10.7 29.8 11.3 29.7 11.8 29.7 12.9 30.1 13.9 30.7 14.7 32.1 15.4 34.2 16.3 36.2 16.9 38.3 17.1 40 17 41.3 16.8 43.3 16.1 44.6 15.6 45.3 16.7 46.2 19 46.8 21.3 46.9 23.6 46.8 25 46.4 26.7 46 27.1 45.6 27.2 45.2 27.2 44.8 27.1 44.1 26.6 43.1 25.6 42.1 24.9 41.1 24.4 40 24.3 39.4 24.4 38.8 24.6 38.2 25.2 37.6 26.3 37.2 27.7 37.2 28.6 37.4 29.1 37.8 29.7 38.3 30.2 38.9 30.5 39.7 30.8 41.3 30.9 42 31 42.8 31.5 43.1 31.8 43.3 32.6 43.2 33 43.1 33.4 42.6 34.1 38.9 39 35.8 36.7 32.8 34.8 32.1 34.8 31.1 35.1 30.2 35.8 29.8 36.1 29.4 36.8 29.3 37.3 29.4 38.9 29 42.5 28.9 43 28.6 43.7 28.1 44.4 27.1 45.3 25.9 46.1 24.9 46.5 23.9 46.8 22.9 47 21.8 47 20.8 46.8 19.9 46.4 19 45.7 18 44.4 17.5 43.3 17.4 42.7 17.4 42.2 17.6 41.7 17.9 41.4 18.7 40.7 20.8 39.5 21.6 38.9 22.2 38.2 22.4 37.8 22.4 37.4 22.2 37 21.6 36.4 18.8 34.7 18 34.6 17.6 34.7 16.5 35.4 14.2 36.8 6.8 42.5 4.9 43.8 3 45 1.1 46 1.1 43.9 1.3 42.4 1.6 40.9 2.4 38.8 3.9 36.2 5.6 33.6 9.7 28.2 10.7 27.1 11.8 26.3 12.5 26.1 13 26.2 13.8 26.6 14.4 27.2 16.5 29.7 17.5 30.6 18 30.8 19.8 31.1 21.5 30.7 22.9 29.8 24.2 28.5 25.3 27 26.1 25.4 26.8 23.7 27.2 22.2 27.4 20.3 27.3 19.1 27.2 18.5 26.9 17.9 26.4 17.4 25.9 16.9 25.4 16.6 24.7 16.4 24.1 16.3 23.4 16.4 22.2 16.8 19.4 18.3 18.2 18.8 17.7 18.9 17.2 18.8 16.7 18.7 16.3 18.4 16 18 15.8 17.4 15.7 16.7 15.8 15 16.1 12.6 15.9 11.3 15.7 10.2 15 8.5 14.1 6.7 13.1 4.9z',
    triangles: 'M45 40.4 42.9 40.4 38.9 39.9 34.9 39.2 28.5 37.5 27.2 37.3 25.8 37.4 25.1 37.6 24.5 37.9 24.1 38.3 24 38.9 24.1 40 25.5 42.7 25.6 43.5 25.6 44.6 25.2 45.4 24.5 46.1 23.7 46.6 22.7 46.9 21.7 47 20.6 46.9 19.5 46.7 18.5 46.3 17.5 45.7 16.6 45 15.9 44.2 15.3 43.4 14.9 42.4 14.9 41.5 15.2 40.5 16 39.8 17.9 38.7 18.6 38 18.7 37.2 18.6 36.4 18.3 35.7 17.9 35 17.4 34.3 16.7 33.7 16 33.2 13.6 32.4 7.6 30.7 3 29.8 5.2 26.7 8 23.5 8.5 22.6 8.6 22.1 8.4 21.4 8 20.8 7.2 20.3 5.1 18.8 4.3 18.1 4.1 17.7 3.6 16.3 3.6 14.9 4 13.6 4.8 12.4 5.7 11.3 6.9 10.3 8 9.6 9.2 9 10.7 8.5 11.6 8.3 12.1 8.4 13.1 8.8 13.9 9.5 14.2 10 14.5 11 14.5 12 14 14.3 13.8 15.3 14 16.2 14.2 16.6 14.8 17 15.8 17.1 16.7 17 18.6 16.3 24.4 13 27 11.5 29.3 9.8 31.5 8 33.4 5.9 35 3.6 36.3 1 37.8 5.6 38.8 9.8 39.6 13.9 40.1 17.7 40.2 18.6 40 19.4 39.7 20.1 39.3 20.6 38.7 21.1 38 21.4 37.3 21.5 36.1 21.5 34.2 20.7 33.1 20.5 31.5 20.6 30.7 20.9 30.1 21.2 29.5 21.8 29.1 22.5 28.6 24.1 28.5 25.9 28.7 27.8 29.1 29.2 29.7 30 30.5 30.7 31.5 31.2 32.5 31.4 33.7 31.5 34.7 31.4 35.7 31 36.5 30.4 38 29 38.7 28.6 39 28.5 39.6 28.6 40.2 28.7 41.1 29.3 41.5 29.7 42.1 30.8 42.4 31.8 42.9 34.7 43.8 37.6z',
};
```

- [ ] **Step 4: Use it in the picker**

In `cut-style-picker.ts`, when `createCutStyleOutline(opt.id)` returns a picture, append it before the label and set `aria-description` to `opt.description`. Otherwise append the label and the description span as today.

In `style.css`:

```css
.cut-style-outline {
  width: 48px;
  height: 48px;
  margin-bottom: 8px;
}
```

- [ ] **Step 5: Verify**

Run: `/Users/bot/homebrew/bin/fnm exec npm test`, `… npm run build` and `… npm run lint`
Expected: all pass.

Then open the New Game dialog in the dev server at 360 px and 1300 px wide. Expected: each outline is complete and centered, matches the text color, and the selected button still stands out.

- [ ] **Step 6: Commit**

```bash
git add src/ui/cut-style-outline.ts src/ui/cut-style-picker.ts src/ui/cut-style-picker.test.ts src/style.css
git commit -m "feat(ui): show a typical piece on the cut style buttons"
```
