#!/usr/bin/env bun

import { mkdir, readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { parseArgs } from "node:util";

const { values } = parseArgs({
  args: Bun.argv.slice(2),
  options: {
    mp4: { type: "string" },
    timings: { type: "string" },
    samples: { type: "string" },
    help: { type: "boolean", default: false },
  },
});

if (values.help || !values.mp4 || !values.timings) {
  console.error("Usage: bun run scripts/verify-demo.ts --mp4 demo.mp4 --timings timings.json [--samples sample-dir]");
  process.exit(values.help ? 0 : 1);
}

async function run(command: string[], allowFailure = false) {
  const proc = Bun.spawn(command, { stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr, code] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  if (code !== 0 && !allowFailure) throw new Error(`${command.join(" ")} failed with ${code}\n${stderr}`);
  return { stdout: stdout.trim(), stderr: stderr.trim(), code };
}

async function duration(selector: "a" | "v") {
  const result = await run([
    "ffprobe",
    "-v",
    "error",
    "-select_streams",
    selector,
    "-show_entries",
    "format=duration",
    "-of",
    "csv=p=0",
    String(values.mp4),
  ]);
  return Number.parseFloat(result.stdout);
}

async function main() {
  const audio = await run([
    "ffprobe",
    "-v",
    "error",
    "-select_streams",
    "a",
    "-show_entries",
    "stream=codec_type",
    "-of",
    "csv=p=0",
    String(values.mp4),
  ]);
  if (!audio.stdout.includes("audio")) throw new Error("MP4 has no audio stream.");

  const [videoDuration, audioDuration] = await Promise.all([duration("v"), duration("a")]);
  const delta = Math.abs(videoDuration - audioDuration);
  if (delta > 0.2) throw new Error(`Audio/video duration mismatch: ${delta.toFixed(3)}s`);

  const timings = JSON.parse(await readFile(String(values.timings), "utf8")) as Array<{ id: string; startMs: number }>;
  const sceneTimings = timings.filter((timing) => timing.id.startsWith("scene-"));
  if (sceneTimings.length === 0) throw new Error("No scene interstitial timings found.");

  const sampleDir = String(values.samples ?? join(dirname(String(values.mp4)), "samples"));
  await mkdir(sampleDir, { recursive: true });
  await run(["ffmpeg", "-y", "-sseof", "-0.1", "-i", String(values.mp4), "-frames:v", "1", join(sampleDir, "final-frame.jpg")]);

  console.log(
    JSON.stringify(
      {
        ok: true,
        audio: true,
        videoDuration,
        audioDuration,
        sceneTimings: sceneTimings.length,
        finalFrame: join(sampleDir, "final-frame.jpg"),
        manualChecks: ["Final frame is the closing card", "Action frames show the red cursor"],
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
