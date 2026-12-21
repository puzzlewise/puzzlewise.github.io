export type UnitRgba = readonly [number, number, number, number];

export interface RendererAppearance {
    outline: 'outline' | 'shadow' | 'none';
    outlineColor: UnitRgba;
    constantWidth: boolean;
    innerOutline: boolean;
    selectionGlowColor: UnitRgba;
    backgroundColor: UnitRgba;
    pieceOpacity: number;
    debugPieces: boolean;
    matelessEdges: boolean;
}
