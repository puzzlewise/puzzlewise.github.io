# Batched Halo Builds Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** First-time halo builds stop causing long frames: halo quads reach the vertex buffer by GPU copy, and builds of one recipe run as batches that share render passes.

**Architecture:** `WebGLRenderer` stages changed halo quads in a small buffer and copies them into the shared vertex buffer with `copyBufferSubData`. `HaloAtlas` turns its job of one build into a batch: same-state builds packed side by side in the scratch targets, each pass run once for all members, members committed individually.

**Tech Stack:** TypeScript, WebGL2, Vitest with the fake-GL proxies in the existing tests.

**Spec:** `docs/superpowers/specs/2026-11-30-halo-batch-builds-design.md`

## Global Constraints

- Halos look the same as today: Pixel screenshot differences against `main` of at most a few levels (spike: ≤ 2/255) on a few hundred pixels; nothing visible.
- The previous halo keeps drawing until its replacement is copied into the atlas; a quad never changes before its slot holds the matching image.
- Comments follow `CLAUDE.md`: intent or not-in-the-code facts only, American English.
- Commands run through fnm so `.nvmrc` picks Node: `/Users/bot/homebrew/bin/fnm exec npm test`, `… npm run lint`, `… npm run build`.
- The `window.__dbg` debug hook is never committed.

## Review Focus

- A group released (merged away) mid-batch: the batch ends cleanly and the other members still commit. Test in Task 2.
- An appearance or state change mid-batch (preset switch, glow color, deselect): the stale member is not committed and its new want is built later. Test in Task 2.
- A repack move must never run while a batch is in progress: moves reuse the scratch halo target at the origin. Today's invariant (`placeWaitingSlots` only without a job) must hold for batches that span calls. Covered by the existing test `a build under way when a repack is needed lands where its slot is when it commits`, which must keep passing unchanged.
- A single-build path after a batch: `copyHalo`'s mip passes must not inherit a nonzero source origin. Assertion added in Task 2.
- Context loss while a batch or a staged quad copy is in flight: the existing test `a context lost mid-build rebuilds the atlas with the same layers and every wanted halo` must keep passing; the staging buffer belongs to `GlResources` and is recreated with it.

---

### Task 1: Halo quads reach the vertex buffer by GPU copy

**Files:**
- Modify: `src/renderer/webgl/webgl-renderer.ts` (`GlResources`, resource creation and `deleteResources`, the quad loop at the end of `updateHalos`)
- Test: `src/renderer/webgl/webgl-renderer.test.ts`

**Interfaces:**
- Produces: `GlResources.haloStagingBuffer: WebGLBuffer`. No other task depends on it.

- [ ] **Step 1: Add a test helper and the failing test**

In the halo `describe` block of `webgl-renderer.test.ts`, add a helper that rebuilds quad writes from the call log. The fake GL maps every constant to `0`, so it works from call order: each staging `bufferData` is followed by its `copyBufferSubData` calls.

```ts
/** Destination byte offset and floats of every halo quad written to the vertex buffer, in order. */
const quadWrites = (calls: Call[]): { offset: number; data: number[] }[] => {
    const out: { offset: number; data: number[] }[] = [];
    let staging: Float32Array | null = null;
    for (const call of calls) {
        if (call.name === 'bufferData' && call.args[1] instanceof Float32Array) staging = call.args[1];
        if (call.name !== 'copyBufferSubData' || !staging) continue;
        const [, , readOffset, writeOffset, size] = call.args as number[];
        out.push({ offset: writeOffset, data: Array.from(staging.subarray(readOffset / 4, (readOffset + size) / 4)) });
    }
    return out;
};
```

Test `'halo quads reach the vertex buffer by GPU copy, never by bufferSubData'`: `setup()`, `renderState(twoPieceGame())`, `setGroupSelected(1, true)`, `runUntilIdle(host)`. Assert:
- `fake.calls.filter((c) => c.name === 'bufferSubData')` is empty;
- `quadWrites(fake.calls)` is non-empty;
- every write's `offset` is a multiple of `4 * MAIN_VERTEX_FLOATS * 4` and its `data.length` is `4 * MAIN_VERTEX_FLOATS`;
- the last write for the selected group's slot has some value other than `0` and `KIND_HALO`.

- [ ] **Step 2: Run it and see it fail**

Run: `/Users/bot/homebrew/bin/fnm exec npx vitest run src/renderer/webgl/webgl-renderer.test.ts -t "GPU copy"`
Expected: FAIL, `bufferSubData` calls present.

- [ ] **Step 3: Implement**

- Create `haloStagingBuffer` with the other buffers; delete it in `deleteResources`.
- Replace the `bufferSubData` loop at the end of `updateHalos`:
  - call `store.writeHalo` for each changed slot;
  - concatenate the slots' `store.haloVertices(index)` into one `Float32Array`;
  - upload it with `bufferData(COPY_READ_BUFFER, …, STREAM_DRAW)` on the staging buffer;
  - `copyBufferSubData(COPY_READ_BUFFER, COPY_WRITE_BUFFER, stagingByteOffset, vertices.byteOffset, vertices.byteLength)` per slot into `res.vertexBuffer`;
  - unbind both copy targets.

  Coalescing adjacent slots is optional. Keep the behavior around it (`this.dirty.frame = true`) unchanged.
- One intent comment at the copy, because a future simplification back to `bufferSubData` would silently reintroduce the stall. For example: `// CPU writes into the in-use vertex buffer stall or copy it whole under ANGLE/Metal (iPad, #753); a GPU copy is ordered with the draws.`

- [ ] **Step 4: Port the existing quad assertions to `quadWrites`**

The four places that read quads from `bufferSubData` switch to `quadWrites(...)`, matching on `offset` the same way:
- `drawnHalos`;
- the `quad(at)` helper near the halo-order test;
- `'a state change re-uploads that group\'s quad and no indices'` (`new Set(quadWrites(after).map((w) => w.offset)).size` is 1);
- the atlas-replacement test (`quadWrites(after)` all zero or `KIND_HALO`).

Their meaning stays as it was.

- [ ] **Step 5: Run the renderer tests**

Run: `/Users/bot/homebrew/bin/fnm exec npx vitest run src/renderer/webgl`
Expected: all pass.

- [ ] **Step 6: Commit**

```bash
git add src/renderer/webgl/webgl-renderer.ts src/renderer/webgl/webgl-renderer.test.ts
git commit -m "perf(renderer): write halo quads to the vertex buffer by GPU copy"
```

---

### Task 2: Batched halo builds

**Files:**
- Modify: `src/renderer/webgl/halo-gl.ts` (job → batch, constants, `storeHaloImage`)
- Modify: `src/renderer/webgl/halo-slots.ts` (`nextBuild` filter, `requeue`)
- Modify: `src/renderer/webgl/shaders.ts` (blur and mip origins)
- Test: `src/renderer/webgl/halo-gl.test.ts`, `src/renderer/webgl/halo-slots.test.ts`

**Interfaces:**
- Produces (`halo-slots.ts`):
  - `nextBuild(state?: HaloState): HaloBuild | null`. With `state`, groups wanting another state stay queued in place.
  - `requeue(groupId: number): void`. Re-adds a group taken by `nextBuild` but not built this batch.
- Produces (`shaders.ts`):
  - `PASS_UNIFORMS.sourceOrigin = 'u_sourceOrigin'`.
  - `BLUR_X_FS` and `BLUR_Y_FS` declare `uniform ivec2 u_regionOrigin`. They compute `p = ivec2(gl_FragCoord.xy) - u_regionOrigin`, bound-check `p` against `u_size` as today, and fetch at `p + u_regionOrigin`.
  - `MIP_FS` adds `u_sourceOrigin` to `base`.
- Consumes: nothing from Task 1.

**Decided values:**
- `WORK_PER_CALL = 24_000_000`, in today's work units: fetches plus `PASS_WORK` per pass.
- `BATCH_FETCHES = 16_000_000`: a batch's estimated texel fetches, without pass overhead. The first member is always admitted.
- A call never starts a batch after running the final unit of another. Together with the two values above, that is the spike's "one batch of ≤ 16 M per frame".
- `MAX_BLUR_BAND_FETCHES` stays at 8 M.

**Batch behavior** (`halo-gl.ts`):
- **Collecting.** The first `nextBuild()` sets the state; later calls use `nextBuild(state)`. Members are shelf-packed into the scratch targets from `(0, 0)`, left to right, with new rows above. Collecting stops at the first member that doesn't fit or would push the batch past `BATCH_FETCHES`. That member goes back with `requeue`.
- **Units** are run by the existing budget loop:
  1. Clear the halo and silhouette targets whole. Upload every member's silhouette indices as one `ELEMENT_ARRAY_BUFFER`. Draw each member at its placement (viewport and scissor at its rect).
  2. Per step: blur-x bands, then blur-y bands. A band is a row range of the packed area sized so its fetches stay within `MAX_BLUR_BAND_FETCHES`. Each band draws every member that intersects it, with the viewport at the member's rect, the scissor at the member's rect ∩ band, and `u_regionOrigin` at the member's placement.
  3. Final unit, per still-current member: `copyTexSubImage3D` from its placement into `build.region`. Then mips per (layer, level) with one draw per member (`u_sourceOrigin` at its placement). Then `commit`.
- **Staleness.** Before every unit, drop members that are no longer `isCurrent`, and drop the batch when none are left.
- **Single-build paths.** `storeHaloImage` as used by `copyHalo` sets `u_sourceOrigin` to `(0, 0)` explicitly.

- [ ] **Step 1: Write the failing tests in `halo-gl.test.ts`**

1. `'halos of one state build in one set of passes'`
   - Setup: 3 groups `square(100)`, all `'selected'`, `finish`.
   - `count('copyTexSubImage3D')` is 3.
   - Silhouette-program draws: 3.
   - `bindFramebuffer(FRAMEBUFFER, fbo.silhouette)`: once.
   - Mip draws: 9.
   - `framebufferTextureLayer` levels: `[1, 2, 3]`, once each.
   - Every member's `copyTexSubImage3D` source `(x, y)` is distinct.
2. `'a batch takes every queued build of its state and leaves the others queued'`
   - Request in order: group 1 `'selected'`, 3 `'dragging'`, 2 `'selected'`.
   - Spy `atlas.slots.commit`, recording `build.groupId` per `buildPending(1000)` call (`now: () => 0`).
   - Commits per call: `[[1, 2], [3]]`.
3. `'render target switches per call do not grow with the number of members'`
   - Run 8 tiny shadow-idle builds in one `buildPending` and count `bindFramebuffer` + `framebufferTextureLayer` calls.
   - Do the same with 64 builds in a fresh setup.
   - The two counts are equal.

   This replaces `'a call of many tiny builds stops after a bounded number of render passes'`, which counts draws.
4. `'a member hidden mid-batch is not committed while the others are'`
   - Setup: 2 groups, `now: () => (clock += 10)`.
   - `buildPending(15)` leaves the batch mid-way.
   - `hide(2)`, then `finish`.
   - Group 1 has one drawn slot; group 2 has none.
5. `'a group released mid-batch ends the batch cleanly and the others still commit'`
   - Same setup as 4, but release group 2 (delete it from `groups` and `pieceGroup`).
   - `finish` doesn't throw; group 1 is drawn; `pending` is false.
6. `'a member re-requested mid-batch is built for its new want'`
   - Same setup as 4, but `request(2, 'selected', 'k2')` mid-batch, then `finish`.
   - Group 2's drawn slot's content key is `'k2'`.
7. `'a halo too large for one call spreads over several calls'`
   - Setup: one group `square(1500)` `'selected'`, `now: () => 0`.
   - After one `buildPending(1000)`, `pending` is true and nothing is drawn.
   - `finish` completes it.
8. Add to `'a slot that no longer fits anywhere is placed by a repack that keeps the other halos'`:
   - every mip draw after a `copyTexSubImage2D` sees `u_sourceOrigin` last set to `[0, 0]`.

   The fake returns the uniform name from `getUniformLocation`, so filter `uniform2i` calls with `args[0] === 'u_sourceOrigin'`.

In `halo-slots.test.ts`:
- `'nextBuild with a state skips other states and keeps them queued in order'`
- `'requeue makes a taken build available again'`

- [ ] **Step 2: Run and see them fail**

Run: `/Users/bot/homebrew/bin/fnm exec npx vitest run src/renderer/webgl/halo-gl.test.ts src/renderer/webgl/halo-slots.test.ts`
Expected: the new tests fail; the others pass.

- [ ] **Step 3: Implement `halo-slots.ts`, `shaders.ts`, then the batch in `halo-gl.ts`**

Follow "Batch behavior" above. In `halo-gl.ts`:
- `Job` becomes the batch type. Its members carry `{ build: HaloBuild; x: number; y: number }`.
- `nextJob` becomes the collector.
- `drawSilhouette`, `blur` and `storeHaloImage` take a member placement, or loop over members.
- Update the existing comments on `PASS_WORK`, `WORK_PER_CALL` and the class, so they don't state the old numbers.

- [ ] **Step 4: Update the existing test whose expectations change**

`'each build pass draws on its own target under its own blend and scissor state'`:
- Groups 1 and 2 now share a batch, so the `halo` and `silhouette` clears precede only the first silhouette draw.
- Assert `passes(programs.silhouette)[0].cleared` contains both and the second's `cleared` is empty.
- Everything else stays.

`'a requested halo is drawn only once…'`, `'a build covers its own halo region…'`, `'each call stops at its time budget…'` and the repack tests must pass unchanged, since a lone member sits at `(0, 0)`.

- [ ] **Step 5: Run the WebGL tests, lint and build**

Run: `/Users/bot/homebrew/bin/fnm exec npx vitest run src/renderer/webgl && /Users/bot/homebrew/bin/fnm exec npm run lint && /Users/bot/homebrew/bin/fnm exec npm run build`
Expected: all green.

- [ ] **Step 6: Commit**

```bash
git add src/renderer/webgl/halo-gl.ts src/renderer/webgl/halo-slots.ts src/renderer/webgl/shaders.ts src/renderer/webgl/halo-gl.test.ts src/renderer/webgl/halo-slots.test.ts
git commit -m "perf(renderer): build halos of one state in shared passes"
```

---

### Task 3: Device verification against `main`

Nothing here is committed to the repo. Tools live in the git-ignored `spike/issue-753/`; results go into the PR description.

**Files:**
- Modify (ignored): `spike/issue-753/android.mjs`, `ipad.mjs`, `shot-android.mjs`
- Create (ignored): scripts for the load wave, drag start and merge cases, next to them

- [ ] **Step 1: Two builds from one origin, no service worker**

Apply `spike/perf-audit-2026-11-20/dbg-hook.patch` to a `main` worktree and to this branch, without committing. Build each with its own `VITE_BASE_PATH` (`/main/`, `/impl/`) into one directory tree, and delete `sw.js` from both outputs.

Serve the tree with `spike/issue-758/perf/static.mjs`, using the firewall-allowed node binary `~/.local/share/fnm/node-versions/v24.13.0/installation/bin/node`, on port 4176:
- Pixel: `adb reverse tcp:4176 tcp:4176` and `http://localhost:4176/<variant>/`;
- iPad: `http://192.168.68.103:4176/<variant>/`.

Clear any existing service worker on the Pixel's origin first.

- [ ] **Step 2: Make the scripts variant-aware**

- Take the variant subpath and its build directory as arguments.
- Before every recorded run, check:
  - the page's `index-*.js` matches that build's `index.html`;
  - no service worker is waiting, installing or controlling;
  - the URL is the intended variant.
- Drop the `window.__haloSpike` requirement.
- Record the asset hash in every row.

- [ ] **Step 3: Select-all**

Outline and Shadow, 192 groups (`snap-192.json`), 3 runs each, both variants, both devices.

Pass if the implementation shows:
- iPad: all halos present in ≲ 0.4 s, and no frame over 50 ms after the selection's first frame;
- Pixel: ≲ 0.3 s, and no frame over 33 ms after the first.

If the iPad misses, rerun with `BATCH_FETCHES` at 8 M and 32 M, keep the best, and commit the constant change.

- [ ] **Step 4: The other first-build cases**

Both devices, both variants, 3 runs each:
- **Shadow idle shadows at load.** Time from first pending to all built, and the frames in between. Pattern: `spike/render-perf/probe/m6-ipad/wave-load.mjs`, injected on the Pixel with `Page.addScriptToEvaluateOnNewDocument`.
- **Drag start after select-all.** Frame intervals from the drag start until the selected-dragging halos are built. Drag with CDP touch events on the Pixel and synthetic pointer events on the iPad.
- **A merge of two groups that together cover most of the puzzle.** Snap them via `__dbg`; take time until the merged group's halo is built, and the frames meanwhile.

Regression: a frame over 50 ms on the iPad (33 ms on the Pixel) that `main` doesn't have, or the halo arriving more than ~100 ms later than on `main`. Report any regression before going further.

- [ ] **Step 5: Looks**

Pixel screenshots after select-all, both presets, `main` against the implementation, using `shot-android.mjs` and a NumPy diff below the URL bar. Expected: at most a few levels on a few hundred pixels.

Take an iPad `Page.snapshotRect` of the same view for a side-by-side look.

- [ ] **Step 6: Clean up**

- Stop the servers and the iPad proxy.
- Remove the `adb reverse`.
- Close test tabs.
- Remove the debug-hook patch from both worktrees (`git diff` must be empty apart from committed work).
