export interface Tile {
    x: number;
    y: number;
    hasconnections: boolean;
}

export interface DiagonalConnection {
    p1: Tile;
    p2: Tile;
    p2_taken: boolean;
    slope: number;
    quad: number;
    cell: { x: number; y: number };
}

export interface ArcData {
    cx: number;
    cy: number;
    r: number;
    sx: number;
    sy: number;
    ex: number;
    ey: number;
    sign: number;
    quad: number;
}
