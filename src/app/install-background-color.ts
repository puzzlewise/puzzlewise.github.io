import {
    loadColorPreference,
    saveColorPreference,
    applyBackgroundColor,
    adoptSharedBackgroundColor,
    onColorSchemeChange,
    createBackgroundColorPicker,
    loadPieceOutlinePreference,
    applyPieceOutline,
    loadPieceOutlineColorPreference,
    applyPieceOutlineColor,
    loadOutlineConstantWidthPreference,
    applyOutlineConstantWidth,
    loadOutlineInsidePreference,
    applyOutlineInside,
    type SharedColorOutcome,
} from '../ui/index.js';
import { track } from '../analytics/index.js';

export interface BackgroundColorControl {
    adopt(id: string): SharedColorOutcome;
}

export function installBackgroundColor(deps: {
    container: HTMLElement;
}): BackgroundColorControl {
    const { container } = deps;

    applyPieceOutline(loadPieceOutlinePreference());
    applyPieceOutlineColor(loadPieceOutlineColorPreference());
    applyOutlineConstantWidth(loadOutlineConstantWidthPreference());
    applyOutlineInside(loadOutlineInsidePreference());

    let currentColorId = loadColorPreference();
    applyBackgroundColor(currentColorId);

    onColorSchemeChange(() => applyBackgroundColor(currentColorId));

    const picker = createBackgroundColorPicker({
        container,
        selectedId: currentColorId,
        onSelect: (id) => {
            if (id !== currentColorId) {
                track('background-color-changed', { from: currentColorId, to: id });
            }
            currentColorId = id;
            saveColorPreference(id);
            applyBackgroundColor(id);
        },
    });

    return {
        adopt(id: string): SharedColorOutcome {
            const outcome = adoptSharedBackgroundColor(id);
            if (outcome === 'adopted') {
                currentColorId = id;
                picker.setSelected(id);
            }
            return outcome;
        },
    };
}
