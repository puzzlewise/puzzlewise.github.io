import type { Size, GridSize, Orientation } from '../model/types.js';

export function orientationForViewport(size: Size): Orientation {
    return size.height > size.width ? 'portrait' : 'landscape';
}

export function orientGridSize(grid: GridSize, o: Orientation): GridSize {
    const long = Math.max(grid.cols, grid.rows);
    const short = Math.min(grid.cols, grid.rows);
    return o === 'portrait'
        ? { cols: short, rows: long }
        : { cols: long, rows: short };
}

export function blankSizeForOrientation(o: Orientation): Size {
    return o === 'portrait'
        ? { width: 720, height: 1080 }
        : { width: 1080, height: 720 };
}
