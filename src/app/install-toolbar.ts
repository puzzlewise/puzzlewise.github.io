import type { GameState } from '../model/types.js';
import {
    createNewGameButton,
    createGatherPiecesButton,
    createSelectToolButton,
    createMarqueeToolButton,
    createDeselectButton,
    createHelpButton,
    createHelpModal,
    createSettingsButton,
    createSettingsModal,
} from '../ui/index.js';
import type { SelectionManager } from '../interaction/selection-manager.js';
import type { BackgroundColorControl } from './install-background-color.js';
import type { GameSession } from './game-session.js';
import type { TableEdits } from '../interaction/table-edits.js';

export interface InstallToolbarDeps {
    container: HTMLElement;
    session: Pick<GameSession, 'current'>;
    selectionManager: SelectionManager;
    fitView: (state: GameState, selectedGroupIds: ReadonlySet<number>) => void;
    save: (state: GameState) => void;
    onNewGame: () => void;
    installBackgroundColorControl: (toolbar: HTMLElement) => BackgroundColorControl;
    solve: () => void;
    tableEdits: TableEdits;
    canGrab?: (groupId: number) => boolean;
    installPeopleButton?: (toolbar: HTMLElement) => void;
    newGameBlocked?: () => string | null;
}

export function installToolbar(deps: InstallToolbarDeps): BackgroundColorControl {
    const {
        container,
        session,
        selectionManager,
        fitView,
        save,
        onNewGame,
        installBackgroundColorControl,
        solve,
        tableEdits,
        canGrab = () => true,
        installPeopleButton,
        newGameBlocked,
    } = deps;

    createSelectToolButton({ container, selectionManager });

    createMarqueeToolButton({ container, selectionManager });

    createDeselectButton({ container, selectionManager });

    const toolbar = document.createElement('div');
    toolbar.className = 'right-toolbar';
    container.appendChild(toolbar);

    installPeopleButton?.(toolbar);

    createNewGameButton({
        container: toolbar,
        isCompleted: () => session.current()?.completed ?? false,
        getGroupCount: () => session.current()?.groups.length ?? 0,
        getPieceCount: () => session.current()?.pieces.length ?? 0,
        onNewGame,
        blocked: newGameBlocked,
    });

    createGatherPiecesButton({
        container: toolbar,
        onGatherPieces: () => {
            const state = session.current();
            if (!state) return;
            const gathered = state.groups.map((g) => g.id).filter(canGrab);
            if (gathered.length === 0 && state.groups.length > 0) return;
            tableEdits.commit(gathered, () => {
                fitView(state, selectionManager.selectedGroupIds);
                return [];
            });
            save(state);
        },
    });

    const backgroundColor = installBackgroundColorControl(toolbar);

    createHelpButton({
        container: toolbar,
        onShowHelp: () => {
            createHelpModal({ container, state: session.current() });
        },
    });

    createSettingsButton({
        container: toolbar,
        onShowSettings: () => {
            createSettingsModal({
                container,
                getState: () => session.current(),
                onSolve: solve,
            });
        },
    });

    return backgroundColor;
}
