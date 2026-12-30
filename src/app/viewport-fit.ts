import type { Renderer } from '../renderer/index.js';
import type { ViewportTransform } from '../interaction/index.js';
import type { GameState, PieceGroup, Point } from '../model/types.js';
import { rotatePoint, signedAngularDelta } from '../model/helpers.js';
import {
    computeSplitGatheredPositions,
    applyGatheredPositions,
    splitGatherGutter,
    getGroupVisualBounds,
    getGroupImageCenter,
} from '../game/index.js';

export interface ViewportFitDeps {
    container: HTMLElement;
    renderer: Renderer;
    viewportTransform: ViewportTransform;
    applyTransform: () => void;
    renderCurrent: () => void;
    canGrab?: (groupId: number) => boolean;
}

export function gatherAndZoomToFit(
    state: GameState,
    deps: ViewportFitDeps,
    selectedGroupIds: ReadonlySet<number> = new Set(),
): void {
    const { container, viewportTransform, applyTransform, canGrab = () => true } = deps;
    const groups = state.groups.filter(({ id }) => canGrab(id));
    if (groups.length === 0 && state.groups.length > 0) return;
    const screenWidth = container.clientWidth || window.innerWidth;
    const screenHeight = container.clientHeight || window.innerHeight;
    const aspectRatio = screenWidth / screenHeight;

    const { positions, layoutBounds } = computeSplitGatheredPositions(
        groups,
        selectedGroupIds,
        aspectRatio,
        state.piecesById,
        splitGatherGutter(state.imageSize, state.pieces.length),
    );

    applyGatheredPositions(groups, positions);

    viewportTransform.setState(viewShowing(layoutBounds, screenWidth, screenHeight));
    applyTransform();
}

export function zoomToFitTable(
    state: GameState,
    { container, viewportTransform, applyTransform }: Pick<
        ViewportFitDeps,
        'container' | 'viewportTransform' | 'applyTransform'
    >,
): void {
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const group of state.groups) {
        const bounds = getGroupVisualBounds(group, state.piecesById);
        const left = group.position.x + bounds.minX;
        const top = group.position.y + bounds.minY;
        minX = Math.min(minX, left);
        minY = Math.min(minY, top);
        maxX = Math.max(maxX, left + bounds.width);
        maxY = Math.max(maxY, top + bounds.height);
    }

    viewportTransform.setState(viewShowing(
        { x: minX, y: minY, width: maxX - minX, height: maxY - minY },
        container.clientWidth || window.innerWidth,
        container.clientHeight || window.innerHeight,
    ));
    applyTransform();
}

export function zoomToFitCompletedPuzzle(
    state: GameState,
    completedGroup: PieceGroup,
    deps: ViewportFitDeps,
    onComplete: () => void,
): void {
    const { container, renderer, viewportTransform, renderCurrent } = deps;
    const screenWidth = container.clientWidth || window.innerWidth;
    const screenHeight = container.clientHeight || window.innerHeight;

    let spin: Promise<void> = Promise.resolve();
    if (completedGroup.rotation !== 0) {
        const startRotation = completedGroup.rotation;

        const centerLocal = getGroupImageCenter(completedGroup, state.piecesById);

        const rotatedCenter = rotatePoint(centerLocal, startRotation);
        const finalPosition = {
            x: completedGroup.position.x + rotatedCenter.x - centerLocal.x,
            y: completedGroup.position.y + rotatedCenter.y - centerLocal.y,
        };

        const targetRotation = startRotation + signedAngularDelta(0, startRotation);

        spin = renderer.animateGroupRotation(
            completedGroup.id,
            targetRotation,
            centerLocal,
        );

        completedGroup.position = finalPosition;
        completedGroup.rotation = 0;
    }

    const groupBounds = getGroupVisualBounds(completedGroup, state.piecesById);

    const worldBounds = {
        x: completedGroup.position.x + groupBounds.minX,
        y: completedGroup.position.y + groupBounds.minY,
        width: groupBounds.width,
        height: groupBounds.height,
    };

    viewportTransform.setState(viewShowing(worldBounds, screenWidth, screenHeight));

    const { scale, offset } = viewportTransform.getState();
    const zoom = renderer.transitionViewport(scale, offset.x, offset.y);

    void Promise.all([zoom, spin]).then(() => {
        renderCurrent();
        onComplete();
    });
}

function viewShowing(
    bounds: { x: number; y: number; width: number; height: number },
    screenWidth: number,
    screenHeight: number,
): { scale: number; offset: Point } {
    const scale = Math.min(screenWidth / bounds.width, screenHeight / bounds.height) * 0.9;
    const centerX = bounds.x + bounds.width / 2;
    const centerY = bounds.y + bounds.height / 2;

    return {
        scale,
        offset: {
            x: screenWidth / 2 - centerX * scale,
            y: screenHeight / 2 - centerY * scale,
        },
    };
}
