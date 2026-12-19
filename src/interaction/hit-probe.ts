import type { Point } from '../model/types.js';

interface ProbeOffset {
    dx: number;
    dy: number;
}

export const HIT_PROBE_RADIUS_PX = 8;

const PROBE_DIRECTIONS = 12;

const PROBE_RING_FRACTIONS = [0.5, 1];

function computeOffsets(radius: number): readonly ProbeOffset[] {
    const offsets: ProbeOffset[] = [];
    for (const fraction of PROBE_RING_FRACTIONS) {
        const r = radius * fraction;
        for (let i = 0; i < PROBE_DIRECTIONS; i++) {
            const angle = (i / PROBE_DIRECTIONS) * Math.PI * 2;
            offsets.push({ dx: r * Math.cos(angle), dy: r * Math.sin(angle) });
        }
    }
    return Object.freeze(offsets);
}

const DEFAULT_OFFSETS = computeOffsets(HIT_PROBE_RADIUS_PX);

export function hitProbeOffsets(radius = HIT_PROBE_RADIUS_PX): readonly ProbeOffset[] {
    return radius === HIT_PROBE_RADIUS_PX ? DEFAULT_OFFSETS : computeOffsets(radius);
}

export function probeNearbyPieceId(
    point: Point,
    pieceIdAt: (p: Point) => number | null,
    radius = HIT_PROBE_RADIUS_PX,
): number | null {
    for (const { dx, dy } of hitProbeOffsets(radius)) {
        const id = pieceIdAt({ x: point.x + dx, y: point.y + dy });
        if (id !== null) return id;
    }
    return null;
}
