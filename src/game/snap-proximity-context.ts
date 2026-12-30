import type { GameState, PieceGroup } from '../model/types.js';
import { getBorderEdges, getGroupForPiece, tryGetGroup } from '../model/helpers.js';
import type { GroupBorderEdge } from '../model/helpers.js';
import {
    measureEdgeAlignment,
    type EdgeAlignmentMeasurement,
} from './merge-detection.js';

export function clamp01(value: number): number {
    return Math.min(1, Math.max(0, value));
}

export interface SnapTolerances {
    tolerancePx: number;
    rotationToleranceDeg: number;
}

export interface ProximityContext {
    groupId: number;
    candidates: GroupBorderEdge[];
    tolerancePx: number;
    rotationToleranceDeg: number;
    readonly latchedCandidateIndex: number | null;
    canSnapTo?: (groupId: number) => boolean;
}

export function selectStickyWinner(
    state: GameState,
    group: PieceGroup,
    ctx: ProximityContext,
): { measurement: EdgeAlignmentMeasurement; candidate: GroupBorderEdge } | null {
    const measureQualifying = (
        candidate: GroupBorderEdge,
    ): EdgeAlignmentMeasurement | null => {
        if (!group.pieces.has(candidate.piece.id)) return null;
        const mateGroup = getGroupForPiece(state, candidate.matePiece.id);
        if (mateGroup === group || ctx.canSnapTo?.(mateGroup.id) === false) return null;
        const m = measureEdgeAlignment(
            candidate.piece, candidate.edge, group,
            candidate.matePiece, candidate.mateEdge, mateGroup,
        );
        if (!Number.isFinite(m.distance)) return null;
        if (Math.abs(m.rotationDelta) > ctx.rotationToleranceDeg) return null;
        if (m.distance > ctx.tolerancePx) return null;
        return m;
    };

    let chosenIndex = ctx.latchedCandidateIndex;
    let chosen: EdgeAlignmentMeasurement | null = null;
    if (chosenIndex !== null) {
        chosen = measureQualifying(ctx.candidates[chosenIndex]);
    }
    if (chosen === null) {
        chosenIndex = null;
        for (let i = 0; i < ctx.candidates.length; i++) {
            const m = measureQualifying(ctx.candidates[i]);
            if (m !== null && (chosen === null || m.distance < chosen.distance)) {
                chosen = m;
                chosenIndex = i;
            }
        }
    }
    const latch: { latchedCandidateIndex: number | null } = ctx;
    latch.latchedCandidateIndex = chosenIndex;
    if (chosen === null || chosenIndex === null) return null;
    return { measurement: chosen, candidate: ctx.candidates[chosenIndex] };
}

export function buildProximityContext(
    state: GameState,
    movedGroupId: number,
    tolerances: SnapTolerances,
    anchorPieceId?: number,
    canSnapTo?: (groupId: number) => boolean,
): ProximityContext | null {
    const { tolerancePx, rotationToleranceDeg } = tolerances;
    if (state.rotationMode !== 'free') return null;
    if (!Number.isFinite(tolerancePx) || tolerancePx <= 0) return null;
    if (!Number.isFinite(rotationToleranceDeg) || rotationToleranceDeg <= 0) return null;

    const group = tryGetGroup(state, movedGroupId);
    if (!group) return null;

    let candidates = getBorderEdges(group, state);
    if (anchorPieceId !== undefined) {
        candidates = candidates.filter((c) => c.piece.id === anchorPieceId);
    }
    if (candidates.length === 0) return null;

    return {
        groupId: movedGroupId,
        candidates,
        tolerancePx,
        rotationToleranceDeg,
        latchedCandidateIndex: null,
        canSnapTo,
    };
}
