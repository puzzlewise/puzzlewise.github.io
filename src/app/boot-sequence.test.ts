/**
 * @vitest-environment jsdom
 */

import { describe, it, expect, beforeEach, afterEach, vi, type Mock } from 'vitest';

vi.mock('../ui/loading-overlay.js', () => ({
    showLoadingOverlay: vi.fn(),
    hideLoadingOverlay: vi.fn(),
}));
vi.mock('../ui/index.js', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../ui/index.js')>()),
    createNewGameDialog: vi.fn(),
}));

import { hideLoadingOverlay } from '../ui/loading-overlay.js';
import { SelectionManager, ViewportTransform } from '../interaction/index.js';
import { makeSavedGameState } from '../test-helpers/fixtures.js';
import { loadSavedGame, saveNewPuzzle, STORAGE_KEY } from '../persistence/index.js';
import { saveCutStylePreference } from '../game/cut-styles.js';
import { saveComposableConfigPreference } from '../game/composable-config.js';
import { saveFractalConfigPreference } from '../game/fractal-config.js';
import { saveWavyConfigPreference } from '../game/wavy-config.js';
import { saveImageSourcePreference } from '../game/image-source.js';
import { saveImageCategoryPreference, saveVibrantPreference } from '../game/image-categories.js';
import { saveSizePreference } from '../game/puzzle-sizes.js';
import { createNewGameDialog, saveRotationEnabledPreference } from '../ui/index.js';
import type { GameState, GridSize } from '../model/types.js';
import { runBootSequence, type BootSequenceDeps } from './boot-sequence.js';
import type { StartNewGameOptions } from './start-new-game.js';
import { createSaveCoordinator } from './save-coordinator.js';
import { openNewGameDialog } from './new-game-flow.js';

function dismissCorruptSaveDialog(container: HTMLElement): void {
    const btn = Array.from(
        container.querySelectorAll<HTMLButtonElement>('.corrupt-save-btn'),
    ).find((b) => b.textContent === 'Start new game')!;
    btn.click();
}

async function flushUntil(predicate: () => boolean): Promise<void> {
    for (let i = 0; i < 50; i++) {
        if (predicate()) return;
        await Promise.resolve();
    }
    throw new Error('flushUntil: condition never became true');
}

describe('runBootSequence', () => {
    let umamiTrack: ReturnType<typeof vi.fn>;
    let install: Mock<(state: GameState) => void>;
    let restoreSelection: Mock<(saved: readonly number[]) => void>;
    let onResumed: Mock<(state: GameState) => void>;
    let start: Mock<(gridSize: GridSize, options: StartNewGameOptions) => Promise<void>>;
    let hasPlayableGame: boolean;

    beforeEach(() => {
        localStorage.clear();
        sessionStorage.clear();
        umamiTrack = vi.fn();
        (window as unknown as { umami: { track: typeof umamiTrack } }).umami = { track: umamiTrack };
        install = vi.fn();
        restoreSelection = vi.fn();
        onResumed = vi.fn();
        start = vi.fn(async () => { hasPlayableGame = true; });
        hasPlayableGame = false;
        vi.spyOn(console, 'error').mockImplementation(() => {});
        vi.spyOn(console, 'warn').mockImplementation(() => {});
    });

    afterEach(() => {
        delete (window as unknown as { umami?: unknown }).umami;
        vi.restoreAllMocks();
        vi.clearAllMocks();
    });

    function deps(overrides: Partial<BootSequenceDeps> = {}): BootSequenceDeps {
        return {
            container: document.createElement('div'),
            session: { install, restoreSelection, hasPlayableGame: () => hasPlayableGame },
            viewportTransform: new ViewportTransform(),
            applyTransform: vi.fn(),
            tryLoadShared: vi.fn(async () => false),
            isRescueReloadPending: () => false,
            start,
            onResumed,
            ...overrides,
        };
    }

    it('stops after a share link handled the boot, even with a readable save waiting', async () => {
        saveNewPuzzle(makeSavedGameState(), [0]);
        const d = deps({ tryLoadShared: vi.fn(async () => true) });
        await runBootSequence(d);
        expect(start).not.toHaveBeenCalled();
        expect(install).not.toHaveBeenCalled();
        expect(onResumed).not.toHaveBeenCalled();
        expect(console.error).not.toHaveBeenCalled();
    });

    it('stops after an invite opened a room, before looking at share links or the saved game', async () => {
        saveNewPuzzle(makeSavedGameState(), [0]);
        const d = deps({ tryOpenRoom: vi.fn(async () => true) });
        await runBootSequence(d);
        expect(d.tryLoadShared).not.toHaveBeenCalled();
        expect(start).not.toHaveBeenCalled();
        expect(install).not.toHaveBeenCalled();
        expect(hideLoadingOverlay).not.toHaveBeenCalled();
    });

    it('stops, leaving the overlay alone, when an invite took over during a share link check', async () => {
        saveNewPuzzle(makeSavedGameState(), [0]);
        const intent = new AbortController();
        await runBootSequence(deps({
            superseded: intent.signal,
            tryLoadShared: vi.fn(async () => {
                intent.abort();
                return false;
            }),
        }));
        expect(install).not.toHaveBeenCalled();
        expect(start).not.toHaveBeenCalled();
        expect(hideLoadingOverlay).not.toHaveBeenCalled();
    });

    it('starts nothing once the corrupt-save dialog closes if an invite took over behind it', async () => {
        localStorage.setItem(STORAGE_KEY, 'garbage');
        const intent = new AbortController();
        const d = deps({ superseded: intent.signal });
        const boot = runBootSequence(d);
        await flushUntil(() => d.container.querySelector('.corrupt-save-btn') !== null);
        intent.abort();
        dismissCorruptSaveDialog(d.container);
        await boot;
        expect(start).not.toHaveBeenCalled();
    });

    it('goes on to the saved game when no room opened', async () => {
        saveNewPuzzle(makeSavedGameState(), [0]);
        const d = deps({ tryOpenRoom: vi.fn(async () => false) });
        await runBootSequence(d);
        expect(d.tryLoadShared).toHaveBeenCalledOnce();
        expect(install).toHaveBeenCalledOnce();
    });

    it('goes on to the saved game and hides the overlay when opening a room throws', async () => {
        saveNewPuzzle(makeSavedGameState(), [0]);
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        await runBootSequence(deps({ tryOpenRoom: vi.fn(async () => { throw new Error('room boom'); }) }));
        expect(install).toHaveBeenCalledOnce();
        expect(hideLoadingOverlay).toHaveBeenCalled();
        expect(warn).toHaveBeenCalledExactlyOnceWith('[rooms] failed: boot (Error: room boom)');
        warn.mockRestore();
    });

    it('does not try to resume a room after a share link handled the boot', async () => {
        const tryResumeRoom = vi.fn(async () => true);
        await runBootSequence(deps({ tryLoadShared: vi.fn(async () => true), tryResumeRoom }));
        expect(tryResumeRoom).not.toHaveBeenCalled();
    });

    it('stops after a room resumed, leaving the overlay to the room', async () => {
        saveNewPuzzle(makeSavedGameState(), [0]);
        const loadSaved = vi.fn(loadSavedGame);
        await runBootSequence(deps({ tryResumeRoom: vi.fn(async () => true), loadSaved }));
        expect(loadSaved).not.toHaveBeenCalled();
        expect(install).not.toHaveBeenCalled();
        expect(start).not.toHaveBeenCalled();
        expect(hideLoadingOverlay).not.toHaveBeenCalled();
    });

    it('goes on to the saved game when no room resumed', async () => {
        saveNewPuzzle(makeSavedGameState(), [0]);
        await runBootSequence(deps({ tryResumeRoom: vi.fn(async () => false) }));
        expect(install).toHaveBeenCalledOnce();
        expect(hideLoadingOverlay).toHaveBeenCalled();
    });

    it('reports a throw from resuming a room and goes on to the saved game', async () => {
        saveNewPuzzle(makeSavedGameState(), [0]);
        await runBootSequence(deps({ tryResumeRoom: vi.fn(async () => { throw new Error('resume boom'); }) }));
        expect(install).toHaveBeenCalledOnce();
        expect(hideLoadingOverlay).toHaveBeenCalled();
        expect(console.warn).toHaveBeenCalledExactlyOnceWith('[rooms] failed: boot (Error: resume boom)');
    });

    it('loads nothing when an invite took over while a room was being resumed', async () => {
        saveNewPuzzle(makeSavedGameState(), [0]);
        const intent = new AbortController();
        await runBootSequence(deps({
            superseded: intent.signal,
            tryResumeRoom: vi.fn(async () => {
                intent.abort();
                return false;
            }),
        }));
        expect(install).not.toHaveBeenCalled();
        expect(start).not.toHaveBeenCalled();
        expect(hideLoadingOverlay).not.toHaveBeenCalled();
    });

    it('installs what a supplied loader returns, with its viewport and selection', async () => {
        const state = makeSavedGameState();
        const viewport = { scale: 3, offset: { x: 4, y: 5 } };
        const d = deps({ loadSaved: () => ({ status: 'ok', state, selection: [0], viewport }) });
        await runBootSequence(d);
        expect(install.mock.calls[0][0]).toBe(state);
        expect(d.viewportTransform.getState()).toEqual(viewport);
        expect(restoreSelection).toHaveBeenCalledWith([0]);
        expect(start).not.toHaveBeenCalled();
    });

    it('starts a fresh puzzle when there is no save', async () => {
        await runBootSequence(deps());
        expect(start).toHaveBeenCalledTimes(1);
        expect(onResumed).not.toHaveBeenCalled();
        expect(console.error).not.toHaveBeenCalled();
    });

    it('marks a brand-new visitor as first-run', async () => {
        await runBootSequence(deps());
        expect(start.mock.calls[0][1].imageSource).toBe('first-run');
        expect(console.error).not.toHaveBeenCalled();
    });

    it('is not first-run when an image-source preference exists, even with no save', async () => {
        saveImageSourcePreference('unsplash');
        await runBootSequence(deps());
        expect(start.mock.calls[0][1].imageSource).toBe('unsplash');
        expect(console.error).not.toHaveBeenCalled();
    });

    it('is not first-run when an image-category preference exists, even with no save', async () => {
        saveImageCategoryPreference('nature');
        await runBootSequence(deps());
        expect(start.mock.calls[0][1].imageSource).toBeUndefined();
        expect(console.error).not.toHaveBeenCalled();
    });

    it('hides the loading overlay when boot finishes', async () => {
        await runBootSequence(deps());
        expect(hideLoadingOverlay).toHaveBeenCalled();
        expect(console.error).not.toHaveBeenCalled();
    });

    it('leaves the overlay up when a rescue reload is pending', async () => {
        await runBootSequence(deps({
            tryLoadShared: vi.fn(async () => true),
            isRescueReloadPending: () => true,
        }));
        expect(hideLoadingOverlay).not.toHaveBeenCalled();
        expect(console.error).not.toHaveBeenCalled();
    });

    it('substitutes a Classic puzzle when the preferred start fails', async () => {
        const failing = vi.fn()
            .mockRejectedValueOnce(new Error('chunk boom'))
            .mockImplementationOnce(async () => { hasPlayableGame = true; });
        await runBootSequence(deps({ start: failing }));
        expect(failing).toHaveBeenCalledTimes(2);
        expect(failing.mock.calls[1][1].bootFallback).toBe(true);
    });

    it('substitutes a Classic puzzle when the preferred start fails after its state became current', async () => {
        let current: GameState | undefined;
        const session = {
            install,
            restoreSelection,
            hasPlayableGame: () => hasPlayableGame,
            current: () => current,
        };
        const failing = vi.fn()
            .mockImplementationOnce(async () => {
                current = makeSavedGameState();
                throw new Error('render boom');
            })
            .mockImplementationOnce(async () => { hasPlayableGame = true; });
        await runBootSequence(deps({ session, start: failing }));
        expect(failing).toHaveBeenCalledTimes(2);
        expect(failing.mock.calls[1][1].bootFallback).toBe(true);
    });

    it('drops the per-style configs but keeps size, image, vibrancy and rotation in the fallback', async () => {
        saveCutStylePreference('fractal');
        saveFractalConfigPreference({ borderless: true });
        saveWavyConfigPreference({ borderless: true });
        saveImageSourcePreference('blank');
        saveImageCategoryPreference('nature');
        saveVibrantPreference(true);
        saveRotationEnabledPreference(true);

        const failing = vi.fn()
            .mockRejectedValueOnce(new Error('boom'))
            .mockImplementationOnce(async () => { hasPlayableGame = true; });
        await runBootSequence(deps({ start: failing }));

        const preferredOptions = failing.mock.calls[0][1];
        expect(preferredOptions).toEqual({
            cutStyle: 'fractal',
            composableConfig: undefined,
            imageSource: 'blank',
            imageCategory: 'nature',
            fractalConfig: { borderless: true },
            wavyConfig: { borderless: true },
            vibrant: true,
            rotationEnabled: true,
        });

        const fallbackOptions = failing.mock.calls[1][1];
        expect(fallbackOptions).toEqual({
            bootFallback: true,
            imageSource: 'blank',
            imageCategory: 'nature',
            vibrant: true,
            rotationEnabled: true,
        });

        expect(failing.mock.calls[1][0]).toEqual(failing.mock.calls[0][0]);
    });

    it('passes every option the New Game dialog passes, apart from how it picked the image, so a first-load save matches the last choice', async () => {
        const composableConfig = {
            baseCut: 'sine' as const,
            horizontalAmplitude: 0.2,
            horizontalFrequency: 1.5,
            verticalAmplitude: 0.3,
            verticalFrequency: 2,
            tabGenerator: 'classic' as const,
            borderless: true,
            jitter: 0.15,
            smooth: false,
            ripplesCenters: 2,
            ripplesSpacing: 9,
            ripplesProportion: 1.875,
            ripplesSeam: 1,
        };
        saveCutStylePreference('composable');
        saveComposableConfigPreference(composableConfig);
        saveFractalConfigPreference({ borderless: true });
        saveWavyConfigPreference({ borderless: true });
        await runBootSequence(deps());
        openNewGameDialog({ container: document.createElement('div'), start });
        const dialog = vi.mocked(createNewGameDialog).mock.calls[0][0];
        dialog.onSelect({
            sizeId: dialog.selectedSizeId,
            cutStyleId: 'composable',
            composableConfig,
            fractalConfig: { borderless: true },
            wavyConfig: { borderless: true },
            rotationEnabled: false,
            imageChoice: { kind: 'surprise' },
            imageCategory: 'nature',
            vibrant: false,
        });

        const imagePickOptions = new Set(['queryOverride', 'pickedImage', 'altProxyUrl']);
        const bootOptions: Record<string, unknown> = { ...start.mock.calls[0][1] };
        const dialogOptions = Object.entries(start.mock.calls[1][1]).filter(([key]) => !imagePickOptions.has(key));
        expect(Object.keys(bootOptions).sort()).toEqual(dialogOptions.map(([key]) => key).sort());
        const definedInDialog = dialogOptions.filter(([, value]) => value !== undefined).map(([key]) => key);
        expect(definedInDialog.filter((key) => bootOptions[key] === undefined)).toEqual([]);
    });

    it('starts both the preferred and the fallback puzzle at the remembered size', async () => {
        saveSizePreference('96');
        const failing = vi.fn()
            .mockRejectedValueOnce(new Error('boom'))
            .mockImplementationOnce(async () => { hasPlayableGame = true; });
        await runBootSequence(deps({ start: failing }));
        expect(failing.mock.calls[0][0]).toEqual({ cols: 12, rows: 8 });
        expect(failing.mock.calls[1][0]).toEqual({ cols: 12, rows: 8 });
    });

    it('converts a composable slider preference into the generator config for the preferred start', async () => {
        saveCutStylePreference('composable');
        saveComposableConfigPreference({
            baseCut: 'sine',
            horizontalAmplitude: 0.2,
            horizontalFrequency: 1.5,
            verticalAmplitude: 0.3,
            verticalFrequency: 2,
            tabGenerator: 'classic',
            borderless: true,
            jitter: 0.15,
            smooth: false,
            ripplesCenters: 2,
            ripplesSpacing: 9,
            ripplesProportion: 1.875,
            ripplesSeam: 1,
        });
        await runBootSequence(deps());
        expect(start.mock.calls[0][1].composableConfig).toEqual({
            baseCutGenerator: 'sine',
            baseCutConfig: { ha: 0.2, hf: 1.5, va: 0.3, vf: 2 },
            tabGenerator: 'classic',
            tabConfig: {},
            borderless: true,
        });
    });

    it('leaves the composable config out of the fallback start because a saved config may be what failed', async () => {
        saveCutStylePreference('composable');
        saveComposableConfigPreference({
            baseCut: 'sine',
            horizontalAmplitude: 0.2,
            horizontalFrequency: 1.5,
            verticalAmplitude: 0.3,
            verticalFrequency: 2,
            tabGenerator: 'classic',
            borderless: true,
            jitter: 0.15,
            smooth: false,
            ripplesCenters: 2,
            ripplesSpacing: 9,
            ripplesProportion: 1.875,
            ripplesSeam: 1,
        });
        const failing = vi.fn()
            .mockRejectedValueOnce(new Error('boom'))
            .mockImplementationOnce(async () => { hasPlayableGame = true; });
        await runBootSequence(deps({ start: failing }));
        expect(failing.mock.calls[0][1].composableConfig).toBeDefined();
        expect(failing.mock.calls[1][1].composableConfig).toBeUndefined();
        expect(failing.mock.calls[1][1].cutStyle).toBeUndefined();
    });

    it('does not convert a stale composable preference when the cut style is not composable', async () => {
        saveCutStylePreference('fractal');
        saveComposableConfigPreference({
            baseCut: 'sine',
            horizontalAmplitude: 0.2,
            horizontalFrequency: 1.5,
            verticalAmplitude: 0.3,
            verticalFrequency: 2,
            tabGenerator: 'classic',
            borderless: true,
            jitter: 0.15,
            smooth: false,
            ripplesCenters: 2,
            ripplesSpacing: 9,
            ripplesProportion: 1.875,
            ripplesSeam: 1,
        });
        await runBootSequence(deps());
        expect(start.mock.calls[0][1].composableConfig).toBeUndefined();
        expect(console.error).not.toHaveBeenCalled();
    });

    describe('a readable saved game', () => {
        it('installs the state and restores the selection', async () => {
            saveNewPuzzle(makeSavedGameState(), [0]);
            await runBootSequence(deps());
            expect(install).toHaveBeenCalledWith(
                expect.objectContaining({ imageUrl: 'test-image.jpg' }),
            );
            expect(restoreSelection).toHaveBeenCalledWith([0]);
            expect(start).not.toHaveBeenCalled();
            expect(console.error).not.toHaveBeenCalled();
        });

        it('reports the installed state as resumed, after installing it', async () => {
            saveNewPuzzle(makeSavedGameState(), [0]);
            await runBootSequence(deps());
            expect(onResumed).toHaveBeenCalledTimes(1);
            expect(onResumed.mock.calls[0][0]).toBe(install.mock.calls[0][0]);
            expect(install.mock.invocationCallOrder[0]).toBeLessThan(
                onResumed.mock.invocationCallOrder[0],
            );
        });

        it('applies a saved viewport', async () => {
            saveNewPuzzle(makeSavedGameState(), [], { scale: 2, offset: { x: 10, y: 20 } });
            const d = deps();
            await runBootSequence(d);
            expect(d.viewportTransform.getState()).toEqual({ scale: 2, offset: { x: 10, y: 20 } });
            expect(d.applyTransform).toHaveBeenCalled();
            expect(console.error).not.toHaveBeenCalled();
        });

        it('writes back the saved viewport when restoring the selection arms an autosave', async () => {
            const viewport = { scale: 2.5, offset: { x: 10, y: 20 } };
            saveNewPuzzle(makeSavedGameState(), [0], viewport);
            const d = deps();
            const selectionManager = new SelectionManager();
            const saveCoordinator = createSaveCoordinator({
                selectionManager,
                viewportTransform: d.viewportTransform,
            });
            selectionManager.onChange(() => saveCoordinator.autoSave(install.mock.calls[0][0]));
            restoreSelection.mockImplementation((ids) => {
                for (const id of ids) selectionManager.select(id);
            });

            await runBootSequence(d);
            saveCoordinator.flush();

            expect(loadSavedGame()).toMatchObject({ status: 'ok', selection: [0], viewport });
            expect(console.error).not.toHaveBeenCalled();
        });

        it('keeps the default view for a pre-feature save with no viewport', async () => {
            saveNewPuzzle(makeSavedGameState(), []);
            const d = deps();
            await runBootSequence(d);
            expect(d.viewportTransform.getState()).toEqual({ scale: 1, offset: { x: 0, y: 0 } });
            expect(d.applyTransform).not.toHaveBeenCalled();
            expect(console.error).not.toHaveBeenCalled();
        });
    });

    describe('an unreadable saved game', () => {
        beforeEach(() => {
            localStorage.setItem(STORAGE_KEY, '{not valid json!!!');
        });

        it('reports save-unreadable, hides the overlay, and opens the corrupt-save dialog', async () => {
            const d = deps();
            const promise = runBootSequence(d);
            await flushUntil(() => d.container.querySelector('.corrupt-save-dialog') !== null);

            expect(umamiTrack).toHaveBeenCalledWith(
                'save-unreadable',
                expect.objectContaining({ reason: 'parse-error' }),
            );
            expect(hideLoadingOverlay).toHaveBeenCalled();
            expect(console.error).not.toHaveBeenCalled();

            dismissCorruptSaveDialog(d.container);
            await promise;
        });

        it('does not start a fresh puzzle while the dialog is open, only after it is dismissed', async () => {
            const d = deps();
            const promise = runBootSequence(d);
            await flushUntil(() => d.container.querySelector('.corrupt-save-dialog') !== null);

            expect(start).not.toHaveBeenCalled();

            dismissCorruptSaveDialog(d.container);
            await promise;

            expect(start).toHaveBeenCalledTimes(1);
            expect(console.error).not.toHaveBeenCalled();
        });

        it('reports save-recovery and is not first-run for this returning user', async () => {
            const d = deps();
            const promise = runBootSequence(d);
            await flushUntil(() => d.container.querySelector('.corrupt-save-dialog') !== null);
            dismissCorruptSaveDialog(d.container);
            await promise;

            expect(umamiTrack).toHaveBeenCalledWith(
                'save-recovery',
                expect.objectContaining({ downloaded: false }),
            );
            expect(start.mock.calls[0][1].imageSource).toBeUndefined();
            expect(console.error).not.toHaveBeenCalled();
        });
    });
});
