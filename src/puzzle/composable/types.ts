import type { Point } from '../../model/types.js';

export interface PieceDefinition {
    id: number;
    edges: EdgeDefinition[];
    imageOffset: Point;
}

export interface EdgeDefinition {
    id: number;
    start: Point;
    end: Point;
    mateEdgeId: number;
    matePieceId: number;
    sharedEdgeKey?: string;
    isFirstSide?: boolean;
    curvePoints?: Point[];
}
