import type { Orientation } from '../model/types.js';
import type { OfflineDownloadReason } from '../images/offline-stash.js';
import type { MoveFailureReason } from '../move/move-protocol.js';
import { resolveDistinctId } from './distinct-id.js';

declare global {
    interface Window {
        umami?: {
            track: (eventName: string, eventData?: Record<string, unknown>) => void;
        };
    }
}

const DEFAULT_SCRIPT_URL = 'https://cloud.umami.is/script.js';

export interface NewGameData {
    source: 'fresh' | 'shared';
    cutStyle: string;
    traceSetVersion?: number;
    bootFallback?: boolean;
    rotationMode: 'none' | 'quarter-turn' | 'free';
    orientation: Orientation;
    cols: number;
    rows: number;
    pieceCount: number;
    imageSource?: string;
    imageCategory?: string;
    vibrant?: boolean;
    imagePicked?: boolean;
    imagePage?: number;
    imagePagesKnown?: number;
    imagePhotoId?: string;
    includesProgress?: boolean;
    progressRefused?: 'cut-differs' | 'invalid-groups';
    recipientHadSavedState?: boolean;
    sharedColor?: 'adopted' | 'kept-own' | 'invalid' | 'none';
    generationMode: 'worker' | 'sync-fallback';
    generationMs: number;
    generationFallbackKind?:
        | 'no-worker'
        | 'spawn-failed'
        | 'worker-error'
        | 'message-error'
        | 'worker-infrastructure';
    generationFallbackReason?: string;
}

export type PuzzleCompletedData = Pick<
    NewGameData,
    'cutStyle' | 'rotationMode' | 'cols' | 'rows' | 'pieceCount'
> &
    Partial<NewGameData> & {
        resumed: boolean;
        elapsedMs?: number;
        daysSinceStart?: number;
    };

export interface ReplacedGameData {
    replacedProgress: number;
    replacedCompleted: boolean;
    replacedPieceCount: number;
    replacedCutStyle: string;
    replacedElapsedMs?: number;
}

export type NewGameStartedData = NewGameData & Partial<ReplacedGameData>;

export interface PuzzleSolvedData {
    progress: number;
    pieceCount: number;
    cutStyle: string;
    elapsedMs?: number;
}

export interface PuzzleSharedData {
    source: 'completion-overlay' | 'help-modal';
    includesProgress: boolean;
}

export interface BackgroundColorChangedData {
    from: string;
    to: string;
}

export type HelpModalOpenedData = Record<string, never>;

export interface HelpModalClosedData {
    closedBy: 'button' | 'backdrop' | 'escape';
    openMs: number;
    seenPercent: number;
    scrolled: boolean;
}

export type SettingsModalOpenedData = Record<string, never>;

export interface SettingsModalClosedData {
    closedBy: 'button' | 'backdrop' | 'escape' | 'solve';
    openMs: number;
    seenPercent: number;
    scrolled: boolean;
    debugOpened: boolean;
}

export type SettingChangedData =
    | { setting: 'snap-distance' | 'piece-outline' | 'outline-color'; from: string; to: string }
    | {
        setting:
            | 'offset-drag'
            | 'enclose-to-select'
            | 'outline-constant-width'
            | 'outline-inside'
            | 'snap-haptic';
        from: boolean;
        to: boolean;
    };

export interface TracedChunkPreloadStartedData {
    attempt: number;
}

export interface TracedChunkLoadedData {
    durationMs: number;
    cacheState: 'cold' | 'warm' | 'revalidated' | 'unknown';
    attempt: number;
}

export interface TracedChunkLoadFailedData {
    reason: string;
    kind: 'network' | 'parse' | 'unknown';
    attempt: number;
}

export interface UnhandledErrorData {
    source: 'rejection' | 'error' | 'sw-rejection' | 'sw-error';
    name: string;
    reason: string;
}

export interface CspViolationData {
    directive: string;
    blockedUri: string;
}

export interface SharedLoadFailedData {
    reason: string;
    source: 'shared' | 'repro';
}

export interface ImageFetchFailedData {
    reason: string;
    orientation: Orientation;
    imageCategory: string;
    alternativeProxy: boolean;
}

export interface ImageFetchHttpErrorData {
    status: number;
    source: 'single' | 'batch';
    sourceKind: 'search' | 'topic';
    topic: string;
    alternativeProxy: boolean;
}

export interface NewGameDialogOpenedData {
    hasPuzzle: boolean;
    puzzleCompleted: boolean;
    imageCategory: string;
    vibrant: boolean;
    picker: boolean;
    offlineDownload: boolean;
}

export interface ImageCandidatesLoadedData {
    trigger: 'open' | 'refresh' | 'options';
    outcome: 'shown' | 'empty' | 'error' | 'superseded' | 'abandoned';
    cause: 'none' | 'http-error' | 'blocked' | 'empty-page' | 'threw';
    source: 'unsplash' | 'stash' | 'none';
    count: number;
    ms: number;
    imageCategory: string;
    vibrant: boolean;
    custom: boolean;
    alternativeProxy: boolean;
    orientation: Orientation;
    imagePage: number;
    imagePagesKnown: number;
    sourceKind: 'search' | 'topic' | 'none';
    topic: string;
    photoIds: string;
}

export interface ImageOptionChangedData {
    setting: 'category' | 'vibrant' | 'query';
    from: string;
    to: string;
}

export interface ImageThumbnailFailedData {
    slot: number;
    photoId: string;
    imageCategory: string;
    alternativeProxy: boolean;
}

export interface NewGameDialogClosedData {
    outcome: 'photo' | 'surprise' | 'blank' | 'cancel';
    openMs: number;
    firstThumbnailsMs: number;
    firstThumbnailLoadedMs: number;
    pickedSlot: number;
    refreshes: number;
    optionChanges: number;
    batches: number;
    thumbnailsOffered: number;
    thumbnailsLoaded: number;
    thumbnailsFailed: number;
    offlineDownloadUsed: boolean;
    imageCategory: string;
    vibrant: boolean;
}

export interface PhotoCreditOpenedData {
    where: 'picker' | 'puzzle';
    link: 'photographer' | 'photo';
    photoId: string;
}

export interface PuzzleImageLoadedData {
    outcome: 'loaded' | 'failed' | 'abandoned';
    ms: number;
    trigger: 'new' | 'resume' | 'shared';
    imageSource: string;
    imagePhotoId?: string;
}

export interface ImagePoolFallbackData {
    imageCategory: string;
    orientation: Orientation;
    vibrant: boolean;
    hit: boolean;
    alternativeProxy: boolean;
    cause: 'http-error' | 'blocked' | 'empty';
}

export interface ImagePageCountsUnsavedData {
    errorName: string;
}

export interface ImagePageEmptyData {
    caller: 'picker' | 'surprise' | 'stash';
    imageCategory: string;
    vibrant: boolean;
    custom: boolean;
    orientation: Orientation;
    sourceKind: 'search' | 'topic';
    topic: string;
    page: number;
    reportedPages: number;
    loweredTo: number;
    retry: 'ok' | 'empty' | 'http-error' | 'threw';
}

export interface ImageStashFallbackData {
    imageCategory: string;
    orientation: Orientation;
    vibrant: boolean;
    hit: boolean;
    alternativeProxy: boolean;
    cause: 'fetch-failed' | 'pool-miss' | 'no-candidates';
}

export interface OfflineImagesSavedData {
    requested: number;
    saved: number;
    reason: OfflineDownloadReason;
    imageCategory: string;
    orientation: Orientation;
    vibrant: boolean;
}

export interface NewGameFailedData {
    reason: string;
    cutStyle: string;
    phase?: 'boot' | 'boot-fallback';
}

export interface PieceCountMismatchData {
    cutStyle: string;
    baseCut: string;
    expected: number;
    actual: number;
    seed: number;
    cols: number;
    rows: number;
    imageWidth: number;
    imageHeight: number;
    rotationMode: string;
    styleConfig?: string;
    styleConfigOmitted?: true;
    source: 'fresh' | 'shared' | 'repro' | 'dev';
}

export interface ShareFailedData {
    source: 'help-modal' | 'completion-overlay';
    reason: string;
}

export interface SaveFailedData {
    op: 'progress' | 'new-puzzle';
    cutStyle: string;
    pieceCount: number;
    traceSetVersion?: number;
}

export interface SaveCompressedData {
    cutStyle: string;
    pieceCount: number;
    traceSetVersion?: number;
}

export interface SaveUnreadableData {
    reason: 'parse-error' | 'seed-mismatch' | 'torn-write';
}

export interface ProgressSaveSkippedData {
    cutStyle: string;
    pieceCount: number;
    traceSetVersion?: number;
}

export interface SaveRecoveryData {
    downloaded: boolean;
}

export interface RendererFailedData {
    kind: 'no-webgl2' | 'blocked' | 'shader' | 'lost';
}

export interface RendererContextLostData {
    pieceCount: number;
    visibilityState: DocumentVisibilityState;
}

export interface RendererContextRestoredData {
    latencyMs: number;
    late?: true;
}

export type RendererDegradedData =
    | { kind: 'halo-shader' | 'halo-atlas' }
    | { kind: 'fills'; skipped: number; errored: number; reason?: string; budgetExhaustedAfter?: number };

export type PwaUpdateDetectedData = Record<string, never>;

export interface PwaUpdateCheckFailedData {
    reason: string;
}

export interface PwaUpdateAppliedData {
    trigger: 'focus-regain' | 'manual' | 'share-link-rescue' | 'other-tab';
}

export type PwaUpdateFallbackReloadData = Record<string, never>;

export interface PwaUpdateInstallFailedData {
    isUpdate: boolean;
    online: boolean;
}

export interface PwaUpdateApplyFailedData {
    reason: string;
}

export interface PwaRegisterFailedData {
    reason: string;
    valueType: string;
    name: string;
    registerFunction: 'native' | 'replaced' | 'unavailable';
    displayMode: 'standalone' | 'browser';
    visibilityState: DocumentVisibilityState;
}

export interface ShareLinkRescueAttemptedData {
    outcome: 'updated' | 'no-update' | 'unavailable';
}

export interface ShareLinkRescueResultData {
    decoded: boolean;
}

export type MoveTrigger = 'banner' | 'new-game';

export interface MoveDialogShownData {
    trigger: MoveTrigger;
    variant: 'handoff' | 'ios-standalone';
}

export interface MoveStartedData {
    trigger: MoveTrigger;
}

export interface MoveResultData {
    outcome: 'done' | 'declined' | 'failed' | 'popup-blocked' | 'timeout' | 'closed';
    reason?: MoveFailureReason;
}

export interface GenerationCanceledData {
    source: 'fresh' | 'dev' | 'shared' | 'repro';
    cutStyle: string;
    orientation: Orientation;
    cols: number;
    rows: number;
    elapsedMs: number;
}

export interface FirstInteractionData {
    input: 'mouse' | 'touch' | 'pen' | 'key' | 'unknown';
    target: 'table' | 'ui';
    msSinceLoad: number;
}

export function initAnalytics(): void {
    const distinctId = resolveDistinctId();
    const websiteId = import.meta.env.VITE_UMAMI_WEBSITE_ID as string | undefined;
    if (!websiteId) {
        return;
    }

    const scriptUrl =
        (import.meta.env.VITE_UMAMI_SCRIPT_URL as string | undefined) ||
        DEFAULT_SCRIPT_URL;

    const script = document.createElement('script');
    script.defer = true;
    script.src = scriptUrl;
    script.dataset.websiteId = websiteId;
    script.dataset.performance = 'true';
    if (distinctId) {
        script.dataset.distinctId = distinctId;
    }
    document.head.appendChild(script);
    analyticsScript = script;
}

let analyticsScript: HTMLScriptElement | null = null;

export function whenAnalyticsReady(send: () => void): void {
    if (typeof window === 'undefined') return;
    if (window.umami) {
        send();
        return;
    }
    analyticsScript?.addEventListener('load', send, { once: true });
}

export function track(name: 'new-game-started', data: NewGameStartedData): void;
export function track(name: 'puzzle-completed', data: PuzzleCompletedData): void;
export function track(name: 'puzzle-solved', data: PuzzleSolvedData): void;
export function track(name: 'puzzle-shared', data: PuzzleSharedData): void;
export function track(name: 'background-color-changed', data: BackgroundColorChangedData): void;
export function track(name: 'help-modal-opened', data: HelpModalOpenedData): void;
export function track(name: 'help-modal-closed', data: HelpModalClosedData): void;
export function track(name: 'settings-modal-opened', data: SettingsModalOpenedData): void;
export function track(name: 'settings-modal-closed', data: SettingsModalClosedData): void;
export function track(name: 'setting-changed', data: SettingChangedData): void;
export function track(name: 'traced-chunk-preload-started', data: TracedChunkPreloadStartedData): void;
export function track(name: 'traced-chunk-loaded', data: TracedChunkLoadedData): void;
export function track(name: 'traced-chunk-load-failed', data: TracedChunkLoadFailedData): void;
export function track(name: 'unhandled-error', data: UnhandledErrorData): void;
export function track(name: 'csp-violation', data: CspViolationData): void;
export function track(name: 'shared-load-failed', data: SharedLoadFailedData): void;
export function track(name: 'image-fetch-failed', data: ImageFetchFailedData): void;
export function track(name: 'image-fetch-http-error', data: ImageFetchHttpErrorData): void;
export function track(name: 'new-game-failed', data: NewGameFailedData): void;
export function track(name: 'piece-count-mismatch', data: PieceCountMismatchData): void;
export function track(name: 'share-failed', data: ShareFailedData): void;
export function track(name: 'save-failed', data: SaveFailedData): void;
export function track(name: 'save-compressed', data: SaveCompressedData): void;
export function track(name: 'save-unreadable', data: SaveUnreadableData): void;
export function track(name: 'save-recovery', data: SaveRecoveryData): void;
export function track(name: 'progress-save-skipped', data: ProgressSaveSkippedData): void;
export function track(name: 'renderer-failed', data: RendererFailedData): void;
export function track(name: 'renderer-context-lost', data: RendererContextLostData): void;
export function track(name: 'renderer-context-restored', data: RendererContextRestoredData): void;
export function track(name: 'renderer-degraded', data: RendererDegradedData): void;
export function track(name: 'pwa-update-detected', data: PwaUpdateDetectedData): void;
export function track(name: 'pwa-update-check-failed', data: PwaUpdateCheckFailedData): void;
export function track(name: 'pwa-update-applied', data: PwaUpdateAppliedData): void;
export function track(name: 'pwa-update-fallback-reload', data: PwaUpdateFallbackReloadData): void;
export function track(name: 'pwa-update-apply-failed', data: PwaUpdateApplyFailedData): void;
export function track(name: 'pwa-update-install-failed', data: PwaUpdateInstallFailedData): void;
export function track(name: 'pwa-register-failed', data: PwaRegisterFailedData): void;
export function track(name: 'share-link-rescue-attempted', data: ShareLinkRescueAttemptedData): void;
export function track(name: 'share-link-rescue-result', data: ShareLinkRescueResultData): void;
export function track(name: 'generation-canceled', data: GenerationCanceledData): void;
export function track(name: 'image-pool-fallback', data: ImagePoolFallbackData): void;
export function track(name: 'new-game-dialog-opened', data: NewGameDialogOpenedData): void;
export function track(name: 'image-candidates-loaded', data: ImageCandidatesLoadedData): void;
export function track(name: 'image-option-changed', data: ImageOptionChangedData): void;
export function track(name: 'image-thumbnail-failed', data: ImageThumbnailFailedData): void;
export function track(name: 'new-game-dialog-closed', data: NewGameDialogClosedData): void;
export function track(name: 'photo-credit-opened', data: PhotoCreditOpenedData): void;
export function track(name: 'puzzle-image-loaded', data: PuzzleImageLoadedData): void;
export function track(name: 'image-page-empty', data: ImagePageEmptyData): void;
export function track(name: 'image-page-counts-unsaved', data: ImagePageCountsUnsavedData): void;
export function track(name: 'image-stash-fallback', data: ImageStashFallbackData): void;
export function track(name: 'offline-images-saved', data: OfflineImagesSavedData): void;
export function track(name: 'move-dialog-shown', data: MoveDialogShownData): void;
export function track(name: 'move-started', data: MoveStartedData): void;
export function track(name: 'move-result', data: MoveResultData): void;
export function track(name: 'first-interaction', data: FirstInteractionData): void;
export function track(name: string, data: object): void {
    if (typeof window === 'undefined') return;
    window.umami?.track(name, data as Record<string, unknown>);
}
