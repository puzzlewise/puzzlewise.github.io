import type { GameState } from '../model/types.js';
import { decodeShareCredit, type SharePayload } from '../sharing/index.js';
import { isDataUrl } from '../sharing/safe-url.js';
import { showLoadingOverlay, hideLoadingOverlay, yieldForPaint, showToast } from '../ui/index.js';
import { createNewGameAsync, GenerationCanceledError } from '../game/index.js';
import { applyProgress } from '../game/reconstruct-groups.js';
import { track } from '../analytics/index.js';
import type { NewGameData, ReplacedGameData } from '../analytics/index.js';
import { shareInitOptions } from './share-payload-to-init.js';
import { buildSharedGameData } from './new-game-payload.js';
import { buildPieceCountMismatchData } from './piece-count-mismatch-payload.js';
import type { PieceCountMismatch } from '../puzzle/topology/generator.js';
import { diagnostics } from '../diagnostics.js';
import type { BackgroundColorControl } from './install-background-color.js';
import type { GameSession } from './game-session.js';

export interface LoadSharedPuzzleDeps {
    container: HTMLElement;
    session: Pick<GameSession, 'install' | 'uninstall'>;
    fitView: (state: GameState) => void;
    persistNewPuzzle: (state: GameState) => void;
    backgroundColor: BackgroundColorControl;
    onGameAnalytics: (data: NewGameData, state: GameState) => void;
    replacedGameAnalytics: (savedState: GameState | undefined) => ReplacedGameData | undefined;
    hasPlayableGame: () => boolean;
    superseded?: AbortSignal;
}

export async function loadSharedPuzzle(
    payload: SharePayload,
    savedState: GameState | undefined,
    deps: LoadSharedPuzzleDeps,
    source: 'shared' | 'repro' = 'shared',
): Promise<void> {
    const { superseded } = deps;
    if (superseded?.aborted) return;
    const startedAt = performance.now();
    const controller = new AbortController();
    superseded?.addEventListener('abort', () => controller.abort(), { once: true });
    showLoadingOverlay(
        undefined,
        deps.hasPlayableGame() ? { onCancel: () => controller.abort() } : {},
    );
    try {
        const imageSize = { width: payload.is[0], height: payload.is[1] };

        const imageUrl = payload.i === 'blank' || isDataUrl(payload.i)
            ? null
            : payload.i;

        const viewport = {
            width: deps.container.clientWidth || window.innerWidth,
            height: deps.container.clientHeight || window.innerHeight,
        };

        await yieldForPaint();

        let pieceCountMismatch: PieceCountMismatch | undefined;
        const { state, generation } = await createNewGameAsync(
            imageUrl,
            imageSize,
            viewport,
            { cols: payload.g[0], rows: payload.g[1] },
            {
                ...shareInitOptions(payload),
                onPieceCountMismatch: (m) => { pieceCountMismatch = m; },
            },
            controller.signal,
        );

        if (superseded?.aborted) return;

        if (payload.a) {
            state.attribution = {
                photographerName: payload.a.n,
                photographerUrl: payload.a.u,
                photoUrl: payload.a.p,
            };
            const credit = decodeShareCredit(payload.a.c);
            if (credit !== undefined) state.attribution.credit = credit;
        }

        let progressRefused: NewGameData['progressRefused'];
        if (payload.pr) {
            const outcome = applyProgress(state, payload.pr);
            if (outcome !== 'applied') {
                progressRefused = outcome;
                showToast("Couldn't load progress — starting from scratch");
            }
        }

        const replaced = deps.replacedGameAnalytics(savedState);

        try {
            deps.session.install(state);
            deps.fitView(state);
            deps.persistNewPuzzle(state);
        } catch (err) {
            deps.session.uninstall();
            throw err;
        }

        let sharedColor: NonNullable<NewGameData['sharedColor']> = 'none';
        if (payload.bgc !== undefined) {
            sharedColor = deps.backgroundColor.adopt(payload.bgc);
        }

        const data = buildSharedGameData({
            state,
            includesProgress: payload.pr !== undefined,
            progressRefused,
            recipientHadSavedState: savedState !== undefined,
            sharedColor,
            generation,
        });
        deps.onGameAnalytics(data, state);
        track('new-game-started', { ...data, ...replaced });

        if (pieceCountMismatch) {
            const mismatchData =
                buildPieceCountMismatchData(state, pieceCountMismatch, source);
            track('piece-count-mismatch', mismatchData);
            diagnostics.warn('[piece-count] repro params', mismatchData);
        }
    } catch (err) {
        if (superseded?.aborted) return;
        if (err instanceof GenerationCanceledError) {
            track('generation-canceled', {
                source,
                cutStyle: payload.c,
                orientation: payload.g[1] > payload.g[0] ? 'portrait' : 'landscape',
                cols: payload.g[0],
                rows: payload.g[1],
                elapsedMs: Math.round(performance.now() - startedAt),
            });
            return;
        }
        throw err;
    } finally {
        if (!superseded?.aborted) hideLoadingOverlay();
    }
}
