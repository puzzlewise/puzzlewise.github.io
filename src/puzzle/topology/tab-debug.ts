import type { HalfEdge, TopologyGraph } from './dcel.js';
import { faceBoundaryEdges } from './faces-to-pieces.js';
import {
    setTracedTabChoiceRecorder,
    type TracedTabChoice,
} from '../composable/traced-tab-recorder.js';

export interface TabDebugEntry {
    halfEdgeId: number;
    edgeIndex: number;
    pieceId: number;
    matePieceId: number | null;
    accepted: boolean;
    traced: TracedTabChoice | null;
}

export type TabDebugReport = Record<number, TabDebugEntry[]>;

interface RawEntry {
    halfEdge: HalfEdge;
    accepted: boolean;
    traced: TracedTabChoice | null;
}

export class TabDebugSession {
    private entries: RawEntry[] = [];
    private lastChoice: TracedTabChoice | null = null;
    private disposed = false;

    constructor() {
        setTracedTabChoiceRecorder((choice) => {
            this.lastChoice = choice;
        });
    }

    readonly onCandidate = (he: HalfEdge, accepted: boolean): void => {
        const traced = this.lastChoice;
        this.lastChoice = null;
        this.entries.push({ halfEdge: he, accepted, traced });
    };

    finish(graph: TopologyGraph): TabDebugReport {
        this.dispose();
        const faceIdToPieceId = new Map<number, number>();
        graph.faces.filter(f => !f.isOuter)
            .forEach((face, index) => faceIdToPieceId.set(face.id, index));
        const report: TabDebugReport = {};
        for (const entry of this.entries) {
            const { halfEdge: he, accepted, traced } = entry;
            for (const side of [he, he.twin]) {
                const face = side.face;
                if (!face || face.isOuter) continue;
                const pieceId = faceIdToPieceId.get(face.id);
                if (pieceId === undefined) continue;
                const matePieceId = matePieceFor(side, faceIdToPieceId);
                const edgeIndex = indexInFaceWalk(side);
                (report[pieceId] ??= []).push({
                    halfEdgeId: he.id,
                    edgeIndex,
                    pieceId,
                    matePieceId,
                    accepted,
                    traced,
                });
            }
        }
        for (const pid of Object.keys(report)) {
            report[Number(pid)].sort((a, b) => a.edgeIndex - b.edgeIndex);
        }
        return report;
    }

    dispose(): void {
        if (this.disposed) return;
        this.disposed = true;
        setTracedTabChoiceRecorder(null);
    }
}

function matePieceFor(
    he: HalfEdge,
    faceIdToPieceId: Map<number, number>,
): number | null {
    const twinFace = he.twin.face;
    if (!twinFace || twinFace.isOuter) return null;
    return faceIdToPieceId.get(twinFace.id) ?? null;
}

function indexInFaceWalk(target: HalfEdge): number {
    const face = target.face;
    if (!face) return -1;
    return faceBoundaryEdges(face).indexOf(target);
}
