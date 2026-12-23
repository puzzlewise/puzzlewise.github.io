import type { Piece, Point } from '../../model/types.js';
import { CHAIN_EPSILON } from '../../model/path-format.js';
import { shiftClipRecord } from './corner-clip.js';
import { endCorner, loopNeighbors, type EdgeOutline, type PieceMesh } from './piece-mesh.js';
import {
    KIND_DEBUG_STROKE,
    KIND_FILL,
    KIND_FRINGE,
    KIND_HALO,
    KIND_MATELESS,
    KIND_STROKE,
    MAIN_ATTRIBUTES,
    MAIN_VERTEX_FLOATS,
} from './shaders.js';
import type { IndexRange, StrokeMesh } from './stroke-mesh.js';

const INITIAL_VERTICES = 4096;
const A = MAIN_ATTRIBUTES;

interface PieceInfo {
    slot: number;
    imageOffset: Point;
    edgeIds: number[];
}

export interface StrokeParts {
    band: Uint32Array;
    startCap: Uint32Array;
    endCap: Uint32Array;
    body: Uint32Array;
    startInnerTail: Uint32Array;
    endInnerTail: Uint32Array;
    bothInnerTails: Uint32Array;
    clipBody: Uint32Array;
    startClipTail: Uint32Array;
    endClipTail: Uint32Array;
    bothClipTails: Uint32Array;
}

type ClipTailKey = 'startClipTail' | 'endClipTail' | 'bothClipTails';

const NO_INDICES = new Uint32Array(0);
const NO_CLIP_RECORD = -1;

export interface HaloQuad {
    refSlot: number;
    x0: number;
    y0: number;
    x1: number;
    y1: number;
    u0: number;
    v0: number;
    u1: number;
    v1: number;
    layer: number;
}

export type StrokeCopyKind = typeof KIND_MATELESS | typeof KIND_DEBUG_STROKE;

export interface EdgeCorners {
    prev: number;
    next: number;
    startConvex: boolean;
    endConvex: boolean;
}

export class GeometryStore {
    readonly haloCapacity: number;
    private data = new Float32Array(INITIAL_VERTICES * MAIN_VERTEX_FLOATS);
    private count = 0;
    private readonly pieces = new Map<number, PieceInfo>();
    private readonly fills = new Map<number, Uint32Array>();
    private readonly fringes = new Map<number, Uint32Array>();
    private readonly parts = new Map<number, StrokeParts>();
    private readonly corners = new Map<number, EdgeCorners>();
    private readonly stroked = new Set<number>();
    private readonly strokeRanges = new Map<number, { base: number; count: number }>();
    private readonly mateless = new Set<number>();
    private readonly copies = new Map<StrokeCopyKind, Map<number, Uint32Array>>();
    private readonly haloIndexCache: Uint32Array[] = [];
    private clipData = new Float32Array(0);
    private clipTexels = 0;

    constructor(pieces: readonly Piece[], slotOf: (pieceId: number) => number | undefined, haloCapacity = 0) {
        this.haloCapacity = haloCapacity;
        this.reserve(haloCapacity * 4);
        for (const piece of pieces) {
            const slot = slotOf(piece.id);
            if (slot === undefined) continue;
            this.pieces.set(piece.id, {
                slot,
                imageOffset: piece.imageOffset,
                edgeIds: piece.edges.map((edge) => edge.id),
            });
            for (const edge of piece.edges) {
                if (edge.mateEdgeId === -1) this.mateless.add(edge.id);
            }
        }
    }

    clipRecords(): { data: Float32Array; texels: number } {
        return { data: this.clipData, texels: this.clipTexels };
    }

    vertices(): Float32Array {
        return this.data.subarray(0, this.count * MAIN_VERTEX_FLOATS);
    }

    haloVertices(index: number): Float32Array {
        return this.data.subarray(index * 4 * MAIN_VERTEX_FLOATS, (index + 1) * 4 * MAIN_VERTEX_FLOATS);
    }

    haloIndices(index: number): Uint32Array {
        let indices = this.haloIndexCache[index];
        if (!indices) {
            const base = index * 4;
            indices = Uint32Array.of(base, base + 1, base + 2, base, base + 2, base + 3);
            this.haloIndexCache[index] = indices;
        }
        return indices;
    }

    writeHalo(index: number, quad: HaloQuad | null): void {
        const q = quad ?? { x0: 0, y0: 0, x1: 0, y1: 0, u0: 0, v0: 0, u1: 0, v1: 0, layer: 0, refSlot: 0 };
        const corners = [[q.x0, q.y0, q.u0, q.v0], [q.x1, q.y0, q.u1, q.v0],
            [q.x1, q.y1, q.u1, q.v1], [q.x0, q.y1, q.u0, q.v1]];
        corners.forEach(([x, y, u, v], corner) => {
            const o = (index * 4 + corner) * MAIN_VERTEX_FLOATS;
            const d = this.data;
            d[o + A.position.offsetFloats] = x;
            d[o + A.position.offsetFloats + 1] = y;
            d[o + A.normal.offsetFloats] = q.layer;
            d[o + A.normal.offsetFloats + 1] = 0;
            d[o + A.side.offsetFloats] = 0;
            d[o + A.imagePosition.offsetFloats] = u;
            d[o + A.imagePosition.offsetFloats + 1] = v;
            d[o + A.slot.offsetFloats] = q.refSlot;
            d[o + A.kind.offsetFloats] = KIND_HALO;
        });
    }

    fillIndices(pieceId: number): Uint32Array | undefined {
        return this.fills.get(pieceId);
    }

    fringeIndices(edgeId: number): Uint32Array | undefined {
        return this.fringes.get(edgeId);
    }

    edgesOf(pieceId: number): readonly number[] {
        return this.pieces.get(pieceId)?.edgeIds ?? [];
    }

    addFill(mesh: PieceMesh, imageFramePositions?: Float32Array): void {
        const info = this.pieces.get(mesh.pieceId);
        if (!info) return;
        const vertexCount = mesh.fillVerticesLocal.length / 2;
        const base = this.reserve(vertexCount);
        for (let i = 0; i < vertexCount; i++) {
            this.write(base + i, info, mesh.fillVerticesLocal[2 * i], mesh.fillVerticesLocal[2 * i + 1], 0, 0, 0, KIND_FILL);
            if (imageFramePositions) {
                this.writePosition(base + i, imageFramePositions[2 * i], imageFramePositions[2 * i + 1]);
                this.writeImagePosition(base + i, imageFramePositions[2 * i], imageFramePositions[2 * i + 1]);
            }
        }
        this.fills.set(mesh.pieceId, offsetIndices(mesh.fillIndices, base));
    }

    strokeParts(edgeId: number): StrokeParts | undefined {
        return this.parts.get(edgeId);
    }

    cornersOf(edgeId: number): EdgeCorners | undefined {
        return this.corners.get(edgeId);
    }

    addStrokes(mesh: Pick<PieceMesh, 'pieceId' | 'edgeOutlines'>, strokes: ReadonlyMap<number, StrokeMesh>): void {
        const info = this.pieces.get(mesh.pieceId);
        if (!info) return;
        for (const [edgeId, stroke] of strokes) {
            const base = this.reserve(stroke.sides.length);
            for (let i = 0; i < stroke.sides.length; i++) this.writeStrokeVertex(base + i, info, stroke, i, KIND_STROKE);
            this.strokeRanges.set(edgeId, { base, count: stroke.sides.length });
            this.parts.set(edgeId, { ...splitStroke(stroke, offsetIndices(stroke.indices, base), base), ...this.clipTails(info, stroke) });
            this.fringes.set(edgeId, this.addFringe(info, stroke));
        }
        for (const [edgeId, corners] of findCorners(mesh.edgeOutlines)) this.corners.set(edgeId, corners);
        this.stroked.add(mesh.pieceId);
        if (this.stroked.size === this.pieces.size) {
            this.data = this.data.slice(0, this.count * MAIN_VERTEX_FLOATS);
            this.clipData = this.clipData.slice(0, this.clipTexels * 4);
        }
    }

    strokeCopy(kind: StrokeCopyKind, edgeId: number): Uint32Array | undefined {
        return this.copies.get(kind)?.get(edgeId);
    }

    addStrokeCopies(kind: StrokeCopyKind): boolean {
        if (this.copies.has(kind) || this.stroked.size !== this.pieces.size) return false;
        const edges = [...this.strokeRanges].filter(([edgeId]) => kind !== KIND_MATELESS || this.mateless.has(edgeId));
        let base = this.reserve(edges.reduce((sum, [, range]) => sum + range.count, 0));
        const copies = new Map<number, Uint32Array>();
        const F = MAIN_VERTEX_FLOATS;
        for (const [edgeId, range] of edges) {
            this.data.copyWithin(base * F, range.base * F, (range.base + range.count) * F);
            for (let i = 0; i < range.count; i++) this.data[(base + i) * F + A.kind.offsetFloats] = kind;
            const { band, startCap, endCap } = this.parts.get(edgeId)!;
            const shift = base - range.base;
            copies.set(edgeId, Uint32Array.from([...band, ...startCap, ...endCap], (index) => index + shift));
            base += range.count;
        }
        this.copies.set(kind, copies);
        return edges.length > 0;
    }

    private clipTails(info: PieceInfo, stroke: StrokeMesh): Pick<StrokeParts, ClipTailKey> {
        const start = stroke.startClip ? this.addClipRecord(info, stroke.startClip) : NO_CLIP_RECORD;
        const end = stroke.endClip ? this.addClipRecord(info, stroke.endClip) : NO_CLIP_RECORD;
        const tagged = (startTag: number, endTag: number): Uint32Array =>
            startTag === NO_CLIP_RECORD && endTag === NO_CLIP_RECORD ? NO_INDICES : this.taggedCopy(info, stroke, startTag, endTag);
        return {
            startClipTail: tagged(start, NO_CLIP_RECORD),
            endClipTail: tagged(NO_CLIP_RECORD, end),
            bothClipTails: start !== NO_CLIP_RECORD && end !== NO_CLIP_RECORD ? tagged(start, end) : NO_INDICES,
        };
    }

    private addClipRecord(info: PieceInfo, local: Float32Array): number {
        const record = shiftClipRecord(local, -info.imageOffset.x, -info.imageOffset.y);
        const texel = this.clipTexels;
        const needed = texel * 4 + record.length;
        if (needed > this.clipData.length) {
            const grown = new Float32Array(Math.max(needed, this.clipData.length * 2, 4096));
            grown.set(this.clipData.subarray(0, texel * 4));
            this.clipData = grown;
        }
        this.clipData.set(record, texel * 4);
        this.clipTexels += record.length / 4;
        return texel;
    }

    private taggedCopy(info: PieceInfo, stroke: StrokeMesh, startTag: number, endTag: number): Uint32Array {
        const triangles = stroke.clipTailTriangles;
        const copies = new Map<number, number>();
        for (const source of triangles) if (!copies.has(source)) copies.set(source, copies.size);
        const base = this.reserve(copies.size);
        for (const [source, target] of copies) {
            this.writeStrokeVertex(base + target, info, stroke, source, KIND_STROKE);
            this.writeClipTags(base + target, startTag, endTag);
        }
        return Uint32Array.from(triangles, (source) => base + copies.get(source)!);
    }

    private addFringe(info: PieceInfo, stroke: StrokeMesh): Uint32Array {
        const { indices, sides } = stroke;
        const remap = new Int32Array(sides.length).fill(-1);
        const kept: number[] = [];
        let used = 0;
        for (let t = 0; t < indices.length; t += 3) {
            const a = indices[t];
            const b = indices[t + 1];
            const c = indices[t + 2];
            if (sides[a] <= 0 && sides[b] <= 0 && sides[c] <= 0) continue;
            for (const v of [a, b, c]) {
                if (remap[v] === -1) remap[v] = used++;
                kept.push(remap[v]);
            }
        }
        const base = this.reserve(used);
        remap.forEach((target, source) => {
            if (target !== -1) this.writeStrokeVertex(base + target, info, stroke, source, KIND_FRINGE);
        });
        return offsetIndices(kept, base);
    }

    private writeStrokeVertex(index: number, info: PieceInfo, stroke: StrokeMesh, i: number, kind: number): void {
        this.write(
            index, info,
            stroke.centers[2 * i], stroke.centers[2 * i + 1],
            stroke.normals[2 * i], stroke.normals[2 * i + 1],
            stroke.sides[i], kind,
        );
    }

    private write(
        index: number, info: PieceInfo,
        x: number, y: number, nx: number, ny: number, side: number, kind: number,
    ): void {
        const d = this.data;
        const o = index * MAIN_VERTEX_FLOATS;
        d[o + A.normal.offsetFloats] = nx;
        d[o + A.normal.offsetFloats + 1] = ny;
        d[o + A.side.offsetFloats] = side;
        d[o + A.slot.offsetFloats] = info.slot;
        d[o + A.kind.offsetFloats] = kind;
        this.writePosition(index, x - info.imageOffset.x, y - info.imageOffset.y);
        if (kind === KIND_STROKE) this.writeClipTags(index, NO_CLIP_RECORD, NO_CLIP_RECORD);
        else this.writeImagePosition(index, x - info.imageOffset.x, y - info.imageOffset.y);
    }

    private writePosition(index: number, x: number, y: number): void {
        const o = index * MAIN_VERTEX_FLOATS + A.position.offsetFloats;
        this.data[o] = x;
        this.data[o + 1] = y;
    }

    private writeImagePosition(index: number, x: number, y: number): void {
        const o = index * MAIN_VERTEX_FLOATS + A.imagePosition.offsetFloats;
        this.data[o] = x;
        this.data[o + 1] = y;
    }

    private writeClipTags(index: number, startTag: number, endTag: number): void {
        const o = index * MAIN_VERTEX_FLOATS + A.imagePosition.offsetFloats;
        this.data[o] = startTag;
        this.data[o + 1] = endTag;
    }

    private reserve(vertexCount: number): number {
        const base = this.count;
        const needed = (base + vertexCount) * MAIN_VERTEX_FLOATS;
        if (needed > this.data.length) {
            const grown = new Float32Array(Math.max(needed, this.data.length * 2));
            grown.set(this.data.subarray(0, base * MAIN_VERTEX_FLOATS));
            this.data = grown;
        }
        this.count += vertexCount;
        return base;
    }
}

function offsetIndices(indices: ArrayLike<number>, base: number): Uint32Array {
    const out = new Uint32Array(indices.length);
    for (let i = 0; i < indices.length; i++) out[i] = indices[i] + base;
    return out;
}

function bandWithout(stroke: StrokeMesh, indices: Uint32Array, ranges: readonly IndexRange[]): Uint32Array {
    const within = (i: number, range: IndexRange): boolean => i >= range.offset && i < range.offset + range.count;
    return indices.filter((_, i) => ![stroke.startCap, stroke.endCap, ...ranges].some((range) => within(i, range)));
}

function splitStroke(stroke: StrokeMesh, indices: Uint32Array, base: number): Omit<StrokeParts, ClipTailKey> {
    const slice = (range: IndexRange): Uint32Array => indices.slice(range.offset, range.offset + range.count);
    const band = bandWithout(stroke, indices, []);
    return {
        band,
        startCap: slice(stroke.startCap),
        endCap: slice(stroke.endCap),
        body: stroke.tail.length === 0 ? band : bandWithout(stroke, indices, stroke.tail),
        startInnerTail: offsetIndices(stroke.startInnerTail, base),
        endInnerTail: offsetIndices(stroke.endInnerTail, base),
        bothInnerTails: offsetIndices(stroke.bothInnerTails, base),
        clipBody: stroke.clipTail.length === 0 ? band : bandWithout(stroke, indices, stroke.clipTail),
    };
}

function samePoint(a: Point, b: Point): boolean {
    return Math.abs(a.x - b.x) < CHAIN_EPSILON && Math.abs(a.y - b.y) < CHAIN_EPSILON;
}

function findCorners(outlines: readonly EdgeOutline[]): Map<number, EdgeCorners> {
    const corners = new Map<number, EdgeCorners>();
    const cornersOf = (edgeId: number): EdgeCorners => {
        let entry = corners.get(edgeId);
        if (!entry) {
            entry = { prev: -1, next: -1, startConvex: false, endConvex: false };
            corners.set(edgeId, entry);
        }
        return entry;
    };
    const { next } = loopNeighbors(outlines);
    outlines.forEach((a, i) => {
        const b = outlines[next[i]];
        const pa = a.polyline;
        const pb = b.polyline;
        if (pa.length < 2 || pb.length < 2 || !samePoint(pa[pa.length - 1], pb[0])) return;
        const convex = endCorner(outlines, i, next[i])?.convex ?? false;
        Object.assign(cornersOf(a.edgeId), { next: b.edgeId, endConvex: convex });
        Object.assign(cornersOf(b.edgeId), { prev: a.edgeId, startConvex: convex });
    });
    return corners;
}

