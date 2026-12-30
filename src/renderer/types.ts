import type { GameState, Point } from '../model/types.js';
import type { RendererAppearance } from './appearance.js';

export const VIEWPORT_TRANSITION_MS = 800;

export const SETTLE_GRACE_MS = 200;

export interface Renderer {
    init(container: HTMLElement): void;

    renderState(gameState: GameState): void;

    bringGroupToFront(groupId: number): void;

    groupOrder(): readonly number[];

    setGroupOrder(order: readonly number[]): void;

    setViewportTransform(scale: number, offsetX: number, offsetY: number): void;

    transitionViewport(scale: number, offsetX: number, offsetY: number): Promise<void>;

    animateGroupRotation(
        groupId: number,
        toDeg: number,
        pivotLocal: Point,
    ): Promise<void>;

    setGroupDragging(groupId: number, dragging: boolean): void;

    setGroupSelected(groupId: number, selected: boolean): void;

    setGroupHeld(groupId: number, color: string | null): void;

    setAppearance(appearance: RendererAppearance): void;

    pieceIdAtPoint(clientPoint: Point): number | null;

    photoSettled(): Promise<'loaded' | 'failed'>;

    prefetchPhoto(url: string): void;

    destroy(): void;
}
