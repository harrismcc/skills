#!/usr/bin/env bun

import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { platform } from "node:os";
import { parseArgs } from "node:util";

type ManifestEntry = { id: string; text: string; subtitle?: string };
type AssetEntry = ManifestEntry & { wav: string; durationMs: number };
type TimelineManifest = ManifestEntry[] | { segments: ManifestEntry[] };
type Engine = {
  id: string;
  render: (entry: ManifestEntry, wav: string, voice?: string) => Promise<void>;
};

const VERSION = "narrate:v1";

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
  console.error("Usage: bun run scripts/narrate.ts --manifest timeline.json --out narration-assets.json [--voice voice-name]");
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

async function commandExists(command: string) {
  const lookup = platform() === "win32" ? ["where.exe", command] : ["which", command];
  return (await run(lookup, true)).code === 0;
}

async function ffprobeDurationMs(wav: string): Promise<number> {
  const probe = await run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", wav], true);
  const duration = Number.parseFloat(probe.stdout);
  if (!Number.isFinite(duration)) throw new Error(`ffprobe could not read ${wav}\n${probe.stderr}`);
  return Math.round(duration * 1000);
}

async function macSay(entry: ManifestEntry, wav: string, voice?: string) {
  const aiff = wav.replace(/\.wav$/, ".aiff");
  await writeFile(`${aiff}.txt`, entry.text);
  const command = voice ? ["say", "-v", voice, "-f", `${aiff}.txt`, "-o", aiff] : ["say", "-f", `${aiff}.txt`, "-o", aiff];
  await run(command);
  await run(["ffmpeg", "-y", "-i", aiff, wav]);
  await unlink(aiff).catch(() => {});
  await unlink(`${aiff}.txt`).catch(() => {});
}

async function windowsSapi(entry: ManifestEntry, wav: string, voice?: string) {
  const textPath = `${wav}.txt`;
  await writeFile(textPath, entry.text);
  const script = [
    "$ErrorActionPreference = 'Stop'",
    "$text = Get-Content -Raw -LiteralPath $args[0]",
    "$out = $args[1]",
    "$voiceName = if ($args.Count -gt 2) { $args[2] } else { $null }",
    "$voice = New-Object -ComObject SAPI.SpVoice",
    "if ($voiceName) { $match = $voice.GetVoices() | Where-Object { $_.GetDescription() -like \"*$voiceName*\" } | Select-Object -First 1; if (-not $match) { throw \"Voice not found: $voiceName\" }; $voice.Voice = $match }",
    "$stream = New-Object -ComObject SAPI.SpFileStream",
    "$stream.Open($out, 3, $false)",
    "$voice.AudioOutputStream = $stream",
    "[void]$voice.Speak($text)",
    "$stream.Close()",
  ].join("; ");
  await run(["powershell.exe", "-NoProfile", "-Command", script, textPath, wav, ...(voice ? [voice] : [])]);
  await unlink(textPath).catch(() => {});
}

async function espeak(command: string, entry: ManifestEntry, wav: string, voice?: string) {
  const args = [command, "-w", wav];
  if (voice) args.push("-v", voice);
  args.push(entry.text);
  await run(args);
}

async function pico2wave(entry: ManifestEntry, wav: string) {
  await run(["pico2wave", "-w", wav, entry.text]);
}

async function resolveEngine(): Promise<Engine> {
  if (!(await commandExists("ffprobe"))) throw new Error("ffprobe is required to measure narration duration.");

  if (platform() === "darwin" && (await commandExists("say"))) {
    if (!(await commandExists("ffmpeg"))) throw new Error("ffmpeg is required to convert macOS say output to WAV.");
    return { id: "macos-say", render: macSay };
  }

  if (platform() === "win32" && (await commandExists("powershell.exe"))) {
    return { id: "windows-sapi", render: windowsSapi };
  }

  if (await commandExists("espeak-ng")) return { id: "espeak-ng", render: (entry, wav, voice) => espeak("espeak-ng", entry, wav, voice) };
  if (await commandExists("espeak")) return { id: "espeak", render: (entry, wav, voice) => espeak("espeak", entry, wav, voice) };
  if (await commandExists("pico2wave")) return { id: "pico2wave", render: pico2wave };

  throw new Error("No supported text-to-speech command found. Install macOS say, Windows PowerShell SAPI, espeak-ng, espeak, or pico2wave.");
}

async function main() {
  const parsed = JSON.parse(await readFile(String(values.manifest), "utf8")) as TimelineManifest;
  const manifest = Array.isArray(parsed) ? parsed : parsed.segments;
  if (!Array.isArray(manifest)) throw new Error("Manifest must be an array or an object with a segments array.");

  const voice = values.voice ? String(values.voice) : undefined;
  const engine = await resolveEngine();
  const outDir = dirname(String(values.out));
  const cacheDir = join(outDir, "narration-cache", engine.id);
  const assets: AssetEntry[] = [];

  await mkdir(cacheDir, { recursive: true });

  for (const entry of manifest) {
    if (!entry.id || !entry.text) throw new Error(`Invalid manifest entry: ${JSON.stringify(entry)}`);
    const hash = createHash("sha256").update(entry.text + (voice ?? "default") + engine.id + VERSION).digest("hex");
    const wav = join(cacheDir, `${hash}.wav`);

    if (!existsSync(wav)) await engine.render(entry, wav, voice);

    let durationMs: number;
    try {
      durationMs = await ffprobeDurationMs(wav);
    } catch {
      await engine.render(entry, wav, voice);
      durationMs = await ffprobeDurationMs(wav);
    }

    assets.push({ ...entry, wav, durationMs });
  }

  await mkdir(outDir, { recursive: true });
  await writeFile(String(values.out), `${JSON.stringify({ engine: engine.id, voice: voice ?? "default", assets }, null, 2)}\n`);
  console.log(JSON.stringify({ ok: true, engine: engine.id, out: values.out, count: assets.length }, null, 2));
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
