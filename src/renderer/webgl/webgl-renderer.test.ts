/**
 * @vitest-environment jsdom
 */

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import earcut from 'earcut';
import type { GameState, PieceGroup } from '../../model/types.js';
import type { RendererAppearance } from '../appearance.js';
import { FakeFrameHost } from '../../test-helpers/fake-frame-host.js';
import { combOutline, makeGameState, makeOutlinePiece, makeRectPiece } from '../../test-helpers/fixtures.js';
import { CONTEXT_RESTORE_TIMEOUT_MS } from './context-loss.js';
import { MAX_DRAW_RUNS } from './draw-list.js';
import { ShaderBuildError } from './gl-context.js';
import { ATLAS_LAYER_SIZE, ATLAS_LEVELS, AtlasTooLargeError, ShelfPacker } from './halo-atlas-plan.js';
import { CLIP_TEXTURE_UNIT, HALO_TEXTURE_UNIT, HELD_FS, HELD_VS, KIND_DEBUG_STROKE, KIND_FILL, KIND_HALO, KIND_MATELESS, MAIN_ATTRIBUTES, MAIN_FS, MAIN_UNIFORMS, MAIN_VERTEX_FLOATS, MAIN_VS, PHOTO_TEXTURE_UNIT, SILHOUETTE_FS, TRANSFORM_TEXTURE_UNIT } from './shaders.js';
import { TRANSFORM_HELD_COLOR, TRANSFORM_STRIDE } from './scene.js';
import { SETTLE_GRACE_MS, VIEWPORT_TRANSITION_MS } from '../types.js';
import { WebGlRenderer, type WebGlRendererOptions } from './webgl-renderer.js';
import { insideEvenOdd, outlineGroups, type PieceMesh } from './piece-mesh.js';
import { runGeneration } from '../../game/generation-core.js';
import { isOnPuzzleTable } from '../puzzle-table.js';

vi.mock('earcut', async (importOriginal) => {
    const actual = await importOriginal<typeof import('earcut')>();
    return { default: vi.fn(actual.default) };
});

const FRAMEBUFFER = 0x8d40;
const SCISSOR_TEST = 0x0c11;

function fakeGl(host: FakeFrameHost) {
    const state = { compiles: true, lost: false, fails: (_source: string) => false };
    const sources = new Map<unknown, string>();
    const calls: { name: string; frame: number; args: unknown[]; result?: unknown }[] = [];
    const answers: Record<string, (...args: unknown[]) => unknown> = {
        getShaderParameter: (shader) => state.compiles && !state.fails(sources.get(shader) ?? ''),
        getProgramParameter: () => true,
        getShaderInfoLog: () => 'compile log',
        getProgramInfoLog: () => 'link log',
        isContextLost: () => state.lost,
        getParameter: () => 4096,
        getExtension: () => ({ loseContext() {} }),
    };
    const gl = new Proxy({
        drawingBufferWidth: 100,
        drawingBufferHeight: 100,
        FRAMEBUFFER,
        SCISSOR_TEST,
        TEXTURE_MAG_FILTER: 0x2800,
        TEXTURE_MIN_FILTER: 0x2801,
        NEAREST: 0x2600,
        LINEAR: 0x2601,
        LINEAR_MIPMAP_LINEAR: 0x2703,
        RGBA32F: 0x8814,
    } as Record<string | symbol, unknown>, {
        get(target, name) {
            if (name in target) return target[name];
            if (typeof name !== 'string' || /^[A-Z0-9_]+$/.test(name)) return 0;
            return (...args: unknown[]) => {
                if (name === 'shaderSource') sources.set(args[0], args[1] as string);
                const result = answers[name]?.(...args) ?? {};
                const recorded = args.map((arg) => (ArrayBuffer.isView(arg) && 'slice' in arg ? (arg as Float32Array).slice() : arg));
                calls.push({ name, frame: host.frame, args: recorded, result });
                return result;
            };
        },
    });
    return { gl, state, calls };
}

function group(id: number, x: number): PieceGroup {
    return { id, pieces: new Map([[id, { x: 0, y: 0 }]]), position: { x, y: 0 }, rotation: 0 };
}

function twoPieceGame(): GameState {
    return rowGame(2);
}

function rowGame(count: number): GameState {
    const pieces = Array.from({ length: count }, (_, id) => makeRectPiece({ id, col: id }));
    return makeGameState({ pieces, groups: pieces.map(({ id }) => group(id, id * 200)), imageUrl: null });
}

function setup(options: Partial<WebGlRendererOptions> = {}, fails?: (source: string) => boolean) {
    const host = new FakeFrameHost();
    const fake = fakeGl(host);
    if (fails) fake.state.fails = fails;
    vi.stubGlobal('WebGL2RenderingContext', {});
    vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
    vi.stubGlobal('matchMedia', () => ({ addEventListener() {}, removeEventListener() {} }));
    vi.stubGlobal('requestAnimationFrame', (callback: (now: number) => void) => host.requestAnimationFrame(callback));
    vi.stubGlobal('cancelAnimationFrame', (handle: number) => host.cancelAnimationFrame(handle));
    vi.stubGlobal('queueMicrotask', (callback: () => void) => host.queueMicrotask(callback));
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(fake.gl as unknown as WebGL2RenderingContext);

    const renderer = new WebGlRenderer({
        runInIdle: (items, work) => {
            items.forEach(work);
            return () => {};
        },
        onRestoreFailed: vi.fn(),
        onContextEvent: vi.fn(),
        onHalosUnavailable: vi.fn(),
        onFillsOmitted: vi.fn(),
        ...options,
    });
    const container = document.createElement('div');
    document.body.appendChild(container);
    renderer.init(container);
    const canvas = container.querySelector('canvas')!;
    const drawFrames = () => fake.calls.filter((call) => call.name === 'drawElements').map((call) => call.frame);
    return { host, fake, renderer, canvas, drawFrames };
}

describe('WebGlRenderer', () => {
    beforeEach(() => {
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    });

    afterEach(() => {
        vi.useRealTimers();
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
        document.body.replaceChildren();
    });

    test('init appends the puzzle table element that input and context-menu handling key on', () => {
        const { canvas } = setup();
        expect(isOnPuzzleTable(canvas.parentElement)).toBe(true);
    });

    test('a state rendered inside a frame is drawn in that frame', () => {
        const { host, renderer, drawFrames } = setup();
        const game = twoPieceGame();
        renderer.renderState(game);
        host.runFrame();
        expect(drawFrames()).toEqual([1]);

        host.requestAnimationFrame(() => {
            renderer.renderState({ ...game, groups: [group(0, 50), group(1, 200)] });
        });
        host.runFrame();

        expect(drawFrames()).toEqual([1, 2]);
        expect(host.pendingFrames()).toBe(0);
    });

    test('setGroupOrder restacks what groupOrder reports, and an order read earlier stays as it was', () => {
        const { renderer } = setup();
        renderer.renderState(twoPieceGame());
        const before = renderer.groupOrder();

        renderer.setGroupOrder([1, 0]);

        expect(renderer.groupOrder()).toEqual([1, 0]);
        expect(before).toEqual([0, 1]);
    });

    test('setViewportTransform during transitionViewport cancels the tween, because a running tween would override a pinch or wheel until it ended', async () => {
        const { host, renderer } = setup();
        renderer.renderState(twoPieceGame());
        host.runFrame();
        renderer.setViewportTransform(1, 0, 0);

        const zoom = renderer.transitionViewport(2, 100, 0);
        renderer.setViewportTransform(1, 0, 0);
        await vi.advanceTimersByTimeAsync(VIEWPORT_TRANSITION_MS + SETTLE_GRACE_MS);
        await zoom;

        expect(renderer.pieceIdAtPoint({ x: 50, y: 50 })).toBe(0);
    });

    test('a draw uploads the viewport scale and screen-pixel offset as set, because the vertex shader computes world * scale + offset as hit-testing does', () => {
        const { host, fake, renderer } = setup();
        renderer.renderState(twoPieceGame());
        host.runFrame();
        renderer.setViewportTransform(2, 30, 40);
        host.runFrame();

        const lastUpload = (method: string, uniform: string) => {
            const locations = new Set(fake.calls.filter((c) => c.name === 'getUniformLocation' && c.args[1] === uniform).map((c) => c.result));
            return fake.calls.findLast((c) => c.name === method && locations.has(c.args[0]))?.args.slice(1);
        };
        expect(lastUpload('uniform1f', 'u_scale')).toEqual([2]);
        expect(lastUpload('uniform2f', 'u_offset')).toEqual([30, 40]);
    });

    test('a frame draws nothing when an after-task draw already drew the change, because both paths fire for one change', () => {
        const { host, renderer, drawFrames } = setup();
        const game = twoPieceGame();
        renderer.renderState(game);
        host.runFrame();
        const before = drawFrames().length;

        host.runTask(() => {
            renderer.setViewportTransform(1, 5, 5);
            renderer.renderState({ ...game, groups: [group(0, 50), group(1, 200)] });
        });
        expect(drawFrames().length).toBe(before + 1);
        host.runFrame();

        expect(drawFrames().length).toBe(before + 1);
    });

    test('an after-task draw draws nothing when a frame already drew the change, because both paths fire for one change', () => {
        const { host, renderer, drawFrames } = setup();
        const game = twoPieceGame();
        renderer.renderState(game);
        host.runFrame();
        const before = drawFrames().length;

        host.runTask(() => {
            renderer.setViewportTransform(1, 5, 5);
            renderer.renderState({ ...game, groups: [group(0, 50), group(1, 200)] });
            host.runFrame();
        });

        expect(drawFrames().length).toBe(before + 1);
    });

    test('viewport changes from several input tasks draw once on the next frame, because input-driven changes wait for the frame instead of drawing after each task', () => {
        const { host, renderer, drawFrames } = setup();
        renderer.renderState(twoPieceGame());
        host.runFrame();
        const before = drawFrames().length;

        host.runTask(() => renderer.setViewportTransform(1, 5, 5));
        host.runTask(() => renderer.setViewportTransform(1, 10, 10));
        host.runTask(() => renderer.setViewportTransform(1, 15, 15));
        expect(drawFrames().length).toBe(before);
        host.runFrame();

        expect(drawFrames().length).toBe(before + 1);
    });

    test('a resize that changes the canvas backing size draws before returning, because resizing clears the canvas and waiting for a frame would present a blank one', () => {
        const { host, fake, renderer, canvas } = setup();
        renderer.renderState(twoPieceGame());
        host.runFrame();
        const draws = () => fake.calls.filter((call) => call.name === 'drawElements').length;
        const before = draws();
        vi.stubGlobal('devicePixelRatio', 2);

        renderer['resize']();

        expect(canvas.width).toBe(2);
        expect(draws()).toBeGreaterThan(before);
        expect(host.pendingFrames()).toBe(0);
    });

    test('init registers no webglcontextcreationerror listener on any target, because its status message carries GPU vendor and driver ids the app does not collect without consent', () => {
        const added: string[] = [];
        const original = EventTarget.prototype.addEventListener;
        vi.spyOn(EventTarget.prototype, 'addEventListener').mockImplementation(function (this: EventTarget, type, ...rest) {
            added.push(type);
            return original.call(this, type, ...rest);
        });

        setup();

        expect(added).toContain('webglcontextlost');
        expect(added).not.toContain('webglcontextcreationerror');
    });

    test('renderState requests the photo once per game, because a second load would detach the listeners of the settle callers already await', () => {
        const created: HTMLImageElement[] = [];
        const RealImage = Image;
        vi.stubGlobal('Image', class extends RealImage {
            constructor() {
                super();
                created.push(this);
            }
        });
        const { host, renderer } = setup();
        const game = { ...twoPieceGame(), imageUrl: 'https://example.test/a.jpg' };

        renderer.renderState(game);
        renderer.renderState({ ...game, groups: [group(0, 50), group(1, 200)] });
        host.runFrame();
        expect(created).toHaveLength(1);

        renderer.renderState({ ...twoPieceGame(), imageUrl: 'https://example.test/b.jpg' });
        host.runFrame();

        expect(created).toHaveLength(2);
    });

    test('every RGBA32F texture is single-level with NEAREST filters and never mipmapped, since RGBA32F is not filterable', () => {
        const { host, fake, renderer } = setup();
        renderer.renderState(twoPieceGame());
        host.runFrame();

        const RGBA32F = 0x8814;
        const NEAREST = 0x2600;
        const MIN = 0x2801;
        const MAG = 0x2800;
        const floatTextures = new Map<unknown, { levels: unknown; min?: unknown; mag?: unknown; mipmapped: boolean }>();
        let bound: unknown;
        for (const { name, args } of fake.calls) {
            if (name === 'bindTexture') bound = args[1];
            if (name === 'texStorage2D' && args[2] === RGBA32F) floatTextures.set(bound, { levels: args[1], mipmapped: false });
            const texture = floatTextures.get(bound);
            if (!texture) continue;
            if (name === 'texParameteri' && args[1] === MIN) texture.min = args[2];
            if (name === 'texParameteri' && args[1] === MAG) texture.mag = args[2];
            if (name === 'generateMipmap') texture.mipmapped = true;
        }
        const res = renderer['res']!;
        expect([...floatTextures.keys()]).toEqual(expect.arrayContaining([res.transformTexture, res.clipTexture]));
        for (const texture of floatTextures.values()) {
            expect(texture).toEqual({ levels: 1, min: NEAREST, mag: NEAREST, mipmapped: false });
        }
    });

    describe('groups another player holds', () => {
        const NO_EDGES: RendererAppearance = {
            outline: 'none',
            outlineColor: [0, 0, 0, 1],
            constantWidth: false,
            innerOutline: false,
            selectionGlowColor: [1, 1, 1, 1],
            backgroundColor: [0, 0, 0, 1],
            pieceOpacity: 1,
            debugPieces: false,
            matelessEdges: false,
        };

        type Calls = ReturnType<typeof fakeGl>['calls'];
        const lastFrame = (calls: Calls) => calls.slice(calls.findLastIndex((c) => c.name === 'clear'));

        function drawnGame(game = twoPieceGame()) {
            const context = setup();
            context.renderer.setAppearance(NO_EDGES);
            context.renderer.renderState(game);
            context.host.runFrame();
            const indexCount = () => lastFrame(context.fake.calls)
                .reduce((sum, c) => sum + (c.name === 'drawElements' ? c.args[1] as number : 0), 0);
            const heldColor = (slot: number) => {
                const upload = context.fake.calls.findLast((c) => c.name === 'texSubImage2D' && c.args[8] instanceof Float32Array
                    && c.args[8].length === game.pieces.length * TRANSFORM_STRIDE)!;
                const at = slot * TRANSFORM_STRIDE + TRANSFORM_HELD_COLOR;
                return [...(upload.args[8] as Float32Array).subarray(at, at + 3)];
            };
            return { ...context, game, indexCount, heldColor };
        }

        test('are drawn with strokes in the holder color although piece edges are off, until the hold ends', () => {
            const { host, renderer, indexCount, heldColor } = drawnGame();
            const plain = indexCount();

            renderer.setGroupHeld(1, '#ff0000');
            host.runFrame();
            expect(indexCount()).toBeGreaterThan(plain);
            expect(heldColor(1)).toEqual([1, 0, 0]);
            expect(heldColor(0)[0]).toBeLessThan(0);

            renderer.setGroupHeld(1, null);
            host.runFrame();
            expect(indexCount()).toBe(plain);
            expect(heldColor(1)[0]).toBeLessThan(0);
        });

        test('add one draw call per run and no vertex upload', () => {
            const { host, fake, renderer, drawFrames } = drawnGame();
            const vertexUploads = () => fake.calls.filter((c) => c.name === 'bufferData' && c.args[1] instanceof Float32Array).length;
            const draws = drawFrames().length;
            const uploads = vertexUploads();

            renderer.setGroupHeld(1, '#ff0000');
            host.runFrame();

            expect(drawFrames().length).toBe(draws + 2);
            expect(vertexUploads()).toBe(uploads);
        });

        test('schedule nothing when the hold is unchanged or the group unknown', () => {
            const { host, renderer } = drawnGame();
            renderer.setGroupHeld(1, '#ff0000');
            host.runFrame();

            renderer.setGroupHeld(1, '#ff0000');
            renderer.setGroupHeld(0, null);
            renderer.setGroupHeld(99, '#ff0000');
            renderer.setGroupHeld(99, null);

            expect(host.pendingFrames()).toBe(0);
        });

        describe('switch the shader program', () => {
            const PLAIN = [MAIN_VS, MAIN_FS];
            const HELD = [HELD_VS, HELD_FS];
            const sourcesOf = (calls: Calls, program: unknown) => calls
                .filter((c) => c.name === 'attachShader' && c.args[0] === program)
                .map((c) => calls.find((s) => s.name === 'shaderSource' && s.args[0] === c.args[1])!.args[1]);
            const draws = (calls: Calls) => {
                let program: unknown;
                return lastFrame(calls).flatMap((c) => {
                    if (c.name === 'useProgram') program = c.args[0];
                    if (c.name !== 'drawElements') return [];
                    return [{ program, count: c.args[1] as number, offset: c.args[3] as number }];
                });
            };
            const drawnWith = (calls: Calls) => draws(calls).map(({ program }) => sourcesOf(calls, program));
            const compiles = (calls: Calls, source: string) => calls.filter((c) => c.name === 'shaderSource' && c.args[1] === source).length;

            function heldGame(pieces = 2) {
                const context = drawnGame(rowGame(pieces));
                context.renderer.setGroupHeld(1, '#ff0000');
                context.host.runFrame();
                expect(drawnWith(context.fake.calls)).toEqual(pieces > 2 ? [PLAIN, HELD, PLAIN] : [PLAIN, HELD]);
                return context;
            }

            test('is the plain one while nobody holds a group, and the held one is never compiled', () => {
                const { host, fake, renderer } = drawnGame();
                renderer.setGroupDragging(1, true);
                renderer.setGroupSelected(0, true);
                renderer.setViewportTransform(2, 30, 40);
                host.runFrame();

                expect(drawnWith(fake.calls)).toEqual([PLAIN]);
                expect(compiles(fake.calls, HELD_VS)).toBe(0);
                expect(compiles(fake.calls, HELD_FS)).toBe(0);
            });

            test('to the held one on the frame after a hold starts, compiled once for all holds', () => {
                const { host, fake, renderer } = heldGame();
                renderer.setGroupHeld(1, null);
                host.runFrame();
                renderer.setGroupHeld(0, '#00ff00');
                host.runFrame();

                expect(drawnWith(fake.calls)).toEqual([HELD, PLAIN]);
                expect(compiles(fake.calls, HELD_FS)).toBe(1);
                expect(compiles(fake.calls, MAIN_FS)).toBe(1);
            });

            test('with every uniform of each program in use set once per frame through its own locations', () => {
                const { host, fake, renderer } = heldGame(4);
                renderer.setGroupHeld(3, '#00ff00');
                renderer.setViewportTransform(2, 30, 40);
                host.runFrame();

                const frame = lastFrame(fake.calls);
                const drawn = draws(fake.calls).map(({ program }) => program);
                expect(drawn).toEqual([drawn[0], drawn[1], drawn[0], drawn[1]]);
                const samplers = {
                    [MAIN_UNIFORMS.transforms]: TRANSFORM_TEXTURE_UNIT,
                    [MAIN_UNIFORMS.photo]: PHOTO_TEXTURE_UNIT,
                    [MAIN_UNIFORMS.halo]: HALO_TEXTURE_UNIT,
                    [MAIN_UNIFORMS.clips]: CLIP_TEXTURE_UNIT,
                };
                const settings = drawn.slice(0, 2).map((program) => {
                    const firstDraw = frame.findIndex((c, i) => c.name === 'drawElements'
                        && frame.slice(0, i).findLast((p) => p.name === 'useProgram')!.args[0] === program);
                    return Object.values(MAIN_UNIFORMS).map((name) => {
                        const location = fake.calls.find((c) => c.name === 'getUniformLocation' && c.args[0] === program && c.args[1] === name)!.result;
                        const setAt = (calls: Calls) => calls.filter((c) => c.name.startsWith('uniform') && c.args[0] === location);
                        if (name in samplers) {
                            expect(setAt(fake.calls).map((c) => c.args[1]), name).toEqual([samplers[name as keyof typeof samplers]]);
                            return null;
                        }
                        expect(setAt(frame), name).toHaveLength(1);
                        expect(setAt(frame.slice(0, firstDraw)), name).toHaveLength(1);
                        return setAt(frame)[0].args.slice(1);
                    });
                });
                expect(settings[1]).toEqual(settings[0]);
            });

            test('without touching the plain one when every group is held', () => {
                const { host, fake, renderer } = heldGame();
                renderer.setGroupHeld(0, '#00ff00');
                host.runFrame();

                expect(drawnWith(fake.calls)).toEqual([HELD]);
                const used = lastFrame(fake.calls).filter((c) => c.name === 'useProgram').map((c) => c.args[0]);
                expect(new Set(used).size).toBe(1);
            });

            describe('per run of the draw order', () => {
                function runs(calls: Calls, vertices: Float32Array) {
                    const mainVao = calls.findLast((c) => c.name === 'bindVertexArray' && c.args[0] !== null)!.args[0];
                    const indices = calls.findLast((c, i) => c.name === 'bufferData' && c.args[1] instanceof Uint32Array
                        && calls[i - 1].name === 'bindVertexArray' && calls[i - 1].args[0] === mainVao)!.args[1] as Uint32Array;
                    let end = 0;
                    const covered = draws(calls).map(({ program, count, offset }) => {
                        expect(offset).toBe(end * 4);
                        end += count;
                        const attribute = (i: number, name: 'slot' | 'kind') =>
                            vertices[i * MAIN_VERTEX_FLOATS + MAIN_ATTRIBUTES[name].offsetFloats];
                        const pieces = Array.from(indices.subarray(offset / 4, end))
                            .filter((i) => attribute(i, 'kind') !== KIND_HALO)
                            .map((i) => attribute(i, 'slot'));
                        const kind = String(sourcesOf(calls, program)) === String(HELD) ? 'held' : 'plain';
                        return `${kind} ${pieces.filter((piece, i) => piece !== pieces[i - 1]).join(' ')}`;
                    });
                    expect(end).toBe(indices.length);
                    return covered;
                }

                function gameWith(count: number, held: number[]) {
                    const context = drawnGame(rowGame(count));
                    for (const id of held) context.renderer.setGroupHeld(id, '#ff0000');
                    context.host.runFrame();
                    return { ...context, runs: () => runs(context.fake.calls, context.renderer['game']!.store.vertices()) };
                }

                test.each([
                    ['in the middle', [1], ['plain 0', 'held 1', 'plain 2 3 4']],
                    ['on top', [4], ['plain 0 1 2 3', 'held 4']],
                    ['at the bottom', [0], ['held 0', 'plain 1 2 3 4']],
                    ['next to each other', [1, 2], ['plain 0', 'held 1 2', 'plain 3 4']],
                    ['apart', [1, 3], ['plain 0', 'held 1', 'plain 2', 'held 3', 'plain 4']],
                    ['nowhere', [], ['plain 0 1 2 3 4']],
                ])('with held groups %s', (_where, held, expected) => {
                    expect(gameWith(5, held).runs()).toEqual(expected);
                });

                test.each(['none', 'shadow', 'outline'] as const)('with piece edges set to %s', (outline) => {
                    const { host, renderer, runs: drawn } = gameWith(3, [1]);
                    renderer.setAppearance({ ...NO_EDGES, outline });
                    renderer.setGroupSelected(0, true);
                    renderer.setGroupDragging(2, true);
                    while (host.pendingFrames() > 0) host.runFrame();
                    expect(drawn()).toEqual(['plain 0', 'held 1', 'plain 2']);
                });

                test('up to the cap, and with one held-program draw above it', () => {
                    const odd = (count: number) => Array.from({ length: count }, (_, i) => i).filter((i) => i % 2 === 1);
                    expect(gameWith(MAX_DRAW_RUNS, odd(MAX_DRAW_RUNS)).runs()).toHaveLength(MAX_DRAW_RUNS);
                    const above = MAX_DRAW_RUNS + 1;
                    expect(gameWith(above, odd(above)).runs()).toEqual([`held ${Array.from({ length: above }, (_, i) => i).join(' ')}`]);
                });

                test('following a raise and a hold that moves to another group', () => {
                    const { host, renderer, runs: drawn } = gameWith(4, [1]);
                    renderer.bringGroupToFront(1);
                    host.runFrame();
                    expect(drawn()).toEqual(['plain 0 2 3', 'held 1']);

                    renderer.setGroupHeld(1, null);
                    renderer.setGroupHeld(2, '#00ff00');
                    host.runFrame();
                    expect(drawn()).toEqual(['plain 0', 'held 2', 'plain 3 1']);
                });

                test('following a merge into the held group and the removal of a held group', () => {
                    const { host, renderer, game, runs: drawn } = gameWith(4, [1, 3]);
                    const merge = (into: number, from: number[], rest: number[]) => {
                        const pieces = new Map([into, ...from].map((id) => [id, { x: id * 100, y: 0 }]));
                        const groups = [{ ...group(into, 0), pieces }, ...rest.map((id) => group(id, id * 200))];
                        host.runTask(() => renderer.renderState(makeGameState({ pieces: game.pieces, groups, imageUrl: null })));
                    };
                    merge(1, [2], [0, 3]);
                    expect(drawn()).toEqual(['plain 0', expect.stringMatching(/^held 1 2 [12 ]+ 3$/)]);
                    merge(0, [1, 2, 3], []);
                    expect(drawn()).toHaveLength(1);
                    expect(drawn()[0]).toMatch(/^plain /);
                });

                test('unchanged by frames that only move the view', () => {
                    const { host, fake, renderer, runs: drawn } = gameWith(3, [1]);
                    const uploads = () => fake.calls.filter((c) => c.name === 'bufferData').length;
                    const before = uploads();
                    renderer.setViewportTransform(2, 30, 40);
                    host.runFrame();
                    expect(drawn()).toEqual(['plain 0', 'held 1', 'plain 2']);
                    expect(uploads()).toBe(before);
                });
            });

            test('back only when the last hold ends', () => {
                const { host, fake, renderer } = heldGame();
                renderer.setGroupHeld(0, '#00ff00');
                renderer.setGroupHeld(1, null);
                host.runFrame();
                expect(drawnWith(fake.calls)).toEqual([HELD, PLAIN]);

                renderer.setGroupHeld(0, null);
                host.runFrame();
                expect(drawnWith(fake.calls)).toEqual([PLAIN]);
            });

            test('back when the held group is merged away', () => {
                const { host, fake, renderer, game } = heldGame();
                const merged = { ...group(0, 0), pieces: new Map([[0, { x: 0, y: 0 }], [1, { x: 100, y: 0 }]]) };
                host.runTask(() => renderer.renderState(makeGameState({ pieces: game.pieces, groups: [merged], imageUrl: null })));

                expect(drawnWith(fake.calls)).toEqual([PLAIN]);
            });

            test('back when the scene is rebuilt for another game', () => {
                const { host, fake, renderer } = heldGame();
                const scene = renderer['game']!.scene;
                renderer.renderState(twoPieceGame());
                host.runFrame();

                expect(renderer['game']!.scene).not.toBe(scene);
                expect(drawnWith(fake.calls)).toEqual([PLAIN]);
            });

            test('compiling both again in a restored context while a group is held, and only the plain one otherwise', () => {
                const { host, fake, renderer, canvas } = heldGame();
                const loseAndRestore = () => {
                    canvas.dispatchEvent(new Event('webglcontextlost', { cancelable: true }));
                    canvas.dispatchEvent(new Event('webglcontextrestored'));
                    host.runFrame();
                };

                loseAndRestore();
                expect(drawnWith(fake.calls)).toEqual([PLAIN, HELD]);
                expect(compiles(fake.calls, MAIN_FS)).toBe(2);
                expect(compiles(fake.calls, HELD_FS)).toBe(2);

                renderer.setGroupHeld(1, null);
                host.runFrame();
                loseAndRestore();
                expect(drawnWith(fake.calls)).toEqual([PLAIN]);
                expect(compiles(fake.calls, MAIN_FS)).toBe(3);
                expect(compiles(fake.calls, HELD_FS)).toBe(2);
            });

            test('to none that failed to build: the plain one keeps drawing and the failure is logged once', () => {
                const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
                const { host, fake, renderer } = drawnGame();
                fake.state.fails = (source) => source === HELD_FS;
                renderer.setGroupHeld(1, '#ff0000');
                host.runFrame();
                renderer.setGroupHeld(0, '#00ff00');
                host.runFrame();

                expect(drawnWith(fake.calls)).toEqual([PLAIN]);
                expect(compiles(fake.calls, HELD_FS)).toBe(1);
                expect(logged).toHaveBeenCalledTimes(1);
            });

            test('and destroy deletes both', () => {
                const { fake, renderer } = heldGame();
                const programs = [PLAIN, HELD].map((sources) => fake.calls.find((c) => c.name === 'createProgram'
                    && String(sourcesOf(fake.calls, c.result)) === String(sources))!.result);
                renderer.destroy();

                const deleted = fake.calls.filter((c) => c.name === 'deleteProgram').map((c) => c.args[0]);
                expect(deleted).toEqual(expect.arrayContaining(programs));
            });
        });
    });

    describe('corner records', () => {
        type Call = { name: string; args: unknown[] };
        const clipTextures = (calls: Call[]): unknown[] => calls.flatMap((call, i) => {
            if (call.name !== 'texStorage2D') return [];
            const unit = calls.slice(0, i).findLast((c) => c.name === 'activeTexture')?.args[0];
            const bound = calls.slice(0, i).findLast((c) => c.name === 'bindTexture')?.args[1];
            return unit === CLIP_TEXTURE_UNIT && call.args[3] === 1024 ? [bound] : [];
        });

        test('are uploaded with the vertices and bound on their unit for drawing', () => {
            const { host, fake, renderer } = setup();
            renderer.renderState(twoPieceGame());
            host.runFrame();

            const uploaded = clipTextures(fake.calls);
            expect(uploaded).toHaveLength(1);
            const draw = fake.calls.findLastIndex((c) => c.name === 'drawElements');
            const before = fake.calls.slice(0, draw);
            const unitAt = before.findLastIndex((c) => c.name === 'activeTexture' && c.args[0] === CLIP_TEXTURE_UNIT);
            expect(unitAt).toBeGreaterThan(-1);
            expect(before.slice(unitAt).find((c) => c.name === 'bindTexture')?.args[1]).toBe(uploaded[0]);
        });

        test('are uploaded as 4 floats per texel, because a clip tail tag is a texel offset into the texture', () => {
            const sliver = makeOutlinePiece(0, [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 0, y: 30 }], 3);
            const { host, fake, renderer } = setup();
            renderer.renderState(makeGameState({ pieces: [sliver], groups: [group(0, 0)], imageUrl: null }));
            host.runFrame();

            const { data, texels } = renderer['game']!.store.clipRecords();
            expect(texels).toBeGreaterThan(0);
            const storage = fake.calls.findIndex((c, i) => c.name === 'texStorage2D'
                && fake.calls.slice(0, i).findLast((p) => p.name === 'activeTexture')?.args[0] === CLIP_TEXTURE_UNIT);
            const upload = fake.calls.slice(storage).find((c) => c.name === 'texSubImage2D')!.args.at(-1) as Float32Array;
            const [, , , width, height] = fake.calls[storage].args as number[];
            expect(upload).toHaveLength(width * height * 4);
            expect(Array.from(upload.subarray(0, texels * 4))).toEqual(Array.from(data));
        });

        test('are uploaded again into a restored context', () => {
            const { host, fake, renderer, canvas } = setup();
            renderer.renderState(twoPieceGame());
            host.runFrame();

            canvas.dispatchEvent(new Event('webglcontextlost', { cancelable: true }));
            canvas.dispatchEvent(new Event('webglcontextrestored'));
            host.runFrame();

            expect(clipTextures(fake.calls)).toHaveLength(2);
        });
    });

    test('fill vertices on both sides of a seam are uploaded as bit-identical image positions, even where the stored mate geometry differs by a path quantum', () => {
        const left = makeOutlinePiece(0, [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }, { x: 0, y: 100 }]);
        const right = {
            ...makeOutlinePiece(1, [{ x: 0.01, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }, { x: 0.01, y: 100 }]),
            imageOffset: { x: -100, y: 0 },
        };
        const { host, fake, renderer } = setup();
        renderer.renderState(makeGameState({ pieces: [left, right], groups: [group(0, 0), group(1, 200)], imageUrl: null }));
        host.runFrame();

        const uploads = fake.calls
            .filter((call) => call.name === 'bufferData' && call.args[1] instanceof Float32Array)
            .map((call) => call.args[1] as Float32Array)
            .filter((data) => data.length % MAIN_VERTEX_FLOATS === 0);
        const vertices = uploads.reduce((largest, data) => (data.length > largest.length ? data : largest));
        const { imagePosition, kind } = MAIN_ATTRIBUTES;
        const seam: number[][] = [];
        for (let o = 0; o < vertices.length; o += MAIN_VERTEX_FLOATS) {
            const x = vertices[o + imagePosition.offsetFloats];
            if (vertices[o + kind.offsetFloats] === KIND_FILL && Math.abs(x - 100) < 0.1) seam.push([x, vertices[o + imagePosition.offsetFloats + 1]]);
        }
        expect(seam.map(([x]) => x)).toEqual([100, 100, 100, 100]);
    });

    test('a shader failure on restore is reported once, and no give-up follows', () => {
        const onRestoreFailed = vi.fn<(error: ShaderBuildError) => void>();
        const onContextEvent = vi.fn();
        const { fake, canvas } = setup({ onRestoreFailed, onContextEvent });
        const uncaught = vi.fn();
        window.addEventListener('error', uncaught);

        canvas.dispatchEvent(new Event('webglcontextlost', { cancelable: true }));
        fake.state.compiles = false;
        canvas.dispatchEvent(new Event('webglcontextrestored'));
        vi.advanceTimersByTime(CONTEXT_RESTORE_TIMEOUT_MS);
        canvas.dispatchEvent(new Event('webglcontextrestored'));
        window.removeEventListener('error', uncaught);

        expect(uncaught).not.toHaveBeenCalled();
        expect(onRestoreFailed).toHaveBeenCalledTimes(1);
        expect(onRestoreFailed.mock.calls[0][0]).toBeInstanceOf(ShaderBuildError);
        expect(onRestoreFailed.mock.calls[0][0].log).toBe('compile log');
        expect(onContextEvent.mock.calls).toEqual([[{ phase: 'lost' }]]);
    });

    test('a restore within the timeout reports how long the context was gone, without the rebuild', () => {
        let clock = 1000;
        const onContextEvent = vi.fn();
        const { canvas } = setup({ onContextEvent, now: () => clock }, () => {
            clock += 40;
            return false;
        });

        canvas.dispatchEvent(new Event('webglcontextlost', { cancelable: true }));
        clock += 730;
        canvas.dispatchEvent(new Event('webglcontextrestored'));

        expect(onContextEvent.mock.calls).toEqual([[{ phase: 'lost' }], [{ phase: 'restored', latencyMs: 730 }]]);
    });

    test('a restore after the give-up is reported once as late, and draws nothing', () => {
        let clock = 0;
        const onContextEvent = vi.fn();
        const { host, fake, renderer, canvas, drawFrames } = setup({ onContextEvent, now: () => clock });
        renderer.renderState(twoPieceGame());
        host.runFrame();
        const drawn = drawFrames().length;
        const programs = fake.calls.filter((c) => c.name === 'createProgram').length;

        canvas.dispatchEvent(new Event('webglcontextlost', { cancelable: true }));
        vi.advanceTimersByTime(CONTEXT_RESTORE_TIMEOUT_MS);
        clock = 9000;
        canvas.dispatchEvent(new Event('webglcontextrestored'));
        canvas.dispatchEvent(new Event('webglcontextrestored'));
        renderer.renderState({ ...twoPieceGame(), groups: [group(0, 40), group(1, 200)] });
        host.runFrame();

        expect(onContextEvent.mock.calls).toEqual([
            [{ phase: 'lost' }],
            [{ phase: 'gave-up' }],
            [{ phase: 'restored-late', latencyMs: 9000 }],
        ]);
        expect(drawFrames()).toHaveLength(drawn);
        expect(fake.calls.filter((c) => c.name === 'createProgram')).toHaveLength(programs);
    });

    describe('halos', () => {
        const runUntilIdle = (host: FakeFrameHost) => {
            for (let i = 0; i < 50 && host.pendingFrames() > 0; i++) host.runFrame();
        };
        type Call = { name: string; frame: number; args: unknown[]; result?: unknown };
        const withMainVao = (calls: Call[], name: string): Call[] => {
            const mainVao = calls.find((c) => c.name === 'createVertexArray')!.result;
            let bound: unknown = null;
            const out: Call[] = [];
            for (const call of calls) {
                if (call.name === 'bindVertexArray') bound = call.args[0];
                if (call.name === name && bound === mainVao) out.push(call);
            }
            return out;
        };
        const quadWrites = (calls: Call[]): { offset: number; data: number[] }[] => {
            const out: { offset: number; data: number[] }[] = [];
            let staging: Float32Array | null = null;
            for (const call of calls) {
                if (call.name === 'bufferData' && call.args[1] instanceof Float32Array) staging = call.args[1];
                if (call.name !== 'copyBufferSubData' || !staging) continue;
                const [, , readOffset, writeOffset, size] = call.args as number[];
                out.push({ offset: writeOffset, data: Array.from(staging.subarray(readOffset / 4, (readOffset + size) / 4)) });
            }
            return out;
        };
        const HALO_VERTICES = 4 * (2 * 2 + 16);
        const drawnHalos = (calls: Call[]): number => {
            const indices = withMainVao(calls, 'bufferData').at(-1)!.args[1] as Uint32Array;
            const slots = new Set(Array.from(indices).filter((index) => index < HALO_VERTICES).map((index) => Math.floor(index / 4)));
            return [...slots].filter((slot) => {
                const offset = slot * 4 * MAIN_VERTEX_FLOATS * 4;
                const write = quadWrites(calls).findLast((w) => w.offset === offset);
                return !!write && write.data.some((v) => v !== 0 && v !== KIND_HALO);
            }).length;
        };
        const mergedPair = (): PieceGroup => ({
            id: 0,
            pieces: new Map([[0, { x: 0, y: 0 }], [1, { x: 200, y: 0 }]]),
            position: { x: 0, y: 0 },
            rotation: 0,
        });
        const SHADOW: RendererAppearance = {
            outline: 'shadow',
            outlineColor: [0, 0, 0, 1],
            constantWidth: false,
            innerOutline: false,
            selectionGlowColor: [1, 1, 1, 1],
            backgroundColor: [0, 0, 0, 1],
            pieceOpacity: 1,
            debugPieces: false,
            matelessEdges: false,
        };

        test('halo quads reach the vertex buffer by GPU copy, never by bufferSubData', () => {
            const { host, fake, renderer } = setup();
            renderer.renderState(twoPieceGame());
            renderer.setGroupSelected(1, true);
            runUntilIdle(host);

            expect(fake.calls.filter((c) => c.name === 'bufferSubData')).toEqual([]);
            const writes = quadWrites(fake.calls);
            expect(writes.length).toBeGreaterThan(0);
            for (const { offset, data } of writes) {
                expect(offset % (4 * MAIN_VERTEX_FLOATS * 4)).toBe(0);
                expect(data).toHaveLength(4 * MAIN_VERTEX_FLOATS);
            }
            expect(writes.some(({ data }) => data.some((v) => v !== 0 && v !== KIND_HALO))).toBe(true);
        });

        const firstAfter = (calls: Call[], start: number, matches: (call: Call, unit: unknown, program: unknown) => boolean): number => {
            let unit: unknown;
            let program: unknown;
            for (const [i, call] of calls.entries()) {
                if (call.name === 'activeTexture') unit = call.args[0];
                if (call.name === 'useProgram') program = call.args[0];
                if (i >= start && matches(call, unit, program)) return i;
            }
            return -1;
        };
        const silhouettePrograms = (calls: Call[]): Set<unknown> => {
            const sourceOf = (shader: unknown) => calls.find((c) => c.name === 'shaderSource' && c.args[0] === shader)?.args[1];
            return new Set(calls.filter((c) => c.name === 'attachShader' && sourceOf(c.args[1]) === SILHOUETTE_FS).map((c) => c.args[0]));
        };
        const firstSilhouetteDraw = (calls: Call[], start: number): number => {
            const programs = silhouettePrograms(calls);
            return firstAfter(calls, start, (call, _unit, program) => call.name === 'drawElements' && programs.has(program));
        };

        test('a frame that moves a group and builds its halo uploads the new transforms before the first silhouette draw, because the silhouette pass reads that frame\'s transforms', () => {
            const { host, fake, renderer } = setup();
            const game = twoPieceGame();
            renderer.renderState(game);
            runUntilIdle(host);
            const start = fake.calls.length;

            renderer.renderState({ ...game, groups: [group(0, 0), group(1, 260)] });
            renderer.setGroupSelected(1, true);
            runUntilIdle(host);

            const silhouetteDraw = firstSilhouetteDraw(fake.calls, start);
            const transformUpload = firstAfter(fake.calls, start, (call, unit) => call.name === 'texSubImage2D' && unit === TRANSFORM_TEXTURE_UNIT);
            expect(silhouetteDraw).toBeGreaterThan(-1);
            expect(transformUpload).toBeGreaterThan(-1);
            expect(transformUpload).toBeLessThan(silhouetteDraw);
        });

        test('every vertex a silhouette draw indexes is already in the vertex buffer when the frame that adds the strokes also builds the halo', () => {
            const { host, fake, renderer } = setup();
            renderer.renderState(twoPieceGame());
            renderer.setGroupSelected(1, true);
            runUntilIdle(host);

            const programs = silhouettePrograms(fake.calls);
            const firstUpload = fake.calls.findIndex((c) => c.name === 'bufferData' && c.args[1] instanceof Float32Array);
            const vertexBuffer = fake.calls.slice(0, firstUpload).findLast((c) => c.name === 'bindBuffer')!.args[1];
            let bound: unknown;
            let program: unknown;
            let uploaded = 0;
            let indices: Uint32Array = new Uint32Array();
            const draws: { highest: number; uploaded: number }[] = [];
            for (const call of fake.calls) {
                if (call.name === 'bindBuffer') bound = call.args[1];
                if (call.name === 'useProgram') program = call.args[0];
                if (call.name === 'bufferData' && bound === vertexBuffer && call.args[1] instanceof Float32Array) uploaded = call.args[1].length / MAIN_VERTEX_FLOATS;
                if (call.name === 'bufferData' && call.args[1] instanceof Uint32Array) indices = call.args[1];
                if (call.name === 'drawElements' && programs.has(program)) {
                    const [, count, , byteOffset] = call.args as number[];
                    const first = byteOffset / Uint32Array.BYTES_PER_ELEMENT;
                    draws.push({ highest: Math.max(...indices.subarray(first, first + count)), uploaded });
                }
            }
            expect(draws.length).toBeGreaterThan(0);
            for (const draw of draws) expect(draw.highest).toBeLessThan(draw.uploaded);
        });

        test('selecting a group builds its glow in animation frames, then frames stop', () => {
            const { host, fake, renderer } = setup();
            renderer.renderState(twoPieceGame());
            runUntilIdle(host);
            expect(fake.calls.some((c) => c.name === 'copyTexSubImage3D')).toBe(false);

            renderer.setGroupSelected(1, true);
            expect(host.pendingFrames()).toBe(1);
            runUntilIdle(host);

            expect(fake.calls.filter((c) => c.name === 'copyTexSubImage3D')).toHaveLength(1);
            expect(fake.calls.some((c) => c.name === 'generateMipmap' && c.args[0] !== 0)).toBe(false);
            expect(host.pendingFrames()).toBe(0);
        });

        test('each group\'s halo quad comes first in its group, and only drawn ones have area', () => {
            const { host, fake, renderer } = setup();
            renderer.renderState(twoPieceGame());
            renderer.setGroupSelected(1, true);
            runUntilIdle(host);

            const last = Array.from(withMainVao(fake.calls, 'bufferData').at(-1)!.args[1] as Uint32Array);
            const haloAt = last.flatMap((index, at) => (index < HALO_VERTICES ? [at] : []));
            expect(haloAt).toHaveLength(12);
            expect(haloAt.slice(0, 6)).toEqual([0, 1, 2, 3, 4, 5]);
            const second = haloAt[6];
            expect(second).toBeGreaterThan(6);
            expect(haloAt.slice(6)).toEqual([0, 1, 2, 3, 4, 5].map((i) => second + i));

            const quad = (at: number) => {
                const offset = Math.floor(last[at] / 4) * 4 * MAIN_VERTEX_FLOATS * 4;
                return quadWrites(fake.calls).findLast((w) => w.offset === offset)!.data;
            };
            expect(quad(0).every((v) => v === 0 || v === KIND_HALO)).toBe(true);
            expect(quad(second).some((v) => v !== 0 && v !== KIND_HALO)).toBe(true);
        });

        test('each frame still issues one main draw call', () => {
            const { host, fake, renderer } = setup();
            renderer.renderState(twoPieceGame());
            renderer.setGroupSelected(0, true);
            renderer.setGroupSelected(1, true);
            runUntilIdle(host);

            const frames = withMainVao(fake.calls, 'drawElements').map((c) => c.frame);
            expect(new Set(frames).size).toBe(frames.length);
            expect(fake.calls.filter((c) => c.name === 'copyTexSubImage3D')).toHaveLength(2);
        });

        test('the main draw sets its own blend, framebuffer and scissor state after a halo build changed them', () => {
            const { host, fake, renderer } = setup();
            const game = manyGroups(40);
            renderer.renderState(game);
            for (const g of game.groups) renderer.setGroupSelected(g.id, true);
            runUntilIdle(host);

            const main = fake.calls.find((c) => c.name === 'createProgram')!.result;
            const draws = withMainVao(fake.calls, 'drawElements');
            expect(draws.length).toBeGreaterThan(0);
            for (const draw of draws) {
                const before = fake.calls.slice(0, fake.calls.indexOf(draw));
                const use = before.findLastIndex((c) => c.name === 'useProgram');
                expect(before[use].args[0]).toBe(main);
                const start = before.findLastIndex((c) => c.name === 'bindFramebuffer' && c.args[1] === null);
                const set = before.slice(start).map((c) => c.name);
                expect(set).toEqual(expect.arrayContaining(['enable', 'blendEquation', 'blendFunc']));
                const target = before.findLast((c) => c.name === 'bindFramebuffer' && c.args[0] === FRAMEBUFFER);
                expect(target?.args[1]).toBeNull();
                const scissor = before.findLast((c) => (c.name === 'enable' || c.name === 'disable') && c.args[0] === SCISSOR_TEST);
                expect(scissor?.name).toBe('disable');
            }
            expect(fake.calls.some((c) => c.name === 'copyTexSubImage3D')).toBe(true);
        });

        const mainSamplerUnits = (calls: Call[]): unknown[] => {
            const main = calls.find((c) => c.name === 'createProgram')!.result;
            return ['u_transforms', 'u_photo', 'u_halo'].map((name) => {
                const location = calls.find((c) => c.name === 'getUniformLocation' && c.args[0] === main && c.args[1] === name)!.result;
                return calls.findLast((c) => c.name === 'uniform1i' && c.args[0] === location)?.args[1];
            });
        };
        const texturesBoundAt = (calls: Call[], at: Call): Map<unknown, unknown> => {
            const bound = new Map<unknown, unknown>();
            let unit: unknown;
            for (const call of calls.slice(0, calls.indexOf(at))) {
                if (call.name === 'activeTexture') unit = call.args[0];
                if (call.name === 'bindTexture') bound.set(unit, call.args[1]);
            }
            return bound;
        };

        test('the main draw samples transforms, photo and halos from distinct units, the halo unit holding the current atlas', () => {
            const { host, fake, renderer } = setup();
            renderer.renderState(twoPieceGame());
            renderer.setGroupSelected(1, true);
            runUntilIdle(host);

            const units = mainSamplerUnits(fake.calls);
            expect(units).not.toContain(undefined);
            expect(new Set(units).size).toBe(3);
            const draw = withMainVao(fake.calls, 'drawElements').at(-1)!;
            const atlas = renderer['res']!.halos!.texture;
            expect(atlas).not.toBe(renderer['res']!.emptyHaloTexture);
            expect(texturesBoundAt(fake.calls, draw).get(units[2])).toBe(atlas);
        });

        test('without a halo atlas, the main draw samples the empty halo texture', () => {
            vi.spyOn(console, 'error').mockImplementation(() => {});
            const { host, fake, renderer } = setup({}, (source) => source === SILHOUETTE_FS);
            renderer.renderState(twoPieceGame());
            renderer.setGroupSelected(1, true);
            runUntilIdle(host);

            expect(renderer['res']!.halos).toBeNull();
            const draw = withMainVao(fake.calls, 'drawElements').at(-1)!;
            expect(texturesBoundAt(fake.calls, draw).get(mainSamplerUnits(fake.calls)[2])).toBe(renderer['res']!.emptyHaloTexture);
        });

        test('under the Shadow preset, a glow color change rebuilds only glowing halos', () => {
            const { host, fake, renderer } = setup();
            renderer.setAppearance(SHADOW);
            renderer.renderState(twoPieceGame());
            renderer.setGroupSelected(1, true);
            runUntilIdle(host);
            const copies = () => fake.calls.filter((c) => c.name === 'copyTexSubImage3D').length;
            expect(copies()).toBe(2);

            renderer.setAppearance({ ...SHADOW, selectionGlowColor: [0, 1, 0, 1] });
            runUntilIdle(host);
            expect(copies()).toBe(3);
        });

        test('merging every pair of 40 groups at once still gives each merged group a halo slot, because a merge keeps earlier halos until the new ones are built', () => {
            const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
            const { host, renderer } = setup();
            renderer.setAppearance(SHADOW);
            const pieces = Array.from({ length: 40 }, (_, id) => makeRectPiece({ id }));
            const game = makeGameState({ pieces, groups: pieces.map((_, id) => group(id, id * 150)), imageUrl: null });
            renderer.renderState(game);
            runUntilIdle(host);
            const slots = () => renderer['res']!.halos!.slots['slots'].size;
            expect(slots()).toBe(40);

            const pairs: PieceGroup[] = Array.from({ length: 20 }, (_, i) => ({
                id: 2 * i,
                pieces: new Map([[2 * i, { x: 0, y: 0 }], [2 * i + 1, { x: 200, y: 0 }]]),
                position: { x: 2 * i * 150, y: 0 },
                rotation: 0,
            }));
            host.runTask(() => renderer.renderState({ ...game, groups: pairs, groupsById: new Map(pairs.map((g) => [g.id, g])) }));
            expect(slots()).toBeGreaterThan(40 + 16);
            runUntilIdle(host);

            expect(warn).not.toHaveBeenCalled();
            expect(slots()).toBe(20);
        });

        test('a merge keeps drawing the absorbed group\'s halo until the merged one lands, then frees its slot', () => {
            const { host, fake, renderer } = setup();
            renderer.setAppearance(SHADOW);
            const game = twoPieceGame();
            renderer.renderState(game);
            runUntilIdle(host);
            const copies = () => fake.calls.filter((c) => c.name === 'copyTexSubImage3D').length;
            expect(copies()).toBe(2);
            expect(drawnHalos(fake.calls)).toBe(2);

            const merged = mergedPair();
            host.runTask(() => renderer.renderState({ ...game, groups: [merged], groupsById: new Map([[0, merged]]) }));
            expect(copies()).toBe(2);
            expect(drawnHalos(fake.calls)).toBe(2);

            runUntilIdle(host);
            expect(copies()).toBe(3);
            expect(drawnHalos(fake.calls)).toBe(1);
            expect(renderer['res']!.halos!.slots['slots'].size).toBe(1);
        });

        test('a selected group merged into an unselected one keeps its glow drawn in every frame', () => {
            const { host, fake, renderer } = setup();
            const game = twoPieceGame();
            renderer.renderState(game);
            renderer.setGroupSelected(1, true);
            runUntilIdle(host);
            const copies = () => fake.calls.filter((c) => c.name === 'copyTexSubImage3D').length;
            expect(copies()).toBe(1);
            const start = fake.calls.length;

            const merged = mergedPair();
            host.runTask(() => {
                renderer.setGroupSelected(0, true);
                renderer.renderState({ ...game, groups: [merged], groupsById: new Map([[0, merged]]) });
            });
            runUntilIdle(host);

            expect(copies()).toBe(2);
            const draws = withMainVao(fake.calls, 'drawElements').filter((c) => fake.calls.indexOf(c) >= start);
            expect(draws.length).toBeGreaterThan(1);
            for (const draw of draws) expect(drawnHalos(fake.calls.slice(0, fake.calls.indexOf(draw)))).toBe(1);
        });

        test('a selected group keeps its glow when it moves and when another group merges into it', () => {
            const { host, fake, renderer } = setup();
            const game = twoPieceGame();
            renderer.renderState(game);
            renderer.setGroupSelected(0, true);
            runUntilIdle(host);
            expect(drawnHalos(fake.calls)).toBe(1);

            game.groups[0].position = { x: 40, y: 0 };
            host.runTask(() => renderer.renderState(game));
            runUntilIdle(host);
            expect(drawnHalos(fake.calls)).toBe(1);

            const merged = mergedPair();
            host.runTask(() => renderer.renderState({ ...game, groups: [merged], groupsById: new Map([[0, merged]]) }));
            runUntilIdle(host);
            expect(drawnHalos(fake.calls)).toBe(1);
        });

        test('a glowing group merged into one with no halo stops drawing its glow', () => {
            const { host, fake, renderer } = setup();
            const game = twoPieceGame();
            renderer.renderState(game);
            renderer.setGroupSelected(1, true);
            runUntilIdle(host);
            expect(drawnHalos(fake.calls)).toBe(1);

            const merged = mergedPair();
            host.runTask(() => renderer.renderState({ ...game, groups: [merged], groupsById: new Map([[0, merged]]) }));
            runUntilIdle(host);

            expect(drawnHalos(fake.calls)).toBe(0);
            expect(renderer['res']!.halos!.slots['slots'].size).toBe(1);
        });

        test('under the Shadow preset, strokes finishing after the first frames bring every idle shadow', () => {
            const idle: (() => void)[] = [];
            const { host, fake, renderer } = setup({
                runInIdle: (items, work) => {
                    idle.push(() => items.forEach(work));
                    return () => {};
                },
            });
            renderer.setAppearance(SHADOW);
            for (const compile of idle.splice(0)) compile();
            renderer.renderState(twoPieceGame());
            runUntilIdle(host);
            const copies = () => fake.calls.filter((c) => c.name === 'copyTexSubImage3D').length;
            expect(copies()).toBe(0);

            for (const strokes of idle.splice(0)) strokes();
            runUntilIdle(host);
            expect(copies()).toBe(2);
            expect(drawnHalos(fake.calls)).toBe(2);
        });

        test('deselecting a group stops drawing its glow', () => {
            const { host, fake, renderer } = setup();
            renderer.renderState(twoPieceGame());
            renderer.setGroupSelected(1, true);
            runUntilIdle(host);
            expect(drawnHalos(fake.calls)).toBe(1);

            renderer.setGroupSelected(1, false);
            runUntilIdle(host);
            expect(drawnHalos(fake.calls)).toBe(0);
        });

        test('under the Shadow preset, a merge that leaves the group\'s bounds unchanged rebuilds its shadow', () => {
            const { host, fake, renderer } = setup();
            renderer.setAppearance(SHADOW);
            const pieces = [0, 1, 2, 3].map((id) => makeRectPiece({ id, col: id % 2, row: Math.floor(id / 2) }));
            const at = (id: number) => ({ x: (id % 2) * 100, y: Math.floor(id / 2) * 100 });
            const lShape = (ids: number[]): PieceGroup => ({
                id: 0,
                pieces: new Map(ids.map((id) => [id, at(id)])),
                position: { x: 0, y: 0 },
                rotation: 0,
            });
            const corner: PieceGroup = { id: 3, pieces: new Map([[3, { x: 0, y: 0 }]]), position: at(3), rotation: 0 };
            const game = makeGameState({ pieces, groups: [lShape([0, 1, 2]), corner], imageUrl: null });
            renderer.renderState(game);
            runUntilIdle(host);
            const copies = () => fake.calls.filter((c) => c.name === 'copyTexSubImage3D').length;
            expect(copies()).toBe(2);

            const filled = lShape([0, 1, 2, 3]);
            host.runTask(() => renderer.renderState({ ...game, groups: [filled], groupsById: new Map([[0, filled]]) }));
            runUntilIdle(host);
            expect(copies()).toBe(3);
        });

        test('a state change that alters no halo schedules nothing', () => {
            const { host, renderer } = setup();
            renderer.renderState(twoPieceGame());
            runUntilIdle(host);
            renderer.setGroupDragging(0, false);
            renderer.setGroupSelected(1, false);
            expect(host.pendingFrames()).toBe(0);
        });

        test('halo programs compile in idle time, not in the frame that first builds a halo', () => {
            const idle: (() => void)[] = [];
            const { host, fake, renderer } = setup({
                runInIdle: (items, work) => {
                    idle.push(() => items.forEach(work));
                    return () => {};
                },
            });
            const linked = () => fake.calls.filter((c) => c.name === 'linkProgram').length;
            const mainOnly = linked();
            renderer.renderState(twoPieceGame());
            for (const run of idle.splice(0)) run();
            expect(linked()).toBe(mainOnly + 4);
            renderer.setGroupSelected(1, true);
            runUntilIdle(host);
            expect(linked()).toBe(mainOnly + 4);
            expect(fake.calls.filter((c) => c.name === 'copyTexSubImage3D')).toHaveLength(1);
        });

        test('a halo shader that fails to build leaves the table drawing without halos', () => {
            const error = vi.spyOn(console, 'error').mockImplementation(() => {});
            const onHalosUnavailable = vi.fn();
            const { host, fake, renderer } = setup({ onHalosUnavailable }, (source) => source === SILHOUETTE_FS);
            renderer.renderState(twoPieceGame());
            renderer.setGroupSelected(1, true);
            runUntilIdle(host);
            renderer.renderState({ ...twoPieceGame(), groups: [group(0, 40), group(1, 200)] });
            runUntilIdle(host);

            expect(error).toHaveBeenCalledTimes(1);
            expect(error.mock.calls[0][1]).toBeInstanceOf(ShaderBuildError);
            expect((error.mock.calls[0][1] as ShaderBuildError).message).toBe('Halo silhouette program: Fragment shader failed to compile');
            expect(error.mock.calls[0][2]).toBe('compile log');
            expect(onHalosUnavailable.mock.calls).toEqual([['halo-shader']]);
            expect(fake.calls.some((c) => c.name === 'copyTexSubImage3D')).toBe(false);
            expect(withMainVao(fake.calls, 'drawElements').length).toBeGreaterThan(0);
            expect(host.pendingFrames()).toBe(0);
        });

        test('a puzzle too large for the halo atlas plays on without halos', () => {
            const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
            const onHalosUnavailable = vi.fn();
            const { host, fake, renderer } = setup({ onHalosUnavailable });
            const pieces = [makeRectPiece({ id: 0, width: 9000, height: 9000 })];
            renderer.renderState(makeGameState({ pieces, groups: [group(0, 0)], imageUrl: null }));
            renderer.setGroupSelected(0, true);
            runUntilIdle(host);

            expect(warn).toHaveBeenCalledTimes(1);
            const error = warn.mock.calls[0][1] as AtlasTooLargeError;
            expect(error).toBeInstanceOf(AtlasTooLargeError);
            expect(error.largest.w).toBeGreaterThan(ATLAS_LAYER_SIZE);
            expect(onHalosUnavailable.mock.calls).toEqual([['halo-atlas']]);
            expect(fake.calls.some((c) => c.name === 'copyTexSubImage3D')).toBe(false);
            expect(withMainVao(fake.calls, 'drawElements').length).toBeGreaterThan(0);
            expect(host.pendingFrames()).toBe(0);
        });

        test('a puzzle too large for the halo atlas is reported once however often it is redrawn, and again for the next puzzle', () => {
            const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
            const onHalosUnavailable = vi.fn();
            const { host, renderer } = setup({ onHalosUnavailable });
            const tooLarge = () => makeGameState({ pieces: [makeRectPiece({ id: 0, width: 9000, height: 9000 })], groups: [group(0, 0)], imageUrl: null });
            const first = tooLarge();
            renderer.renderState(first);
            renderer.setGroupSelected(0, true);
            runUntilIdle(host);
            for (const x of [10, 20, 30]) {
                host.runTask(() => renderer.renderState({ ...first, groups: [group(0, x)] }));
                runUntilIdle(host);
            }
            expect(warn).toHaveBeenCalledTimes(1);
            expect(onHalosUnavailable).toHaveBeenCalledTimes(1);

            renderer.renderState(tooLarge());
            renderer.setGroupSelected(0, true);
            runUntilIdle(host);
            expect(onHalosUnavailable.mock.calls).toEqual([['halo-atlas'], ['halo-atlas']]);
        });

        test('a halo shader that fails to build is reported once per renderer, also after the context is restored', () => {
            vi.spyOn(console, 'error').mockImplementation(() => {});
            const onHalosUnavailable = vi.fn();
            const { host, renderer, canvas } = setup({ onHalosUnavailable }, (source) => source === SILHOUETTE_FS);
            renderer.renderState(twoPieceGame());
            renderer.setGroupSelected(1, true);
            runUntilIdle(host);
            expect(onHalosUnavailable).toHaveBeenCalledTimes(1);

            canvas.dispatchEvent(new Event('webglcontextlost', { cancelable: true }));
            canvas.dispatchEvent(new Event('webglcontextrestored'));
            runUntilIdle(host);
            renderer.renderState({ ...twoPieceGame(), groups: [group(0, 40), group(1, 200)] });
            runUntilIdle(host);
            expect(onHalosUnavailable.mock.calls).toEqual([['halo-shader']]);
        });

        test('a planner failure other than a too-large atlas is not taken for one', () => {
            const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
            vi.spyOn(ShelfPacker.prototype, 'alloc').mockImplementation(() => {
                throw new TypeError('packer bug');
            });
            const { host, renderer } = setup();
            renderer.renderState(twoPieceGame());
            expect(() => runUntilIdle(host)).toThrow(TypeError);
            expect(warn).not.toHaveBeenCalled();
        });

        test('a state change re-uploads that group\'s quad and no indices', () => {
            const { host, fake, renderer } = setup();
            renderer.renderState(twoPieceGame());
            renderer.setGroupSelected(1, true);
            runUntilIdle(host);
            const indexUploads = withMainVao(fake.calls, 'bufferData').length;
            const before = fake.calls.length;

            renderer.setGroupDragging(1, true);
            runUntilIdle(host);

            const after = fake.calls.slice(before);
            expect(withMainVao(fake.calls, 'bufferData')).toHaveLength(indexUploads);
            const quads = quadWrites(after).map((w) => w.offset);
            expect(new Set(quads).size).toBe(1);
            expect(after.filter((c) => c.name === 'copyTexSubImage3D')).toHaveLength(1);
        });

        test('while halos build, a frame the app draws in gets no second full draw', () => {
            const { host, fake, renderer } = setup();
            const pieces = Array.from({ length: 40 }, (_, id) => makeRectPiece({ id }));
            const groups = pieces.map((piece) => group(piece.id, piece.id * 300));
            const game = makeGameState({ pieces, groups, imageUrl: null });
            renderer.renderState(game);
            runUntilIdle(host);
            for (const piece of pieces) renderer.setGroupSelected(piece.id, true);

            const start = fake.calls.length;
            let x = 0;
            const appCalls: Call[] = [];
            for (let frame = 0; frame < 30 && (frame < 2 || host.pendingFrames() > 0); frame++) {
                host.requestAnimationFrame(() => {
                    const from = fake.calls.length;
                    x += 5;
                    renderer.renderState({ ...game, groups: [group(0, x), ...groups.slice(1)] });
                    host.queueMicrotask(() => appCalls.push(...fake.calls.slice(from)));
                });
                host.runFrame();
            }
            const calls = new Set(fake.calls.slice(start));
            const mainDraws = withMainVao(fake.calls, 'drawElements');
            const draws = mainDraws.filter((c) => calls.has(c)).map((c) => c.frame);
            expect(new Set(draws).size).toBe(draws.length);
            expect(appCalls.some((c) => mainDraws.includes(c))).toBe(true);
            expect(appCalls.filter((c) => c.name === 'copyTexSubImage3D')).toEqual([]);
            const copies = [...calls].filter((c) => c.name === 'copyTexSubImage3D');
            expect(new Set(copies.map((c) => c.frame)).size).toBeGreaterThan(1);
            expect(copies).toHaveLength(40);
        });

        function manyGroups(count: number): GameState {
            const pieces = Array.from({ length: count }, (_, id) => makeRectPiece({ id }));
            return makeGameState({ pieces, groups: pieces.map((p) => group(p.id, p.id * 300)), imageUrl: null });
        }

        function atlases(calls: Call[]): { texture: unknown; layers: unknown }[] {
            return calls.flatMap((call, i) => {
                if (call.name !== 'texStorage3D' || call.args[1] !== ATLAS_LEVELS) return [];
                const bind = calls.slice(0, i).findLast((c) => c.name === 'bindTexture')!;
                return [{ texture: bind.args[1], layers: call.args[5] }];
            });
        }

        test('a new game mid-build drops the old builds and draws nothing of the old halos', () => {
            const { host, fake, renderer } = setup();
            const first = manyGroups(40);
            renderer.renderState(first);
            for (const g of first.groups) renderer.setGroupSelected(g.id, true);
            host.runFrame();
            host.runFrame();
            const built = fake.calls.filter((c) => c.name === 'copyTexSubImage3D').length;
            expect(built).toBeGreaterThan(0);
            expect(built).toBeLessThan(40);
            const [old] = atlases(fake.calls);

            const start = fake.calls.length;
            renderer.renderState(twoPieceGame());
            runUntilIdle(host);
            const after = fake.calls.slice(start);
            expect(after.some((c) => c.name === 'deleteTexture' && c.args[0] === old.texture)).toBe(true);
            expect(after.filter((c) => c.name === 'copyTexSubImage3D')).toHaveLength(0);
            const quads = quadWrites(after).map((w) => w.data);
            expect(quads.length).toBeGreaterThan(0);
            for (const quad of quads) expect(quad.every((v) => v === 0 || v === KIND_HALO)).toBe(true);
            expect(host.pendingFrames()).toBe(0);
        });

        test('a context lost mid-build rebuilds the atlas with the same layers and every wanted halo', () => {
            const { host, fake, renderer, canvas } = setup();
            const pieces = Array.from({ length: 27 }, (_, id) => makeRectPiece({ id, width: 10, height: 3000 }));
            const game = makeGameState({ pieces, groups: pieces.map((p) => group(p.id, p.id * 10)), imageUrl: null });
            renderer.renderState(game);
            runUntilIdle(host);
            expect(atlases(fake.calls).map((a) => a.layers)).toEqual([2]);

            const triples: PieceGroup[] = Array.from({ length: 9 }, (_, g) => ({
                id: 3 * g,
                pieces: new Map([0, 1, 2].map((i) => [3 * g + i, { x: 10 * i, y: 0 }])),
                position: { x: 30 * g, y: 0 },
                rotation: 0,
            }));
            renderer.renderState(makeGameState({ pieces, groups: triples, imageUrl: null }));
            for (const g of triples) renderer.setGroupSelected(g.id, true);
            host.runFrame();
            expect(fake.calls.filter((c) => c.name === 'copyTexSubImage3D').length).toBeLessThan(9);

            fake.state.lost = true;
            canvas.dispatchEvent(new Event('webglcontextlost', { cancelable: true }));
            fake.state.lost = false;
            const start = fake.calls.length;
            canvas.dispatchEvent(new Event('webglcontextrestored'));
            runUntilIdle(host);

            const after = fake.calls.slice(start);
            expect(atlases(after).map((a) => a.layers)).toEqual([2]);
            expect(after.filter((c) => c.name === 'copyTexSubImage3D')).toHaveLength(9);
            expect(host.pendingFrames()).toBe(0);
        });

        test('without halos, a selection change stops requesting frames', () => {
            vi.spyOn(console, 'error').mockImplementation(() => {});
            const { host, renderer } = setup({}, (source) => source === SILHOUETTE_FS);
            renderer.renderState(twoPieceGame());
            runUntilIdle(host);
            renderer.setGroupSelected(1, true);
            for (let i = 0; i < 3; i++) host.runFrame();
            expect(host.pendingFrames()).toBe(0);
        });

        test('before the halo programs compile, a selection change stops requesting frames', () => {
            const idle: (() => void)[] = [];
            const { host, fake, renderer } = setup({
                runInIdle: (items, work) => {
                    idle.push(() => items.forEach(work));
                    return () => {};
                },
            });
            const game = twoPieceGame();
            renderer.renderState(game);
            const strokes = idle.splice(1);
            for (const run of strokes) run();
            runUntilIdle(host);
            renderer.setGroupSelected(1, true);
            for (let i = 0; i < 3; i++) host.runFrame();
            expect(host.pendingFrames()).toBe(0);

            for (const run of idle.splice(0)) run();
            runUntilIdle(host);
            expect(fake.calls.filter((c) => c.name === 'copyTexSubImage3D')).toHaveLength(1);
            expect(host.pendingFrames()).toBe(0);
        });
    });

    describe('debug views', () => {
        type Call = { name: string; frame: number; args: unknown[]; result?: unknown };
        const DEBUG_APPEARANCE: RendererAppearance = {
            outline: 'outline',
            outlineColor: [0, 0, 0, 1],
            constantWidth: false,
            innerOutline: false,
            selectionGlowColor: [1, 1, 1, 1],
            backgroundColor: [0, 0, 0, 1],
            pieceOpacity: 1,
            debugPieces: false,
            matelessEdges: false,
        };
        const runUntilIdle = (host: FakeFrameHost) => {
            for (let i = 0; i < 50 && host.pendingFrames() > 0; i++) host.runFrame();
        };
        const lastUpload = <T extends Float32Array | Uint32Array>(calls: Call[], type: new () => T): T => {
            const isStaging = (at: number): boolean =>
                calls.slice(at + 1).find((c) => c.name === 'bufferData' || c.name === 'copyBufferSubData')?.name === 'copyBufferSubData';
            const at = calls.findLastIndex((c, i) => c.name === 'bufferData' && c.args[1] instanceof type && !isStaging(i));
            return calls[at]!.args[1] as T;
        };
        const drawnKinds = (calls: Call[]): Set<number> => {
            const vertices = lastUpload(calls, Float32Array);
            const indices = lastUpload(calls, Uint32Array);
            return new Set(Array.from(indices, (i) => vertices[i * MAIN_VERTEX_FLOATS + MAIN_ATTRIBUTES.kind.offsetFloats]));
        };
        const uploadedKinds = (calls: Call[]): Set<number> => {
            const vertices = lastUpload(calls, Float32Array);
            const kinds = new Set<number>();
            for (let i = MAIN_ATTRIBUTES.kind.offsetFloats; i < vertices.length; i += MAIN_VERTEX_FLOATS) kinds.add(vertices[i]);
            return kinds;
        };
        const debugUniform = (calls: Call[]): unknown => {
            const location = calls.findLast((c) => c.name === 'getUniformLocation' && c.args[1] === 'u_debugPieces')!.result;
            return calls.findLast((c) => c.name === 'uniform1i' && c.args[0] === location)?.args[1];
        };

        test('the mateless toggle adds and removes mateless strokes within the one draw call', () => {
            const { host, fake, renderer } = setup();
            renderer.setAppearance(DEBUG_APPEARANCE);
            renderer.renderState(twoPieceGame());
            runUntilIdle(host);
            expect(drawnKinds(fake.calls).has(KIND_MATELESS)).toBe(false);

            renderer.setAppearance({ ...DEBUG_APPEARANCE, matelessEdges: true });
            runUntilIdle(host);
            expect(drawnKinds(fake.calls).has(KIND_MATELESS)).toBe(true);
            expect(drawnKinds(fake.calls).has(KIND_DEBUG_STROKE)).toBe(false);

            renderer.setAppearance(DEBUG_APPEARANCE);
            runUntilIdle(host);
            expect(drawnKinds(fake.calls).has(KIND_MATELESS)).toBe(false);
            const frames = fake.calls.filter((c) => c.name === 'drawElements').map((c) => c.frame);
            expect(new Set(frames).size).toBe(frames.length);
        });

        test('debug pieces draws debug strokes and white fills, and shows the labels until switched off', () => {
            const { host, fake, renderer, canvas } = setup();
            renderer.setAppearance(DEBUG_APPEARANCE);
            renderer.renderState(twoPieceGame());
            runUntilIdle(host);
            expect(debugUniform(fake.calls)).toBe(0);

            renderer.setAppearance({ ...DEBUG_APPEARANCE, debugPieces: true });
            runUntilIdle(host);
            expect(drawnKinds(fake.calls).has(KIND_DEBUG_STROKE)).toBe(true);
            expect(debugUniform(fake.calls)).toBe(1);
            const table = canvas.parentElement!;
            expect([...table.querySelectorAll('[data-debug-label]')].map((l) => l.textContent).sort()).toEqual(['0', '1']);

            renderer.setAppearance(DEBUG_APPEARANCE);
            runUntilIdle(host);
            expect(drawnKinds(fake.calls).has(KIND_DEBUG_STROKE)).toBe(false);
            expect(debugUniform(fake.calls)).toBe(0);
            expect((table.querySelector('[data-debug-overlay]') as HTMLElement).style.display).toBe('none');
        });

        test('switching debug pieces back on shows the labels only once a frame has updated them', () => {
            const { host, renderer, canvas } = setup();
            renderer.setAppearance({ ...DEBUG_APPEARANCE, debugPieces: true });
            renderer.renderState(twoPieceGame());
            runUntilIdle(host);
            const overlay = canvas.parentElement!.querySelector('[data-debug-overlay]') as HTMLElement;
            expect(overlay.style.display).not.toBe('none');
            renderer.setAppearance(DEBUG_APPEARANCE);
            runUntilIdle(host);
            expect(overlay.style.display).toBe('none');

            renderer.setAppearance({ ...DEBUG_APPEARANCE, debugPieces: true });
            expect(overlay.style.display).toBe('none');
            runUntilIdle(host);
            expect(overlay.style.display).not.toBe('none');
        });

        test('with both toggles off, no debug vertices, indices or overlay exist', () => {
            const { host, fake, renderer, canvas } = setup();
            renderer.setAppearance({ ...DEBUG_APPEARANCE, pieceOpacity: 0.5 });
            renderer.renderState(twoPieceGame());
            runUntilIdle(host);

            const kinds = uploadedKinds(fake.calls);
            expect(kinds.has(KIND_MATELESS) || kinds.has(KIND_DEBUG_STROKE)).toBe(false);
            expect(canvas.parentElement!.querySelector('[data-debug-overlay]')).toBeNull();
        });

        test('debug strokes switched on before the strokes are built appear once they are', () => {
            const idle: (() => void)[] = [];
            const { host, fake, renderer } = setup({
                runInIdle: (items, work) => {
                    idle.push(() => items.forEach(work));
                    return () => {};
                },
            });
            renderer.setAppearance({ ...DEBUG_APPEARANCE, debugPieces: true, matelessEdges: true });
            renderer.renderState(twoPieceGame());
            runUntilIdle(host);
            expect(drawnKinds(fake.calls).has(KIND_DEBUG_STROKE)).toBe(false);

            for (const run of idle.splice(0)) run();
            runUntilIdle(host);
            const kinds = drawnKinds(fake.calls);
            expect(kinds.has(KIND_DEBUG_STROKE) && kinds.has(KIND_MATELESS)).toBe(true);
        });

        test('a restored context re-uploads the debug strokes', () => {
            const { host, fake, renderer, canvas } = setup();
            renderer.setAppearance({ ...DEBUG_APPEARANCE, matelessEdges: true });
            renderer.renderState(twoPieceGame());
            runUntilIdle(host);

            fake.state.lost = true;
            canvas.dispatchEvent(new Event('webglcontextlost', { cancelable: true }));
            fake.state.lost = false;
            const start = fake.calls.length;
            canvas.dispatchEvent(new Event('webglcontextrestored'));
            runUntilIdle(host);

            expect(drawnKinds(fake.calls.slice(start)).has(KIND_MATELESS)).toBe(true);
        });
    });

    describe('pieces without a fill', () => {
        const runUntilIdle = (host: FakeFrameHost) => {
            for (let i = 0; i < 50 && host.pendingFrames() > 0; i++) host.runFrame();
        };
        const APPEARANCE: RendererAppearance = {
            outline: 'outline',
            outlineColor: [0, 0, 0, 1],
            constantWidth: false,
            innerOutline: true,
            selectionGlowColor: [1, 1, 1, 1],
            backgroundColor: [0, 0, 0, 1],
            pieceOpacity: 1,
            debugPieces: false,
            matelessEdges: false,
        };
        const unfillableGame = (): GameState => {
            const broken = makeRectPiece({ id: 2 });
            broken.edges[0] = { ...broken.edges[0], path: 'X 1 2' };
            const pieces = [makeRectPiece({ id: 0 }), makeOutlinePiece(1, combOutline(300)), broken];
            return makeGameState({ pieces, groups: [group(0, 0), group(1, 200), group(2, 900)], imageUrl: null });
        };
        const watchWarnings = () => vi.spyOn(console, 'warn').mockImplementation(() => {});

        test('a comb-shaped piece and one whose fill build throws install and draw, with one warning per game', () => {
            const onFillsOmitted = vi.fn();
            const { host, renderer, drawFrames } = setup({ onFillsOmitted });
            const warn = watchWarnings();
            renderer.setAppearance(APPEARANCE);
            const game = unfillableGame();
            renderer.renderState(game);
            runUntilIdle(host);
            renderer.renderState({ ...game, groups: [group(0, 10), group(1, 200), group(2, 900)] });
            runUntilIdle(host);

            expect(drawFrames().length).toBeGreaterThan(0);
            const store = renderer['game']!.store;
            expect(store.fillIndices(0)!.length).toBeGreaterThan(0);
            expect(store.fillIndices(1)).toHaveLength(0);
            expect(store.fillIndices(2)).toHaveLength(0);
            expect(warn).toHaveBeenCalledTimes(1);
            expect(String(warn.mock.calls[0][0])).toMatch(/\b2 pieces\b/);
            expect(warn.mock.calls[0][1]).toBeInstanceOf(Error);
            expect(onFillsOmitted.mock.calls).toEqual([[{ skipped: 1, errored: 1, error: warn.mock.calls[0][1] }]]);
        });

        test('each installed game that draws pieces without a fill reports it once, so a second such game reports again', () => {
            const onFillsOmitted = vi.fn();
            const { host, renderer } = setup({ onFillsOmitted });
            watchWarnings();
            renderer.renderState(unfillableGame());
            runUntilIdle(host);
            expect(onFillsOmitted).toHaveBeenCalledTimes(1);

            renderer.renderState(twoPieceGame());
            runUntilIdle(host);
            expect(onFillsOmitted).toHaveBeenCalledTimes(1);

            renderer.renderState(unfillableGame());
            runUntilIdle(host);
            expect(onFillsOmitted).toHaveBeenCalledTimes(2);
        });

        test('pieces without a fill get their halos under the Shadow preset and show in the debug views', () => {
            const { host, fake, renderer, drawFrames } = setup();
            watchWarnings();
            renderer.setAppearance({ ...APPEARANCE, outline: 'shadow' });
            renderer.renderState(unfillableGame());
            renderer.setGroupSelected(1, true);
            renderer.setGroupSelected(2, true);
            runUntilIdle(host);
            renderer.setAppearance({ ...APPEARANCE, outline: 'shadow', debugPieces: true, matelessEdges: true });
            runUntilIdle(host);

            expect(renderer['game']!.halosUnavailable).toBe(false);
            expect(fake.calls.filter((c) => c.name === 'copyTexSubImage3D').length).toBeGreaterThanOrEqual(3);
            expect(drawFrames().length).toBeGreaterThan(1);
        });

        test('an error thrown while triangulating is logged with the one warning', () => {
            const onFillsOmitted = vi.fn();
            const { host, renderer } = setup({ onFillsOmitted });
            const warn = watchWarnings();
            const error = new RangeError('Maximum call stack size exceeded');
            vi.mocked(earcut).mockImplementationOnce(() => {
                throw error;
            });
            renderer.renderState(twoPieceGame());
            runUntilIdle(host);

            expect(warn).toHaveBeenCalledTimes(1);
            expect(warn.mock.calls[0]).toEqual([expect.stringMatching(/\b1 piece\b/), error]);
            expect(onFillsOmitted.mock.calls).toEqual([[{ skipped: 0, errored: 1, error }]]);
        });

        test('a normal game logs no warning, even with a degenerate sliver earcut leaves without triangles', () => {
            const { host, renderer, drawFrames } = setup();
            const warn = watchWarnings();
            const sliver = makeOutlinePiece(1, [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 20, y: 0 }], 3);
            renderer.renderState(makeGameState({ pieces: [makeRectPiece({ id: 0 }), sliver], groups: [group(0, 0), group(1, 200)], imageUrl: null }));
            runUntilIdle(host);

            expect(renderer['game']!.store.fillIndices(1)).toHaveLength(0);
            expect(drawFrames().length).toBeGreaterThan(0);
            expect(warn).not.toHaveBeenCalled();
        });

        test('a game whose pieces have non-finite geometry fails to install', () => {
            const { renderer } = setup();
            const { pieces } = runGeneration({
                cutStyle: 'composable',
                gridSize: { cols: 2, rows: 2 },
                imageSize: { width: 400, height: 300 },
                seed: 3,
                composableConfig: {
                    baseCutGenerator: 'venn',
                    baseCutConfig: { leftCenter: { x: 150, y: 150 }, rightCenter: { x: 250, y: 150 }, rightRadius: 80 },
                    tabGenerator: 'none',
                    tabConfig: {},
                },
                tabDebug: false,
            });
            expect(pieces.some((p) => !Number.isFinite(p.bounds.minX))).toBe(true);
            const game = makeGameState({ pieces, groups: pieces.map((p, i) => group(p.id, 1000 * i)), imageUrl: null });

            expect(() => renderer.renderState(game)).toThrow(/non-finite geometry/);
        });

        const denseLinkGame = (): GameState => {
            const { pieces } = runGeneration({
                cutStyle: 'composable',
                gridSize: { cols: 55, rows: 4 },
                imageSize: { width: 204, height: 71 },
                seed: 97109,
                composableConfig: {
                    baseCutGenerator: 'sine',
                    baseCutConfig: { ha: 0.029, hf: 78, va: 0.5, vf: 20 },
                    tabGenerator: 'none',
                    tabConfig: {},
                },
                tabDebug: false,
            });
            return makeGameState({ pieces, groups: pieces.map((p, i) => group(p.id, 1000 * i)), imageUrl: null });
        };
        const pointInside = (mesh: PieceMesh, x: number): { x: number; y: number } => {
            const { minX, minY, maxX, maxY } = mesh.bounds;
            for (let i = 1; i < 40; i++) {
                for (let j = 1; j < 40; j++) {
                    const px = minX + ((maxX - minX) * i) / 40;
                    const py = minY + ((maxY - minY) * j) / 40;
                    if (insideEvenOdd(mesh.loops, px, py)) return { x: x + px, y: py };
                }
            }
            throw new Error('no interior point found');
        };

        test('once the fill build has used its budget, the remaining pieces get no fill and are never triangulated', () => {
            let clock = 0;
            const onFillsOmitted = vi.fn();
            const { host, renderer } = setup({ now: () => (clock += 600), onFillsOmitted });
            const game = denseLinkGame();
            const warn = watchWarnings();
            vi.mocked(earcut).mockClear();
            renderer.renderState(game);
            runUntilIdle(host);

            const scene = renderer['game']!.scene;
            const meshes = game.pieces.map((p) => scene.meshFor(p.id)!);
            const filled = meshes.filter((m) => !m.fillOmitted);
            expect(filled.map((m) => m.pieceId)).toEqual(game.pieces.slice(0, 3).map((p) => p.id));
            expect(meshes.slice(3).every((m) => m.fillOmitted && m.loops.length > 0)).toBe(true);
            const groups = filled.reduce((n, m) => n + outlineGroups(m.loops).length, 0);
            expect(vi.mocked(earcut)).toHaveBeenCalledTimes(groups);
            expect(renderer.pieceIdAtPoint(pointInside(meshes[10], 10_000))).toBe(meshes[10].pieceId);
            expect(warn).toHaveBeenCalledTimes(1);
            expect(String(warn.mock.calls[0][0])).toContain(`${game.pieces.length - 3} pieces`);
            expect(String(warn.mock.calls[0][0])).toContain(`fill budget ran out after 3 of ${game.pieces.length} pieces`);
            expect(onFillsOmitted.mock.calls).toEqual([
                [{ skipped: game.pieces.length - 3, errored: 0, budgetExhaustedAfter: 3 }],
            ]);
            expect(onFillsOmitted.mock.calls[0][0]).not.toHaveProperty('error');
        });

        test('a normal game whose clock stays within the budget fills every piece', () => {
            const onFillsOmitted = vi.fn();
            const { host, renderer } = setup({ now: () => 0, onFillsOmitted });
            const warn = watchWarnings();
            const game = twoPieceGame();
            renderer.renderState(game);
            runUntilIdle(host);

            expect(game.pieces.every((p) => !renderer['game']!.scene.meshFor(p.id)!.fillOmitted)).toBe(true);
            expect(warn).not.toHaveBeenCalled();
            expect(onFillsOmitted).not.toHaveBeenCalled();
        });

        test('hit-testing finds a comb-shaped piece by its outline', () => {
            const { host, renderer } = setup();
            watchWarnings();
            renderer.renderState(unfillableGame());
            runUntilIdle(host);

            expect(renderer.pieceIdAtPoint({ x: 200.5, y: 10 })).toBe(1);
            expect(renderer.pieceIdAtPoint({ x: 201.5, y: 10 })).toBeNull();
        });
    });
});
