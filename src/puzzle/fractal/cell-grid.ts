import type { Tile } from './types.js';
import { makeTile } from './tile.js';

export class CellGrid {
    private readonly cols: number;
    private readonly rows: number;
    private readonly visited: boolean[];
    private readonly cellmap: boolean[];
    private _nunvisited: number;

    constructor(cols: number, rows: number) {
        this.cols = cols;
        this.rows = rows;
        this.visited = Array.from({ length: rows * cols }, () => false);
        this.cellmap = Array.from({ length: (rows - 1) * (cols - 1) }, () => false);
        this._nunvisited = rows * cols;
    }

    get nunvisited(): number {
        return this._nunvisited;
    }

    randomEmptyTile(random: () => number): Tile {
        const empty: number[] = [];
        for (let i = 0; i < this.visited.length; i++) {
            if (!this.visited[i]) empty.push(i);
        }

        const idx = empty[Math.floor(random() * empty.length)];
        const y = Math.floor(idx / this.cols);
        const x = idx % this.cols;

        return makeTile(x, y);
    }

    reset(): void {
        this.visited.fill(false);
        this.cellmap.fill(false);
        this._nunvisited = this.rows * this.cols;
    }

    isTileValid(v: Tile): boolean {
        return v.x >= 0 && v.x < this.cols && v.y >= 0 && v.y < this.rows;
    }

    isTileVisited(v: Tile): boolean {
        return this.visited[v.y * this.cols + v.x];
    }

    isCellEmpty(c: { x: number; y: number }): boolean {
        return !this.cellmap[c.y * (this.cols - 1) + c.x];
    }

    visitTile(v: Tile): void {
        const idx = v.y * this.cols + v.x;
        if (!this.visited[idx]) {
            this.visited[idx] = true;
            this._nunvisited--;
        }
    }

    occupyCell(c: { x: number; y: number }): void {
        this.cellmap[c.y * (this.cols - 1) + c.x] = true;
    }

    liberateCell(c: { x: number; y: number }): void {
        this.cellmap[c.y * (this.cols - 1) + c.x] = false;
    }
}
