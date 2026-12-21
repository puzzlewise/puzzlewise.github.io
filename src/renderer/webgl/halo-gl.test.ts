import { describe, expect, test } from 'vitest';
import type { RendererAppearance } from '../appearance.js';
import { ATLAS_GUTTER, ATLAS_LAYER_SIZE, type AtlasRect, type Bounds, planAtlas, scratchBytes, slotSize } from './halo-atlas-plan.js';
import { ShaderBuildError } from './gl-context.js';
import { createHaloPrograms, HaloAtlas, type HaloAtlasOptions } from './halo-gl.js';
import type { HaloSource } from './halo-slots.js';
import { BLUR_Y_FS, TRANSFORM_TEXTURE_UNIT } from './shaders.js';
import { haloSteps } from './halo-recipe.js';

function fakeGl(fails: (source: string) => boolean = () => false) {
    const calls: { name: string; args: unknown[] }[] = [];
    const sources = new Map<unknown, string>();
    const gl = new Proxy({} as Record<string | symbol, unknown>, {
        get(_target, name) {
            if (typeof name !== 'string') return undefined;
            if (/^[A-Z0-9_]+$/.test(name)) return name;
            return (...args: unknown[]) => {
                calls.push({ name, args });
                if (name === 'shaderSource') sources.set(args[0], args[1] as string);
                if (name === 'getShaderParameter') return !fails(sources.get(args[0]) ?? '');
                if (name === 'getProgramParameter') return true;
                if (name === 'isContextLost') return false;
                if (name === 'getShaderInfoLog') return 'log';
                if (name === 'getUniformLocation') return args[1];
                return {};
            };
        },
    }) as unknown as WebGL2RenderingContext;
    const count = (name: string) => calls.filter((call) => call.name === name).length;
    return { gl, calls, count };
}

interface FakeGroup {
    refPiece: number;
    fills: Bounds;
}

function square(size: number): Bounds {
    return { minX: 0, minY: 0, maxX: size, maxY: size };
}

function setup(
    groups: Map<number, FakeGroup>,
    layers = 1,
    options: Partial<HaloAtlasOptions> = {},
    outline: RendererAppearance['outline'] = 'outline',
) {
    const { gl, calls, count } = fakeGl();
    const pieceGroup = new Map<number, number>();
    for (const [id, group] of groups) pieceGroup.set(group.refPiece, id);
    const source: HaloSource = {
        layout: (id) => groups.get(id) ?? null,
        silhouette: (id) => {
            const group = groups.get(id);
            return group ? { refSlot: group.refPiece, bounds: group.fills, indices: new Uint32Array(3) } : null;
        },
        steps: (state) => haloSteps(state, outline, [1, 0, 0, 1]),
        groupOfPiece: (piece) => pieceGroup.get(piece),
    };
    const plan = planAtlas(
        [...groups].map(([id, group]) => ({ id, ...slotSize(group.fills) })),
        slotSize(square(ATLAS_LAYER_SIZE / 2)),
        layers,
    );
    const atlas = new HaloAtlas(gl, createHaloPrograms(gl)!, source, {
        plan, capacity: 64, vertexBuffer: {} as WebGLBuffer, ...options,
    });
    return { atlas, calls, count, pieceGroup };
}

const drawnSlots = (atlas: HaloAtlas, groupId: number): number[] =>
    atlas.slots.slotsOf(groupId).filter((index) => atlas.slots.quad(index) !== null);

const finish = (atlas: HaloAtlas): void => {
    for (let i = 0; i < 100 && atlas.pending; i++) atlas.buildPending(1000);
};

const drawsWith = (calls: { name: string; args: unknown[] }[], program: WebGLProgram): number => {
    let bound: unknown;
    let draws = 0;
    for (const { name, args } of calls) {
        if (name === 'useProgram') bound = args[0];
        if ((name === 'drawArrays' || name === 'drawElements') && bound === program) draws++;
    }
    return draws;
};

const contentKey = (atlas: HaloAtlas, groupId: number): string | undefined =>
    atlas.slots['slots'].get(drawnSlots(atlas, groupId)[0])?.content?.key;

function withScratch(groups: Map<number, FakeGroup>, scratch: { w: number; h: number }, outline: RendererAppearance['outline'] = 'outline') {
    const { gl, calls } = fakeGl();
    const source: HaloSource = {
        layout: (id) => groups.get(id) ?? null,
        silhouette: (id) => ({ refSlot: id, bounds: groups.get(id)!.fills, indices: new Uint32Array(3) }),
        steps: (state) => haloSteps(state, outline, [1, 0, 0, 1]),
        groupOfPiece: () => undefined,
    };
    const plan = planAtlas([...groups].map(([id, g]) => ({ id, ...slotSize(g.fills) })), scratch);
    const atlas = new HaloAtlas(gl, createHaloPrograms(gl)!, source, {
        plan, capacity: 32, vertexBuffer: {} as WebGLBuffer, now: () => 0,
    });
    return { atlas, calls };
}

const commitsPerCall = (atlas: HaloAtlas): number[] => {
    let committed = 0;
    const commit = atlas.slots.commit.bind(atlas.slots);
    atlas.slots.commit = (build) => {
        committed++;
        commit(build);
    };
    const perCall: number[] = [];
    for (let i = 0; i < 20 && atlas.pending; i++) {
        atlas.buildPending(1000);
        perCall.push(committed);
        committed = 0;
    }
    return perCall;
};

describe('HaloAtlas', () => {
    test('a requested halo is drawn only once its build is copied into the atlas', () => {
        const { atlas, count, calls } = setup(new Map([[1, { refPiece: 10, fills: square(100) }]]));
        atlas.slots.request(1, 'selected', 'k');
        expect(drawnSlots(atlas, 1)).toEqual([]);

        finish(atlas);
        atlas.slots.request(1, 'selected', 'k');
        expect(drawnSlots(atlas, 1)).toHaveLength(1);
        expect(count('copyTexSubImage3D')).toBe(1);
        expect(count('generateMipmap')).toBe(0);
        const levels = calls.filter((c) => c.name === 'framebufferTextureLayer').map((c) => c.args[3]);
        expect(levels).toEqual([1, 2, 3]);
        expect(atlas.pending).toBe(false);
    });

    test('a build covers its own halo region, not the slot it may share with larger states', () => {
        const { atlas, calls } = setup(new Map([[1, { refPiece: 10, fills: square(100) }]]));
        const [slot] = atlas.slots.slotsOf(1);
        expect(slotSize(square(100))).toEqual({ w: 96, h: 96 });
        for (const [state, side] of [['selected', 88], ['dragging', 40]] as const) {
            const start = calls.length;
            atlas.slots.request(1, state, 'k');
            finish(atlas);
            const build = calls.slice(start);
            const rect = atlas.slots['slots'].get(slot)!.rect;
            const copy = build.filter((c) => c.name === 'copyTexSubImage3D');
            expect(copy.map((c) => c.args)).toEqual([['TEXTURE_2D_ARRAY', 0, rect.x, rect.y, rect.layer, 0, 0, side, side]]);
            const viewports = build.filter((c) => c.name === 'viewport').map((c) => c.args);
            expect(new Set(viewports.slice(0, -3).map(String))).toEqual(new Set([String([0, 0, side, side])]));
            expect(viewports.slice(-3).map((v) => v.slice(2))).toEqual([[side / 2, side / 2], [side / 4, side / 4], [side / 8, side / 8]]);
            const scissors = build.filter((c) => c.name === 'scissor').map((c) => c.args as number[]);
            for (const [x, y, w, h] of scissors) {
                expect([x, w]).toEqual([0, side]);
                expect(y + h).toBeLessThanOrEqual(side);
            }
            const sizes = build.filter((c) => c.name === 'uniform2i' || c.name === 'uniform2f').map((c) => c.args.slice(1));
            expect(sizes).toContainEqual([side, side]);
            expect(sizes).not.toContainEqual([96, 96]);
        }
    });

    test('each call stops at its time budget and resumes on the next', () => {
        const groups = new Map(Array.from({ length: 6 }, (_, i) => [i, { refPiece: i, fills: square(100) }] as const));
        const { gl } = fakeGl();
        let clock = 0;
        const source: HaloSource = {
            layout: (id) => groups.get(id) ?? null,
            silhouette: (id) => ({ refSlot: id, bounds: groups.get(id)!.fills, indices: new Uint32Array(3) }),
            steps: (state) => haloSteps(state, 'outline', [1, 0, 0, 1]),
            groupOfPiece: () => undefined,
        };
        const plan = planAtlas([...groups].map(([id, g]) => ({ id, ...slotSize(g.fills) })), { w: 512, h: 512 });
        const atlas = new HaloAtlas(gl, createHaloPrograms(gl)!, source, {
            plan, capacity: 16, vertexBuffer: {} as WebGLBuffer, now: () => clock++,
        });
        for (const id of groups.keys()) atlas.slots.request(id, 'selected', 'k');
        atlas.buildPending(5);
        const built = [...groups.keys()].filter((id) => drawnSlots(atlas, id).length > 0).length;
        expect(built).toBeLessThan(groups.size);
        let calls = 1;
        while (atlas.pending && calls < 200) {
            atlas.buildPending(5);
            calls++;
        }
        expect(atlas.pending).toBe(false);
        expect(calls).toBeGreaterThanOrEqual(2);
        for (const id of groups.keys()) expect(drawnSlots(atlas, id)).toHaveLength(1);
    });

    test('halos of one state build in one set of passes', () => {
        const groups = new Map([1, 2, 3].map((id) => [id, { refPiece: id * 10, fills: square(100) }] as const));
        const { atlas, calls: all, count } = setup(groups);
        const start = all.length;
        for (const id of groups.keys()) atlas.slots.request(id, 'selected', 'k');
        finish(atlas);

        const calls = all.slice(start);
        const programs = atlas['programs'];
        expect(count('copyTexSubImage3D')).toBe(3);
        expect(drawsWith(calls, programs.silhouette)).toBe(3);
        expect(calls.filter((c) => c.name === 'bindFramebuffer' && c.args[1] === atlas['fbo'].silhouette)).toHaveLength(1);
        expect(drawsWith(calls, programs.mip)).toBe(9);
        expect(calls.filter((c) => c.name === 'framebufferTextureLayer' && c.args[0] === 'FRAMEBUFFER').map((c) => c.args[3])).toEqual([1, 2, 3]);
        const sources = calls.filter((c) => c.name === 'copyTexSubImage3D').map((c) => String(c.args.slice(5, 7)));
        expect(new Set(sources).size).toBe(3);
        for (const id of groups.keys()) expect(drawnSlots(atlas, id)).toHaveLength(1);

        let program: unknown;
        let viewport: unknown[] = [];
        let regionOrigin: unknown[] = [];
        let sourceOrigin: unknown[] = [];
        const at: Record<'silhouette' | 'blur' | 'mip', string[]> = { silhouette: [], blur: [], mip: [] };
        for (const { name, args } of calls) {
            if (name === 'useProgram') program = args[0];
            if (name === 'viewport') viewport = args;
            if (name === 'uniform2i' && args[0] === 'u_regionOrigin') regionOrigin = args.slice(1);
            if (name === 'uniform2i' && args[0] === 'u_sourceOrigin') sourceOrigin = args.slice(1);
            if (name === 'drawElements' && program === programs.silhouette) at.silhouette.push(String(viewport.slice(0, 2)));
            if (name === 'drawArrays' && (program === programs.blurX || program === programs.blurY)) at.blur.push(String(regionOrigin));
            if (name === 'drawArrays' && program === programs.mip) at.mip.push(String(sourceOrigin));
        }
        expect(at.silhouette).toEqual(sources);
        expect(at.blur.length).toBeGreaterThan(0);
        expect(at.blur).toEqual(Array.from({ length: at.blur.length }, (_, i) => sources[i % 3]));
        expect(at.mip).toEqual([...sources, ...sources, ...sources]);
    });

    test('each vertical blur pass uploads its step color premultiplied by the step alpha', () => {
        const { atlas, calls } = setup(new Map([[1, { refPiece: 10, fills: square(100) }]]));
        atlas.slots.request(1, 'selected', 'k');
        finish(atlas);
        const tints = calls.filter((c) => c.name === 'uniform4f' && c.args[0] === 'u_color').map((c) => String(c.args.slice(1)));
        const steps = haloSteps('selected', 'outline', [1, 0, 0, 1]);
        expect(steps.some(({ alpha }) => alpha < 1)).toBe(true);
        const premultiplied = steps.map(({ color: [r, g, b], alpha }) => String([r * alpha, g * alpha, b * alpha, alpha]));
        expect(new Set(tints)).toEqual(new Set(premultiplied));
    });

    test('a build is committed only after its pixels and mips are written into the atlas', () => {
        const groups = new Map([1, 2, 3].map((id) => [id, { refPiece: id * 10, fills: square(100) }] as const));
        const { atlas, calls } = setup(groups);
        const commit = atlas.slots.commit.bind(atlas.slots);
        atlas.slots.commit = (build) => {
            calls.push({ name: 'commit', args: [] });
            commit(build);
        };
        for (const id of groups.keys()) atlas.slots.request(id, 'selected', 'k');
        finish(atlas);

        const names = calls.map((c) => c.name);
        const firstCommit = names.indexOf('commit');
        expect(names.filter((n) => n === 'commit')).toHaveLength(3);
        expect(names.slice(firstCommit).filter((n) => n === 'copyTexSubImage3D' || n === 'framebufferTextureLayer' || n === 'drawArrays')).toEqual([]);
        expect(names.slice(0, firstCommit).filter((n) => n === 'copyTexSubImage3D')).toHaveLength(3);
        expect(names.slice(0, firstCommit)).toContain('framebufferTextureLayer');
    });

    test('a batch takes every queued build of its state and leaves the others queued', () => {
        const groups = new Map([1, 2, 3].map((id) => [id, { refPiece: id * 10, fills: square(100) }] as const));
        const { atlas } = setup(groups, 1, { now: () => 0 });
        atlas.slots.request(1, 'selected', 'k');
        atlas.slots.request(3, 'dragging', 'k');
        atlas.slots.request(2, 'selected', 'k');
        let committed: number[] = [];
        const commit = atlas.slots.commit.bind(atlas.slots);
        atlas.slots.commit = (build) => {
            committed.push(build.groupId);
            commit(build);
        };
        const perCall: number[][] = [];
        for (let i = 0; i < 10 && atlas.pending; i++) {
            atlas.buildPending(1000);
            perCall.push(committed);
            committed = [];
        }
        expect(perCall).toEqual([[1, 2], [3]]);
    });

    test('a batch stops at its fetch budget even when the scratch targets hold more', () => {
        const groups = new Map(Array.from({ length: 24 }, (_, i) => [i, { refPiece: i, fills: square(200) }] as const));
        const { atlas } = withScratch(groups, { w: ATLAS_LAYER_SIZE, h: ATLAS_LAYER_SIZE });
        for (const id of groups.keys()) atlas.slots.request(id, 'selected', 'k');
        const perCall = commitsPerCall(atlas);
        expect(perCall.reduce((sum, n) => sum + n, 0)).toBe(groups.size);
        expect(perCall.filter((n) => n > 0).length).toBeGreaterThan(1);
    });

    test('a batch filled to its fetch budget still commits within the single call that starts it', () => {
        const groups = new Map(Array.from({ length: 24 }, (_, i) => [i, { refPiece: i, fills: square(200) }] as const));
        const { atlas } = withScratch(groups, { w: ATLAS_LAYER_SIZE, h: ATLAS_LAYER_SIZE });
        for (const id of groups.keys()) atlas.slots.request(id, 'selected-dragging', 'k');
        const perCall = commitsPerCall(atlas);
        expect(perCall.length).toBeGreaterThan(1);
        expect(perCall[0]).toBeGreaterThan(0);
    });

    test('a batch wraps to a new shelf without overlap, and one that would overflow waits', () => {
        const groups = new Map(Array.from({ length: 5 }, (_, i) => [i, { refPiece: i, fills: square(100) }] as const));
        const { atlas, calls } = withScratch(groups, { w: 256, h: 256 });
        for (const id of groups.keys()) atlas.slots.request(id, 'selected', 'k');
        expect(commitsPerCall(atlas)).toEqual([4, 1]);

        const programs = atlas['programs'];
        let program: unknown;
        let viewport: number[] = [];
        let regionOrigin = '';
        const silhouettes: number[][] = [];
        const blurred = new Set<string>();
        for (const { name, args } of calls) {
            if (name === 'useProgram') program = args[0];
            if (name === 'viewport') viewport = args as number[];
            if (name === 'uniform2i' && args[0] === 'u_regionOrigin') regionOrigin = String(args.slice(1));
            if (name === 'drawElements' && program === programs.silhouette) silhouettes.push(viewport);
            if (name === 'drawArrays' && (program === programs.blurX || program === programs.blurY)) blurred.add(regionOrigin);
        }
        const batch = silhouettes.slice(0, 4);
        const overlap = (a: number[], b: number[]) => a[0] < b[0] + b[2] && b[0] < a[0] + a[2] && a[1] < b[1] + b[3] && b[1] < a[1] + a[3];
        batch.forEach((a, i) => batch.slice(i + 1).forEach((b) => expect(overlap(a, b), `${String(a)} / ${String(b)}`).toBe(false)));
        const firstShelf = Math.max(...batch.filter((v) => v[1] === 0).map((v) => v[3]));
        const lower = batch.filter((v) => v[1] > 0);
        expect(lower.length).toBeGreaterThan(0);
        for (const v of lower) expect(v[1]).toBeGreaterThanOrEqual(firstShelf);
        for (const v of batch) expect(blurred.has(String(v.slice(0, 2)))).toBe(true);
    });

    test('a batch spanning two atlas layers writes each member\'s mips on its own layer', () => {
        const groups = new Map(Array.from({ length: 17 }, (_, i) => [i, { refPiece: i, fills: square(1200) }] as const));
        const { atlas, calls } = withScratch(groups, { w: ATLAS_LAYER_SIZE, h: ATLAS_LAYER_SIZE / 2 }, 'shadow');
        const layerOf = (id: number) => atlas.slots['slots'].get(atlas.slots.slotsOf(id)[0])!.rect.layer;
        const pair = [[...groups.keys()].find((id) => layerOf(id) === 0)!, [...groups.keys()].find((id) => layerOf(id) === 1)!];
        expect(pair.every((id) => id !== undefined)).toBe(true);
        const start = calls.length;
        for (const id of pair) atlas.slots.request(id, 'idle', 'k');
        expect(commitsPerCall(atlas)).toEqual([2]);

        const build = calls.slice(start);
        const layerAt = new Map(build.filter((c) => c.name === 'copyTexSubImage3D').map((c) => [String(c.args.slice(5, 7)), c.args[4]]));
        expect(new Set(layerAt.values())).toEqual(new Set([0, 1]));
        const mip = atlas['programs'].mip;
        let program: unknown;
        let layer: unknown;
        let sourceOrigin = '';
        let draws = 0;
        for (const { name, args } of build) {
            if (name === 'useProgram') program = args[0];
            if (name === 'framebufferTextureLayer' && args[0] === 'FRAMEBUFFER') layer = args[4];
            if (name === 'uniform2i' && args[0] === 'u_sourceOrigin') sourceOrigin = String(args.slice(1));
            if (name === 'drawArrays' && program === mip) {
                expect(layer).toBe(layerAt.get(sourceOrigin));
                draws++;
            }
        }
        expect(draws).toBe(6);
    });

    test('render target switches per call do not grow with the number of members', () => {
        const switches = (members: number): number => {
            const groups = new Map(Array.from({ length: members }, (_, i) => [i, { refPiece: i, fills: square(1) }] as const));
            const { atlas, calls } = setup(groups, 1, { now: () => 0 }, 'shadow');
            for (const id of groups.keys()) atlas.slots.request(id, 'idle', 'k');
            const start = calls.length;
            atlas.buildPending(1000);
            expect(atlas.pending).toBe(false);
            return calls.slice(start).filter((c) => c.name === 'bindFramebuffer' || c.name === 'framebufferTextureLayer').length;
        };
        expect(switches(64)).toBe(switches(8));
    });

    test('a member hidden mid-batch is not committed while the others are', () => {
        let clock = 0;
        const groups = new Map([1, 2].map((id) => [id, { refPiece: id * 10, fills: square(100) }] as const));
        const { atlas } = setup(groups, 1, { now: () => (clock += 10) });
        for (const id of groups.keys()) atlas.slots.request(id, 'selected', 'k');
        atlas.buildPending(15);
        expect(atlas.pending).toBe(true);
        atlas.slots.hide(2);
        finish(atlas);
        expect(drawnSlots(atlas, 1)).toHaveLength(1);
        expect(drawnSlots(atlas, 2)).toEqual([]);
    });

    test('a group released mid-batch ends the batch cleanly and the others still commit', () => {
        let clock = 0;
        const groups = new Map([1, 2].map((id) => [id, { refPiece: id * 10, fills: square(100) }] as const));
        const { atlas, pieceGroup } = setup(groups, 1, { now: () => (clock += 10) });
        for (const id of groups.keys()) atlas.slots.request(id, 'selected', 'k');
        atlas.buildPending(15);
        expect(atlas.pending).toBe(true);
        groups.delete(2);
        pieceGroup.delete(20);
        atlas.slots.release(2);
        expect(() => finish(atlas)).not.toThrow();
        expect(drawnSlots(atlas, 1)).toHaveLength(1);
        expect(atlas.pending).toBe(false);
    });

    test('a member re-requested mid-batch is built for its new want', () => {
        let clock = 0;
        const groups = new Map([1, 2].map((id) => [id, { refPiece: id * 10, fills: square(100) }] as const));
        const { atlas } = setup(groups, 1, { now: () => (clock += 10) });
        for (const id of groups.keys()) atlas.slots.request(id, 'selected', 'k');
        atlas.buildPending(15);
        expect(atlas.pending).toBe(true);
        atlas.slots.request(2, 'selected', 'k2');
        finish(atlas);
        expect(contentKey(atlas, 1)).toBe('k');
        expect(contentKey(atlas, 2)).toBe('k2');
    });

    test('a halo too large for one call spreads over several calls', () => {
        const { atlas } = setup(new Map([[1, { refPiece: 10, fills: square(2000) }]]), 1, { now: () => 0 });
        atlas.slots.request(1, 'selected', 'k');
        atlas.buildPending(1000);
        expect(atlas.pending).toBe(true);
        expect(drawnSlots(atlas, 1)).toEqual([]);
        finish(atlas);
        expect(drawnSlots(atlas, 1)).toHaveLength(1);
    });

    test('a group hidden while its halo builds does not draw it', () => {
        let clock = 0;
        const { atlas } = setup(new Map([[1, { refPiece: 10, fills: square(100) }]]), 1, { now: () => (clock += 10) });
        atlas.slots.request(1, 'selected', 'k');
        atlas.buildPending(15);
        expect(atlas.pending).toBe(true);
        atlas.slots.hide(1);
        finish(atlas);
        expect(drawnSlots(atlas, 1)).toEqual([]);
    });

    test('a group released while its halo builds lets the build end cleanly', () => {
        let clock = 0;
        const groups = new Map([[1, { refPiece: 10, fills: square(100) }]]);
        const { atlas, pieceGroup } = setup(groups, 1, { now: () => (clock += 10) });
        atlas.slots.request(1, 'selected', 'k');
        atlas.buildPending(15);
        expect(atlas.pending).toBe(true);
        groups.delete(1);
        pieceGroup.delete(10);
        atlas.slots.release(1);
        expect(() => finish(atlas)).not.toThrow();
        expect(atlas.pending).toBe(false);
    });

    test('a slot that no longer fits anywhere is placed by a repack that keeps the other halos', () => {
        const groups = new Map(Array.from({ length: 17 }, (_, i) => [i, { refPiece: i, fills: square(1500) }] as const));
        const { atlas, calls, pieceGroup } = setup(groups, 2);
        for (const id of groups.keys()) atlas.slots.request(id, 'selected', 'k');
        finish(atlas);

        for (const id of [1, 3, 5]) {
            groups.delete(id);
            pieceGroup.delete(id);
            atlas.slots.release(id);
        }
        const stay = [...groups.keys()].filter((id) => id !== 0);
        const rectOf = (id: number): AtlasRect => ({ ...atlas.slots['slots'].get(drawnSlots(atlas, id)[0])!.rect });
        const quads = new Map(stay.map((id) => [id, atlas.slots.quad(drawnSlots(atlas, id)[0])!]));
        const where = new Map(stay.map((id) => [id, rectOf(id)]));
        groups.set(0, { refPiece: 0, fills: { minX: 0, minY: 0, maxX: 3000, maxY: 1500 } });
        atlas.slots.request(0, 'selected', 'big');
        expect(atlas.pending).toBe(true);
        const start = calls.length;
        finish(atlas);

        const repack = calls.slice(start);
        let readLayer: unknown;
        const layerMoves = new Set<string>();
        repack.forEach((call, i) => {
            if (call.name === 'framebufferTextureLayer' && call.args[0] === 'READ_FRAMEBUFFER') readLayer = call.args[4];
            if (call.name !== 'copyTexSubImage2D') return;
            const [x, y, w, h] = call.args.slice(4);
            const from = { layer: readLayer, x, y, w, h };
            const id = stay.find((g) => JSON.stringify(where.get(g)) === JSON.stringify(from));
            expect(id, JSON.stringify(from)).toBeDefined();
            const store = repack.slice(i).find((c) => c.name === 'copyTexSubImage3D')!;
            const [toX, toY, layer] = store.args.slice(2, 5) as number[];
            expect(store.args.slice(7)).toEqual([w, h]);
            where.set(id!, { layer, x: toX, y: toY, w: w as number, h: h as number });
            layerMoves.add(`${String(from.layer)}→${layer}`);
        });
        expect(layerMoves).toContain('1→0');
        expect(layerMoves).toContain('1→1');
        const mip = atlas['programs'].mip;
        let program: unknown;
        let sourceOrigin: unknown;
        let inMove = false;
        for (const { name, args } of repack) {
            if (name === 'useProgram') program = args[0];
            if (name === 'uniform2i' && args[0] === 'u_sourceOrigin') sourceOrigin = args.slice(1);
            if (name === 'copyTexSubImage2D') inMove = true;
            if (name === 'drawElements') inMove = false;
            if (name === 'drawArrays' && program === mip && inMove) expect(sourceOrigin).toEqual([0, 0]);
        }
        expect(atlas.slots.quad(drawnSlots(atlas, 0)[0])!.x1).toBe(3000 + 88);
        for (const id of stay) {
            expect(where.get(id)).toEqual(rectOf(id));
            const quad = atlas.slots.quad(drawnSlots(atlas, id)[0])!;
            expect({ x0: quad.x0, x1: quad.x1 }).toEqual({ x0: quads.get(id)!.x0, x1: quads.get(id)!.x1 });
        }
    });

    test('a build under way when a repack is needed lands where its slot is when it commits', () => {
        const groups = new Map(Array.from({ length: 8 }, (_, i) => [i, { refPiece: i, fills: square(1500) }] as const));
        let clock = 0;
        const { atlas, calls, pieceGroup } = setup(groups, 1, { now: () => (clock += 10) });
        for (const id of groups.keys()) atlas.slots.request(id, 'selected', 'k');
        finish(atlas);
        for (const id of [1, 3, 5]) {
            groups.delete(id);
            pieceGroup.delete(id);
            atlas.slots.release(id);
        }
        const rectOf = (id: number) => ({ ...atlas.slots['slots'].get(atlas.slots.slotsOf(id).at(-1)!)!.rect });
        const start = rectOf(2);
        const stores: { groupId: number; at: unknown[]; rect: AtlasRect }[] = [];
        const commit = atlas.slots.commit.bind(atlas.slots);
        atlas.slots.commit = (build) => {
            const store = calls.findLast((c) => c.name === 'copyTexSubImage3D')!;
            stores.push({ groupId: build.groupId, at: store.args.slice(2, 5), rect: { ...build.slot.rect } });
            commit(build);
        };

        atlas.slots.request(2, 'selected-dragging', 'k');
        atlas.buildPending(15);
        expect(stores).toEqual([]);
        groups.set(0, { refPiece: 0, fills: { minX: 0, minY: 0, maxX: 3000, maxY: 1500 } });
        atlas.slots.request(0, 'selected', 'big');
        for (let i = 0; i < 1000 && atlas.pending; i++) atlas.buildPending(15);

        expect(atlas.pending).toBe(false);
        expect(rectOf(2)).not.toEqual(start);
        expect(stores.map((s) => s.groupId)).toEqual([2, 0]);
        for (const { at, rect } of stores) expect(at).toEqual([rect.x, rect.y, rect.layer]);
    });

    test('a repack plan runs over several budgeted calls while every halo keeps drawing', () => {
        const groups = new Map(Array.from({ length: 8 }, (_, i) => [i, { refPiece: i, fills: square(1500) }] as const));
        let clock = 0;
        const { atlas, count, pieceGroup } = setup(groups, 1, { now: () => clock++, planWork: 200 });
        for (const id of groups.keys()) atlas.slots.request(id, 'selected', 'k');
        finish(atlas);
        for (const id of [1, 3, 5]) {
            groups.delete(id);
            pieceGroup.delete(id);
            atlas.slots.release(id);
        }
        const drawn = new Map([0, 2, 4, 6, 7].map((id) => [id, drawnSlots(atlas, id)]));
        const quads = new Map([...drawn].map(([id, slots]) => [id, atlas.slots.quad(slots[0])]));
        groups.set(0, { refPiece: 0, fills: { minX: 0, minY: 0, maxX: 3000, maxY: 1500 } });
        atlas.slots.request(0, 'selected', 'big');

        let calls = 0;
        while (count('copyTexSubImage2D') === 0 && calls < 1000) {
            atlas.buildPending(3);
            calls++;
            if (count('copyTexSubImage2D') > 0) break;
            for (const [id, slots] of drawn) {
                expect(drawnSlots(atlas, id)).toEqual(slots);
                expect(atlas.slots.quad(slots[0])).toEqual(quads.get(id));
            }
        }
        expect(calls).toBeGreaterThan(2);
        finish(atlas);
        expect(atlas.slots.quad(drawnSlots(atlas, 0)[0])!.x1).toBe(3000 + 88);
    });

    test('the silhouette pass draws inside the slot\'s gutter', () => {
        const { calls } = setup(new Map([[1, { refPiece: 10, fills: square(100) }]]));
        expect(calls.filter((c) => c.name === 'uniform1f' && c.args[0] === 'u_gutter').map((c) => c.args[1])).toEqual([ATLAS_GUTTER]);
    });

    test('each build pass draws on its own target under its own blend and scissor state', () => {
        const groups = new Map([[1, { refPiece: 10, fills: square(100) }], [2, { refPiece: 20, fills: square(300) }]]);
        const { atlas, calls } = setup(groups);
        for (const id of groups.keys()) atlas.slots.request(id, 'selected-dragging', 'k');
        finish(atlas);

        const targetName = (target: unknown) => Object.entries(atlas['fbo']).find(([, fbo]) => fbo === target)?.[0] ?? null;
        const enabled = new Set<unknown>();
        let program: unknown;
        let target: string | null = null;
        let equation: unknown;
        let func: unknown[] = [];
        let cleared: (string | null)[] = [];
        const draws: { program: unknown; target: string | null; blend: boolean; scissor: boolean; equation: unknown; func: unknown[]; cleared: (string | null)[] }[] = [];
        for (const { name, args } of calls) {
            if (name === 'enable') enabled.add(args[0]);
            if (name === 'disable') enabled.delete(args[0]);
            if (name === 'blendEquation') equation = args[0];
            if (name === 'blendFunc') func = args;
            if (name === 'useProgram') program = args[0];
            if (name === 'bindFramebuffer' && args[0] === 'FRAMEBUFFER') target = targetName(args[1]);
            if (name === 'clear') cleared.push(target);
            if (name === 'drawElements' || name === 'drawArrays') {
                draws.push({ program, target, blend: enabled.has('BLEND'), scissor: enabled.has('SCISSOR_TEST'), equation, func, cleared });
                cleared = [];
            }
        }
        const programs = atlas['programs'];
        const passes = (pass: WebGLProgram) => draws.filter((draw) => draw.program === pass);

        expect(passes(programs.silhouette)).toHaveLength(2);
        for (const draw of passes(programs.silhouette)) {
            expect([draw.target, draw.blend, draw.equation]).toEqual(['silhouette', true, 'MAX']);
        }
        const [first, second] = passes(programs.silhouette);
        expect(first.cleared).toHaveLength(2);
        expect(first.cleared).toEqual(expect.arrayContaining(['halo', 'silhouette']));
        expect(second.cleared).toEqual([]);
        expect(passes(programs.blurX).length).toBeGreaterThan(2);
        for (const draw of passes(programs.blurX)) expect([draw.target, draw.blend]).toEqual(['blur', false]);
        expect(passes(programs.blurY).length).toBeGreaterThan(2);
        for (const draw of passes(programs.blurY)) {
            expect([draw.target, draw.blend, draw.equation, draw.func]).toEqual(['halo', true, 'FUNC_ADD', ['ONE_MINUS_DST_ALPHA', 'ONE']]);
        }
        expect(passes(programs.mip)).toHaveLength(6);
        for (const draw of passes(programs.mip)) expect([draw.target, draw.blend, draw.scissor]).toEqual(['atlas', false, false]);
    });

    test('the silhouette pass reads piece vertices from the vertex buffer the atlas is given', () => {
        const vertexBuffer = {} as WebGLBuffer;
        const { calls } = setup(new Map([[1, { refPiece: 10, fills: square(100) }]]), 1, { vertexBuffer });
        let bound: unknown;
        const sources = new Set<unknown>();
        for (const { name, args } of calls) {
            if (name === 'bindBuffer' && args[0] === 'ARRAY_BUFFER') bound = args[1];
            if (name === 'vertexAttribPointer') sources.add(bound);
        }
        expect([...sources]).toEqual([vertexBuffer]);
    });

    test('halo builds and repack moves never bind a texture on the transform unit the caller leaves active and holding the transform texture', () => {
        const groups = new Map(Array.from({ length: 17 }, (_, i) => [i, { refPiece: i, fills: square(1500) }] as const));
        const { atlas, calls, pieceGroup } = setup(groups, 2);
        const build = atlas.buildPending.bind(atlas);
        atlas.buildPending = (budgetMs) => {
            calls.push({ name: 'callerActivatesTransformUnit', args: [] });
            build(budgetMs);
        };
        for (const id of groups.keys()) atlas.slots.request(id, 'selected', 'k');
        finish(atlas);
        for (const id of [1, 3, 5]) {
            groups.delete(id);
            pieceGroup.delete(id);
            atlas.slots.release(id);
        }
        groups.set(0, { refPiece: 0, fills: { minX: 0, minY: 0, maxX: 3000, maxY: 1500 } });
        atlas.slots.request(0, 'selected', 'big');
        finish(atlas);

        const unitOf = (texture: unknown) => Number(String(texture).slice('TEXTURE'.length));
        let activeUnit: number | undefined;
        const bindings: unknown[] = [];
        for (const { name, args } of calls) {
            if (name === 'callerActivatesTransformUnit') activeUnit = TRANSFORM_TEXTURE_UNIT;
            if (name === 'activeTexture') activeUnit = unitOf(args[0]);
            if (name === 'bindTexture' && activeUnit === TRANSFORM_TEXTURE_UNIT) bindings.push(args);
        }
        expect(calls.some((c) => c.name === 'copyTexSubImage2D')).toBe(true);
        expect(bindings).toEqual([]);
    });

    test('scratchBytes counts the R8 silhouette, RGBA8 halo and R8 blur targets the atlas allocates', () => {
        const { calls } = setup(new Map([[1, { refPiece: 10, fills: square(100) }]]));
        const targets = calls.filter((c) => c.name === 'texStorage2D').map((c) => c.args as [string, number, string, number, number]);
        expect(targets.map(([, , format]) => format)).toEqual(['R8', 'RGBA8', 'R8']);
        const [, , , w, h] = targets[0];
        for (const [, , , tw, th] of targets) expect([tw, th]).toEqual([w, h]);
        const bytesPerTexel: Record<string, number> = { R8: 1, RGBA8: 4 };
        const perTexel = targets.reduce((sum, [, , format]) => sum + bytesPerTexel[format], 0);
        expect(scratchBytes({ w, h })).toBe(w * h * perTexel);
    });

    test('a context lost while building halo programs yields null, and every program created before it is deleted', () => {
        const { gl, calls } = fakeGl();
        let shaders = 0;
        const lossy = new Proxy(gl, {
            get(target, name) {
                if (name === 'createShader') return () => (++shaders > 4 ? null : (Reflect.get(target, name) as () => unknown)());
                if (name === 'isContextLost') return () => shaders > 4;
                return Reflect.get(target, name);
            },
        });
        expect(createHaloPrograms(lossy)).toBeNull();
        const created = calls.filter((c) => c.name === 'createProgram').length;
        expect(created).toBe(3);
        expect(calls.filter((c) => c.name === 'deleteProgram')).toHaveLength(created);
    });

    test('a halo program that fails to build throws, and the programs built before it are deleted', () => {
        const { gl, calls } = fakeGl((source) => source === BLUR_Y_FS);
        let error: unknown;
        try {
            createHaloPrograms(gl);
        } catch (caught) {
            error = caught;
        }
        expect(error).toBeInstanceOf(ShaderBuildError);
        expect((error as ShaderBuildError).message).toBe('Halo blurY program: Fragment shader failed to compile');
        expect((error as ShaderBuildError).log).toBe('log');
        const created = calls.filter((c) => c.name === 'createProgram').length;
        expect(created).toBe(3);
        expect(calls.filter((c) => c.name === 'deleteProgram')).toHaveLength(3);
    });
});
