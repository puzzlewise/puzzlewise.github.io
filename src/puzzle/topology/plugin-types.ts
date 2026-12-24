import type { Curve } from './curve.js';
import type { Size } from '../../model/types.js';
import type { TabTemplate } from '../composable/tab-shapes.js';

export interface BaseCut {
    curves: Curve[];
    expectedPieceCount?: number;
}

export interface BaseCutGenerator {
    readonly id: string;
    readonly supportsBorderless?: boolean;
    generate(frame: Size, random: () => number, config: unknown): BaseCut;
}

export interface TabGenerator {
    readonly id: string;
    generate(edge: Curve, random: () => number, config: unknown): Curve | null;
    generateVariants?(edge: Curve, random: () => number, config: unknown): Iterable<Curve | null>;
}

export type TabPolicy = (edge: TopologyEdge) => boolean;

export interface TopologyEdge {
    readonly id: number;
    readonly length: number;
}

export interface TabSplicer {
    readonly id: string;
    splice(
        edge: Curve,
        placement: { tCenter: number; isTab: boolean },
        template: TabTemplate,
        random: () => number,
    ): Curve | null;
}
