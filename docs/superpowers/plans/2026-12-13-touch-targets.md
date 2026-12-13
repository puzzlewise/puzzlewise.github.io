# Touch Targets Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every control #787 names has a tap area of at least 44×44 CSS px on phones. The swatch pickers become a scrolling 7-column grid on touch devices.

**Architecture:** The button tap areas grow through an invisible `::before { inset: -Npx }`, so the visible size stays the same. The swatch grid is transposed with CSS alone, under `@media (pointer: coarse)`, using `grid-auto-flow: column`. `swatch-picker.ts` gains two behaviors when a panel opens: it caps the panel's height so it fits on screen, and it scrolls the selected swatch into view.

**Tech Stack:** TypeScript, plain CSS (`src/style.css`), Vitest with jsdom, and `style.test.ts`'s CSS-text assertions.

**Spec:** `docs/superpowers/specs/2026-12-13-touch-targets-design.md`

## Global Constraints

- Tap area ≥ 44×44 CSS px, and neighbouring tap areas must not overlap.
- No visible growth of the toolbar, except on short screens, where buttons go from 34 to 40 px. The gap stays 4px and the inset 8px there.
- Desktop (fine pointer) swatch grid unchanged: 20 columns, today's width.
- No change to `PALETTE_SWATCHES` order or to swatch ids.
- Comments follow the repo comment policy in `CLAUDE.md`. Add none unless they are definitely category 5/6.
- Run tests with `/Users/bot/homebrew/bin/fnm exec npm test -- <file>`.

## Review Focus

1. Settings → outline colour on a phone: the panel opens inside the modal body, which scrolls (`overflow-y: auto`). The panel must stay inside the visible part of that body, not run below it. Covered in Task 3 by the scroll-container test.
2. The selected colour is in a row below the fold (e.g. `gray-darker-3`, the outline default): on open, it must be visible without scrolling. Covered in Task 3.
3. Phone landscape (844×390): the background panel must fit between its button and the bottom of the screen, and scroll inside. Covered by Task 3's viewport test and by Task 4's manual check.
4. Desktop with a mouse: the swatch grid must look exactly as before. Covered by Task 2's assertion that the base rule is unchanged, and by Task 4.
5. A tap in the 2 px border just outside a toolbar button must activate that button, not a piece underneath. Covered by Task 4's `elementFromPoint` check.

---

### Task 1: Invisible tap-area borders, and 40 px short-screen buttons

**Files:**
- Modify: `src/style.css`. Change the seven-square shared rule (~line 115); `.rotate-button` (~200); `.deselect-button` (~307); `.outline-color-button` (~995); and the `@media (max-height: 400px)` block (~1324).
- Test: `src/style.test.ts`, in the `describe('right-hand toolbar')` block.

**Interfaces:** Produces only CSS. Nothing downstream depends on it.

- [ ] **Step 1: Write the failing tests** in `style.test.ts`:

```ts
it('extends every toolbar square to a 44px tap area without overlapping its neighbors, at any screen height', () => {
    // reuse the existing `squares` list + `sharedRule` helper (hoist them to the describe scope)
    const hit = sharedRule(styleCss, '::before');
    expect(hit).toMatch(/content:\s*''/);
    expect(hit).toMatch(/position:\s*absolute/);
    expect(hit).toMatch(/inset:\s*-2px/);
    for (const css of [styleCss, shortScreen]) {
        const size = px(sharedRule(css, ''), 'width');
        const gap = px(declarationsFor(css, '.right-toolbar'), 'gap');
        expect(size + 2 * 2).toBeGreaterThanOrEqual(44);
        expect(size + gap).toBeGreaterThanOrEqual(44);
    }
});

it.each([
    ['.new-game-button'], ['.gather-pieces-button'], ['.help-button'], ['.settings-button'],
])('makes %s a containing block for its tap area', (selector) => {
    expect(declarationsFor(styleCss, selector)).toMatch(/position:\s*relative/);
});

it('extends the outline color button, rotate buttons and deselect button to 44px tap areas', () => {
    expect(declarationsFor(styleCss, '.outline-color-button')).toMatch(/position:\s*relative/);
    expect(declarationsFor(styleCss, '.outline-color-button::before')).toMatch(/inset:\s*-4px/);
    expect(declarationsFor(shortScreen, '.rotate-button::before')).toMatch(/inset:\s*-4px/);
    expect(declarationsFor(shortScreen, '.deselect-button::before')).toMatch(/inset:\s*-2px/);
});
```

Hoist `px` from the spacing test to the describe scope as well. Change the existing assertion `sharedRule(shortScreen, '')` from `/width:\s*34px/` to `/width:\s*40px/`.

- [ ] **Step 2: Run and confirm they fail.** Run `fnm exec npm test -- src/style.test.ts`. Expected: the new tests fail, and so does the changed 40px assertion.

- [ ] **Step 3: Implement in `style.css`:**
  - A shared `::before` rule for all seven squares: `content: ''; position: absolute; inset: -2px;`.
  - `position: relative` for the five flex-laid buttons. Put it in the shared base rule; `.select-tool-button` and `.marquee-tool-button` override it with `absolute` later.
  - `.outline-color-button { position: relative }` and `.outline-color-button::before { content: ''; position: absolute; inset: -4px; }`.
  - In `@media (max-height: 400px)`, change the squares to `40px`, and `.marquee-tool-button` to `top: 52px`. Add `.rotate-button::before` with `inset: -4px` and `.deselect-button::before` with `inset: -2px`, both with `content: ''; position: absolute;`. `.rotate-button` and `.deselect-button` are already `position: absolute`.

- [ ] **Step 4: Run the whole `style.test.ts` and confirm it passes**, including the existing "spaces the left tool buttons" test, which checks 52 = 8 + 40 + 4.

- [ ] **Step 5: Commit** with the message `fix(ui): give toolbar and floating buttons 44px tap areas (#787)`.

### Task 2: Transposed, scrolling swatch grid on touch devices

**Files:**
- Modify: `src/style.css`. Add a `@media (pointer: coarse)` block after the swatch rules (~line 980).
- Test: `src/style.test.ts`, in a new `describe('swatch grid on touch devices')`.

**Interfaces:** Produces CSS that relies on the existing `--swatch-columns` custom property, which is the hue count (20). Task 3 relies on the panel having `overflow-y: auto` under coarse pointers.

- [ ] **Step 1: Write the failing tests:**

```ts
describe('swatch grid on touch devices', () => {
    const coarse = mediaBody('(pointer: coarse)');

    it('lays tones out as 44px columns and hues as rows, scrolling vertically', () => {
        const grid = declarationsFor(coarse, '.swatch-grid');
        expect(grid).toMatch(/grid-auto-flow:\s*column/);
        expect(grid).toMatch(/grid-template-rows:\s*repeat\(var\(--swatch-columns\),\s*44px\)/);
        expect(grid).toMatch(/grid-auto-columns:\s*44px/);
        expect(grid).toMatch(/overflow-y:\s*auto/);
    });

    it('sizes both picker panels to the grid instead of the desktop width', () => {
        for (const panel of ['.bg-color-panel', '.outline-color-panel']) {
            expect(declarationsFor(coarse, panel)).toMatch(/width:\s*max-content/);
        }
    });

    it('keeps the desktop grid at 20 fluid columns', () => {
        expect(declarationsFor(styleCss, '.swatch-grid')).toMatch(
            /grid-template-columns:\s*repeat\(var\(--swatch-columns, 20\),\s*minmax\(0, 1fr\)\)/,
        );
    });
});
```

- [ ] **Step 2: Run and confirm the first two fail.** `mediaBody` asserts that the query exists, so they fail there.

- [ ] **Step 3: Implement the `@media (pointer: coarse)` block.** In `.swatch-grid`: `grid-template-columns: none`, `grid-template-rows: repeat(var(--swatch-columns), 44px)`, `grid-auto-flow: column`, `grid-auto-columns: 44px`, `overflow-y: auto`, `overscroll-behavior: contain`. Give `.bg-color-panel` and `.outline-color-panel` `width: max-content`. The block must come after `.bg-color-panel` and `.outline-color-panel` so that it wins at equal specificity. The gap size is the builder's call: keep 4px unless it looks wrong in Task 4.

- [ ] **Step 4: Run `style.test.ts` and confirm it passes.**

- [ ] **Step 5: Commit** with the message `fix(ui): 44px swatches in a scrolling grid on touch devices (#787)`.

### Task 3: Fit the open panel on screen and show the selected swatch

**Files:**
- Modify: `src/ui/swatch-picker.ts`. Change `showPanel()`, and add an exported helper.
- Test: `src/ui/swatch-picker.test.ts`.

**Interfaces:**
- Produces `export function fitPanelHeight(panel: HTMLElement, marginPx: number): void`, in `swatch-picker.ts`. It sets `panel.style.maxHeight` to `${limit - panel.getBoundingClientRect().top - marginPx}px`. Here `limit` is the `getBoundingClientRect().bottom` of the nearest ancestor whose computed `overflow-y` is `auto`, `scroll` or `hidden`, or `window.innerHeight` when there is no such ancestor, whichever is smaller. Clamp the result at a minimum of 44px. Call it with `marginPx` = 8.
- `showPanel()`, after `button.after(grid)`: calls `fitPanelHeight(grid, 8)`, then `grid.querySelector<HTMLElement>('.swatch--selected')?.scrollIntoView?.({ block: 'nearest' })`. The optional call is needed because jsdom has no `scrollIntoView`.

- [ ] **Step 1: Write the failing tests** in `swatch-picker.test.ts`. They use the existing `open()` helper, where `selectedId: 'a'`.

```ts
describe('opening the panel', () => {
    it('scrolls the selected swatch into view', () => {
        const spy = vi.fn();
        Element.prototype.scrollIntoView = spy;
        try {
            const { button, picker } = open();
            button.click();
            expect(spy).toHaveBeenCalledTimes(1);
            expect(spy.mock.contexts[0]).toBe(container.querySelector('[data-swatch-id="a"]'));
            expect(spy).toHaveBeenCalledWith({ block: 'nearest' });
            picker.dispose();
        } finally {
            delete (Element.prototype as Partial<Element>).scrollIntoView;
        }
    });
});

describe('fitPanelHeight', () => {
    it('caps the panel at the viewport bottom minus the margin', () => {
        const panel = document.createElement('div');
        document.body.appendChild(panel);
        vi.spyOn(panel, 'getBoundingClientRect').mockReturnValue({ top: 100 } as DOMRect);
        vi.stubGlobal('innerHeight', 390);
        fitPanelHeight(panel, 8);
        expect(panel.style.maxHeight).toBe('282px');
        panel.remove();
        vi.unstubAllGlobals();
    });

    it('caps the panel at its scroll container when that ends above the viewport', () => {
        const body = document.createElement('div');
        body.style.overflowY = 'auto';
        const panel = document.createElement('div');
        body.appendChild(panel);
        document.body.appendChild(body);
        vi.spyOn(body, 'getBoundingClientRect').mockReturnValue({ bottom: 600 } as DOMRect);
        vi.spyOn(panel, 'getBoundingClientRect').mockReturnValue({ top: 400 } as DOMRect);
        vi.stubGlobal('innerHeight', 844);
        fitPanelHeight(panel, 8);
        expect(panel.style.maxHeight).toBe('192px');
        body.remove();
        vi.unstubAllGlobals();
    });

    it('never goes below one swatch row', () => {
        const panel = document.createElement('div');
        document.body.appendChild(panel);
        vi.spyOn(panel, 'getBoundingClientRect').mockReturnValue({ top: 380 } as DOMRect);
        vi.stubGlobal('innerHeight', 390);
        fitPanelHeight(panel, 8);
        expect(panel.style.maxHeight).toBe('44px');
        panel.remove();
        vi.unstubAllGlobals();
    });
});
```

- [ ] **Step 2: Run them and confirm they fail.** Run `fnm exec npm test -- src/ui/swatch-picker.test.ts`. Expected: they fail because `fitPanelHeight` isn't exported and `scrollIntoView` is never called.

- [ ] **Step 3: Implement `fitPanelHeight` and the two calls in `showPanel()`,** as given in Interfaces.

- [ ] **Step 4: Run all the tests and the lint.** Run `fnm exec npm test` and `fnm exec npm run lint`. Expected: everything passes, including `settings-modal.test.ts` and `background-color-picker.test.ts`.

- [ ] **Step 5: Commit** with the message `fix(ui): fit swatch panels on screen and reveal the selection (#787)`.

### Task 4: Check in a real browser

**Files:** none, unless a check fails. A fix then goes back into the task that owns the code.

- [ ] **Step 1: Start the dev server.** Use Playwright Chromium, and run three passes: (a) 390×844 with `hasTouch: true, isMobile: true`; (b) 844×390 with the same touch settings; (c) a 1280×800 desktop. The phone passes match `(pointer: coarse)`. Verify that with `matchMedia('(pointer: coarse)').matches`.
- [ ] **Step 2: Toolbar.** In each pass, for every toolbar button, call `document.elementFromPoint` 1 px inside each edge of its 44 px tap area. Expected: the button itself every time, no tap area overlapping a neighbour's, and no wrap into a second column in (b).
- [ ] **Step 3: Swatches.** In (a) and (b), open the background picker. Expected: swatches are 44×44, there are 7 columns, the panel stays on screen and scrolls, and the selected swatch is visible. Repeat in Settings for the outline colour with `gray-darker-3` selected: the panel must stay within the modal body. In (c), the picker must look the same as on `main`. Compare screenshots.
- [ ] **Step 4: Clean up.** Stop the dev server and close the browser. Report the measured sizes in the PR description.
