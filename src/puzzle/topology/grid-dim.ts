export const MAX_GRID_DIM = 64;

export function clampGridDim(n: number): number {
    if (!Number.isFinite(n)) return 1;
    return Math.max(1, Math.min(MAX_GRID_DIM, Math.floor(n)));
}
