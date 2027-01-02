import type { GameSession } from './game-session.js';
import { clearGameContext } from '../analytics/game-context.js';
import {
    clearSavedGame,
    hasSavedGame,
    loadSavedGame,
    type LoadOutcome,
    type SerializedViewport,
} from '../persistence/index.js';

export interface OwnSlot {
    park(): void;
    load(): LoadOutcome;
    isEmpty(): boolean;
    shown(): void;
    moved(seed: number | undefined): void;
}

export function createOwnSlot(deps: {
    session: Pick<GameSession, 'current' | 'hasPlayableGame'>;
    inRoom(): boolean;
    selectedGroupIds(): Iterable<number>;
    viewport(): SerializedViewport;
    flushSave(): void;
}): OwnSlot {
    let parked: Extract<LoadOutcome, { status: 'ok' }> | undefined;

    return {
        park(): void {
            if (deps.inRoom() || !deps.session.hasPlayableGame()) return;
            deps.flushSave();
            const state = deps.session.current();
            if (!state) return;
            const { scale, offset } = deps.viewport();
            parked = {
                status: 'ok',
                state,
                selection: [...deps.selectedGroupIds()],
                viewport: { scale, offset: { ...offset } },
            };
        },

        load(): LoadOutcome {
            return parked ?? loadSavedGame();
        },

        isEmpty(): boolean {
            return !parked && !hasSavedGame();
        },

        shown(): void {
            parked = undefined;
        },

        moved(seed: number | undefined): void {
            parked = undefined;
            if (clearSavedGame(seed)) clearGameContext();
        },
    };
}
