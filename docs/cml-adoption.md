# SVTA Common Media Library adoption

This note records how Playa replaced hand-rolled utility code with the SVTA
Common Media Library packages (`@svta/cml-*`), one commit per package, delivered as a stack of pull requests. For
each step: what was replaced, the line delta, what stayed local and why, the
behaviour changes, and the issues worth raising upstream.

All CML packages are regular dependencies of the consuming package. Each
package's tsup config marks every dependency `noExternal`, so the CML code is
bundled into `dist/browser`; the root `NOTICE` file carries the attribution
that the Apache-2.0 license and `@svta/cml-abr`'s dash.js notice require.

Versions adopted: `cml-utils` 1.8.0, `cml-error-codes` 0.1.2, `cml-iso-bmff`
2.0.0, `cml-drm` 1.1.13 (+ peer `cml-xml` 1.2.3). The last three come from the
`feat/iso-bmff-v2` branch at commit `86acdb3`.

`cml-iso-bmff` 2.0.0 is not published yet. Until it is, the root
`package.json` has `pnpm.overrides` that link `@svta/cml-iso-bmff`,
`@svta/cml-drm`, `@svta/cml-utils` and `@svta/cml-xml` to a checkout of the
`feat/iso-bmff-v2` branch of `common-media-library`, cloned next to this
repository (`../common-media-library`) and built there with `npm ci` and
`npm run build`. All four are linked for two reasons. The published `cml-drm`
(1.1.12 and 1.1.13) imports version 1 names that version 2 removed
(`fourCcToUint32`, `writeAudioSampleEntryBox`, `writeVisualSampleEntryBox`),
so `cml-drm` has to come from the same branch. A linked package resolves its
own peers inside the checkout, and a second copy of `cml-utils` next to the
registry copy breaks module loading in vitest. Once 2.0.0 and a matching
`cml-drm` are published, remove the overrides and regenerate the lockfile.

---

## 1. `@svta/cml-utils` — base64 and hex

**Replaced.** `encodeBase64` / `decodeBase64` take over the
`btoa(String.fromCharCode(...))` and `Uint8Array.from(atob(...), ...)` idioms
in `packages/player/src/player.ts` (the LOCMAF frame description, the inline
init decode, the CMAF pending-init decodes, the switch-target init),
`packages/player/src/loc-seek-playback.ts` (the seek seed),
`packages/player/src/player-pipeline.ts` (video and audio `configure`), and
`packages/browser/src/webcodecs-video-decoder.ts` (`toBase64`).
`arrayBufferToHex` replaces the one hex formatter whose output is
byte-for-byte identical, the contiguous `hexPreview` in the same file.

**Lines.** +26 / −14 in source (+39 / −14 with NOTICE and manifests).

**Stayed local.** The space-separated hex dumps in
`packages/browser/src/mse-adapter.ts` (`describeBoxes` head bytes, append
previews) and the example fork `examples/shared/browser/mse-adapter.ts`:
`arrayBufferToHex` has no separator option, so the output would change.

**Behaviour.** None. `decodeBase64` delegates to `atob`, so an invalid string
still throws and `decodeResolvedInlineInitData` still reports "inline init
data is not valid base64". `encodeBase64` chunks the `fromCharCode` call, which
also removes the argument-count limit the spread form had on large
descriptions.

**Upstream candidates.**
- `arrayBufferToHex(buffer: ArrayBuffer)` takes an `ArrayBuffer`, not a
  `BufferSource`/`Uint8Array`; callers with a typed-array view must copy
  (`view.slice().buffer`). A `Uint8Array` overload and an optional separator
  would cover the remaining Playa sites.

---

## 2. `@svta/cml-error-codes` — SVTA2070 mapping

**Added.** `toSvtaErrorCode(code: PlayerErrorCodeValue): SvtaErrorCode` in
`packages/player/src/errors.ts`, exported from the package index, plus an
optional `PlayerError.svtaCode` field that `createPlayerError` always stamps.
The Playa codes (0x1000+, clear of the IANA MoQT range) are unchanged.

| Playa code | SVTA2070 |
|---|---|
| CONTROL_STREAM_LOST, CONNECTION_LOST | 3001 NO_NETWORK_CONNECTION |
| DATA_STREAM_RESET | 3007 DOWNLOAD_ERROR |
| DATAGRAM_DECODE_ERROR | 2006 SEGMENT_PARSE_ERROR |
| REQUEST_UPDATE_FAILED | 3000 NETWORK_UNKNOWN |
| MEDIA_STARVED | 2034 FRAGMENT_TIMEOUT_ERROR |
| VIDEO_DECODE_ERROR / AUDIO_DECODE_ERROR | 2007 / 2008 |
| MEDIA_ELEMENT_WEDGED | 2027 BUFFER_NUDGE_ON_STALL |
| MEDIA_GAP_UNRECOVERABLE | 2026 BUFFER_SEEK_OVER_HOLE |
| CODEC_UNSUPPORTED | 2013 NO_MATCHING_CODEC |
| CATALOG_PARSE_ERROR | 2005 MANIFEST_PARSE_ERROR |
| CATALOG_DELTA_ERROR | 2018 SECONDARY_MANIFEST_PARSE_ERROR |
| CMAF_INIT_INVALID, CMAF_INIT_TIMEOUT | 2031 INITIALIZATION_SEGMENT_ERROR |
| CATALOG_WAIT_TIMEOUT | 2015 PRIMARY_MANIFEST_LOAD_TIMEOUT |
| SEEK_FAILED | 2035 LIVE_TIMESHIFT_OUT_OF_BOUNDS |
| LOAD_FAILED | 2020 TRACK_LOAD_ERROR |
| SUBSCRIPTION_REFUSED | 3010 RESOURCE_DENIED |
| ALL_TRACKS_REFUSED | 1001 MEDIA_UNAVAILABLE |
| SELECTION_FAILED | 2019 TRACK_SWITCH_ERROR |

**Lines.** +86 / −1 in `errors.ts`, +38 test lines.

**Behaviour.** Additive only. `svtaCode` is optional on the interface so
hand-built `PlayerError` values stay valid. The table is exhaustive by type:
a new `PlayerErrorCode` without an entry fails the build, which is how
`SELECTION_FAILED` got its mapping.

**Upstream candidates.**
- SVTA2070 has no code for a protocol-level request failure on a persistent
  transport (REQUEST_UPDATE, SUBSCRIBE refused by a relay) nor for "catalog
  update failed"; the nearest fits (3000, 3010, 2018) are approximations. A
  MoQ/WebTransport-aware category or a "session control error" code would
  help.

---

## 3. `@svta/cml-iso-bmff` — box parsing

Written against version 2.0.0, which replaces the `IsoBoxReadView` class of
version 1 with a plain read cursor and field functions.

**Replaced in `packages/browser/src/mp4-box.ts`.** Box structure and field
parsing go through CML's read cursor. `seekIsoBox`, `seekIsoBoxes` and
`iterateChildBoxes` locate
boxes, and `readTfhd`, `readTfdt`, `readTrun`, `readTrex`, `readMdhd`,
`readHdlr` and `readTkhd` read their fields: init-segment filtering by handler
and track_ID (`filterInitSegment`, mvex/trex filtering), trex defaults, mdhd
timescale, tfdt lookup for read and in-place patch, segment time ranges, tfhd
defaults, trun sample iteration, and the rewriter's traf/tfhd/trun locator.
The hand-written `boundedBoxes` walker and all fixed-offset field reads are
gone. A cursor bounded to one box has the box's byte range (`start`, `end`),
which the filter, the tfdt patch and the rewriter need; CML's
`iterateChildBoxes` yields one bounded cursor per child. Each function reads only
the boxes it needs, so an unrelated malformed box cannot fail an otherwise
valid lookup, and each parse is wrapped so the module's total (null, never
throw) contract holds. The cursor is created with the `readInt64AsBigInt`
option, so `tfdt.baseMediaDecodeTime` is an exact `bigint` from CML's own
`readTfdt` (unit test case 9 and corpus vector `bmff/frag-tfdt-v1-large`,
9007199254740993, need the exact value).

**Replaced in `packages/locmaf`.** `track-context.ts` reads the mdhd, hdlr,
trex, frma, schm and tenc fields of the CMAF Header with CML readers through a
small `readFields` adapter. LOCMAF's own walker still finds every box and
charges the read budget for it. The budget is also charged before the copy of
the tenc key ID and of the constant IV, because CML returns views of the
Header. The adapter converts a CML `RangeError` into the
LOCMAF error of the right section (6, or 13 for the protection boxes) at the
box offset.

**Lines.** mp4-box.ts 1423 → 1257 lines against upstream main; track-context.ts 196 → 230.

**Per-fragment cost.** Four functions run on every fragment:
`readSegmentTimeRanges`, `peekSegmentMetadata`, `readBaseMediaDecodeTime` and
`patchBaseMediaDecodeTime`. They are written to read only what they need. The
tfdt lookup seeks straight to the tfdt of the first traf and reads no other
box. `readSegmentTimeRanges` reads each trun's count and summed per-sample
durations with CML's `readTrunTotals`, which creates no object per sample. A
micro-benchmark on Node 24 (1-sample and 30-sample fragments) puts all four
at or below the cost of the hand-written code they replaced.

**Bundle size.** `dist/browser` of `@openmoq/browser` grows from 384.8 kB to
410.5 kB (89.3 kB to 96.4 kB gzipped) with `cml-iso-bmff`, `cml-drm` and
`cml-xml` bundled. `@openmoq/locmaf` grows by 1.6 kB gzipped.

**Stayed local, and why.**
- *`readFirstSamplePresentationTime`* and its bounded walker: the function is
  an exact-layout validator. It rejects unknown flags, a box whose size
  differs from the size its flags imply, and the `size == 0` and `size == 1`
  header forms. CML's cursor accepts those header forms and its readers do
  not check exact sizes, so the function keeps its fixed-offset reads.
- *Top-level segment framing* in `readSegmentTimeRanges`,
  `peekSegmentMetadata` and `locateMoofMdat`: Playa clamps an overrunning
  top-level moof to the buffer (corpus vector `bmff/box-overrun` pins it),
  while CML stops before any box that overruns its container.
- *A tfdt version check*: CML's `readTfdt` reads every version other than 1
  as a 32-bit value; Playa rejects versions other than 0 and 1.
- *A trun guard* that caps `sample_count` at 100 000. CML's `readTrun` now
  rejects a count whose sample records do not fit the box, and it allocates
  nothing for a trun with no per-sample fields (it returns `sampleCount`
  only). Playa still resolves one sample object per declared sample, so the
  cap stays, and the guard adds empty records for the count-only form.
- *Sample resolution policy*: the resolution itself goes through CML's
  `resolveTrunSamples` (per-sample value, tfhd default, trex default). Playa
  keeps three rules on top, because CML follows the spec literally and tests
  pin Playa's behaviour. A trex default of 0 is not a duration source for the
  overlap check (a trex always carries the field, and encoders that use tfhd
  or trun leave it 0), so such a trun is unscored. An unresolved field is 0.
  `first_sample_flags` wins for sample 0 even next to per-sample flags, a
  combination the spec forbids. Each sample also carries its mdat offset.
- *The in-place tfdt patch*: one `DataView` write at the position the read
  cursor gives. CML has no in-place operation, and this write needs none.
- *The policy of the sample-dropping rewriter* (`rewriteFragmentDropSamples`):
  which samples to drop, the extension of the last kept duration, and the
  `data_offset` rebase. The boxes themselves are written by CML (see below).
- *HEVC NAL helpers*: codec layer, not ISO BMFF.
- *LOCMAF's box walker* (`iso-box.ts`) and its section-numbered error
  reporting (`cmaf-chunk.ts`, `chunk-samples.ts`, `emsg.ts`): the unit tests
  and the corpus pin section and byte offset on malformation. CML ends a walk
  before a truncated or undersized box with no error, and the position it
  leaves does not tell the two cases apart. Its `readEmsg` returns an empty
  box for an unknown version where LOCMAF reports an error.
- *LOCMAF's canonical chunk writer* (`buildCanonicalChunk` in
  `reconstruct.ts`): it writes the moof, the CENC boxes and the mdat with
  `ByteWriter` and box sizes computed up front. A trial wrote the same bytes
  with CML's write cursor and field functions (`beginIsoFullBox`,
  `writeUint32`, `endIsoBox`), so that CML computes the sizes. The trial has
  28 fewer lines of code. It adds 1950 bytes to the minified LOCMAF bundle
  (677 after gzip), because `ByteWriter` stays for the LOCMAF wire format. It
  is 5 to 25 percent slower for an object of one sample and within 10 percent
  for a chunk of 30 samples. It returns a view of a larger buffer unless the
  sizes are computed anyway. A second trial with box objects and CML's box
  writers was larger and slower, and CML has no writer for saiz, saio or senc.
  The function also charges the read budget with the exact output size before
  it allocates, so it needs the computed sizes in any case. The trials ran on
  the function before the read budget was added.
- *tkhd track_ID* in `track-context.ts`: CML's `readTkhd` needs the whole
  80/92-byte box; LOCMAF needs one leading field, and two synthetic fixtures
  in the repo (and plausibly minimal real headers) stop 4 bytes short.
- *`codecDescriptionFromInit`* (`frame.ts`): CML's `readAudioSampleEntry`
  does not handle the QuickTime v1/v2 sound description extensions (44/64
  fixed bytes).

**Behaviour.** The documented contracts hold (the mp4-box tests, the BMFF
corpus, the fuzz and regression suites pass unchanged). Differences only on
malformed input: CML reads a nested box with `size == 0` ("to end") or
`size == 1` (largesize) as the spec says where Playa's walker stopped; a
nested tfhd, tfdt or trun too short for its fields fails the enclosing moof
(null) instead of being skipped; `readMdhdTimescale` still rejects versions
other than 0/1 through an explicit check. In `track-context.ts`, a frma or
schm too short for CML's reader is now a section 13 error. Before, a frma
under 4 content bytes or a schm under 8 was ignored, and a schm of 8 to 11
content bytes (no `scheme_version`) was accepted. `@openmoq/locmaf` now has a
runtime dependency (its index.ts note was updated).

**Rebuilds go through CML's writers.** `filterInitSegment` and
`rewriteFragmentDropSamples` no longer splice bytes by hand. Each builds a
container object whose edited child is a box object (the trun, through
`writeTrun`) and whose other children are raw boxes (`{ type, bytes }`), which
`writeChildBoxes` copies unchanged. CML computes every box size. The rewriter
writes into one cursor of the exact output size (`createIsoBoxWriteCursor`
with `capacity`) and returns the cursor's buffer. `writeIsoBoxes` grows its
buffer from 1024 bytes and returns a copy, and with both the rewrite of a
523 KB fragment took 3.4 times as long. The final copy is most of that cost. The output is identical to the
hand-written splice for well-formed input. Four differences on unusual input:
a box between the moof and the mdat is kept (it was dropped), mdat bytes after
the last declared sample are kept (they were zeroed), a moof or traf with
bytes that are not complete boxes returns null (they were copied), and a
duration above 2^32 - 1 returns null (it was written modulo 2^32).

**What version 2 resolved.** Version 1 lacked these, and each was a reason to
keep code local: a `bigint` option for 64-bit fields (`int64:
readInt64AsBigInt`); `readTenc` with `defaultIsProtected`, the version-1
pattern fields and `defaultConstantIv`; `frma.dataFormat` and
`schm.schemeType` as fourcc strings; a box walk that treats 1..7 trailing
bytes and a declared size of 1..7 as truncation instead of throwing or moving
backwards; reader results that need no cast.

**Resolved upstream during this adoption** (common-media-library pull
requests 767 to 772, merged into `feat/iso-bmff-v2`): `iterateChildBoxes`
and `seekIsoBoxes` replaced the local child-box helpers; `readTrun` checks `sample_count`
against the box before it allocates; `resolveTrunSamples` resolves tfhd and
trex defaults and accepts the bare default fields, so mp4-box.ts passes its
`TfhdDefaults` and `TrexDefaults` straight through; `readTrunTotals` replaced
the local reader that summed a trun's durations.

**Upstream candidates.**
- `readTfdt` reads an unknown version as version 0, and `readEmsg` returns an
  empty box for one. A strict option, or an error, would let callers drop
  their own version checks.
- `readAudioSampleEntry`: honour the QuickTime v1/v2 extension sizes before
  reading child boxes.
- `readTkhd` (and the other header readers) cannot read only the leading
  fields of a box that is cut short.
- Release: `cml-iso-bmff` 2.0.0 imports `decodeUtf8`, which needs
  `cml-utils` 1.8.0 or later, and it needs a `cml-drm` release ported to the
  version 2 names. The published `cml-drm` fails to load next to 2.0.0.

---

## 4. `@svta/cml-drm` — EME and license requests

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

**Lines.** +126 / −17 in mse-adapter.ts, +99 test lines.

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
left every import outside `@openmoq/` external. With `@svta/cml-utils`
imported by the player, the helper modules it loads could not resolve that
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
