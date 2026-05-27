#!/usr/bin/env bun

import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { homedir } from "node:os";
import { parseArgs } from "node:util";

type ManifestEntry = { id: string; text: string; subtitle?: string };
type AssetEntry = ManifestEntry & { wav: string; durationMs: number };
type TimelineManifest = ManifestEntry[] | { segments: ManifestEntry[] };

const VERSION = "macos-say:default:v2";

const { values } = parseArgs({
  args: Bun.argv.slice(2),
  options: {
    manifest: { type: "string" },
    out: { type: "string" },
    voice: { type: "string" },
    help: { type: "boolean", default: false },
  },
});

if (values.help || !values.manifest || !values.out) {
  console.error("Usage: bun run scripts/say-narration.ts --manifest timeline.json --out narration-assets.json [--voice voice-name]");
  process.exit(values.help ? 0 : 1);
}

async function run(command: string[], allowFailure = false): Promise<{ stdout: string; stderr: string; code: number }> {
  const proc = Bun.spawn(command, { stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr, code] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);

  if (code !== 0 && !allowFailure) {
    throw new Error(`${command.join(" ")} failed with ${code}\n${stderr}`);
  }

  return { stdout: stdout.trim(), stderr: stderr.trim(), code };
}

async function ffprobeDurationMs(wav: string): Promise<number> {
  const probe = await run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", wav], true);
  const duration = Number.parseFloat(probe.stdout);
  if (!Number.isFinite(duration)) throw new Error(`ffprobe could not read ${wav}\n${probe.stderr}`);
  return Math.round(duration * 1000);
}

async function render(entry: ManifestEntry, wav: string, voice?: string) {
  const aiff = wav.replace(/\.wav$/, ".aiff");
  await writeFile(`${aiff}.txt`, entry.text);
  const sayCommand = voice
    ? ["say", "-v", voice, "-f", `${aiff}.txt`, "-o", aiff]
    : ["say", "-f", `${aiff}.txt`, "-o", aiff];
  await run(sayCommand);
  await run(["ffmpeg", "-y", "-i", aiff, wav]);
  await unlink(aiff).catch(() => {});
  await unlink(`${aiff}.txt`).catch(() => {});
}

async function main() {
  const parsed = JSON.parse(await readFile(String(values.manifest), "utf8")) as TimelineManifest;
  const manifest = Array.isArray(parsed) ? parsed : parsed.segments;
  if (!Array.isArray(manifest)) throw new Error("Manifest must be an array or an object with a segments array.");
  const voice = values.voice ? String(values.voice) : undefined;
  const cacheDir = join(homedir(), ".cache", "macos-say-narrator");
  const assets: AssetEntry[] = [];

  await mkdir(cacheDir, { recursive: true });

  for (const entry of manifest) {
    if (!entry.id || !entry.text) throw new Error(`Invalid manifest entry: ${JSON.stringify(entry)}`);
    const hash = createHash("sha256").update(entry.text + (voice ?? "default") + VERSION).digest("hex");
    const wav = join(cacheDir, `${hash}.wav`);

    if (!existsSync(wav)) await render(entry, wav, voice);

    let durationMs: number;
    try {
      durationMs = await ffprobeDurationMs(wav);
    } catch {
      await render(entry, wav, voice);
      durationMs = await ffprobeDurationMs(wav);
    }

    assets.push({ ...entry, wav, durationMs });
  }

  await mkdir(dirname(String(values.out)), { recursive: true });
  await writeFile(String(values.out), `${JSON.stringify({ engine: "macos-say", voice: voice ?? "default", assets }, null, 2)}\n`);
  console.log(JSON.stringify({ ok: true, out: values.out, count: assets.length }, null, 2));
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
