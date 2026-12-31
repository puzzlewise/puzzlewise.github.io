import { type SharePayload, decodeShareCredit, shareCfToComposableConfig } from '../sharing/index.js';
import { isDataUrl } from '../sharing/safe-url.js';
import type { InitOptions } from '../game/init.js';
import type { GridSize, ImageAttribution, Size } from '../model/types.js';

export interface SharePuzzleShape {
    imageUrl: string | null;
    imageSize: Size;
    grid: GridSize;
}

export function sharePuzzleShape(payload: SharePayload): SharePuzzleShape {
    return {
        imageUrl: payload.i === 'blank' || isDataUrl(payload.i) ? null : payload.i,
        imageSize: { width: payload.is[0], height: payload.is[1] },
        grid: { cols: payload.g[0], rows: payload.g[1] },
    };
}

export function shareAttribution(payload: SharePayload): ImageAttribution | undefined {
    const { a } = payload;
    if (!a) return undefined;
    const credit = decodeShareCredit(a.c);

    return {
        photographerName: a.n,
        photographerUrl: a.u,
        photoUrl: a.p,
        ...(credit && { credit }),
    };
}

export function shareInitOptions(payload: SharePayload): InitOptions {
    return {
        cutStyle: payload.c,
        seed: payload.s,
        rotationMode: payload.r,
        fractalConfig: payload.ff ? { borderless: payload.ff.bl } : undefined,
        wavyConfig: payload.wf
            ? { borderless: payload.wf.bl, traceSetVersion: payload.wf.tv }
            : undefined,
        trianglesConfig: payload.tf
            ? { traceSetVersion: payload.tf.tv }
            : undefined,
        classicConfig: payload.clf
            ? { traceSetVersion: payload.clf.tv }
            : undefined,
        composableConfig: payload.cf
            ? shareCfToComposableConfig(payload.cf)
            : undefined,
    };
}
