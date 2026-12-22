/**
 * @vitest-environment jsdom
 */

import { describe, it, expect, beforeEach, afterEach, vi, type Mock } from 'vitest';

vi.mock('../ui/toast.js', () => ({ showToast: vi.fn() }));

import { showToast } from '../ui/toast.js';
import { encodePayload, type SharePayload } from '../sharing/index.js';
import {
    wasRescueAttempted,
    recordRescueAttempt,
    type RescueOutcome,
} from '../pwa/share-link-rescue.js';
import { loadState, saveNewPuzzle } from '../persistence/index.js';
import { makeSavedGameState } from '../test-helpers/fixtures.js';
import type { GameState } from '../model/types.js';
import { createShareLinkLoader } from './share-link-loader.js';

function decodablePayload(): SharePayload {
    return { v: 1, i: 'x', is: [1, 1], g: [2, 2], c: 'classic', s: 42, r: 'none' };
}

describe('createShareLinkLoader', () => {
    let umamiTrack: ReturnType<typeof vi.fn>;
    let loadShared: Mock<(payload: SharePayload, savedState: GameState | undefined) => Promise<void>>;
    let attemptRescue: Mock<() => Promise<RescueOutcome>>;

    beforeEach(() => {
        localStorage.clear();
        sessionStorage.clear();
        umamiTrack = vi.fn();
        (window as unknown as { umami: { track: typeof umamiTrack } }).umami = { track: umamiTrack };
        loadShared = vi.fn(async () => {});
        attemptRescue = vi.fn(async () => 'no-update' as const);
        history.replaceState(null, '', '/');
        vi.spyOn(console, 'warn').mockImplementation(() => {});
    });

    afterEach(() => {
        delete (window as unknown as { umami?: unknown }).umami;
        vi.mocked(showToast).mockClear();
        vi.restoreAllMocks();
        document.querySelectorAll('.loading-overlay').forEach((el) => el.remove());
    });

    function make(confirmResult = true) {
        return createShareLinkLoader({
            loadShared,
            attemptRescue,
            confirm: () => confirmResult,
        });
    }

    it('reports not handled when there is no hash', async () => {
        expect(await make().tryLoad()).toBe(false);
        expect(loadShared).not.toHaveBeenCalled();
    });

    it('ignores a hash that is not a share link', async () => {
        history.replaceState(null, '', '/#something-else');
        expect(await make().tryLoad()).toBe(false);
        expect(attemptRescue).not.toHaveBeenCalled();
    });

    it('attempts one rescue for an undecodable share link', async () => {
        history.replaceState(null, '', '/#p=not-a-real-payload');
        await make().tryLoad();
        expect(attemptRescue).toHaveBeenCalledTimes(1);
        expect(umamiTrack).toHaveBeenCalledWith(
            'share-link-rescue-attempted',
            expect.objectContaining({ outcome: 'no-update' }),
        );
    });

    it('halts the boot flow when a rescue update is pending', async () => {
        history.replaceState(null, '', '/#p=not-a-real-payload');
        attemptRescue.mockResolvedValue('updated');
        const loader = make();

        expect(await loader.tryLoad()).toBe(true);
        expect(loader.isRescueReloadPending()).toBe(true);
    });

    it('keeps the loading overlay up when a rescue update is applied, so the page does not flash blank before the reload', async () => {
        history.replaceState(null, '', '/#p=not-a-real-payload');
        attemptRescue.mockResolvedValue('updated');

        await make().tryLoad();

        expect(document.querySelector('.loading-overlay')).not.toBeNull();
    });

    it('toasts and strips the hash when no update fixes the link', async () => {
        history.replaceState(null, '', '/#p=not-a-real-payload');
        await make().tryLoad();
        expect(showToast).toHaveBeenCalledWith('Invalid share link');
        expect(window.location.hash).toBe('');
        expect(document.querySelector('.loading-overlay')).toBeNull();
    });

    it('strips an invalid link in place, adding no history entry that Back would reopen', async () => {
        history.replaceState(null, '', '/#p=not-a-real-payload');
        const entries = history.length;

        await make().tryLoad();

        expect(window.location.hash).toBe('');
        expect(history.length).toBe(entries);
    });

    it('strips a valid link in place, adding no history entry that Back would reopen', async () => {
        history.replaceState(null, '', '/#p=' + encodePayload(decodablePayload()));
        const entries = history.length;

        await make().tryLoad();

        expect(window.location.hash).toBe('');
        expect(history.length).toBe(entries);
    });

    it('does not retry the rescue for the same link after a reload', async () => {
        history.replaceState(null, '', '/#p=not-a-real-payload');
        attemptRescue.mockResolvedValueOnce('updated');
        expect(await make().tryLoad()).toBe(true);

        attemptRescue.mockClear();

        const handled = await make().tryLoad();

        expect(handled).toBe(false);
        expect(attemptRescue).not.toHaveBeenCalled();
        expect(umamiTrack).toHaveBeenCalledWith(
            'share-link-rescue-result',
            expect.objectContaining({ decoded: false }),
        );
    });

    it('skips the rescue entirely when the guard cannot be persisted', async () => {
        history.replaceState(null, '', '/#p=not-a-real-payload');
        const setItemSpy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
            throw new Error('storage unavailable');
        });

        const handled = await make().tryLoad();

        setItemSpy.mockRestore();
        expect(handled).toBe(false);
        expect(attemptRescue).not.toHaveBeenCalled();
        expect(showToast).toHaveBeenCalledWith('Invalid share link');
    });

    it('lets a newer link supersede the toast/strip decision after the rescue await', async () => {
        history.replaceState(null, '', '/#p=not-a-real-payload');
        attemptRescue.mockImplementation(async () => {
            history.replaceState(null, '', '/#p=superseded-elsewhere');
            return 'no-update';
        });

        const handled = await make().tryLoad();

        expect(handled).toBe(false);
        expect(showToast).not.toHaveBeenCalled();
        expect(window.location.hash).toBe('#p=superseded-elsewhere');
    });

    it('leaves the guard and overlay alone when a newer rescue supersedes this one', async () => {
        history.replaceState(null, '', '/#p=stale-link');
        attemptRescue.mockImplementation(async () => {
            history.replaceState(null, '', '/#p=newer-undecodable-link');
            recordRescueAttempt('newer-undecodable-link');
            return 'no-update';
        });

        const handled = await make().tryLoad();

        expect(handled).toBe(false);
        expect(wasRescueAttempted('newer-undecodable-link')).toBe(true);
        expect(document.querySelector('.loading-overlay')).not.toBeNull();
        expect(showToast).not.toHaveBeenCalled();
    });

    it('closes the rescue funnel when the updated build decodes the link', async () => {
        const payload = decodablePayload();
        const hashBody = encodePayload(payload);
        recordRescueAttempt(hashBody);
        history.replaceState(null, '', '/#p=' + hashBody);

        const handled = await make().tryLoad();

        expect(handled).toBe(true);
        expect(loadShared).toHaveBeenCalledWith(payload, undefined);
        expect(umamiTrack).toHaveBeenCalledWith(
            'share-link-rescue-result',
            expect.objectContaining({ decoded: true }),
        );
        expect(wasRescueAttempted(hashBody)).toBe(false);
    });

    it('does not report a rescue-funnel result for an ordinary share-link load', async () => {
        const payload = decodablePayload();
        const hashBody = encodePayload(payload);
        history.replaceState(null, '', '/#p=' + hashBody);

        await make().tryLoad();

        expect(umamiTrack).not.toHaveBeenCalledWith(
            'share-link-rescue-result',
            expect.anything(),
        );
    });

    it('asks before discarding existing progress and honors a decline', async () => {
        const payload = decodablePayload();
        const hashBody = encodePayload(payload);
        saveNewPuzzle(makeSavedGameState());
        history.replaceState(null, '', '/#p=' + hashBody);

        const handled = await make(false).tryLoad();

        expect(handled).toBe(false);
        expect(loadShared).not.toHaveBeenCalled();
        expect(window.location.hash).toBe('#p=' + hashBody);
        expect(loadState()).toBeDefined();
    });

    it('accepts discarding existing progress and loads the shared puzzle', async () => {
        const payload = decodablePayload();
        const hashBody = encodePayload(payload);
        saveNewPuzzle({ ...makeSavedGameState(), imageUrl: 'saved-puzzle.jpg' });
        history.replaceState(null, '', '/#p=' + hashBody);
        loadShared.mockImplementation(async () => {
            saveNewPuzzle({ ...makeSavedGameState(), imageUrl: 'shared-puzzle.jpg' });
        });

        const handled = await make(true).tryLoad();

        expect(handled).toBe(true);
        expect(loadShared.mock.calls[0][1]?.imageUrl).toBe('saved-puzzle.jpg');
        expect(loadState()?.imageUrl).toBe('shared-puzzle.jpg');
    });

    it('leaves the previous save intact when the shared load is canceled', async () => {
        const payload = decodablePayload();
        const hashBody = encodePayload(payload);
        saveNewPuzzle(makeSavedGameState());
        history.replaceState(null, '', '/#p=' + hashBody);

        const handled = await make(true).tryLoad();

        expect(handled).toBe(true);
        expect(loadState()?.imageUrl).toBe('test-image.jpg');
    });

    it('reports a generation failure and toasts, leaving the previous save intact', async () => {
        const payload = decodablePayload();
        const hashBody = encodePayload(payload);
        saveNewPuzzle(makeSavedGameState());
        loadShared.mockRejectedValue(new Error('topology boom'));
        history.replaceState(null, '', '/#p=' + hashBody);

        const handled = await make().tryLoad();

        expect(handled).toBe(false);
        expect(showToast).toHaveBeenCalledWith("Couldn't load shared puzzle");
        expect(umamiTrack).toHaveBeenCalledWith(
            'shared-load-failed',
            expect.objectContaining({ source: 'shared' }),
        );
        expect(window.location.hash).toBe('');
        expect(loadState()?.imageUrl).toBe('test-image.jpg');
    });
});
