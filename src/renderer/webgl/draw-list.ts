import type { RendererAppearance } from '../appearance.js';
import type { GeometryStore, StrokeCopyKind } from './geometry-store.js';
import { KIND_DEBUG_STROKE, KIND_MATELESS } from './shaders.js';

export interface DrawPasses {
    strokesUnder: boolean;
    fringe: boolean;
    strokesOver: boolean;
    debugStrokes: boolean;
    mateless: boolean;
    clippedTips: boolean;
}

export interface DrawOrder {
    orderedGroupIds(): readonly number[];
    groupLayout(groupId: number): readonly { id: number }[];
    isOuterEdge(edgeId: number): boolean;
    isHeld(groupId: number): boolean;
}

export interface DrawRun {
    heldShader: boolean;
    start: number;
    count: number;
}

export const MAX_DRAW_RUNS = 8;

export function drawPasses(
    appearance: Pick<RendererAppearance, 'outline' | 'innerOutline'>
        & Partial<Pick<RendererAppearance, 'debugPieces' | 'matelessEdges' | 'constantWidth'>>,
    strokesReady: boolean,
): DrawPasses {
    const outline = strokesReady && appearance.outline === 'outline';
    return {
        strokesUnder: outline && !appearance.innerOutline,
        fringe: strokesReady,
        strokesOver: outline && appearance.innerOutline,
        debugStrokes: strokesReady && (appearance.debugPieces ?? false),
        mateless: strokesReady && (appearance.matelessEdges ?? false),
        clippedTips: outline && appearance.innerOutline && (appearance.constantWidth ?? false),
    };
}

export function addDebugStrokes(store: GeometryStore, passes: DrawPasses): boolean {
    const mateless = passes.mateless && store.addStrokeCopies(KIND_MATELESS);
    const debug = passes.debugStrokes && store.addStrokeCopies(KIND_DEBUG_STROKE);
    return mateless || debug;
}

function outerEdgesOf(order: DrawOrder, store: GeometryStore, groupId: number, out: number[]): number[] {
    out.length = 0;
    for (const { id } of order.groupLayout(groupId)) {
        for (const edgeId of store.edgesOf(id)) {
            if (order.isOuterEdge(edgeId)) out.push(edgeId);
        }
    }
    return out;
}

function concatenate(parts: readonly Uint32Array[], scratch?: Uint32Array): Uint32Array {
    let length = 0;
    for (const part of parts) length += part.length;
    const out = scratch && scratch.length >= length ? scratch.subarray(0, length) : new Uint32Array(length);
    let offset = 0;
    for (const part of parts) {
        out.set(part, offset);
        offset += part.length;
    }
    return out;
}

export function silhouetteIndices(order: DrawOrder, store: GeometryStore, groupId: number, stroke: boolean): Uint32Array {
    const parts: Uint32Array[] = [];
    for (const { id } of order.groupLayout(groupId)) {
        const fill = store.fillIndices(id);
        if (fill) parts.push(fill);
    }
    for (const edgeId of outerEdgesOf(order, store, groupId, [])) {
        if (stroke) {
            const strokeParts = store.strokeParts(edgeId);
            if (strokeParts) parts.push(strokeParts.band, strokeParts.startCap, strokeParts.endCap);
        } else {
            const fringe = store.fringeIndices(edgeId);
            if (fringe) parts.push(fringe);
        }
    }
    return concatenate(parts);
}

export function assembleIndices(
    order: DrawOrder,
    store: GeometryStore,
    passes: DrawPasses,
    scratch?: Uint32Array,
    halos?: (groupId: number) => readonly Uint32Array[],
    runs: DrawRun[] = [],
): Uint32Array {
    runs.length = 0;
    const result: Uint32Array[] = [];
    const outerEdges: number[] = [];
    const pushStroke = (edgeId: number): void => {
        const parts = store.strokeParts(edgeId);
        if (parts) result.push(parts.band, parts.startCap, parts.endCap);
    };
    const pushInnerStroke = (edgeId: number): void => {
        const parts = store.strokeParts(edgeId);
        if (!parts) return;
        const corners = store.cornersOf(edgeId);
        const keepCap = (convex = false, neighbor = -1): boolean => !convex || !order.isOuterEdge(neighbor);
        const keepStart = keepCap(corners?.startConvex, corners?.prev);
        const keepEnd = keepCap(corners?.endConvex, corners?.next);
        const [body, startTail, endTail, bothTails] = passes.clippedTips
            ? [parts.clipBody, parts.startClipTail, parts.endClipTail, parts.bothClipTails]
            : [parts.body, parts.startInnerTail, parts.endInnerTail, parts.bothInnerTails];
        const clipStart = !keepStart && startTail.length > 0;
        const clipEnd = !keepEnd && endTail.length > 0;
        if (clipStart || clipEnd) {
            result.push(body, !clipEnd ? startTail : !clipStart ? endTail : bothTails);
        } else {
            result.push(parts.band);
        }
        if (keepStart) result.push(parts.startCap);
        if (keepEnd) result.push(parts.endCap);
    };
    const pushCopies = (kind: StrokeCopyKind, layout: readonly { id: number }[]): void => {
        for (const { id } of layout) {
            for (const edgeId of store.edgesOf(id)) {
                const copy = store.strokeCopy(kind, edgeId);
                if (copy) result.push(copy);
            }
        }
    };
    const needsEdges = passes.strokesUnder || passes.fringe || passes.strokesOver;

    for (const groupId of order.orderedGroupIds()) {
        const layout = order.groupLayout(groupId);
        const firstPart = result.length;
        const isHeld = order.isHeld(groupId);
        const heldReplacesStroke = passes.fringe && isHeld;
        if (halos) result.push(...halos(groupId));
        if (needsEdges) outerEdgesOf(order, store, groupId, outerEdges);
        else outerEdges.length = 0;
        if (passes.strokesUnder || heldReplacesStroke) {
            for (const edgeId of outerEdges) pushStroke(edgeId);
        }
        for (const { id } of layout) {
            const fill = store.fillIndices(id);
            if (fill) result.push(fill);
        }
        if (passes.fringe) {
            for (const edgeId of outerEdges) {
                const fringe = store.fringeIndices(edgeId);
                if (fringe) result.push(fringe);
            }
        }
        if (passes.debugStrokes) pushCopies(KIND_DEBUG_STROKE, layout);
        if (passes.mateless) pushCopies(KIND_MATELESS, layout);
        if (passes.strokesOver && !heldReplacesStroke) {
            for (const edgeId of outerEdges) pushInnerStroke(edgeId);
        }
        let count = 0;
        for (let i = firstPart; i < result.length; i++) count += result[i].length;
        extendRuns(runs, isHeld, count);
    }

    const indices = concatenate(result, scratch);
    if (runs.length > MAX_DRAW_RUNS) runs.splice(0, runs.length, { heldShader: true, start: 0, count: indices.length });
    return indices;
}

function extendRuns(runs: DrawRun[], heldShader: boolean, count: number): void {
    if (count === 0) return;
    const last = runs.at(-1);
    if (last?.heldShader === heldShader) last.count += count;
    else runs.push({ heldShader, start: last ? last.start + last.count : 0, count });
}
