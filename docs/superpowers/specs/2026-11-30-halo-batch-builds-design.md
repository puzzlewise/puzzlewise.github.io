# Batched halo builds and GPU-side halo quad writes

Issue: #753. Spike: local branch `spike/753-halo-batch` (not pushed), scripts and
results in `spike/issue-753/` (git-ignored).

## Intent

The first time many halos are needed at once (select-all glow, drag start with a
large selection, the Shadow preset's idle shadows at load), they arrive as a
visible wave with long frames. On the iPad 6th gen a 192-group select-all takes
0.75–1.3 s, with frames up to 400 ms.

The spike found two separate costs:

- **iPad: CPU-side writes into the shared vertex buffer.** Each committed halo's
  quad is written with `bufferSubData` into the vertex buffer that also holds
  every piece's geometry. On the iPad (Safari 17, ANGLE on Metal), writing to that
  large buffer while the GPU still uses it is expensive, and far more so when
  silhouette draws reading it are in flight. Skipping the writes alone brought a
  full select-all build to 230–250 ms with smooth frames, with every pass still
  running. The blur, the passes and the texture reads were not the cost there:
  halving the reads changed nothing.
- **Pixel 7a: render pass count.** About 11 offscreen passes per halo; batching
  them cut 192 halos from ~2,100 passes to 182 and the build time by ~40 %.

## Goals

- Select-all, 192 groups, iPad: every halo present in about 0.4 s or less, with no
  frame over 50 ms apart from the selection's own first frame. Spike: 289–375 ms,
  worst 33–45 ms, Outline and Shadow.
- Same on the Pixel: about 0.3 s, no frame over 33 ms after the first. Spike:
  254–322 ms.
- No regression in the other first-build cases (Shadow idle shadows at load,
  drag start with a large selection, a merge), measured on both devices.
- Halos look the same as today.

## Non-goals

- The remaining alternation on the iPad during the wave (~35 ms / ~13 ms frames,
  about 30 fps).
- Prebuilding halos in idle time, lower-resolution glows, a GPU-time budget.

## Anti-goals

- A visible change in halo appearance. The spike's batched halos differ from
  today's by at most 2/255 on ~300 of 2.6 M screenshot pixels (Pixel, select-all,
  both presets); that is accepted, anything visible is not.
- Showing a halo before it is fully built, or a halo whose slot contents and quad
  disagree. Today's guarantee stays: the previous halo draws until the new one
  is copied in, and its quad changes in the same frame as it becomes visible or
  later, never earlier.

## Approaches

1. **Batching plus GPU-side quad writes (chosen).** Both costs addressed; the
   spike measured the goals above on both devices.
2. **GPU-side quad writes only.** Small change to `webgl-renderer.ts`. iPad
   385–674 ms with at most one long frame; Pixel unchanged, since its cost is pass
   count.
3. Tried in the spike and dropped:
   - A cheaper blur (precomposited source, bilinear tap pairs). No gain on the
     iPad, and the zero padding it needs halves the halos per batch.
   - A separate vertex buffer for silhouettes. No gain once quad writes are
     GPU-side.

Adrian chose 1 (2026-11-30).

## Design

### Halo quad writes

`WebGLRenderer`'s halo quad update stops writing into the vertex buffer from the
CPU. Changed quads are packed into a small staging buffer (one `bufferData` per
update, so it never conflicts with a draw), then copied into their places in the
vertex buffer with `copyBufferSubData`. The staging buffer belongs to
`GlResources` and follows its lifecycle, including context loss.

The full `bufferData` of all vertices when `dirty.vertices` is set stays as it is:
it replaces the buffer, so it has no in-use conflict.

### Batched builds in `HaloAtlas`

- A **batch** is a run of queued builds with the same steps and texels per unit
  (in practice: the same halo state under the current appearance). Collecting
  stops at the first build of another recipe, which goes back on the queue.
- The batch's regions are packed into the existing scratch targets in shelf rows.
  Collecting also stops when the next region doesn't fit or the batch would
  exceed its work cap. The first build is always admitted, so a halo larger than
  the cap is a batch of one, as large halos are a job of one today.
- Each pass runs once for the whole batch: clear, silhouette (one index upload
  for all members, one draw each at its placement), blur x and blur y per step
  (one draw per member), one `copyTexSubImage3D` per member into its atlas slot,
  then one mip pass per atlas layer and level with one draw per member.
- The blur and mip shaders take the member's origin in the scratch targets
  (`u_regionOrigin` in the blur shaders, a source origin in the mip shader).
  Paths that still build at the scratch origin (the repack move in `copyHalo`)
  must set those origins to zero explicitly: uniforms keep their last value.
- Members commit individually. A member that is no longer current when the batch
  stores (hidden, released, re-requested) is skipped, and its slot is left
  untouched. A member whose slot moved in a repack during the batch lands where
  its slot is at commit, as today
  (`a build under way when a repack is needed lands where its slot is when it commits`).
- Work bounding stays per call. Spike setting: one batch of at most 16 M texel
  reads per frame (`batchFetches` 16 M). 8 M stretched the wave; 32 M lengthened
  frames on the iPad. The per-call budget and the batch cap must reproduce that
  behavior, not today's 64 M per call.
- *My call:* that one per-call budget (about 16 M, with today's per-pass cost in
  the work count) covers all halo work: batches, the blur bands of a halo too
  large for one call, and repack moves. A near-complete puzzle's glow (~55–60 M)
  then spreads over about four frames. That is invisible, since the old halos
  keep drawing until the new one is copied in. The spike never exercised this
  path: its oversized batches ran whole in one call, and moves kept the 64 M
  budget.

## Left to the builder

- Whether a batch keeps today's job-of-units structure (passes spread over calls,
  blur bands for very large halos) or runs whole within one call. The band cap
  (`MAX_BLUR_BAND_FETCHES`) exists so one huge halo (a nearly complete puzzle)
  doesn't make one very long frame; that protection has to survive.
- Packing details, the shape of the batch code, constant names and values within
  the measured behavior.
- Coalescing adjacent quad copies.
- Tests. The existing fake-GL tests in `halo-gl.test.ts` and the renderer tests
  are the pattern: pass counts per batch, recipe boundaries, per-member commit
  and skip, origins reset for single-build paths, quad writes going through
  `copyBufferSubData`.

## Verification

On the implementation, with each run checked to be on the intended build (see
`spike/issue-753/{android,ipad}.mjs`):

- Select-all, Outline and Shadow, 192 groups, iPad and Pixel, against `main`,
  three runs each.
- Shadow idle shadows at load, drag start with a large selection, and a merge,
  on both devices, against `main`.

*My calls on the harness and cases:*

- The `window.__dbg` hook (`spike/perf-audit-2026-11-20/dbg-hook.patch`) stays a
  local patch, applied to both the `main` and the implementation builds. It is
  not committed.
- The scripts stay in the ignored `spike/` directory. They take the build
  directory as an argument and check the asset hash and the absence of a waiting
  service worker, instead of the spike's `window.__haloSpike` marker. Both builds
  are served from one origin under subpaths, or one after the other from the same
  port.
- Drag start: select all 192 groups, wait for the glows, then start a drag. That
  builds the selected-dragging halos.
- Merge: on a save where two groups together cover most of the puzzle, join
  them. That gives the largest halo, so it exercises the band path.
- A regression in these cases means a frame over 50 ms on the iPad (33 ms on the
  Pixel) that `main` doesn't have, or the halo arriving more than about 100 ms
  later than on `main`.
- Pixel screenshots after select-all, both presets, against `main`: differences of
  at most a few levels on a few hundred pixels. A look at the iPad as well.
