import { beforeAll, describe, it, expect } from 'vitest';
import { createNewGame, type InitOptions } from '../game/init.js';
import { applyProgress } from '../game/reconstruct-groups.js';
import type { GameState } from '../model/types.js';
import { preloadTracedTabGenerator } from '../puzzle/topology/traced-tab-loader.js';
import { decodePayload, encodePayload, gameStateToPayload, type SharePayload } from '../sharing/index.js';
import { shareAttribution, shareInitOptions, sharePuzzleShape } from './share-payload-to-init.js';

function payload(overrides: Partial<SharePayload> = {}): SharePayload {
    return {
        v: 1,
        i: 'https://images.unsplash.com/photo-123?w=1080',
        is: [1080, 720],
        g: [8, 6],
        c: 'classic',
        s: 12345,
        r: 'none',
        ...overrides,
    };
}

describe('shareInitOptions', () => {
    it('carries seed, cut style and rotation mode through', () => {
        const options = shareInitOptions(payload({ c: 'wavy', s: 1234, r: 'free' }));
        expect(options.cutStyle).toBe('wavy');
        expect(options.seed).toBe(1234);
        expect(options.rotationMode).toBe('free');
    });

    it('reconstructs the per-style configs the payload carries', () => {
        const options = shareInitOptions(payload({
            c: 'wavy',
            wf: { bl: true, tv: 2 },
        }));
        expect(options.wavyConfig).toEqual({ borderless: true, traceSetVersion: 2 });
    });

    it('leaves traceSetVersion unset for a Wavy link without one, so a legacy link keeps reproducing with classic tabs', () => {
        const options = shareInitOptions(payload({ c: 'wavy', wf: { bl: false } }));
        expect(options.wavyConfig).toEqual({ borderless: false, traceSetVersion: undefined });
    });

    it('omits configs the payload does not carry', () => {
        const options = shareInitOptions(payload({ c: 'classic' }));
        expect(options.classicConfig).toBeUndefined();
        expect(options.wavyConfig).toBeUndefined();
        expect(options.trianglesConfig).toBeUndefined();
        expect(options.composableConfig).toBeUndefined();
    });

    it('reconstructs the classicConfig the payload carries', () => {
        const options = shareInitOptions(payload({ c: 'classic', clf: { tv: 4 } }));
        expect(options.classicConfig).toEqual({ traceSetVersion: 4 });
    });

    it('reconstructs a composable config via shareCfToComposableConfig', () => {
        const options = shareInitOptions(payload({
            c: 'composable',
            cf: { bg: 'sine', bgc: { hf: 2 }, tg: 'classic', tgc: {}, bl: true },
        }));
        expect(options.composableConfig).toEqual({
            baseCutGenerator: 'sine',
            baseCutConfig: { hf: 2 },
            tabGenerator: 'classic',
            tabConfig: {},
            borderless: true,
        });
    });

    it('reconstructs fractal and triangles configs', () => {
        const fractalOptions = shareInitOptions(payload({ c: 'fractal', ff: { bl: true } }));
        expect(fractalOptions.fractalConfig).toEqual({ borderless: true });

        const trianglesOptions = shareInitOptions(payload({ c: 'triangles', tf: { tv: 3 } }));
        expect(trianglesOptions.trianglesConfig).toEqual({ traceSetVersion: 3 });
    });
});

describe('a link shared with progress', () => {
    beforeAll(() => preloadTracedTabGenerator());

    const STYLES: [string, InitOptions][] = [
        ['classic', { cutStyle: 'classic' }],
        ['fractal without a border', { cutStyle: 'fractal', fractalConfig: { borderless: true } }],
        ['wavy without a border', { cutStyle: 'wavy', wavyConfig: { borderless: true } }],
        ['triangles', { cutStyle: 'triangles' }],
        ['composable', { cutStyle: 'composable' }],
    ];

    function newGame(options: InitOptions): GameState {
        const imageSize = { width: 600, height: 400 };
        const viewport = { width: 800, height: 600 };
        return createNewGame('blank', imageSize, viewport, { cols: 6, rows: 4 }, options);
    }

    function joined(state: GameState): number[][] {
        return state.groups
            .filter((g) => g.pieces.size >= 2)
            .map((g) => [...g.pieces.keys()].sort((a, b) => a - b))
            .sort((a, b) => a[0] - b[0]);
    }

    it.each(STYLES)('opens with the sender\'s joined pieces for %s', (_name, options) => {
        const sender = newGame({ ...options, seed: 20261229, rotationMode: 'quarter-turn' });
        const first = sender.pieces[0];
        const mate = first.edges.find((edge) => edge.matePieceId >= 0);
        const pair = [first.id, mate!.matePieceId].sort((a, b) => a - b);
        applyProgress(sender, { m: [pair] });

        const link = decodePayload(encodePayload(gameStateToPayload(sender, { includeProgress: true })));
        const receiver = newGame(shareInitOptions(link!));

        expect(link!.pr!.d).toMatch(/^[0-9a-f]{16}$/);
        expect(applyProgress(receiver, link!.pr!)).toBe('applied');
        expect(joined(receiver)).toContainEqual(expect.arrayContaining(pair));
        expect(joined(receiver)).toEqual(joined(sender));
    });
});

describe('sharePuzzleShape', () => {
    it('unpacks the picture, its size and the grid', () => {
        expect(sharePuzzleShape(payload())).toEqual({
            imageUrl: 'https://images.unsplash.com/photo-123?w=1080',
            imageSize: { width: 1080, height: 720 },
            grid: { cols: 8, rows: 6 },
        });
    });

    it.each(['blank', 'data:image/png;base64,AAAA'])('gives no picture for %s', (i) => {
        expect(sharePuzzleShape(payload({ i })).imageUrl).toBeNull();
    });
});

describe('shareAttribution', () => {
    const a = { n: 'Ada', u: 'https://unsplash.com/@ada', p: 'https://unsplash.com/photos/1' };

    it('gives nothing for a payload without a photo credit', () => {
        expect(shareAttribution(payload())).toBeUndefined();
    });

    it('maps the photographer and the photo', () => {
        expect(shareAttribution(payload({ a }))).toEqual({
            photographerName: 'Ada',
            photographerUrl: 'https://unsplash.com/@ada',
            photoUrl: 'https://unsplash.com/photos/1',
        });
    });

    it('carries a credit line the payload holds', () => {
        const c = [{ t: 'Photo: ' }, { t: 'Ada', h: 'https://unsplash.com/@ada', r: 'g' as const }];

        expect(shareAttribution(payload({ a: { ...a, c } }))?.credit).toEqual([
            { text: 'Photo: ' },
            { text: 'Ada', href: 'https://unsplash.com/@ada', role: 'photographer' },
        ]);
    });
});
