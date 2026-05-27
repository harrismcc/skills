---
name: pr-demo-video
description: Plan and record a narrated Playwright demo video for a GitHub PR or the current branch changes.
allowed-tools: Bash, Read, Grep, Glob, LS, Edit, Write
---

# PR Demo Video

Use this skill when Harris wants a narrated product demo video for a pull request, branch, or local diff.

## Input

Take the input as:

```text
[pr-url-or-number] [base-url] [-- free-form notes]
```

- PR URL or number is optional. If omitted, use the current branch changes.
- Base URL is optional. If omitted, ask before generating runnable recording code.
- Anything after `--` is scope guidance, such as "focus on onboarding", "use staging bypass", or "skip admin-only changes".

## Goal

Produce a single MP4 demo video that explains the PR's user-visible behavior:

- Start from a PR-derived demo plan rather than a Gherkin feature file.
- Include an intro card naming the PR or branch.
- Include a 3-second interstitial before each demo scene.
- Show a visible red DOM cursor during UI actions.
- Use optional dark navy banner overlays for context the UI cannot show.
- Optionally show faux browser chrome with the current URL when routing, redirects, query params, or deep links matter.
- Keep the closing card on screen until recording stops.
- Add generated narration over the intro, each scene interstitial, and each scene body. The closing card is silent.
- Add subtitles during muxing with `ffmpeg`; do not render subtitle DOM overlays during Playwright recording.
- Work in three explicit phases: Discover, Rehearse, then Record.

## Helper scripts

Run helper scripts from this skill directory with Bun:

```bash
bun run scripts/pr-demo-plan.ts --pr <url-or-number> --out <record-output>/pr-context.json
bun run scripts/pr-demo-plan.ts --current-branch --out <record-output>/pr-context.json
bun run scripts/narrate.ts --manifest <record-output>/timeline.json --out <record-output>/narration-assets.json
bun run scripts/mux-demo.ts --video <record-output>/demo.webm --timings <record-output>/timings.json --assets <record-output>/narration-assets.json --out <record-output>/demo.mp4
bun run scripts/verify-demo.ts --mp4 <record-output>/demo.mp4 --timings <record-output>/timings.json
```

The generated `<record-output>/demo-video.ts` may import runtime helpers from:

```ts
import {
  SHORT,
  MEDIUM,
  LONG,
  ensureCursor,
  moveCursor,
  showBanner,
  showCard,
  installFauxChrome,
  syncUrlBar,
  writeTimings,
  playTimelineSegment,
} from "../../skills/pr-demo-video/scripts/demo-runtime";
```

## Workflow

Always execute the skill in three phases. Do not jump to recording until discovery is complete and rehearsal passes end-to-end without selector failures.

### Phase 1: Discover

1. Create a record output directory, usually `.demo-record/<timestamp>`.
2. Collect raw PR or branch context:
   - If a PR URL or number was supplied, run `scripts/pr-demo-plan.ts --pr ...`.
   - If no PR was supplied, run `scripts/pr-demo-plan.ts --current-branch ...`.
   - Treat the script output as raw context only: PR metadata, changed files, and diff summary.
3. Intuit the PR changes and write a demo plan yourself:
   - Inspect `pr-context.json`, the diff, and relevant source files.
   - Convert code-level changes into user-visible scenes. Do not demo internal-only changes unless the user requested that.
   - Use judgment to decide what is demo-worthy; do not rely on helper scripts for scene selection.
4. Inspect how to run and set up the app:
   - Identify the local dev command, required environment, seed/reset commands, and relevant test fixtures.
   - Determine the base URL, auth strategy, navigation path, and any required example state.
   - Prefer existing dev bypasses, seeded users, test IDs, and fixture data over inventing new setup.
5. Use the `agent-browser` CLI to explore the running app:
   - Navigate the target flow manually enough to confirm the plan is demoable.
   - Dump and inspect interactive elements for every planned scene.
   - Record reliable selectors, visible labels, URLs, waits, and state setup notes.
   - Update the demo plan if the actual UI differs from what the diff suggested.
6. Ask for missing inputs one at a time:
   - Base URL, if missing and not discoverable.
   - Auth strategy: dev or fake-login URL, form login, header injection, or already authenticated.
   - Navigation from login landing to the first scene start state.
   - Any required seeded data or state reset.
   - Confirmation of the scene list if the diff is ambiguous.
7. Generate `timeline.json` from the final demo plan. This is the single source of truth for both spoken narration and subtitles:
   ```json
   {
     "segments": [
       {
         "id": "intro",
         "text": "Today we'll walk through the updated checkout review flow.",
         "card": "Updated checkout review"
       },
       {
         "id": "scene-1-open-review",
         "text": "First we open the review step and see the new totals.",
         "action": "click review step",
         "holdAfterMs": 700
       },
       {
         "id": "scene-1-confirm-totals",
         "text": "Discounts and taxes stay visible before we place the order.",
         "action": "wait for totals to be visible",
         "holdAfterMs": 900
       }
     ]
   }
   ```
   - `text` is both the spoken line and the default burned-in subtitle.
   - Use `subtitle` only when the on-screen wording must differ from speech.
   - Prefer multiple short segments over one long blurb so speech, subtitles, cursor movement, and UI actions stay aligned.
   - Each segment should map to a card, a UI action, a wait condition, or a brief hold.

### Phase 2: Rehearse

1. Generate a dry-run Playwright script under the record output directory, usually `<record-output>/demo-video.rehearsal.ts`, before creating the recording script:
   - Use the exact selectors, navigation, setup, and scene actions intended for recording.
   - Do not record video.
   - Do not render or mux narration.
   - Do not add title slides, banner overlays, or other recording-only chrome unless a selector depends on them.
   - Keep `slowMo` enabled when useful for debugging, but make waits assertion-driven.
2. Run the rehearsal end-to-end:
   ```bash
   ./node_modules/.bin/tsx <record-output>/demo-video.rehearsal.ts
   ```
   If local `tsx` is unavailable, ask before using `npx tsx`.
3. Treat any selector miss, hidden element, mistimed navigation, auth failure, or missing seeded state as a rehearsal failure.
4. Fix rehearsal failures by updating selectors, setup, waits, navigation, or the demo plan. Prefer robust selectors in this order:
   - Existing test IDs or accessibility roles.
   - Stable visible labels and role/name locators.
   - URL or route assertions plus scoped locators.
   - CSS selectors only when no semantic selector exists.
5. Re-run rehearsal until every selector passes and the complete demo flow works from setup through closing state.
6. Keep the passing rehearsal script or notes as the source for the recording script. Do not proceed to Record with unverified selectors.

### Phase 3: Record

1. Render narration with `scripts/narrate.ts`. Stop loudly if the selected text-to-speech engine, `ffmpeg`, or `ffprobe` fails. Do not produce a silent demo.
   - `narrate.ts` automatically uses macOS `say`, Windows SAPI, `espeak-ng`, `espeak`, or `pico2wave`, depending on what is installed.
   - Use the default voice. Do not pass `--voice` unless the user explicitly asks for a specific voice.
2. Generate `<record-output>/demo-video.ts`:
   - Use Playwright Chromium with `slowMo: 350`.
   - Record WebM to the output directory.
   - Import stable runtime helpers from `scripts/demo-runtime.ts` instead of inlining them.
   - Start from the passing rehearsal flow and add only recording-specific behavior: title cards, narration timing, banners, faux chrome, cursor movements, and video output.
   - Fill in only the dynamic parts: `BASE_URL`, auth, navigation, scene actions, waits, banners, and timeline segment actions.
   - Load `narration-assets.json` and attach `durationMs` to each timeline segment before playback.
   - Use `playTimelineSegment(page, timings, recordingStartedAt, segment, async () => { ... })` for every spoken segment.
   - Do not manually start another spoken segment until `playTimelineSegment` returns; it records the segment start and waits for the rendered audio duration plus a small gap.
   - Write `timings.json` as the script runs.
3. Run the recording:
   ```bash
   ./node_modules/.bin/tsx <record-output>/demo-video.ts
   ```
   If local `tsx` is unavailable, ask before using `npx tsx`.
4. Mux audio, add subtitles, and convert to MP4:
   ```bash
   bun run skills/pr-demo-video/scripts/mux-demo.ts --video <out>/demo.webm --timings <out>/timings.json --assets <out>/narration-assets.json --out <out>/demo.mp4
   ```
5. Verify:
   ```bash
   bun run skills/pr-demo-video/scripts/verify-demo.ts --mp4 <out>/demo.mp4 --timings <out>/timings.json
   ```
   Confirm audio exists, audio and video durations are within 200ms, final frame is the closing card, action frames show the red cursor, subtitles are visible in the final MP4 without overlap, and interstitial timings exist before every scene.
6. Cleanup only after mux and verification pass:
   - Delete project-local staging WAVs, sampled JPG frames, `timings.json`, `subtitles.srt`, and intermediate WebM if no longer needed.
   - Keep generated narration WAVs and other recording artifacts under the record output directory, usually `.demo-record/<timestamp>`.
   - Delete `<record-output>/demo-video.ts` and `<record-output>/demo-video.rehearsal.ts` only after the user confirms the MP4 is good.

## PR demo planning rules

- Prefer the PR title, description, changed routes/components, and tests to derive scenes.
- Focus scenes on behavior that can be seen in the browser.
- Treat migrations, API-only changes, and refactors as setup context unless they unlock visible UI behavior.
- When multiple flows changed, choose the shortest set of scenes that covers the user-facing value.
- If a route or selector is uncertain, inspect existing Playwright, Cypress, Testing Library, or step files before asking.
- Use existing project selectors and test IDs when available.

## Timeline, narration, and subtitle rules

- Use first-person plural, present tense, active voice.
- Do not say meta phrases like "in this PR", "this test demonstrates", selectors, IDs, or code names.
- Replace `:` with `. `.
- Avoid special characters that speech reads awkwardly.
- Target 2 to 8 seconds per line using `chars * 0.07s`.
- If a line estimates over 8 seconds, regenerate shorter twice, then use the shortest.
- Split long explanations into multiple timeline segments with natural gaps.
- Subtitles are generated from the same `text` as narration by default and added by `mux-demo.ts`.
- `mux-demo.ts` prefers true burn-in when the local `ffmpeg` has a subtitle-capable video filter; otherwise it writes an MP4 text subtitle track from the same clamped timestamps.
- Do not render subtitles inside the Playwright page; DOM subtitles can race with navigation and overlap with the final audio timing.
- `timings.json` records when each segment starts during capture. `mux-demo.ts` is responsible for clamping narration and subtitle start times so later lines cannot overlap earlier rendered audio.
- Use short `holdAfterMs` pauses when the UI needs a beat after the spoken line or action.
- Always attach rendered `durationMs` from `narration-assets.json` before recording. Without actual durations, subtitle timing falls back to action length and narration may drift.
- `playTimelineSegment` adds a default 150ms gap after each audio line. Override with `minGapAfterMs` only when a longer pause is useful.
- `mux-demo.ts` clamps audio and subtitle start times so a later narration line cannot begin before the previous rendered WAV has finished.
- Closing card is silent.

## Pacing constants

- `slowMo: 350`
- Intro card: 3500ms
- Interstitial card: 3000ms
- Closing card: 4000ms minimum, extended when needed for final narration
- `SHORT = 1100`
- `MEDIUM = 1800`
- `LONG = 2400`

## Failure handling

- Never fall back to a silent video if narration generation fails.
- If a downloaded WAV is unreadable, delete that one cache entry and re-render once.
- If muxing fails, surface the full command and stderr, and leave WebM plus staged audio for debugging.
- Avoid `waitForLoadState("networkidle")`; use `domcontentloaded` plus short waits.
- Re-run `ensureCursor(page)` after every navigation because navigation destroys injected DOM.
- Keep the closing card mounted until `context.close()` to avoid a final app-frame flash.
