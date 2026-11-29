# SVTA Common Media Library adoption: EME and license requests

This note records how Playa moved its EME key system negotiation and license
request handling to `@svta/cml-drm` from the SVTA Common Media Library: what
was replaced, the line and size delta, what was not adopted and why, the
behaviour changes, and the issues worth raising upstream.

`@svta/cml-drm` and its peers `@svta/cml-iso-bmff`, `@svta/cml-utils` and
`@svta/cml-xml` are regular dependencies of `@openmoq/browser`. The package's
tsup config marks every dependency `noExternal`, so the CML code is bundled
into `dist/browser`. The root `NOTICE` file carries the attribution that the
Apache-2.0 license requires.

Versions adopted, all published: `cml-drm` 1.1.13, `cml-iso-bmff` 1.0.7,
`cml-utils` 1.8.0, `cml-xml` 1.2.3.

`cml-drm` 1.1.13 requires `cml-iso-bmff` version 1. A move of the ISO BMFF
parsing to `cml-iso-bmff` version 2 therefore needs a `cml-drm` release that
accepts version 2 first.

---

## `@svta/cml-drm` — EME and license requests

**Replaced in `packages/browser/src/mse-adapter.ts`.**
- Key system access goes through `getKeySystemAccess` with a configuration
  from `createMediaKeySystemConfiguration`, built from the codec strings that
  `initialize()` receives for the selected tracks (`video/mp4; codecs="…"`,
  `audio/mp4; codecs="…"`, robustness `''`, `initDataTypes: ['cenc']`). The
  former constants (`avc1.640028`, `avc3.640028`, `mp4a.40.2`) survive only as
  the fallback when an `encrypted` event arrives before `initialize()` or
  when `DrmConfig.videoCodecs` / `audioCodecs` (new optional fields) are not
  given. A video-only initialization no longer requests an audio capability.
- The default key system is `WIDEVINE_KEY_SYSTEM`.
- The license POST is a cml-drm `LicenseRequest`. For PlayReady key systems
  the challenge and HTTP headers are unwrapped from the XML key message with
  `getLicenseRequestFromMessage` / `getRequestHeadersFromMessage`; Widevine
  and ClearKey messages are posted verbatim.

**Lines.** +111 / −15 in mse-adapter.ts against upstream main, +99 test
lines.

**Bundle size.** Against upstream main, `dist/browser/index.js` of
`@openmoq/browser` grows from 365.4 kB to 383.9 kB (87.8 kB to 92.7 kB
gzipped). Most of the growth is the XML parser of `cml-xml`, which the
PlayReady message unwrapping needs.

**Stayed local / not adopted.**
- `getSupportedKeySystemConfiguration` relies on the legacy
  `MediaKeys.isTypeSupported` and returns nothing on current UAs.
- `parsePsshList` / `getPsshForKeySystem`: Playa never decodes the catalog's
  CMSF `contentProtections[].drmSystem.pssh` strings (the msf types document
  them as opaque, the player passes them through, and the EME path takes
  its init data from the browser's `encrypted` event). Adopting the parser
  without a consumer would be dead code. Follow-up: when the init segment
  carries no pssh, decode the catalog pssh for the selected key system and
  start the session from it; that needs a path from the player's catalog to
  the adapter's `initialize()` config.
- `getKeySystemAccess` swallows the UA's rejection reason, so the adapter
  reports its own error naming the key system and the content types it
  asked for.

**Behaviour.** `DrmConfig` is backward compatible. Setup still starts in the
constructor; it waits for the codecs from `initialize()`, and an `encrypted`
event before that resolves the wait with the defaults, so every existing
lifecycle test passes unchanged. The configuration now carries the EME
defaults explicitly (`distinctiveIdentifier`/`persistentState: 'optional'`,
`sessionTypes: ['temporary']`), which is what an unspecified configuration
meant before.

**Upstream candidates.**
- `getKeySystemAccess` should surface the last rejection (or accept an
  `onReject` callback) instead of returning `null`.
- `createMediaKeySystemConfiguration` has no `initDataTypes` parameter;
  callers spread it in.
- A PSSH-list helper that accepts base64 strings (the CMSF/DASH catalog form)
  directly would fit MoQ catalogs.

---

## Third-party dependencies and the repository tooling

Before this work no package had a third-party runtime dependency. One piece of
tooling relied on that. `scripts/player-acceptance/group-tail-cli.mjs` links
the package sources in an archived tree that has no `node_modules`, and it
left every import outside `@openmoq/` external. With `@svta/cml-drm` imported
by `@openmoq/browser`, the helper modules it loads could not resolve that
import. The checker now links a third-party import from the copy installed
beside the script when a workspace package declares it as a dependency. Any
other import stays external.

## Verification

The gate mirrors the `ci` job of `.github/workflows/ci.yml` on Node 24:
`pnpm install --frozen-lockfile`, `pnpm -r build`,
`pnpm test --project standard`, the `native-correctness` project,
`tsc --noEmit` for each package in the CI list (and `locmaf`, which CI
omits), `pnpm typecheck:tests`, `pnpm smoke:exports`, the conformance runner
typecheck, `pnpm test:corpus`, the examples build, the node-relay typecheck,
`git diff --check`, and a clean tree after the build.
