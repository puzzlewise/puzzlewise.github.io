/**
 * @vitest-environment jsdom
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
    shouldConfirmNewGame,
    createNewGameButton,
} from './new-game-button.js';
import { showToast } from './toast.js';
import { createNewGameIcon } from './tool-icons.js';

vi.mock('./toast.js', () => ({ showToast: vi.fn() }));

describe('shouldConfirmNewGame', () => {
    it('should not confirm when game is completed', () => {
        expect(shouldConfirmNewGame(true, 1, 48)).toBe(false);
    });

    it('should not confirm when all pieces are still separate (no progress)', () => {
        expect(shouldConfirmNewGame(false, 48, 48)).toBe(false);
    });

    it('should not confirm when there is no game at all (zero counts)', () => {
        expect(shouldConfirmNewGame(false, 0, 0)).toBe(false);
    });

    it('should confirm when some pieces have been merged', () => {
        expect(shouldConfirmNewGame(false, 47, 48)).toBe(true);
    });

    it('should confirm when many pieces are merged', () => {
        expect(shouldConfirmNewGame(false, 10, 48)).toBe(true);
    });

    it('should confirm when only 2 groups remain (almost done)', () => {
        expect(shouldConfirmNewGame(false, 2, 48)).toBe(true);
    });

    it('should not confirm completed game even with 1 group', () => {
        expect(shouldConfirmNewGame(true, 1, 48)).toBe(false);
    });
});

describe('createNewGameButton', () => {
    let container: HTMLElement;
    let onNewGame: ReturnType<typeof vi.fn<() => void>>;
    let confirmFn: ReturnType<typeof vi.fn<(message: string) => boolean>>;

    beforeEach(() => {
        vi.mocked(showToast).mockClear();
        container = document.createElement('div');
        onNewGame = vi.fn<() => void>();
        confirmFn = vi.fn<(message: string) => boolean>().mockReturnValue(true);
    });

    function createButton(overrides: {
        isCompleted?: () => boolean;
        getGroupCount?: () => number;
        getPieceCount?: () => number;
        blocked?: () => string | null;
    } = {}) {
        return createNewGameButton({
            container,
            isCompleted: overrides.isCompleted ?? (() => false),
            getGroupCount: overrides.getGroupCount ?? (() => 48),
            getPieceCount: overrides.getPieceCount ?? (() => 48),
            onNewGame,
            confirm: confirmFn,
            blocked: overrides.blocked,
        });
    }

    it('should add a button to the container', () => {
        createButton();

        const button = container.querySelector('button');
        expect(button).not.toBeNull();
        expect(button!.querySelector('svg')!.outerHTML).toBe(createNewGameIcon().outerHTML);
        expect(button!.getAttribute('aria-label')).toBe('New Game');
        expect(button!.title).toBe('New Game');
    });

    it('should have the correct class name', () => {
        createButton();

        const button = container.querySelector('button');
        expect(button!.className).toBe('new-game-button');
    });

    it('should call onNewGame without confirm when no progress', () => {
        createButton({
            getGroupCount: () => 48,
            getPieceCount: () => 48,
        });

        const button = container.querySelector('button')!;
        button.click();

        expect(confirmFn).not.toHaveBeenCalled();
        expect(onNewGame).toHaveBeenCalledOnce();
    });

    it('should call onNewGame without confirm when game is completed', () => {
        createButton({
            isCompleted: () => true,
            getGroupCount: () => 1,
            getPieceCount: () => 48,
        });

        const button = container.querySelector('button')!;
        button.click();

        expect(confirmFn).not.toHaveBeenCalled();
        expect(onNewGame).toHaveBeenCalledOnce();
    });

    it('should show confirm dialog when game has progress', () => {
        createButton({
            getGroupCount: () => 30,
            getPieceCount: () => 48,
        });

        const button = container.querySelector('button')!;
        button.click();

        expect(confirmFn).toHaveBeenCalledOnce();
        expect(confirmFn).toHaveBeenCalledWith(
            'Start a new game? Your current progress will be lost.',
        );
    });

    it('should call onNewGame when confirm is accepted', () => {
        confirmFn.mockReturnValue(true);

        createButton({
            getGroupCount: () => 30,
            getPieceCount: () => 48,
        });

        const button = container.querySelector('button')!;
        button.click();

        expect(onNewGame).toHaveBeenCalledOnce();
    });

    it('should NOT call onNewGame when confirm is canceled', () => {
        confirmFn.mockReturnValue(false);

        createButton({
            getGroupCount: () => 30,
            getPieceCount: () => 48,
        });

        const button = container.querySelector('button')!;
        button.click();

        expect(onNewGame).not.toHaveBeenCalled();
    });

    it.each([
        ['a half-solved', 30],
        ['an untouched', 48],
    ])('only says why while it is blocked, for %s puzzle', (_name, groupCount) => {
        createButton({ getGroupCount: () => groupCount, blocked: () => 'Not now' });

        container.querySelector('button')!.click();

        expect(vi.mocked(showToast).mock.calls).toEqual([['Not now']]);
        expect(confirmFn).not.toHaveBeenCalled();
        expect(onNewGame).not.toHaveBeenCalled();
    });

    it.each([
        ['a half-solved', 30, 1],
        ['an untouched', 48, 0],
    ])('works as usual when it is not blocked, for %s puzzle', (_name, groupCount, questions) => {
        createButton({ getGroupCount: () => groupCount, blocked: () => null });

        container.querySelector('button')!.click();

        expect(showToast).not.toHaveBeenCalled();
        expect(confirmFn).toHaveBeenCalledTimes(questions);
        expect(onNewGame).toHaveBeenCalledOnce();
    });

    it('should remove button on cleanup', () => {
        const cleanup = createButton();

        expect(container.querySelector('button')).not.toBeNull();

        cleanup();

        expect(container.querySelector('button')).toBeNull();
    });

    it('should not respond to clicks after cleanup', () => {
        const cleanup = createButton({
            getGroupCount: () => 48,
            getPieceCount: () => 48,
        });

        const button = container.querySelector('button')!;
        cleanup();

        button.click();

        expect(onNewGame).not.toHaveBeenCalled();
    });
});
