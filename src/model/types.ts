export interface Point {
    x: number;
    y: number;
}

export interface Size {
    width: number;
    height: number;
}

export interface Edge {
    id: number;
    mateEdgeId: number;
    matePieceId: number;
    path: string;
    start: Point;
    end: Point;
}

export interface PieceBounds {
    minX: number;
    minY: number;
    maxX: number;
    maxY: number;
}

export interface GeneratedEdge extends Edge {
    curvePoints?: Point[];
}

export interface GeneratedPiece {
    id: number;
    edges: GeneratedEdge[];
    imageOffset: Point;
}

export interface Piece {
    id: number;
    edges: Edge[];
    imageOffset: Point;
    bounds: PieceBounds;
}

export interface PieceGroup {
    id: number;
    pieces: Map<number, Point>;
    position: Point;
    rotation: number;
}

export type CreditRole = 'photographer' | 'photo';

export interface CreditSegment {
    text: string;
    href?: string;
    role?: CreditRole;
}

export interface ImageAttribution {
    photographerName: string;
    photographerUrl: string;
    photoUrl: string;
    credit?: CreditSegment[];
}

export interface GridSize {
    cols: number;
    rows: number;
}

export type Orientation = 'landscape' | 'portrait';

export interface GameState {
    pieces: Piece[];
    readonly groups: readonly PieceGroup[];
    piecesById: Map<number, Piece>;
    readonly groupsById: Map<number, PieceGroup>;
    readonly pieceToGroup: Map<number, PieceGroup>;
    imageUrl: string | null;
    imageSize: Size;
    gridSize: GridSize;
    completed: boolean;
    attribution?: ImageAttribution;
    seed?: number;
    cutStyle?: string;
    rotationMode?: 'none' | 'quarter-turn' | 'free';
    composableConfig?: {
        baseCutGenerator?: string;
        baseCutConfig?: Record<string, unknown>;
        tabGenerator?: string;
        tabConfig?: Record<string, unknown>;
        minPieceArea?: number;
        borderless?: boolean;
    };
    fractalConfig?: {
        borderless?: boolean;
    };
    wavyConfig?: {
        borderless?: boolean;
        traceSetVersion?: number;
    };
    trianglesConfig?: {
        traceSetVersion?: number;
    };
    classicConfig?: {
        traceSetVersion?: number;
    };
}
