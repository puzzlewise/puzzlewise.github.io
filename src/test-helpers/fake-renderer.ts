import { vi, type Mock } from 'vitest';
import type { Renderer } from '../renderer/types.js';

export interface FakeRenderer extends Renderer {
    init: Mock<Renderer['init']>;
    renderState: Mock<Renderer['renderState']>;
    bringGroupToFront: Mock<Renderer['bringGroupToFront']>;
    groupOrder: Mock<Renderer['groupOrder']>;
    setGroupOrder: Mock<Renderer['setGroupOrder']>;
    setViewportTransform: Mock<Renderer['setViewportTransform']>;
    transitionViewport: Mock<Renderer['transitionViewport']>;
    animateGroupRotation: Mock<Renderer['animateGroupRotation']>;
    setGroupDragging: Mock<Renderer['setGroupDragging']>;
    setGroupSelected: Mock<Renderer['setGroupSelected']>;
    setGroupHeld: Mock<Renderer['setGroupHeld']>;
    setAppearance: Mock<Renderer['setAppearance']>;
    pieceIdAtPoint: Mock<Renderer['pieceIdAtPoint']>;
    photoSettled: Mock<Renderer['photoSettled']>;
    prefetchPhoto: Mock<Renderer['prefetchPhoto']>;
    destroy: Mock<Renderer['destroy']>;
}

export function createFakeRenderer(): FakeRenderer {
    return {
        init: vi.fn(),
        renderState: vi.fn(),
        bringGroupToFront: vi.fn(),
        groupOrder: vi.fn<Renderer['groupOrder']>(() => []),
        setGroupOrder: vi.fn(),
        setViewportTransform: vi.fn(),
        transitionViewport: vi.fn(() => Promise.resolve()),
        animateGroupRotation: vi.fn(() => Promise.resolve()),
        setGroupDragging: vi.fn(),
        setGroupSelected: vi.fn(),
        setGroupHeld: vi.fn(),
        setAppearance: vi.fn(),
        pieceIdAtPoint: vi.fn<Renderer['pieceIdAtPoint']>(() => null),
        photoSettled: vi.fn(() => new Promise<'loaded' | 'failed'>(() => {})),
        prefetchPhoto: vi.fn(),
        destroy: vi.fn(),
    };
}
