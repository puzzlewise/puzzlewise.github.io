/**
 * @vitest-environment jsdom
 */

import { describe, it, expect, beforeEach, afterEach, onTestFinished, vi } from 'vitest';
import { SelectionManager } from '../interaction/selection-manager.js';
import type { GameState } from '../model/types.js';
import { moveGroup } from '../model/helpers.js';
import type { TableEdit } from '../game/table-edit.js';
import { createFakeRenderer } from '../test-helpers/fake-renderer.js';
import { makeMatedPairState } from '../test-helpers/fixtures.js';
import type { BackgroundColorControl } from './install-background-color.js';
import type { GameSession } from './game-session.js';
import { installToolbar, type InstallToolbarDeps } from './install-toolbar.js';
import { createTableEdits } from '../interaction/table-edits.js';

function makeBackgroundColor(): BackgroundColorControl {
    return { adopt: vi.fn(() => 'adopted' as const) };
}

function makeSession(state?: GameState): Pick<GameSession, 'current'> {
    return { current: () => state };
}

describe('installToolbar', () => {
    let container: HTMLElement;
    let edits: TableEdit[];

    beforeEach(() => {
        edits = [];
        container = document.createElement('div');
        document.body.replaceChildren(container);
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    function deps(overrides: Partial<InstallToolbarDeps> = {}): InstallToolbarDeps {
        const session = overrides.session ?? makeSession();
        const tableEdits = createTableEdits({
            getState: () => session.current(),
            renderer: createFakeRenderer(),
        });
        tableEdits.setListener((edit) => edits.push(edit));
        return {
            container,
            session,
            tableEdits,
            selectionManager: new SelectionManager(),
            fitView: vi.fn(),
            save: vi.fn(),
            onNewGame: vi.fn(),
            installBackgroundColorControl: vi.fn(makeBackgroundColor),
            solve: vi.fn(),
            ...overrides,
        };
    }

    it('creates all seven toolbar entries in the container', () => {
        installToolbar(deps());
        const selectors = [
            '.new-game-button',
            '.gather-pieces-button',
            '.select-tool-button',
            '.marquee-tool-button',
            '.deselect-button',
            '.help-button',
            '.settings-button',
        ];
        for (const selector of selectors) {
            expect(container.querySelector(selector), selector).not.toBeNull();
        }
    });

    it('stacks the right-hand controls in one toolbar, after the left-hand tools in DOM order', () => {
        const installBackgroundColorControl = vi.fn((toolbar: HTMLElement) => {
            const marker = document.createElement('div');
            marker.className = 'background-color-marker';
            toolbar.appendChild(marker);
            return makeBackgroundColor();
        });
        installToolbar(deps({ installBackgroundColorControl }));

        const classNames = (el: Element): string[] => [...el.children].map((child) => child.className);
        expect(classNames(container)).toEqual([
            'select-tool-button',
            'marquee-tool-button',
            'deselect-button',
            'right-toolbar',
        ]);
        expect(classNames(container.querySelector('.right-toolbar')!)).toEqual([
            'new-game-button',
            'gather-pieces-button',
            'background-color-marker',
            'help-button',
            'settings-button',
        ]);
    });

    it('puts the people button before all other controls of the toolbar', () => {
        const installPeopleButton = vi.fn((toolbar: HTMLElement) => {
            const marker = document.createElement('div');
            marker.className = 'people-marker';
            toolbar.appendChild(marker);
        });
        installToolbar(deps({ installPeopleButton }));

        const toolbar = container.querySelector('.right-toolbar')!;
        expect([...toolbar.children].slice(0, 2).map((child) => child.className))
            .toEqual(['people-marker', 'new-game-button']);
    });

    it('starts no new game while that is blocked', () => {
        const onNewGame = vi.fn();
        installToolbar(deps({ onNewGame, newGameBlocked: () => 'Not now' }));
        onTestFinished(() => document.querySelector('.app-toast')?.remove());

        container.querySelector<HTMLButtonElement>('.new-game-button')!.click();

        expect(document.querySelector('.app-toast')?.textContent).toBe('Not now');
        expect(onNewGame).not.toHaveBeenCalled();
    });

    it('hands back the background-color handle it installed', () => {
        const control = makeBackgroundColor();
        const returned = installToolbar(
            deps({ installBackgroundColorControl: vi.fn(() => control) }),
        );

        expect(returned).toBe(control);
    });

    it('reads zero counts and not-completed when there is no game', () => {
        const confirmSpy = vi.spyOn(window, 'confirm');
        const onNewGame = vi.fn();
        installToolbar(deps({ session: makeSession(undefined), onNewGame }));

        container.querySelector<HTMLButtonElement>('.new-game-button')!.click();

        expect(confirmSpy).not.toHaveBeenCalled();
        expect(onNewGame).toHaveBeenCalledTimes(1);
    });

    it('does nothing when Gather is tapped with no game', () => {
        const fitView = vi.fn();
        const save = vi.fn();
        installToolbar(deps({ session: makeSession(undefined), fitView, save }));

        container.querySelector<HTMLButtonElement>('.gather-pieces-button')!.click();

        expect(fitView).not.toHaveBeenCalled();
        expect(save).not.toHaveBeenCalled();
    });

    it('gathers and saves when Gather is tapped with a game installed', () => {
        const fitView = vi.fn();
        const save = vi.fn();
        const state = { pieces: [], groups: [] } as unknown as GameState;
        installToolbar(deps({ session: makeSession(state), fitView, save }));

        container.querySelector<HTMLButtonElement>('.gather-pieces-button')!.click();

        expect(fitView).toHaveBeenCalledWith(state, new Set());
        expect(save).toHaveBeenCalledWith(state);
    });

    it('gathers around the current selection and keeps it', () => {
        const fitView = vi.fn();
        const selectionManager = new SelectionManager();
        selectionManager.toolActive = true;
        selectionManager.selectMany([2, 5]);
        const state = { pieces: [], groups: [] } as unknown as GameState;
        installToolbar(deps({ session: makeSession(state), selectionManager, fitView }));

        container.querySelector<HTMLButtonElement>('.gather-pieces-button')!.click();

        expect(fitView).toHaveBeenCalledWith(state, new Set([2, 5]));
        expect(selectionManager.selectedGroupIds).toEqual(new Set([2, 5]));
    });

    it('reports a gather as one commit of every group', () => {
        const state = makeMatedPairState(0, { x: 300, y: 0 });
        const fitView = vi.fn((gathered: GameState) => {
            moveGroup(gathered.groups[1], { x: 7, y: 9 });
        });
        const save = vi.fn();
        installToolbar(deps({ session: makeSession(state), fitView, save }));

        container.querySelector<HTMLButtonElement>('.gather-pieces-button')!.click();

        expect(edits).toHaveLength(1);
        expect(edits[0]).toMatchObject({ kind: 'commit', merges: [] });
        expect(edits[0].kind === 'commit' && edits[0].groups.map((g) => g.id))
            .toEqual(state.groups.map((g) => g.id));
        expect(edits[0].kind === 'commit' && edits[0].groups[1])
            .toMatchObject(state.groups[1].position);
        expect(fitView).toHaveBeenCalledOnce();
        expect(save).toHaveBeenCalledOnce();
    });

    it('leaves groups the player cannot grab out of a gather, and does nothing when that is all of them', () => {
        const state = makeMatedPairState(0, { x: 300, y: 0 });
        const heldByOthers = new Set([10]);
        const fitView = vi.fn();
        installToolbar(deps({ session: makeSession(state), fitView, canGrab: (id) => !heldByOthers.has(id) }));
        const gather = container.querySelector<HTMLButtonElement>('.gather-pieces-button')!;

        gather.click();
        expect(edits).toEqual([expect.objectContaining({ kind: 'commit', released: [11] })]);

        heldByOthers.add(11);
        gather.click();
        expect(edits).toHaveLength(1);
        expect(fitView).toHaveBeenCalledOnce();
    });

    it('opens the help modal from the help button', () => {
        installToolbar(deps());

        container.querySelector<HTMLButtonElement>('.help-button')!.click();

        expect(container.querySelector('.info-modal-title')!.textContent).toBe('Help');
    });

    it('wires solve into the settings modal Solve button rather than a window lookup', () => {
        const solve = vi.fn();
        installToolbar(deps({ solve }));

        container.querySelector<HTMLButtonElement>('.settings-button')!.click();
        const solveBtn = container.querySelector<HTMLButtonElement>('.info-modal-solve-btn');
        expect(solveBtn).not.toBeNull();
        solveBtn!.click();

        expect(solve).toHaveBeenCalledTimes(1);
    });
});
