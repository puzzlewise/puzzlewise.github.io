import type { GameState, Piece, Point, Size } from '../../model/types.js';
import { solvedPiecePosition } from '../../model/helpers.js';
import type { RendererAppearance } from '../appearance.js';
import { parseCssColor } from '../css-color.js';
import type { Renderer } from '../types.js';
import { markPuzzleTable } from '../puzzle-table.js';
import { TransitionController, type ViewportValue } from './animation.js';
import { createDebugOverlay, type DebugOverlay } from './debug-overlay.js';
import { addDebugStrokes, assembleIndices, drawPasses, type DrawRun, silhouetteIndices } from './draw-list.js';
import { GeometryStore } from './geometry-store.js';
import {
    type AtlasPlan,
    AtlasTooLargeError,
    type Bounds,
    groupSilhouetteBounds,
    planAtlas,
    silhouetteBounds,
    silhouetteStroke,
    slotSize,
} from './halo-atlas-plan.js';
import {
    createHaloPrograms,
    deleteHaloPrograms,
    HaloAtlas,
    type HaloPrograms,
} from './halo-gl.js';
import { HALO_STATES, haloSteps } from './halo-recipe.js';
import type { HaloSlots, HaloSource } from './halo-slots.js';
import { ContextLossMonitor, type ContextEvent } from './context-loss.js';
import { FrameScheduler } from './frame-scheduler.js';
import { createGl, createProgram, onContextLoss, ShaderBuildError } from './gl-context.js';
import { hitTest } from './hit-test.js';
import { PhotoLoader } from './photo-loader.js';
import { watchDevicePixelRatio } from './pixel-ratio.js';
import { sliceUv, textureSizeFor } from './photo-mapping.js';
import { CLIP_TEXTURE_WIDTH } from './corner-clip.js';
import { buildPieceFill, buildPieceStrokes, emptyPieceMesh, FLATTEN_TOLERANCE_WORLD, type PieceMesh } from './piece-mesh.js';
import {
    appearanceDirt,
    clientToCanvas,
    type Dirt,
    gameIdentity,
    type GameIdentity,
    groupStateDirt,
    haloKey,
    haloState,
    NO_DIRT,
    sameGame,
    sceneDirt,
} from './render-plan.js';
import { Scene, TRANSFORM_STRIDE } from './scene.js';
import { weldSeams } from './seam-weld.js';
import {
    CLIP_TEXTURE_UNIT,
    HALO_TEXTURE_UNIT,
    HELD_FS,
    HELD_VS,
    MAIN_ATTRIBUTES,
    MAIN_FS,
    MAIN_UNIFORMS,
    MAIN_VERTEX_FLOATS,
    MAIN_VS,
    PHOTO_TEXTURE_UNIT,
    TRANSFORM_TEXELS_PER_SLOT,
    TRANSFORM_TEXTURE_UNIT,
    TRANSFORM_TEXTURE_WIDTH,
} from './shaders.js';
import { OUTLINE_HALF_WIDTH } from './stroke-mesh.js';

export type IdleScheduler = <T>(items: readonly T[], work: (item: T) => void) => () => void;

export type HalosUnavailableKind = 'halo-shader' | 'halo-atlas';

export interface FillsOmitted {
    skipped: number;
    errored: number;
    error?: unknown;
    budgetExhaustedAfter?: number;
}

export interface WebGlRendererOptions {
    runInIdle: IdleScheduler;
    onContextEvent: (event: ContextEvent) => void;
    onRestoreFailed: (error: ShaderBuildError) => void;
    onHalosUnavailable: (kind: HalosUnavailableKind) => void;
    onFillsOmitted: (omitted: FillsOmitted) => void;
    now?: () => number;
}

const HALO_BUDGET_MS = 4;
const FILL_BUDGET_MS = 2000;

const DEFAULT_APPEARANCE: RendererAppearance = {
    outline: 'outline',
    outlineColor: [8 / 255, 8 / 255, 8 / 255, 1],
    constantWidth: false,
    innerOutline: false,
    selectionGlowColor: [200 / 255, 191 / 255, 1, 1],
    backgroundColor: [26 / 255, 26 / 255, 26 / 255, 1],
    pieceOpacity: 1,
    debugPieces: false,
    matelessEdges: false,
};

const ALL_DIRT: Readonly<Dirt> = { vertices: true, indices: true, transforms: true, halos: true, frame: true };

type UniformLocations = Record<keyof typeof MAIN_UNIFORMS, WebGLUniformLocation | null>;

interface PieceProgram {
    program: WebGLProgram;
    uniforms: UniformLocations;
}

interface GlResources {
    plainProgram: PieceProgram;
    heldProgram: PieceProgram | null;
    heldProgramFailed: boolean;
    vao: WebGLVertexArrayObject;
    vertexBuffer: WebGLBuffer;
    indexBuffer: WebGLBuffer;
    haloStagingBuffer: WebGLBuffer;
    photoTexture: WebGLTexture;
    emptyHaloTexture: WebGLTexture;
    transformTexture: WebGLTexture | null;
    transformRows: number;
    clipTexture: WebGLTexture | null;
    indexCount: number;
    drawRuns: DrawRun[];
    haloPrograms: HaloPrograms | null;
    halos: HaloAtlas | null;
    haloLayout: number;
}

interface Game {
    identity: GameIdentity;
    state: GameState;
    scene: Scene;
    store: GeometryStore;
    strokesReady: boolean;
    cancelStrokes: () => void;
    solvedFills: Bounds;
    haloLayers: number;
    halosUnavailable: boolean;
}

export class WebGlRenderer implements Renderer {
    private readonly contextLoss: ContextLossMonitor;
    private readonly runInIdle: IdleScheduler;
    private readonly onRestoreFailed: (error: ShaderBuildError) => void;
    private readonly onHalosUnavailable: (kind: HalosUnavailableKind) => void;
    private readonly onFillsOmitted: (omitted: FillsOmitted) => void;
    private readonly now: () => number;
    private table: HTMLDivElement | null = null;
    private canvas: HTMLCanvasElement | null = null;
    private gl: WebGL2RenderingContext | null = null;
    private res: GlResources | null = null;
    private game: Game | null = null;
    private appearance: RendererAppearance = DEFAULT_APPEARANCE;
    private viewport: ViewportValue = { scale: 1, offsetX: 0, offsetY: 0 };
    private cssSize: Size = { width: 1, height: 1 };
    private dirty: Dirt = { ...NO_DIRT };
    private resizeObserver: ResizeObserver | null = null;
    private stopPixelRatioWatch: (() => void) | null = null;
    private disposeContextLoss: (() => void) | null = null;
    private photo: HTMLImageElement | null = null;
    private photoPixels: TexImageSource | null = null;
    private photoDirty = false;
    private indexScratch: Uint32Array | undefined;
    private halosUnavailable = false;
    private cancelHaloCompile: (() => void) | null = null;
    private debugOverlay: DebugOverlay | null = null;
    private readonly photos = new PhotoLoader((image) => this.setPhoto(image));
    private readonly transitions = new TransitionController({
        viewport: (value) => {
            this.viewport = value;
            this.markDirty({ frame: true });
        },
        rotation: (groupId, deg, pivotLocal) => this.overrideRotation(groupId, deg, pivotLocal),
    });
    private readonly frames = new FrameScheduler(window, {
        draw: (inFrame) => this.drawIfDirty(inFrame),
        tick: (now) => this.transitions.tick(now),
    });

    constructor(options: WebGlRendererOptions) {
        this.runInIdle = options.runInIdle;
        this.onRestoreFailed = options.onRestoreFailed;
        this.onHalosUnavailable = options.onHalosUnavailable;
        this.onFillsOmitted = options.onFillsOmitted;
        this.now = options.now ?? (() => performance.now());
        this.contextLoss = new ContextLossMonitor(options.onContextEvent, this.now);
    }

    init(container: HTMLElement): void {
        const table = document.createElement('div');
        markPuzzleTable(table);
        table.style.position = 'relative';
        table.style.width = '100%';
        table.style.height = '100%';
        table.style.overflow = 'hidden';
        table.style.touchAction = 'none';
        const canvas = document.createElement('canvas');
        canvas.style.display = 'block';
        canvas.style.width = '100%';
        canvas.style.height = '100%';
        table.appendChild(canvas);
        container.appendChild(table);

        try {
            this.gl = createGl(canvas);
            this.table = table;
            this.canvas = canvas;
            this.disposeContextLoss = onContextLoss(canvas, {
                lost: () => this.handleContextLost(),
                restored: () => this.handleContextRestored(),
            });
            if (!this.createResources()) this.handleContextLost();
        } catch (error) {
            this.disposeContextLoss?.();
            this.disposeContextLoss = null;
            this.gl = null;
            this.table = null;
            this.canvas = null;
            table.remove();
            throw error;
        }

        this.resizeObserver = new ResizeObserver(() => this.resize());
        this.resizeObserver.observe(table);
        this.stopPixelRatioWatch = watchDevicePixelRatio(() => this.resize());
        this.resize();
    }

    renderState(gameState: GameState): void {
        if (!this.table) return;
        const identity = gameIdentity(gameState);
        const game = this.game;
        if (!game || !sameGame(game.identity, identity)) {
            this.installGame(gameState, identity);
            return;
        }
        game.state = gameState;
        for (const groupId of this.transitions.takeSettledRotations()) game.scene.setRotationOverride(groupId, 0, null);
        this.markDirty(sceneDirt(game.scene.sync(gameState)), true);
    }

    bringGroupToFront(groupId: number): void {
        const game = this.game;
        if (!game) return;
        game.scene.bringToFront(groupId);
        this.markDirty(sceneDirt(game.scene.sync(game.state)));
    }

    groupOrder(): readonly number[] {
        return [...(this.game?.scene.orderedGroupIds() ?? [])];
    }

    setGroupOrder(order: readonly number[]): void {
        const game = this.game;
        if (!game) return;
        game.scene.setOrder(order);
        this.markDirty(sceneDirt(game.scene.sync(game.state)));
    }

    setViewportTransform(scale: number, offsetX: number, offsetY: number): void {
        this.transitions.setViewport({ scale, offsetX, offsetY });
    }

    transitionViewport(scale: number, offsetX: number, offsetY: number): Promise<void> {
        const done = this.transitions.transitionViewport(
            this.viewport,
            { scale, offsetX, offsetY },
            performance.now(),
        );
        this.frames.drawNextFrame();
        return done;
    }

    animateGroupRotation(groupId: number, toDeg: number, pivotLocal: Point): Promise<void> {
        const fromDeg = this.game?.scene.groupRotation(groupId);
        if (fromDeg === undefined) return Promise.resolve();
        const done = this.transitions.animateGroupRotation(groupId, fromDeg, toDeg, pivotLocal, performance.now());
        this.frames.drawNextFrame();
        return done;
    }

    setGroupDragging(groupId: number, dragging: boolean): void {
        this.setGroupFlag(groupId, (scene) => scene.setDragging(groupId, dragging));
    }

    setGroupSelected(groupId: number, selected: boolean): void {
        this.setGroupFlag(groupId, (scene) => scene.setSelected(groupId, selected));
    }

    setGroupHeld(groupId: number, color: string | null): void {
        if (!this.game?.scene.setHeld(groupId, color === null ? null : parseCssColor(color))) return;
        this.markDirty({ indices: true, transforms: true, frame: true });
    }

    setAppearance(appearance: RendererAppearance): void {
        const dirt = appearanceDirt(this.appearance, appearance);
        this.appearance = appearance;
        this.markDirty(dirt);
    }

    pieceIdAtPoint(clientPoint: Point): number | null {
        if (!this.game || !this.canvas) return null;
        const local = clientToCanvas(clientPoint, this.canvas.getBoundingClientRect(), this.cssSize);
        return hitTest(this.game.scene, local, this.viewport);
    }

    photoSettled(): Promise<'loaded' | 'failed'> {
        return this.photos.settled();
    }

    prefetchPhoto(url: string): void {
        this.photos.prefetch(url);
    }

    destroy(): void {
        this.frames.cancel();
        this.cancelHaloCompile?.();
        this.cancelHaloCompile = null;
        this.resizeObserver?.disconnect();
        this.resizeObserver = null;
        this.stopPixelRatioWatch?.();
        this.stopPixelRatioWatch = null;
        this.disposeContextLoss?.();
        this.disposeContextLoss = null;
        this.game?.cancelStrokes();
        this.game = null;
        this.transitions.dispose();
        this.photos.dispose();
        this.photo = null;
        this.photoPixels = null;
        this.photoDirty = false;
        this.indexScratch = undefined;
        this.dirty = { ...NO_DIRT };
        this.deleteResources();
        this.gl?.getExtension('WEBGL_lose_context')?.loseContext();
        this.contextLoss.dispose();
        this.debugOverlay?.destroy();
        this.debugOverlay = null;
        this.table?.remove();
        this.table = null;
        this.canvas = null;
        this.gl = null;
    }

    private installGame(state: GameState, identity: GameIdentity): void {
        this.game?.cancelStrokes();
        this.transitions.newGame();
        this.photos.load(state.imageUrl);
        if (this.res) this.dropHalos(this.res);

        const meshes = buildFills(state.pieces, this.now, this.onFillsOmitted);
        const scene = new Scene(meshes, state);
        const store = new GeometryStore(state.pieces, (id) => scene.slotOfPiece(id), 2 * state.pieces.length + 16);
        const welded = weldSeams(state.pieces, meshes);
        for (const mesh of meshes) store.addFill(mesh, welded.get(mesh.pieceId));
        const game: Game = {
            identity,
            state,
            scene,
            store,
            strokesReady: meshes.length === 0,
            cancelStrokes: () => {},
            solvedFills: silhouetteBounds(
                meshes.map((mesh, i) => ({
                    bounds: mesh.bounds,
                    ...solvedPiecePosition(state.pieces[i]),
                })),
                false,
            ),
            haloLayers: 1,
            halosUnavailable: false,
        };
        this.game = game;
        this.markDirty(ALL_DIRT);

        let built = 0;
        game.cancelStrokes = this.runInIdle(meshes, (mesh) => {
            store.addStrokes(mesh, buildPieceStrokes(mesh));
            if (++built < meshes.length) return;
            game.strokesReady = true;
            this.markDirty({ vertices: true, indices: true, frame: true });
        });
    }

    private setGroupFlag(groupId: number, set: (scene: Scene) => void): void {
        const game = this.game;
        if (!game) return;
        const before = game.scene.groupState(groupId);
        set(game.scene);
        this.markDirty(groupStateDirt(before, game.scene.groupState(groupId), this.appearance));
    }

    private overrideRotation(groupId: number, deg: number, pivotLocal: Point): void {
        const game = this.game;
        if (!game) return;
        game.scene.setRotationOverride(groupId, deg, pivotLocal);
        this.markDirty({ transforms: true, frame: true });
    }

    private setPhoto(image: HTMLImageElement | null): void {
        this.photo = image;
        this.photoPixels = null;
        this.photoDirty = true;
        this.markDirty({ frame: true });
    }

    private markDirty(dirt: Partial<Dirt>, afterTask = false): void {
        const d = this.dirty;
        d.vertices ||= dirt.vertices ?? false;
        d.indices ||= dirt.indices ?? false;
        d.transforms ||= dirt.transforms ?? false;
        d.halos ||= dirt.halos ?? false;
        d.frame ||= dirt.frame ?? false;
        if (!d.frame && !d.halos) return;
        if (afterTask) this.frames.drawAfterTask();
        else this.frames.drawNextFrame();
    }

    private drawIfDirty(inFrame: boolean): void {
        const { gl, res, game } = this;
        if (this.contextLoss.isLost || !gl || !res) return;
        if (!this.dirty.frame) {
            if (inFrame && game?.strokesReady && (this.dirty.halos || res.halos?.pending)) {
                this.updateHalos(gl, res, game, true);
                if (this.dirty.frame || res.halos?.pending) this.frames.drawNextFrame();
            }
            return;
        }
        this.upload(gl, res, inFrame);
        this.draw(gl, res);
        if (this.appearance.debugPieces && game && this.table) {
            this.debugOverlay ??= createDebugOverlay(this.table);
            this.debugOverlay.update(game.scene, this.viewport);
        }
        this.debugOverlay?.setVisible(this.appearance.debugPieces);
        this.dirty = { ...NO_DIRT };
        if (res.halos?.pending) this.frames.drawNextFrame();
    }

    private resize(): void {
        const { table, canvas } = this;
        if (!table || !canvas) return;
        const width = Math.max(1, table.clientWidth);
        const height = Math.max(1, table.clientHeight);
        const ratio = window.devicePixelRatio || 1;
        const backingWidth = Math.max(1, Math.round(width * ratio));
        const backingHeight = Math.max(1, Math.round(height * ratio));
        this.cssSize = { width, height };
        if (canvas.width === backingWidth && canvas.height === backingHeight) {
            this.markDirty({ frame: true });
            return;
        }
        canvas.width = backingWidth;
        canvas.height = backingHeight;
        this.dirty.frame = true;
        this.drawIfDirty(false);
    }

    private createResources(): boolean {
        const gl = this.gl!;
        const plainProgram = createPieceProgram(gl, MAIN_VS, MAIN_FS);
        if (!plainProgram) return false;

        const vao = gl.createVertexArray();
        const vertexBuffer = gl.createBuffer();
        const indexBuffer = gl.createBuffer();
        const haloStagingBuffer = gl.createBuffer();
        gl.bindVertexArray(vao);
        gl.bindBuffer(gl.ARRAY_BUFFER, vertexBuffer);
        for (const { location, size, offsetFloats } of Object.values(MAIN_ATTRIBUTES)) {
            gl.enableVertexAttribArray(location);
            gl.vertexAttribPointer(location, size, gl.FLOAT, false, MAIN_VERTEX_FLOATS * 4, offsetFloats * 4);
        }
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, indexBuffer);
        gl.bindVertexArray(null);

        const photoTexture = gl.createTexture();
        const emptyHaloTexture = gl.createTexture();
        gl.activeTexture(gl.TEXTURE0 + HALO_TEXTURE_UNIT);
        gl.bindTexture(gl.TEXTURE_2D_ARRAY, emptyHaloTexture);
        gl.texStorage3D(gl.TEXTURE_2D_ARRAY, 1, gl.RGBA8, 1, 1, 1);
        if (gl.isContextLost()) return false;

        this.res = {
            plainProgram,
            heldProgram: null,
            heldProgramFailed: false,
            vao,
            vertexBuffer,
            indexBuffer,
            haloStagingBuffer,
            photoTexture,
            emptyHaloTexture,
            transformTexture: null,
            transformRows: 0,
            clipTexture: null,
            indexCount: 0,
            drawRuns: [],
            haloPrograms: null,
            halos: null,
            haloLayout: -1,
        };
        this.photoDirty = true;
        this.markDirty(ALL_DIRT);
        const res = this.res;
        this.cancelHaloCompile?.();
        this.cancelHaloCompile = this.runInIdle([res], (target) => this.compileHaloPrograms(target));
        return true;
    }

    private compileHaloPrograms(res: GlResources): void {
        const gl = this.gl;
        if (!gl || res !== this.res || res.haloPrograms || this.halosUnavailable) return;
        try {
            res.haloPrograms = createHaloPrograms(gl);
        } catch (error) {
            if (!(error instanceof ShaderBuildError)) throw error;
            this.halosUnavailable = true;
            // eslint-disable-next-line no-console
            console.error('Halo shaders failed to build; drawing without shadows and glow', error, error.log);
            this.onHalosUnavailable('halo-shader');
            return;
        }
        if (res.haloPrograms) this.markDirty({ halos: true, frame: true });
    }

    private deleteResources(): void {
        const { gl, res } = this;
        this.res = null;
        if (!gl || !res || gl.isContextLost()) return;
        gl.deleteProgram(res.plainProgram.program);
        if (res.heldProgram) gl.deleteProgram(res.heldProgram.program);
        gl.deleteVertexArray(res.vao);
        gl.deleteBuffer(res.vertexBuffer);
        gl.deleteBuffer(res.indexBuffer);
        gl.deleteBuffer(res.haloStagingBuffer);
        gl.deleteTexture(res.photoTexture);
        gl.deleteTexture(res.emptyHaloTexture);
        if (res.transformTexture) gl.deleteTexture(res.transformTexture);
        if (res.clipTexture) gl.deleteTexture(res.clipTexture);
        res.halos?.dispose();
        if (res.haloPrograms) deleteHaloPrograms(gl, res.haloPrograms);
    }

    private dropHalos(res: GlResources): void {
        res.halos?.dispose();
        res.halos = null;
        res.haloLayout = -1;
    }

    private handleContextLost(): void {
        this.res = null;
        this.contextLoss.lost();
    }

    private handleContextRestored(): void {
        if (!this.contextLoss.canRestore) {
            this.contextLoss.restoredLate();
            return;
        }
        const restoredAt = this.now();
        let created: boolean;
        try {
            created = this.createResources();
        } catch (error) {
            if (!(error instanceof ShaderBuildError)) throw error;
            this.contextLoss.stop();
            this.onRestoreFailed(error);
            return;
        }
        if (!created) return;
        this.contextLoss.restored(() => this.drawIfDirty(false), restoredAt);
    }

    private upload(gl: WebGL2RenderingContext, res: GlResources, inFrame: boolean): void {
        if (this.photoDirty) this.uploadPhoto(gl, res);
        const game = this.game;
        const dirty = this.dirty;
        if (!game) return;
        if (dirty.indices && addDebugStrokes(game.store, drawPasses(this.appearance, game.strokesReady))) {
            dirty.vertices = true;
        }
        if (dirty.vertices) {
            gl.bindBuffer(gl.ARRAY_BUFFER, res.vertexBuffer);
            gl.bufferData(gl.ARRAY_BUFFER, game.store.vertices(), gl.STATIC_DRAW);
            this.uploadClipRecords(gl, res, game.store.clipRecords());
        }
        if (dirty.transforms) this.uploadTransforms(gl, res, game.scene.pieceTransforms());
        if (game.strokesReady) this.updateHalos(gl, res, game, inFrame);
        if (dirty.indices) {
            const passes = drawPasses(this.appearance, game.strokesReady);
            const halos = res.halos;
            const store = game.store;
            const haloIndices = halos
                ? (groupId: number) => halos.slots.slotsOf(groupId).map((index) => store.haloIndices(index))
                : undefined;
            const indices = assembleIndices(game.scene, store, passes, this.indexScratch, haloIndices, res.drawRuns);
            if (indices.buffer !== this.indexScratch?.buffer) this.indexScratch = indices;
            gl.bindVertexArray(res.vao);
            gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.DYNAMIC_DRAW);
            gl.bindVertexArray(null);
            res.indexCount = indices.length;
        }
    }

    private updateHalos(gl: WebGL2RenderingContext, res: GlResources, game: Game, inFrame: boolean): void {
        let atlas = res.halos;
        if (!atlas && !this.halosUnavailable && !game.halosUnavailable) {
            atlas = this.createHalos(gl, res, game);
            if (atlas) this.dirty.halos = true;
        }
        if (!atlas) {
            this.dirty.halos = false;
            return;
        }
        if (this.dirty.halos) {
            this.syncHalos(game, atlas.slots);
            this.dirty.halos = false;
        }
        if (inFrame && atlas.pending && res.transformTexture) {
            gl.activeTexture(gl.TEXTURE0 + TRANSFORM_TEXTURE_UNIT);
            gl.bindTexture(gl.TEXTURE_2D, res.transformTexture);
            atlas.buildPending(HALO_BUDGET_MS);
        }
        if (atlas.slots.layoutRevision !== res.haloLayout) {
            res.haloLayout = atlas.slots.layoutRevision;
            this.dirty.indices = true;
            this.dirty.frame = true;
        }
        const changed = atlas.slots.takeChangedSlots();
        if (changed.length > 0) this.copyChangedHaloQuads(gl, res, game, atlas, changed);
    }

    private copyChangedHaloQuads(
        gl: WebGL2RenderingContext, res: GlResources, game: Game, atlas: HaloAtlas, changed: readonly number[],
    ): void {
        const { store } = game;
        const quads = changed.map((index) => {
            store.writeHalo(index, atlas.slots.quad(index));
            return store.haloVertices(index);
        });
        const staging = new Float32Array(quads.reduce((length, quad) => length + quad.length, 0));
        let at = 0;
        const from = quads.map((quad) => {
            const offset = at;
            staging.set(quad, offset);
            at += quad.length;
            return offset * Float32Array.BYTES_PER_ELEMENT;
        });
        gl.bindBuffer(gl.COPY_READ_BUFFER, res.haloStagingBuffer);
        gl.bufferData(gl.COPY_READ_BUFFER, staging, gl.STREAM_DRAW);
        gl.bindBuffer(gl.COPY_WRITE_BUFFER, res.vertexBuffer);
        quads.forEach((quad, i) => {
            gl.copyBufferSubData(gl.COPY_READ_BUFFER, gl.COPY_WRITE_BUFFER, from[i]!, quad.byteOffset, quad.byteLength);
        });
        gl.bindBuffer(gl.COPY_READ_BUFFER, null);
        gl.bindBuffer(gl.COPY_WRITE_BUFFER, null);
        this.dirty.frame = true;
    }

    private createHalos(gl: WebGL2RenderingContext, res: GlResources, game: Game): HaloAtlas | null {
        const programs = res.haloPrograms;
        if (!programs) return null;
        const { scene } = game;
        const source = this.haloSource(game);
        const groups = scene.orderedGroupIds().map((id) => ({ id, ...slotSize(source.layout(id)!.fills) }));
        let plan: AtlasPlan;
        try {
            plan = planAtlas(groups, slotSize(game.solvedFills), game.haloLayers);
        } catch (error) {
            if (!(error instanceof AtlasTooLargeError)) throw error;
            game.halosUnavailable = true;
            // eslint-disable-next-line no-console
            console.warn('Halo atlas does not fit; drawing without shadows and glow', error);
            this.onHalosUnavailable('halo-atlas');
            return null;
        }
        game.haloLayers = plan.layers;
        res.halos = new HaloAtlas(gl, programs, source, {
            plan,
            capacity: game.store.haloCapacity,
            vertexBuffer: res.vertexBuffer,
        });
        res.haloLayout = -1;
        return res.halos;
    }

    private haloSource(game: Game): HaloSource {
        const { scene, store } = game;
        const bounds = (groupId: number, stroke: boolean) => {
            const layout = scene.groupLayout(groupId);
            const ref = layout[0];
            if (!ref) return null;
            const pieces = layout.map(({ id, x, y }) => ({
                bounds: scene.meshFor(id)!.bounds,
                offset: { x, y },
                imageOffset: scene.imageOffsetOf(id)!,
            }));
            return { ref: ref.id, bounds: groupSilhouetteBounds(pieces, stroke) };
        };
        return {
            layout: (groupId) => {
                const group = bounds(groupId, false);
                return group && { refPiece: group.ref, fills: group.bounds };
            },
            silhouette: (groupId) => {
                const stroke = silhouetteStroke(this.appearance);
                const group = bounds(groupId, stroke);
                if (!group) return null;
                const refSlot = scene.slotOfPiece(group.ref);
                if (refSlot === undefined) return null;
                return { refSlot, bounds: group.bounds, indices: silhouetteIndices(scene, store, groupId, stroke) };
            },
            steps: (state) => haloSteps(state, this.appearance.outline, this.appearance.selectionGlowColor),
            groupOfPiece: (pieceId) => scene.groupOfPiece(pieceId),
        };
    }

    private syncHalos(game: Game, slots: HaloSlots): void {
        const { scene } = game;
        const { outline, selectionGlowColor } = this.appearance;
        const keys = new Map(HALO_STATES.map((state) => [state, haloKey(this.appearance, state)]));
        for (const groupId of scene.orderedGroupIds()) {
            const state = haloState(scene.groupState(groupId));
            if (haloSteps(state, outline, selectionGlowColor).length === 0) {
                slots.hide(groupId);
                continue;
            }
            const pieces = scene.groupLayout(groupId).map((piece) => piece.id).join(',');
            slots.request(groupId, state, `${pieces}|${keys.get(state)!}`);
        }
        for (const groupId of slots.groupIds()) {
            if (scene.groupLayout(groupId).length === 0) slots.release(groupId);
        }
    }

    private uploadTransforms(gl: WebGL2RenderingContext, res: GlResources, transforms: Float32Array): void {
        const texels = (transforms.length / TRANSFORM_STRIDE) * TRANSFORM_TEXELS_PER_SLOT;
        const rows = Math.max(1, Math.ceil(texels / TRANSFORM_TEXTURE_WIDTH));
        gl.activeTexture(gl.TEXTURE0 + TRANSFORM_TEXTURE_UNIT);
        if (!res.transformTexture || res.transformRows !== rows) {
            if (res.transformTexture) gl.deleteTexture(res.transformTexture);
            res.transformTexture = gl.createTexture();
            res.transformRows = rows;
            gl.bindTexture(gl.TEXTURE_2D, res.transformTexture);
            gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA32F, TRANSFORM_TEXTURE_WIDTH, rows);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
        } else {
            gl.bindTexture(gl.TEXTURE_2D, res.transformTexture);
        }
        const fullRows = Math.floor(texels / TRANSFORM_TEXTURE_WIDTH);
        if (fullRows > 0) {
            gl.texSubImage2D(
                gl.TEXTURE_2D, 0, 0, 0, TRANSFORM_TEXTURE_WIDTH, fullRows, gl.RGBA, gl.FLOAT, transforms, 0,
            );
        }
        const rest = texels - fullRows * TRANSFORM_TEXTURE_WIDTH;
        if (rest > 0) {
            gl.texSubImage2D(
                gl.TEXTURE_2D, 0, 0, fullRows, rest, 1, gl.RGBA, gl.FLOAT,
                transforms, fullRows * TRANSFORM_TEXTURE_WIDTH * 4,
            );
        }
    }

    private uploadClipRecords(gl: WebGL2RenderingContext, res: GlResources, clips: { data: Float32Array; texels: number }): void {
        const rows = Math.max(1, Math.ceil(clips.texels / CLIP_TEXTURE_WIDTH));
        const texels = new Float32Array(rows * CLIP_TEXTURE_WIDTH * 4);
        texels.set(clips.data.subarray(0, clips.texels * 4));
        if (res.clipTexture) gl.deleteTexture(res.clipTexture);
        res.clipTexture = gl.createTexture();
        gl.activeTexture(gl.TEXTURE0 + CLIP_TEXTURE_UNIT);
        gl.bindTexture(gl.TEXTURE_2D, res.clipTexture);
        gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA32F, CLIP_TEXTURE_WIDTH, rows);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, CLIP_TEXTURE_WIDTH, rows, gl.RGBA, gl.FLOAT, texels);
    }

    private uploadPhoto(gl: WebGL2RenderingContext, res: GlResources): void {
        this.photoDirty = false;
        gl.activeTexture(gl.TEXTURE0 + PHOTO_TEXTURE_UNIT);
        gl.bindTexture(gl.TEXTURE_2D, res.photoTexture);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        const image = this.photo;
        if (!image) {
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
            return;
        }
        this.photoPixels ??= scaledPhoto(image, gl.getParameter(gl.MAX_TEXTURE_SIZE) as number);
        gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, this.photoPixels);
        gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
        gl.generateMipmap(gl.TEXTURE_2D);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    }

    private draw(gl: WebGL2RenderingContext, res: GlResources): void {
        const [r, g, b] = this.appearance.backgroundColor;
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.disable(gl.SCISSOR_TEST);
        gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
        gl.clearColor(r, g, b, 1);
        gl.clear(gl.COLOR_BUFFER_BIT);
        const game = this.game;
        if (!game || res.indexCount === 0 || !res.transformTexture) return;

        const { state } = game;
        const { plainProgram, drawRuns } = res;
        const heldProgram = game.scene.hasHeldGroups() ? this.heldProgram(gl, res) : null;
        const uv = this.photo
            ? sliceUv(state.imageSize, { width: this.photo.naturalWidth, height: this.photo.naturalHeight })
            : { scale: { x: 1, y: 1 }, offset: { x: 0, y: 0 } };
        const innerOnly = drawPasses(this.appearance, game.strokesReady).strokesOver;

        const prepare = ({ program, uniforms }: PieceProgram): void => {
            gl.useProgram(program);
            this.setFrameUniforms(gl, uniforms, state, uv, innerOnly);
        };

        gl.enable(gl.BLEND);
        gl.blendEquation(gl.FUNC_ADD);
        gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        gl.activeTexture(gl.TEXTURE0 + TRANSFORM_TEXTURE_UNIT);
        gl.bindTexture(gl.TEXTURE_2D, res.transformTexture);
        gl.activeTexture(gl.TEXTURE0 + PHOTO_TEXTURE_UNIT);
        gl.bindTexture(gl.TEXTURE_2D, res.photoTexture);
        gl.activeTexture(gl.TEXTURE0 + HALO_TEXTURE_UNIT);
        gl.bindTexture(gl.TEXTURE_2D_ARRAY, res.halos?.texture ?? res.emptyHaloTexture);
        gl.activeTexture(gl.TEXTURE0 + CLIP_TEXTURE_UNIT);
        gl.bindTexture(gl.TEXTURE_2D, res.clipTexture);

        gl.bindVertexArray(res.vao);
        if (heldProgram) {
            if (drawRuns.some((run) => !run.heldShader)) prepare(plainProgram);
            if (drawRuns.some((run) => run.heldShader)) prepare(heldProgram);
            for (const { heldShader, start, count } of drawRuns) {
                gl.useProgram((heldShader ? heldProgram : plainProgram).program);
                gl.drawElements(gl.TRIANGLES, count, gl.UNSIGNED_INT, start * Uint32Array.BYTES_PER_ELEMENT);
            }
        } else {
            prepare(plainProgram);
            gl.drawElements(gl.TRIANGLES, res.indexCount, gl.UNSIGNED_INT, 0);
        }
        gl.bindVertexArray(null);
    }

    private setFrameUniforms(
        gl: WebGL2RenderingContext, u: UniformLocations, state: GameState, uv: { scale: Point; offset: Point }, innerOnly: boolean,
    ): void {
        const appearance = this.appearance;
        gl.uniform1f(u.scale, this.viewport.scale);
        gl.uniform2f(u.offset, this.viewport.offsetX, this.viewport.offsetY);
        gl.uniform2f(u.viewportSize, this.cssSize.width, this.cssSize.height);
        gl.uniform1f(u.pixelRatio, gl.drawingBufferWidth / this.cssSize.width);
        gl.uniform2f(u.imageSize, state.imageSize.width, state.imageSize.height);
        gl.uniform2f(u.uvScale, uv.scale.x, uv.scale.y);
        gl.uniform2f(u.uvOffset, uv.offset.x, uv.offset.y);
        gl.uniform1i(u.blank, state.imageUrl === null ? 1 : 0);
        gl.uniform1f(u.pieceOpacity, appearance.pieceOpacity);
        gl.uniform4f(u.outlineColor, ...appearance.outlineColor);
        gl.uniform1f(u.halfWidth, OUTLINE_HALF_WIDTH);
        gl.uniform1i(u.constantWidth, appearance.constantWidth ? 1 : 0);
        gl.uniform1i(u.innerOnly, innerOnly ? 1 : 0);
        gl.uniform1i(u.debugPieces, appearance.debugPieces ? 1 : 0);
    }

    private heldProgram(gl: WebGL2RenderingContext, res: GlResources): PieceProgram | null {
        if (!res.heldProgram && !res.heldProgramFailed) {
            try {
                res.heldProgram = createPieceProgram(gl, HELD_VS, HELD_FS);
            } catch (error) {
                if (!(error instanceof ShaderBuildError)) throw error;
                res.heldProgramFailed = true;
                // eslint-disable-next-line no-console
                console.error('Held-outline shaders failed to build; drawing without held outlines', error, error.log);
            }
        }
        return res.heldProgram;
    }
}

function createPieceProgram(gl: WebGL2RenderingContext, vs: string, fs: string): PieceProgram | null {
    const program = createProgram(gl, vs, fs);
    if (!program) return null;
    const uniforms = Object.fromEntries(
        Object.entries(MAIN_UNIFORMS).map(([key, name]) => [key, gl.getUniformLocation(program, name)]),
    ) as UniformLocations;
    gl.useProgram(program);
    gl.uniform1i(uniforms.transforms, TRANSFORM_TEXTURE_UNIT);
    gl.uniform1i(uniforms.photo, PHOTO_TEXTURE_UNIT);
    gl.uniform1i(uniforms.halo, HALO_TEXTURE_UNIT);
    gl.uniform1i(uniforms.clips, CLIP_TEXTURE_UNIT);
    return { program, uniforms };
}

function buildFills(
    pieces: readonly Piece[],
    now: () => number,
    onFillsOmitted: (omitted: FillsOmitted) => void,
): PieceMesh[] {
    for (const { id, bounds, imageOffset } of pieces) {
        const values = [bounds.minX, bounds.minY, bounds.maxX, bounds.maxY, imageOffset.x, imageOffset.y];
        if (!values.every(Number.isFinite)) throw new Error(`Piece ${id} has non-finite geometry`);
    }
    const start = now();
    let filledInBudget = pieces.length;
    const meshes = pieces.map((piece, index) => {
        if (filledInBudget === pieces.length && now() - start >= FILL_BUDGET_MS) filledInBudget = index;
        try {
            return buildPieceFill(piece, FLATTEN_TOLERANCE_WORLD, index < filledInBudget);
        } catch (error) {
            return emptyPieceMesh(piece, FLATTEN_TOLERANCE_WORLD, error);
        }
    });
    const unfilled = meshes.filter((mesh) => mesh.fillOmitted);
    if (unfilled.length > 0) {
        const failed = unfilled.filter((mesh) => 'fillError' in mesh);
        const budgetExhausted = filledInBudget < pieces.length;
        const budget = budgetExhausted
            ? `; the fill budget ran out after ${filledInBudget} of ${pieces.length} pieces`
            : '';
        // eslint-disable-next-line no-console
        console.warn(
            `Drawing ${unfilled.length} ${unfilled.length === 1 ? 'piece' : 'pieces'} without a fill${budget}`,
            ...(failed.length > 0 ? [failed[0].fillError] : []),
        );
        onFillsOmitted({
            skipped: unfilled.length - failed.length,
            errored: failed.length,
            ...(failed.length > 0 ? { error: failed[0].fillError } : {}),
            ...(budgetExhausted ? { budgetExhaustedAfter: filledInBudget } : {}),
        });
    }
    return meshes;
}

function scaledPhoto(image: HTMLImageElement, maxTextureSize: number): TexImageSource {
    const natural = { width: image.naturalWidth, height: image.naturalHeight };
    const size = textureSizeFor(natural, maxTextureSize);
    if (size.width === natural.width && size.height === natural.height) return image;
    const canvas = document.createElement('canvas');
    canvas.width = size.width;
    canvas.height = size.height;
    const context = canvas.getContext('2d');
    if (!context) return image;
    context.imageSmoothingQuality = 'high';
    context.drawImage(image, 0, 0, size.width, size.height);
    return canvas;
}
