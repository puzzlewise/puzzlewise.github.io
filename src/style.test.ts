import { describe, it, expect, beforeAll } from 'vitest';
import styleCss from './style.css?raw';
import { DEFAULT_COLOR_ID } from './ui/background-color.js';

function matchingBrace(css: string, open: number): number {
    let depth = 0;
    for (let i = open; i < css.length; i++) {
        if (css[i] === '{') depth++;
        else if (css[i] === '}' && --depth === 0) return i;
    }
    return css.length;
}

function declarationsFor(css: string, selector: string): string {
    const withoutComments = css.replace(/\/\*[\s\S]*?\*\//g, '');
    const bodies: string[] = [];
    let i = 0;
    let preludeStart = 0;
    while ((i = withoutComments.indexOf('{', i)) !== -1) {
        const prelude = withoutComments.slice(preludeStart, i).trim();
        const end = matchingBrace(withoutComments, i);
        if (
            !prelude.startsWith('@')
            && prelude.split(',').map((s) => s.trim()).includes(selector)
        ) {
            bodies.push(withoutComments.slice(i + 1, end));
        }
        i = end + 1;
        preludeStart = i;
    }
    expect(bodies.length, `no rule found for "${selector}"`).toBeGreaterThan(0);
    return bodies.join('\n');
}

describe('declarationsFor', () => {
    const css = `
@media (max-height: 560px) {
  .dialog { overflow-y: auto; }
}
.dialog { max-height: 100%; }
.dialog, .other { padding: 0; }
`;

    it('ignores declarations nested inside an at-rule block', () => {
        expect(declarationsFor(css, '.dialog')).not.toMatch(/overflow-y/);
    });

    it('finds a base rule below its @media duplicate', () => {
        expect(declarationsFor(css, '.dialog')).toMatch(/max-height:\s*100%/);
    });

    it('collects every top-level rule listing the selector', () => {
        expect(declarationsFor(css, '.dialog')).toMatch(/padding:\s*0/);
    });

    it('fails loudly when the selector is absent', () => {
        expect(() => declarationsFor(css, '.missing')).toThrow();
    });
});

describe('new-game dialog responsive CSS', () => {
    it('caps the dialog height and scrolls inside, not outside', () => {
        const body = declarationsFor(styleCss, '.size-picker-dialog');
        expect(body).toMatch(/max-height:\s*100%/);
        expect(body).toMatch(/flex-direction:\s*column/);
        expect(body).toMatch(/overflow:\s*hidden/);
    });

    it('scrolls the dialog body internally', () => {
        const body = declarationsFor(styleCss, '.dialog-content');
        expect(body).toMatch(/overflow-y:\s*auto/);
        expect(body).toMatch(/overscroll-behavior:\s*contain/);
        expect(body).toMatch(/min-height:\s*0/);
    });

    it('lets dialog rows wrap instead of clipping wide controls', () => {
        expect(declarationsFor(styleCss, '.dialog-row')).toMatch(/flex-wrap:\s*wrap/);
    });

    it('caps the image-picker grid tracks so tiles align with sibling rows', () => {
        expect(declarationsFor(styleCss, '.image-picker-grid')).toMatch(
            /grid-template-columns:\s*minmax\(0,\s*1fr\)\s+minmax\(0,\s*1fr\)/,
        );
    });
});

describe('selection glow CSS', () => {
    it('defines --selection-glow on :root (light glow for dark backgrounds)', () => {
        expect(declarationsFor(styleCss, ':root')).toMatch(
            /--selection-glow:\s*var\(--color-violet-lighter\)/,
        );
    });

    it('flips --selection-glow dark in the light-scheme block', () => {
        expect(declarationsFor(styleCss, '[data-ui-scheme="light"]')).toMatch(
            /--selection-glow:\s*var\(--color-violet-darker\)/,
        );
    });

    it('the color variables the WebGL appearance resolver reads are still defined', () => {
        const root = declarationsFor(styleCss, ':root');
        for (const name of ['--selection-glow', '--puzzle-bg-color']) {
            expect(root, name).toMatch(new RegExp(`${name}:`));
        }
    });
});

describe('first-paint background', () => {
    it('paints the default swatch, in the current OS theme, before JS runs', () => {
        expect(declarationsFor(styleCss, ':root')).toContain(
            `--puzzle-bg-color: var(--color-${DEFAULT_COLOR_ID});`,
        );
    });
});

function pxValue(selector: string, property: string): number {
    const match = new RegExp(`\\s${property}:\\s*(\\d+)(?:px)?\\s*;`).exec(declarationsFor(styleCss, selector));
    expect(match, `${selector} ${property}`).not.toBeNull();
    return Number(match![1]);
}

describe('overlay stacking', () => {
    it('draws Puzzle Complete no lower than the dialogs it can open on top of', () => {
        const completion = pxValue('.completion-overlay', 'z-index');
        expect(completion).toBeGreaterThanOrEqual(pxValue('.info-modal-overlay', 'z-index'));
        expect(completion).toBeGreaterThanOrEqual(pxValue('.size-picker-overlay', 'z-index'));
    });

    const effectiveZIndex = (selector: string): number => {
        const matches = [...declarationsFor(styleCss, selector).matchAll(/(?:^|[\s;])z-index:\s*(\d+)/g)];
        expect(matches.length, selector).toBeGreaterThan(0);
        return Number(matches.at(-1)![1]);
    };

    it.each(['.corrupt-save-overlay', '.move-overlay'])(
        'draws %s above the loading overlay so the dialog is visible during boot',
        (selector) => {
            expect(effectiveZIndex(selector)).toBeGreaterThan(effectiveZIndex('.loading-overlay'));
        },
    );

    it('draws the renderer-failure overlay below the update indicator so a locked-out player can still take an update', () => {
        expect(effectiveZIndex('.renderer-failure-overlay')).toBeLessThan(
            effectiveZIndex('.update-available-indicator'),
        );
    });
});

describe('rotate pair fade-out', () => {
    it.each(['.rotate-button', '.rotate-handle'])(
        'makes %s--fade-out-quick ignore pointer events so a dismissed pair absorbs no stray click',
        (base) => {
            expect(declarationsFor(styleCss, `${base}--fade-out-quick`)).toMatch(/pointer-events:\s*none/);
        },
    );

    it.each(['.rotate-button', '.rotate-handle'])(
        'keeps %s--fade-out-slow pointer-enabled so an idle-timeout pair can still be rescued by tapping',
        (base) => {
            expect(declarationsFor(styleCss, `${base}--fade-out-slow`)).not.toMatch(/pointer-events:\s*none/);
        },
    );
});

describe('modal panels under the light UI scheme', () => {
    const uiVariables = (body: string): Map<string, string> =>
        new Map([...body.matchAll(/(--ui-[\w-]+):\s*([^;]+);/g)].map(([, name, value]) => [name, value.trim()]));
    let dark: Map<string, string>;
    let overridden: string[];
    beforeAll(() => {
        dark = uiVariables(declarationsFor(styleCss, ':root'));
        overridden = [...uiVariables(declarationsFor(styleCss, '[data-ui-scheme="light"]')).keys()]
            .filter((name) => !name.startsWith('--ui-control-scrim'));
    });

    it('overrides some --ui-* variables in the light scheme', () => {
        expect(overridden.length).toBeGreaterThan(0);
    });

    it.each(['.size-picker-dialog', '.info-modal', '.swatch-grid'])(
        'defines every light-overridden --ui-* variable with its dark value on %s because modal backgrounds stay dark under the light scheme',
        (selector) => {
            const modal = uiVariables(declarationsFor(styleCss, selector));
            for (const name of overridden) {
                expect(modal.get(name), `${selector} ${name}`).toBe(dark.get(name));
            }
        },
    );
});

describe('photographer credit', () => {
    it('uses no theme variable because it always sits on the photo scrim, never on the UI surface', () => {
        expect(declarationsFor(styleCss, '.image-picker-credit')).not.toMatch(/var\(--(ui|color)-/);
    });

    it('is never hidden by CSS because Unsplash requires the credit wherever a photo thumbnail is shown', () => {
        const bodies = [...styleCss.matchAll(/([^{}]*)\{([^{}]*)\}/g)]
            .filter(([, selector]) => selector.includes('.image-picker-credit'))
            .map(([, , body]) => body);
        expect(bodies.length).toBeGreaterThan(0);
        for (const body of bodies) {
            expect(body).not.toMatch(/display:\s*none|visibility:\s*hidden|opacity:\s*0(?![.\d])/);
        }
    });
});

describe('loading overlay cancel button', () => {
    it('takes its text from --color-gray-lighter because --color-gray-light darkens to #adadad and fails AA contrast on the always-dark backdrop', () => {
        expect(declarationsFor(styleCss, '.loading-overlay__cancel')).toMatch(
            /(^|[\s;])color:\s*var\(--color-gray-lighter\)\s*;/,
        );
    });
});

function mediaBody(query: string): string {
    const start = styleCss.indexOf(`@media ${query}`);
    expect(start, query).toBeGreaterThanOrEqual(0);
    const open = styleCss.indexOf('{', start);
    return styleCss.slice(open + 1, matchingBrace(styleCss, open));
}

describe('right-hand toolbar', () => {
    const shortScreen = mediaBody('(max-height: 400px)');

    const px = (body: string, property: string): number => {
        const matches = [...body.matchAll(new RegExp(`(?:^|[\\s;])${property}:\\s*(\\d+)px`, 'g'))];
        expect(matches.length, property).toBeGreaterThan(0);
        return Number(matches.at(-1)![1]);
    };

    it('wraps into new columns to the left instead of overlapping', () => {
        const body = declarationsFor(styleCss, '.right-toolbar');
        expect(body).toMatch(/flex-direction:\s*column/);
        expect(body).toMatch(/flex-wrap:\s*wrap-reverse/);
        expect(body).toMatch(/pointer-events:\s*none/);
    });

    it('opens the background panel on its own button, wherever the column puts it', () => {
        const anchor = declarationsFor(styleCss, '.swatch-anchor');
        expect(anchor).toMatch(/position:\s*relative/);
        expect(anchor, 'no line box around the button').toMatch(/display:\s*flex/);
        const panel = declarationsFor(styleCss, '.bg-color-panel');
        expect(panel).toMatch(/(^|[\s;])top:\s*0;/);
        expect(panel).toMatch(/(^|[\s;])right:\s*0;/);
        expect(shortScreen).not.toContain('.bg-color-panel');
    });

    it('gives the background panel the toolbar inset as its margin on both sides', () => {
        expect(declarationsFor(styleCss, '.right-toolbar')).toMatch(/--toolbar-inset:\s*12px/);
        expect(declarationsFor(shortScreen, '.right-toolbar')).toMatch(/--toolbar-inset:\s*8px/);
        expect(declarationsFor(styleCss, '.right-toolbar')).toMatch(/inset:\s*var\(--toolbar-inset\)/);
        expect(declarationsFor(styleCss, '.bg-color-panel')).toMatch(
            /width:\s*min\(440px,\s*calc\(100vw - 2 \* var\(--toolbar-inset\)\)\)/,
        );
    });

    it('declares no z-index on the toolbar so the buttons and the background panel keep their places in the root stacking order', () => {
        for (const css of [styleCss, shortScreen]) {
            expect(declarationsFor(css, '.right-toolbar')).not.toMatch(/z-index/);
        }
    });

    it('keeps the toolbar bottom inset above the app version label at any screen height', () => {
        const label = declarationsFor(styleCss, '.app-version');
        const labelBottom = Number(/bottom:\s*(\d+)px/.exec(label)![1]);
        const labelHeight = Number(/font-size:\s*([\d.]+)rem/.exec(label)![1]) * 16 * 1.2;
        for (const css of [styleCss, shortScreen]) {
            const own = declarationsFor(css, '.right-toolbar');
            const insetBody = /(?:^|[\s;])inset:/.test(own) ? own : declarationsFor(styleCss, '.right-toolbar');
            const inset = px(own, '--toolbar-inset');
            const extra = Number(/calc\(var\(--toolbar-inset\)\s*\+\s*(\d+)px\)/.exec(insetBody)![1]);
            expect(inset + extra).toBeGreaterThanOrEqual(labelBottom + labelHeight);
        }
    });

    it('positions the background button so its z-index applies inside the anchor', () => {
        const body = declarationsFor(styleCss, '.bg-color-button');
        expect(body).toMatch(/z-index:\s*9999/);
        expect(body).toMatch(/position:\s*relative/);
    });

    const squares = [
        '.new-game-button',
        '.gather-pieces-button',
        '.bg-color-button',
        '.help-button',
        '.settings-button',
        '.select-tool-button',
        '.marquee-tool-button',
    ];
    const sharedRule = (css: string, suffix: string): string => {
        const selectors = squares.map((selector) => selector + suffix);
        const rule = [...css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)]
            .find(([, prelude]) => {
                const listed = prelude.split(',').map((part) => part.trim());
                return selectors.every((selector) => listed.includes(selector));
            });
        expect(rule, `one rule for every square${suffix}`).toBeDefined();
        return rule![2];
    };

    it('styles all seven toolbar squares with shared rules, at any screen height', () => {
        expect(sharedRule(styleCss, '')).toMatch(/width:\s*40px/);
        expect(sharedRule(styleCss, '')).toMatch(/background:\s*var\(--ui-control-scrim\)/);
        expect(sharedRule(styleCss, ':hover')).toMatch(/--ui-control-scrim-hover/);
        expect(sharedRule(styleCss, ':active')).toMatch(/--ui-control-scrim-active/);
        expect(sharedRule(shortScreen, '')).toMatch(/width:\s*40px/);
    });

    it('extends every toolbar square to a 44px tap area without overlapping its neighbors, at any screen height', () => {
        const hit = sharedRule(styleCss, '::before');
        expect(hit).toMatch(/content:\s*''/);
        expect(hit).toMatch(/position:\s*absolute/);
        expect(hit, '2px beyond the 1px border').toMatch(/inset:\s*-3px/);
        for (const css of [styleCss, shortScreen]) {
            const size = px(sharedRule(css, ''), 'width');
            const gap = px(declarationsFor(css, '.right-toolbar'), 'gap');
            expect(size + 2 * 2).toBeGreaterThanOrEqual(44);
            expect(gap).toBeGreaterThanOrEqual(2 * 2);
        }
    });

    it.each([
        '.new-game-button', '.gather-pieces-button', '.help-button', '.settings-button',
    ])('makes %s a containing block for its tap area', (selector) => {
        expect(declarationsFor(styleCss, selector)).toMatch(/position:\s*relative/);
    });

    it('extends the outline color button, rotate buttons and deselect button to 44px tap areas', () => {
        expect(declarationsFor(styleCss, '.outline-color-button')).toMatch(/position:\s*relative/);
        for (const [css, selector, inset] of [
            [styleCss, '.outline-color-button::before', -5],
            [shortScreen, '.rotate-button::before', -5],
            [shortScreen, '.deselect-button::before', -3],
        ] as const) {
            const hit = declarationsFor(css, selector);
            expect(hit, selector).toMatch(/content:\s*''/);
            expect(hit, selector).toMatch(/position:\s*absolute/);
            expect(hit, selector).toMatch(new RegExp(`inset:\\s*${inset}px`));
        }
    });

    it('spaces the left tool buttons as far apart as the right toolbar buttons, at any screen height', () => {
        for (const css of [styleCss, shortScreen]) {
            const select = declarationsFor(css, '.select-tool-button');
            const marquee = declarationsFor(css, '.marquee-tool-button');
            const gap = px(declarationsFor(css, '.right-toolbar'), 'gap');
            expect(px(marquee, 'top')).toBe(px(select, 'top') + px(select, 'height') + gap);
        }
    });

    it.each([
        '.new-game-button',
        '.gather-pieces-button',
        '.bg-color-button',
        '.help-button',
        '.settings-button',
    ])('leaves %s to the flex layout, at any screen height', (selector) => {
        for (const css of [styleCss, shortScreen]) {
            const body = declarationsFor(css, selector);
            expect(body).not.toMatch(/position:\s*absolute/);
            expect(body).not.toMatch(/(^|[\s;])top:/);
        }
    });
});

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
