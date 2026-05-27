#!/usr/bin/env bun

import { readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { parseArgs } from "node:util";

type Timing = { id: string; startMs: number; durationMs?: number; endMs?: number };
type Asset = { id: string; text: string; subtitle?: string; wav: string; durationMs?: number };

const { values } = parseArgs({
  args: Bun.argv.slice(2),
  options: {
    video: { type: "string" },
    timings: { type: "string" },
    assets: { type: "string" },
    out: { type: "string" },
    help: { type: "boolean", default: false },
  },
});

if (values.help || !values.video || !values.timings || !values.assets || !values.out) {
  console.error("Usage: bun run scripts/mux-demo.ts --video demo.webm --timings timings.json --assets narration-assets.json --out demo.mp4");
  process.exit(values.help ? 0 : 1);
}

async function run(command: string[]) {
  const proc = Bun.spawn(command, { stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr, code] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);

  if (code !== 0) {
    throw new Error(`Command failed:\n${command.join(" ")}\n\nstderr:\n${stderr}`);
  }

  return stdout.trim();
}

async function hasFfmpegFilter(name: string) {
  const filters = await run(["ffmpeg", "-hide_banner", "-filters"]);
  return filters.split("\n").some((line) => line.includes(` ${name} `));
}

function escapeSubtitlesFilterPath(path: string) {
  return path.replace(/\\/g, "\\\\").replace(/:/g, "\\:");
}

function formatSrtTime(ms: number) {
  const total = Math.max(0, Math.round(ms));
  const hours = Math.floor(total / 3_600_000);
  const minutes = Math.floor((total % 3_600_000) / 60_000);
  const seconds = Math.floor((total % 60_000) / 1000);
  const millis = total % 1000;
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")},${String(millis).padStart(3, "0")}`;
}

function escapeSrtText(text: string) {
  return text.replace(/\r?\n/g, " ").replace(/<[^>]*>/g, "").trim();
}

function escapeDrawtextText(text: string) {
  return text
    .replace(/\\/g, "\\\\")
    .replace(/:/g, "\\:")
    .replace(/'/g, "\\'")
    .replace(/,/g, "\\,")
    .replace(/%/g, "\\%");
}

async function main() {
  const timings = JSON.parse(await readFile(String(values.timings), "utf8")) as Timing[];
  const assetJson = JSON.parse(await readFile(String(values.assets), "utf8")) as { assets: Asset[] };
  const assetsById = new Map(assetJson.assets.map((asset) => [asset.id, asset]));
  const ordered = timings
    .map((timing) => ({ ...timing, asset: assetsById.get(timing.id) }))
    .filter((item): item is Timing & { asset: Asset } => Boolean(item.asset));

  if (ordered.length === 0) throw new Error("No matching narration assets for timings.");

  let nextAvailableStartMs = 0;
  const nonOverlapping = ordered.map((item) => {
    const startMs = Math.max(item.startMs, nextAvailableStartMs);
    nextAvailableStartMs = startMs + (item.asset.durationMs ?? 0) + 150;
    return { ...item, startMs };
  });

  const subtitlesPath = join(dirname(String(values.out)), "subtitles.srt");
  const subtitles = nonOverlapping
    .map((item, index) => {
      const durationMs = item.asset.durationMs ?? item.durationMs ?? Math.max(1000, (item.endMs ?? item.startMs + 1000) - item.startMs);
      const endMs = item.startMs + durationMs;
      const text = escapeSrtText(item.asset.subtitle ?? item.asset.text);
      return `${index + 1}\n${formatSrtTime(item.startMs)} --> ${formatSrtTime(endMs)}\n${text}\n`;
    })
    .join("\n");
  await writeFile(subtitlesPath, subtitles);
  const subtitleFilters = nonOverlapping.map((item) => {
    const durationMs = item.asset.durationMs ?? item.durationMs ?? Math.max(1000, (item.endMs ?? item.startMs + 1000) - item.startMs);
    const startSeconds = (item.startMs / 1000).toFixed(3);
    const endSeconds = ((item.startMs + durationMs) / 1000).toFixed(3);
    const text = escapeDrawtextText(escapeSrtText(item.asset.subtitle ?? item.asset.text));
    return `drawtext=text='${text}':x=(w-text_w)/2:y=h-82:fontcolor=white:fontsize=24:box=1:boxcolor=black@0.75:boxborderw=14:enable='between(t,${startSeconds},${endSeconds})'`;
  });

  const inputs = nonOverlapping.flatMap((item) => ["-i", item.asset.wav]);
  const delays = nonOverlapping.map((item, index) => `[${index + 1}:a]adelay=${item.startMs}|${item.startMs}[a${index}]`);
  const mixedInputs = nonOverlapping.map((_, index) => `[a${index}]`).join("");
  const filter = `${delays.join(";")};${mixedInputs}amix=inputs=${nonOverlapping.length}:duration=longest:normalize=0[aout]`;
  const canBurnSrt = await hasFfmpegFilter("subtitles");
  const canDrawText = !canBurnSrt && (await hasFfmpegFilter("drawtext"));
  const subtitleInputIndex = nonOverlapping.length + 1;

  const command = [
    "ffmpeg",
    "-y",
    "-i",
    String(values.video),
    ...inputs,
    ...(canBurnSrt || canDrawText ? [] : ["-i", subtitlesPath]),
    "-filter_complex",
    filter,
    "-map",
    "0:v",
    "-map",
    "[aout]",
    ...(canBurnSrt
      ? ["-vf", `subtitles=filename=${escapeSubtitlesFilterPath(subtitlesPath)}`]
      : canDrawText
        ? ["-vf", subtitleFilters.join(",")]
        : ["-map", `${subtitleInputIndex}:s`, "-c:s", "mov_text"]),
    "-c:v",
    "libx264",
    "-crf",
    "22",
    "-preset",
    "medium",
    "-movflags",
    "+faststart",
    "-c:a",
    "aac",
    "-b:a",
    "192k",
    String(values.out),
  ];

  await run(command);
  console.log(
    JSON.stringify(
      {
        ok: true,
        out: values.out,
        subtitles: subtitlesPath,
        subtitleMode: canBurnSrt ? "burned-srt" : canDrawText ? "burned-drawtext" : "mp4-text-track",
        narrationInputs: nonOverlapping.length,
      },
      null,
      2,
    ),
  );
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
