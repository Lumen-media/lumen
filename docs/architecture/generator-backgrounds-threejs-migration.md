# Generator Backgrounds — Three.js Migration (Proposal)

> Status: **proposal — awaiting evaluation, not implemented.**
> Related: [Current architecture](./generator-backgrounds-architecture.md) · [Feature plan](./generator-backgrounds-plan.md) · [Phase 0 spike](./generator-backgrounds-spike.md)
>
> This document plans the migration of the generator renderer from raw WebGL2 (`gl-engine.ts`) to **three.js**, without changing the Rust-owned catalog, the `lumen-bg://` contracts, the picker, the presets, or the persistence model.

## 1. Summary

Replace `gl-engine.ts` (453 lines of raw WebGL2) with a `three-engine.ts` built on `WebGLRenderer`, `RawShaderMaterial` and `WebGLRenderTarget`, behind the same engine contract. The WGSL → naga → GLSL ES 3.00 pipeline in Rust stays exactly as it is — **the 42 existing shaders do not need to be rewritten for parity**. Rewrites happen later, one effect at a time, only where three.js unlocks something the raw engine cannot express well:

| Gain | What it enables |
|---|---|
| Post-processing chain (`EffectComposer`) | Bloom, grain, vignette, chromatic aberration as opt-in per-effect passes; fixes "flat" effects (neon tunnel, retro sun, fireflies) |
| Half-float render targets | Smoother feedback trails (smoke, ink, glitch) — today feedback is RGBA8, which banding-fries long trails |
| Real geometry particles (`Points` / instanced meshes) | Fireflies, bokeh, snowfall, dust, embers, starfield become layered, glowing, depth-sorted particles instead of flat fragment fake-3D |
| Multi-pass simulations | Tier 2 (fluid, boids, higher-res reaction-diffusion) becomes practical |
| Texture inputs | Effects can sample media (image/video-reactive backgrounds) |
| Ecosystem + WebGPU path | Driver-quirk fixes upstream; optional TSL/WebGPU later |

**Non-goals.** No scene graphs, cameras, lighting or PBR — three.js is used as a managed GL context + render-target + post-chain layer. No TSL/node rewrite. No mobile HTML runtime change. No change to the effect picker, presets, URI codec or persistence.

## 2. Honest trade-offs (the opinion this proposal rests on)

The premise "we will have to rewrite all the effects" is **false for parity and true only for upgrades**. That changes the cost/benefit a lot:

- **Parity costs almost nothing.** The engine contract (`setResolutionScale / resize / render / dispose`) is already clean and three.js-independent. The GLSL emitted by naga feeds `RawShaderMaterial` verbatim. All 42 effects render identically on day one of the migration.
- **The visual problems the migration wants to fix are mostly *composition* problems, not *engine* problems.** An aurora that looks muddy today is fixed by a bloom pass and color grading on top of the same shader — not by rewriting the aurora. three.js is the cheapest way to get a correct, maintained post chain; hand-rolling bloom in raw WebGL is a ~100-line IIFE that then has to be extended forever (grain, CA, DOF…).
- **Where rewrites are justified, they are narrow.** Eight particle-ish effects gain from real geometry (glow sprites, additive blending, depth layering). Six Tier 1 feedback effects gain from half-float targets *without any shader change*.
- **What we pay:** ~500 KB min / ~130–170 KB gzip added (local Tauri assets, so it is parse-time, not network); one-time parse ~10–30 ms per webview; a slightly higher floor of per-frame CPU (scene/material bookkeeping) that we must measure, not assume.
- **What we must not lose:** the current engine's discipline — StrictMode session guards, context-release timing, poster pipeline, fixed-timestep simulation, adaptive quality. The doc treats these as invariants, not casualties.

**Verdict: migrate, but as an engine swap first and effect rewrites second.** Doing it the other way around (rewrite effects first, keep raw WebGL) spends the expensive effort before capturing any of the cheap wins.

## 3. Options considered

### Option A — Stay on raw WebGL, hand-roll post-processing

Extend `gl-engine.ts` with a manual bloom/grain pass and keep fragment-only particles.

| Pros | Cons |
|---|---|
| Zero bundle cost | Every feature is hand-rolled and hand-debugged forever |
| No new dependency | Half-float FBOs, mipmap chains, MSAA targets, sRGB math all manual |
| | Geometry particles = write a mini three.js (instancing, sorting, blending) |

### Option B — Engine swap behind the same contract (recommended)

`gl-engine.ts` → `three-engine.ts`, same API, same Rust pipeline. Post chain and effect upgrades follow as opt-in phases.

| Pros | Cons |
|---|---|
| All 42 effects work unchanged | +~500 KB min bundle |
| Post chain, half-float RTs, geometry particles for free | One-time parse cost per webview |
| Upstream fixes for driver quirks / context loss | Slight per-frame CPU overhead (measured, gated in Phase 0) |
| Tier 2 and texture inputs become realistic | two rendering paths during migration (flag) |

### Option C — Full TSL / node-graph rewrite

Rewrite effects as three.js TSL nodes for a WebGPU-ready future.

| Pros | Cons |
|---|---|
| Future-proof shader authoring | Months of work for zero visual gain today |
| One language (WGSL-ish) end-to-end | Throws away the naga pipeline's compile-time validation |
| | TSL ergonomics for procedural art are still rough |

**Recommendation: Option B.** Option C is re-evaluated in Phase 4 only if the WebGPU renderer matures and Tier 2 demands it.

## 4. Locked decisions (proposed)

| Decision | Proposal |
|---|---|
| Engine | three.js `WebGLRenderer`, pinned to latest stable (WebGL2-only since r163 — same requirement as today) |
| Shader source | **Unchanged**: Rust WGSL → naga → GLSL ES 3.00 → `RawShaderMaterial` (verbatim pass-through, `#version 300 es` included by naga) |
| Uniform delivery | **Plain named uniforms** via a mechanical transform in `compile.rs` (see §6); UBO/std140 dropped at the engine level |
| Render loop | **Ours, not three's**: no `setAnimationLoop`; `BackgroundLayer` keeps its rAF, fps cap, fixed-timestep accumulator and adaptive quality, calling `engine.render(frame, steps)` |
| Particles / Tier 2 | Opt-in per effect, driven by new catalog metadata; old fragment variant is kept until the rewrite is validated, then version-bumped away |
| Post-processing | Opt-in per effect via `post` metadata authored in Rust; default = off = pixel parity |
| Rollout | `gl-engine` stays shippable via a QA flag through Phase 1; removed in Phase 3 |
| API | Public component API (`BackgroundLayer`, `GeneratorSurface`, `GeneratorPoster`) is untouched; call sites never change |

## 5. Target architecture

### 5.1 Engine contract (unchanged)

```ts
// src/backgrounds/engine-contract.ts (new; extracted from today's usage)
export interface FrameState {
  time: number;
  dt: number;
  speed: number;
  seed: number;
  params: Record<string, ParamValue>;
}

export interface BackgroundEngine {
  setResolutionScale(scale: number): void;
  resize(cssWidth: number, cssHeight: number, dpr?: number): void;
  render(frame: FrameState, steps?: number): void;
  dispose(): void;
}

export function createEngine(
  canvas: HTMLCanvasElement,
  effect: EffectRuntime,
  options: EngineOptions
): BackgroundEngine;
```

`createEngine` resolves to `ThreeEngine` (default) or `GlEngine` (QA flag) and keeps today's `onContextLost` / `onContextRestored` callbacks. The flag lives in `backgroundEngine.ts`:

```ts
// QA override without rebuilds: localStorage.lumenBgEngine = 'gl' | 'three'
export const ENGINE: 'three' | 'gl' =
  (localStorage.getItem('lumenBgEngine') as 'gl' | null) ?? 'three';
```

### 5.2 Mapping: today → three.js

| Today (`gl-engine.ts`) | three.js |
|---|---|
| `canvas.getContext('webgl2', {...})` | `new WebGLRenderer({ canvas, alpha: false, antialias: false, depth: false, stencil: false, powerPreference: 'high-performance', preserveDrawingBuffer })` |
| Fullscreen triangle via `gl_VertexID` | Same vertex GLSL kept verbatim + shared 3-vertex `BufferGeometry` (a dummy `position` attribute satisfies three's draw path; the shader still ignores it) |
| `ProgramInfo` / `compileShader` / link checks | `RawShaderMaterial` per pass (main + display), three handles compile/link errors via `renderer.debug.onShaderError` |
| UBO + `bufferSubData` packing | Plain named uniforms set per frame (see §6) |
| `FeedbackTargets` (RGBA8 ping-pong, ≤512², 32 px snap) | `WebGLRenderTarget` pair, same sizing rules, upgraded to `HalfFloatType` with `RGBA8` fallback when `EXT_color_buffer_float` is absent (Phase 2) |
| `gl.viewport` / `bindFramebuffer` | `renderer.setRenderTarget(rt)` / `setRenderTarget(null)` |
| `WEBGL_lose_context.loseContext()` on delayed dispose | `renderer.dispose()` + `renderer.forceContextLoss()` with the same delayed, session-guarded release |
| Context-lost listeners on the canvas | Kept verbatim (UI state is ours); three re-initializes its context internally on restore — exact behavior verified in Phase 0 |
| `writeUniforms` std140 packing | `uniforms` object built once per effect from `paramSpecs`; per-frame writes only |

### 5.3 Render flow

```
render(frame, steps):
  if tier == 0:
    set uniforms(time, dt, resolution, seed, params…)
    renderer.render(mainScene, camera)          // → default framebuffer
  else:
    for step in 0..steps:                        // fixed timestep, unchanged
      bind prev RT as texture; render into write RT
      ping-pong
    renderer.setRenderTarget(null)
    if post chain: composer.render()             // reads last sim RT → screen
    else:          renderer.render(displayScene) // display.wgsl, same as today
```

- `renderer.autoClear = false`; explicit clears exactly where the current engine clears.
- Resolution/DPR: `renderer.setPixelRatio(min(dpr, 2) * resolutionScale)` + `setSize(cssW, cssH, false)` replicates today's `resize()` math; feedback RTs keep sizing from **unscaled** CSS dims (capped 512², snapped to 32 px) so adaptive quality never recreates the simulation state.
- Post chain (Phase 2): `EffectComposer` + our display output → optional `UnrealBloomPass` → optional grain/vignette/CA `ShaderPass` → `OutputPass`. When `post` is off the composer is not constructed at all.

### 5.4 Lifecycle invariants carried over

1. **StrictMode session guard** (`canvasSessions` WeakMap + release timeout) is engine-agnostic and moves to `backgroundEngine.ts` unchanged.
2. **Poster pipeline** (`GeneratorSurface.tsx`) keeps its queue, LRU-64 cache and serialization; only the engine construction line changes. `preserveDrawingBuffer: true` for posters so `toDataURL` keeps working (same as today).
3. **Phase preservation, `document.hidden` pause, fps cap, sim accumulator, quality ladder** live in `BackgroundLayer.tsx` and are untouched.
4. **Multi-window**: each webview instantiates its own renderer (already true per-canvas today).

## 6. Pipeline change: UBO → plain named uniforms

naga emits the `Params` struct as a `layout(std140) uniform` block. three.js can consume UBOs, but plain uniforms are simpler, let three own the binding, and remove the fragile string-matching of the block name (`Params_block_0Fragment`). `compile.rs` gains a deterministic post-pass:

```
struct Params { … }; layout(std140) uniform Params_block_0Fragment { Params _fs; };
    ↓
uniform float u_time; uniform vec2 u_resolution; … uniform vec4 u_extra[4];
    + rewrite `_fs.u_time` → `u_time` (member-access rewrite over emitted GLSL)
```

- `catalog.ts` emits **both** variants during the migration (`pass.glsl` UBO + `pass.glslPlain`); `GlEngine` keeps reading `glsl`, `ThreeEngine` reads `glslPlain`.
- `layout` float indices stay emitted until `gl-engine.ts` is deleted (Phase 3), then the UBO path and `layout` are removed together — bundle shrinks back.
- Cargo test additions: the transform round-trips for all 42 effects (struct fields found, zero remaining `_fs.` references, GLSL still parses under naga's GLSL frontend).

## 7. Effect strategy: keep first, rewrite selectively

### 7.1 Parity set — no shader edits

All 42 effects ship unchanged in Phase 1. `version` fields untouched; presets and persisted profiles render identically.

### 7.2 Free quality wins (engine-level, no shader edits)

| Change | Affected |
|---|---|
| Half-float feedback targets | smoke, trails, ink bloom, glitch feedback, pixel sorting, reaction-diffusion (smoother, less banded accumulation) |
| Post passes from `post` metadata | per effect, opt-in (§7.3) |

### 7.3 Catalog extension: `post` metadata (authored in Rust)

```rust
// schema.rs
#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct PostConfig {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub bloom: Option<BloomConfig>,          // { strength, radius, threshold }
    #[serde(skip_serializing_if = "Option::is_none")]
    pub grain: Option<f32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub vignette: Option<f32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub chromatic_aberration: Option<f32>,
}

// EffectDef gains:
#[serde(skip_serializing_if = "Option::is_none")]
pub post: Option<PostConfig>,
```

- Serialized into `catalog.ts`; the UI does not render sliders for it in this migration (it is authored per effect, like the shader). A later phase may expose "Glow" where `bloom` exists.
- `version` bumps on any effect whose visuals change, keeping preset/persistence validation honest.

**Initial `post` assignments (Phase 2 candidates):** neon tunnel, retro sun, holographic, fireflies, embers, bokeh, grid pulse, kaleidoscope (bloom); smoke, ink bloom, clouds, nebula (grain + vignette); glitch, glitch feedback (chromatic aberration). Fine-tuned by eye, one PR per effect.

### 7.4 Geometry rewrites (Phase 3, opt-in per effect)

Catalog gains a per-effect `renderer` hint (`fragment` | `geometry`). Rewrites replace the fragment body with `Points`/instanced geometry + sprite material, keeping the same param keys so presets survive.

| Effect | Rewrite | Why it improves |
|---|---|---|
| fireflies | additive-blended sprite points, per-particle phase | real glow stacking, depth layering |
| bokeh | instanced soft discs with size/DOF parallax | today's fragment bokeh is flat |
| snowfall, floating_dust, embers, rain | point particles with drift/wind from params | smoother motion, cheap even at 4K |
| starfield, star_twinkle | layered point clouds + twinkle shader | parallax depth, less "screen-space" feel |

Order of work: fireflies → bokeh → snowfall → embers → floating_dust → starfield → rain → star_twinkle. One effect per PR, A/B-checked in the spike page before merging.

### 7.5 Tier 2 unlock (Phase 3, optional)

With multi-pass targets managed by three.js, fluid / boids / high-res reaction-diffusion stop being "awkward" (the reason Tier 2 was deferred). Only pursued if a concrete effect is wanted.

## 8. Bundle impact and mitigation

| Item | Estimate (measure exactly in Phase 0) |
|---|---|
| `three` core, minified | ~600–700 KB (tree-shaken with our import surface: fewer) |
| Gzip/brotli | ~130–170 KB |
| Runtime parse | ~10–30 ms once per webview (main + media window), irrelevant on local assets |
| Mitigation | `three-engine.ts` is `import()`ed dynamically; Vite splits it into a lazy chunk so app startup never pays for it; the chunk loads when the first generator surface mounts |
| Net | Poster-only paths (`GeneratorPoster`) also pay the load once; acceptable |

## 9. Performance plan

Frame budget stays as documented: **< 4 ms GPU per surface at 1080p for Tier 0**. The migration must not regress it.

| Metric | How | Gate |
|---|---|---|
| Frame time, parity shaders | A/B page in `spike-backgrounds.tsx` (gl vs three side-by-side, same seed/time/params), 1080p + 1440p | three ≤ gl + 0.5 ms GPU, ≤ +15% CPU frame time |
| Adaptive quality | Same page, throttled CPU scenario | ladder still steps down/up identically |
| Memory | Task manager / `performance.memory` deltas over a 60-min soak with 2 live surfaces + posters | no unbounded growth vs today |
| Bundle | `vite build` + `vite-bundle-visualizer` before/after | within §8 estimates |
| Poster throughput | 64-poster render sweep timing | within +20% of today |

If the gates fail: pause, profile (three's `renderer.info`, GPU captures), and either optimize or fall back to Option A for the offending surface type. The gl fallback makes this a safe bet.

## 10. Risks and mitigations

| Risk | Mitigation |
|---|---|
| **Color-management mismatch** (three defaults to sRGB output / linear working space; our shaders emit raw colors) | Set `THREE.ColorManagement.enabled = false` and keep `RawShaderMaterial` (verbatim pass-through); verify pixel-parity diff in the A/B harness before anything else in Phase 0 |
| UBO/`RawShaderMaterial` corner cases | Avoided by the plain-uniform transform (§6) |
| three's context-restore behavior differs from our expectations | Phase 0 drill: force `loseContext()`/`restoreContext()` on every surface type; keep our own listeners for UI state; document the exact behavior in this doc |
| Per-frame CPU overhead (scene/material bookkeeping) | One scene + ≤2 materials per effect; `matrixAutoUpdate = false` on the fullscreen mesh; measured with the §9 gate |
| StrictMode double-mount leaks contexts | Session guard + `forceContextLoss()` discipline carried over verbatim; drill in Phase 0 |
| Half-float RTs unsupported (rare GPUs) | `EXT_color_buffer_float` probe → RGBA8 fallback (today's behavior) |
| EffectComposer float/sRGB round-trip shifts colors on post effects | Parity gate per post-enabled effect (before/after screenshots, adjusted by eye, then locked) |
| Two engines drift during migration | QA flag + cargo/bundle tests cover both variants; drift is visible in the A/B page |
| Bundle regression if `three` is imported eagerly | Lint rule / CI check: `three` must only appear inside `backgrounds/`, and only via dynamic import |

## 11. Phases

### Phase 0 — Spike (go/no-go)

1. `three-engine.ts` implementing the contract for 1 Tier 0 (aurora), 1 Tier 1 (smoke), 1 heavy (reaction-diffusion).
2. Plain-uniform transform in `compile.rs` + cargo tests for all 42 effects.
3. A/B page in `spike-backgrounds.tsx`: gl | three toggle, golden-pixel diff, frame-time overlay.
4. Drills: StrictMode double-mount, context loss/restore, poster sweep, hidden-tab resume.
5. Measure §9; record bundle delta.

**Gate:** parity visually indistinguishable, gates met → proceed to Phase 1. Otherwise: stop, document, stay on Option A.

### Phase 1 — Engine swap

1. `engine-contract.ts` + `backgroundEngine.ts` factory (three default, gl QA flag).
2. `ThreeEngine` full implementation: all tiers, adaptive-quality scale, poster `preserveDrawingBuffer`.
3. Migrate `BackgroundLayer` / `GeneratorSurface` to the factory. No call-site changes anywhere.
4. Update architecture docs; release with the flag documented for one minor version.

### Phase 2 — Post chain + half-float

1. `PostConfig` in Rust schema + catalog emission.
2. Composer chain (bloom → grain/vignette/CA → output) built only for effects with `post`.
3. Half-float feedback targets with RGBA8 fallback.
4. Initial `post` assignments for the ~13 candidate effects (§7.3), one PR per effect, `version` bumps.

### Phase 3 — Selective rewrites + cleanup

1. Geometry rewrites (§7.4) in the listed order, A/B-checked, version-bumped.
2. Tier 2 (optional, only on demand).
3. Delete `gl-engine.ts`, the UBO emission path and `layout` indices; drop the QA flag.

### Phase 4 — Deferred

- WebGPU/TSL re-evaluation; texture-input effects (media-reactive backgrounds); mobile WebGL runtime (unchanged scope: still out).

## 12. Testing

| Test | What it proves |
|---|---|
| `cargo test` (existing + new) | Plain-uniform transform is correct for all 42 effects; both GLSL variants still validate |
| A/B golden-frame diff (spike page) | Pixel parity gl vs three for the parity set |
| Context-loss drills | Restore works on every surface type; no dead canvases after StrictMode storms |
| Poster sweep test | 64 posters render, cache hits, no context exhaustion |
| Perf matrix (§9) | No regression vs today on integrated + discrete GPU |
| 60-min soak | No leaks, no feedback saturation (unchanged from current requirements) |
| CI check | `three` only dynamically imported inside `backgrounds/` |

## 13. Decisions needed before Phase 0

1. **Bundle**: confirm +~130–170 KB gzip / ~500+ KB min (local assets) is acceptable. *(User has pre-approved in principle.)*
2. **Keep the WGSL/naga pipeline** (no shader rewrites for parity) vs Option C full-TSL. Recommendation: keep.
3. **Post metadata authored in Rust only** (no UI sliders in this migration) — OK?
4. **Geometry rewrite priority** (§7.4 order) — OK? Add/remove effects?
5. **gl fallback lifetime**: keep through Phase 1 and remove in Phase 3 (recommended) vs hard cutover in Phase 1.
6. **Feedback resolution**: keep the 512² cap with half-float (Phase 2), or raise the cap (768/1024) for smoke/ink quality at a measured perf cost?

## 14. Full-Rust alternatives (evaluated)

Question raised during review: *is there a full-Rust stack that already does what three.js does, so we skip it?*

Short answer: **no.** The Rust render stack maps differently — `wgpu` occupies the role raw WebGL2 plays in `gl-engine.ts` today (the foundation layer), and there is no mainstream "three.js of Rust" for rendering embedded in a webview behind DOM text.

| Crate | Role | Fit for backgrounds-in-webview | Replaces the three.js value? |
|---|---|---|---|
| `wgpu` (+ naga) | Raw GPU API, WGSL-native | Only via wasm; its WebGL backend was removed (wgpu 23) → **WebGPU-only on the web** | No — post chain, RT management, particles are all hand-rolled (the raw-WebGL situation again, in Rust) |
| `bevy` | Full game engine | Wrong shape: ECS, schedules, ~1–2 MB gzipped wasm, not designed as an embedded background renderer. Post chain (bloom/DoF) is good but you pay engine size for it | Overkill |
| `three-d` | 3D renderer (native + wasm WebGL2) | Scene-oriented; fullscreen feedback art fights the API | Partial |
| `notan` | 2D creative framework (native + wasm) | Closest in spirit: render targets + custom shaders. But GLSL authoring (not our WGSL), no post chain, no particle primitives | Partial |
| `vello` | GPU vector 2D | Wrong abstraction for shader art | No |
| `web-sys` WebGL2 | Raw GL bindings for wasm | Yes | No — same raw-WebGL life as `gl-engine.ts`, just written in Rust |

The two genuine "full Rust" architectures for this app:

1. **Rust → wasm → WebGPU inside the webview (`wgpu`).** Works today on WebView2/Chromium 113+; macOS WKWebView only on macOS 26+; Linux WebKitGTK experimental. Costs: ~1–2 MB wasm, hand-rolled engine, support matrix worse than WebGL2's. Upside: WGSL runs natively (no naga → GLSL emission) and the same code targets the future native host.
2. **Rust → wasm → WebGL2 via `web-sys`.** Full language purity at ~15–20 KB wasm. Gains nothing over the current TS engine except the language — everything three.js provides is still hand-rolled.

**Verdict.** Same conclusion as the original architecture doc's Option C: the full-Rust host stays the Phase-3+ native path (offscreen wgpu or a native surface behind a transparent webview), reusing the same WGSL sources. The three.js plan and the full-Rust endgame are compatible, not competing: WGSL is the shared asset. When WebGPU becomes a reliable baseline in all target webviews, the convergent route is WGSL-direct (dropping the naga → GLSL emission entirely), whether driven by raw WebGPU JS or a wasm `wgpu` host — at which point the "engine library" question shrinks, because WGSL + a thin pass manager is the whole engine.
