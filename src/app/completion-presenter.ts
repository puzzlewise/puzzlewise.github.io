import type { GameState } from '../model/types.js';
import type { RotationFocus } from '../interaction/index.js';
import { showCompletionOverlay } from '../ui/index.js';

export interface CompletionPresenter {
    show(state: GameState): void;
    remove(): void;
}

export function createCompletionPresenter(deps: {
    container: HTMLElement;
    rotationFocus: RotationFocus;
}): CompletionPresenter {
    const { container, rotationFocus } = deps;
    let hideCurrent: (() => void) | null = null;

    return {
        show(state: GameState): void {
            if (hideCurrent) return;
            rotationFocus.clearFocus();
            hideCurrent = showCompletionOverlay({
                container,
                state,
                onDismiss: () => {
                    hideCurrent = null;
                },
            });
        },

        remove(): void {
            hideCurrent?.();
            hideCurrent = null;
        },
    };
}
