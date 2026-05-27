#!/usr/bin/env bun

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

type Payload = {
  html: string;
  plain: string;
};

const help = `Copy rich HTML and plain text fallback to the macOS clipboard for Slack.

Usage:
  bun run scripts/copy-slack-rich-text.ts --html message.html --plain message.txt
  bun run scripts/copy-slack-rich-text.ts --payload message.json
  cat message.json | bun run scripts/copy-slack-rich-text.ts

Inputs:
  --html <path>      HTML file containing real anchors, e.g. <a href="https://example.com">PR #2872</a>
  --plain <path>     Plain-text fallback file
  --payload <path>   JSON file with {"html":"...","plain":"..."}
  --help             Show this help

Examples:
  bun run scripts/copy-slack-rich-text.ts --html /tmp/slack.html --plain /tmp/slack.txt
  printf '{"html":"See <a href=\\"https://github.com/o/r/pull/2872\\">PR #2872</a> and <code>console.error</code>","plain":"See PR #2872: https://github.com/o/r/pull/2872 and console.error"}' \\
    | bun run scripts/copy-slack-rich-text.ts

Output:
  Prints JSON: {"ok":true,"htmlBytes":123,"plainBytes":45} on success.
`;

function jsonExit(status: number, body: Record<string, unknown>): never {
  const output = status === 0 ? console.log : console.error;
  output(JSON.stringify(body));
  process.exit(status);
}

function parseArgs(argv: string[]) {
  const args: Record<string, string | boolean> = {};

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      args.help = true;
      continue;
    }

    if (arg === "--html" || arg === "--plain" || arg === "--payload") {
      const value = argv[i + 1];
      if (!value || value.startsWith("--")) {
        jsonExit(2, { ok: false, error: `Missing value for ${arg}` });
      }
      args[arg.slice(2)] = value;
      i += 1;
      continue;
    }

    jsonExit(2, { ok: false, error: `Unknown argument: ${arg}` });
  }

  return args;
}

async function readStdin(): Promise<string> {
  const chunks: Uint8Array[] = [];
  for await (const chunk of Bun.stdin.stream()) {
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}

async function loadPayload(args: Record<string, string | boolean>): Promise<Payload> {
  if (typeof args.payload === "string") {
    const raw = await readFile(args.payload, "utf8");
    return parsePayload(raw, args.payload);
  }

  if (typeof args.html === "string" || typeof args.plain === "string") {
    if (typeof args.html !== "string" || typeof args.plain !== "string") {
      jsonExit(2, { ok: false, error: "--html and --plain must be provided together" });
    }

    return {
      html: await readFile(args.html, "utf8"),
      plain: await readFile(args.plain, "utf8"),
    };
  }

  const raw = await readStdin();
  if (!raw.trim()) {
    jsonExit(2, { ok: false, error: "Expected JSON payload on stdin or --payload/--html/--plain args" });
  }
  return parsePayload(raw, "stdin");
}

function parsePayload(raw: string, source: string): Payload {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    jsonExit(2, { ok: false, error: `Invalid JSON from ${source}`, detail: String(error) });
  }

  if (
    !parsed ||
    typeof parsed !== "object" ||
    typeof (parsed as Partial<Payload>).html !== "string" ||
    typeof (parsed as Partial<Payload>).plain !== "string"
  ) {
    jsonExit(2, { ok: false, error: `JSON from ${source} must contain string fields: html and plain` });
  }

  return parsed as Payload;
}

function validatePayload(payload: Payload) {
  if (!payload.html.trim()) {
    jsonExit(2, { ok: false, error: "html must not be empty" });
  }
  if (!payload.plain.trim()) {
    jsonExit(2, { ok: false, error: "plain must not be empty" });
  }
}

function copyToPasteboard(payload: Payload) {
  const dir = mkdtempSync(join(tmpdir(), "slack-rich-text-"));
  const htmlPath = join(dir, "message.html");
  const plainPath = join(dir, "message.txt");

  try {
    writeFileSync(htmlPath, payload.html, "utf8");
    writeFileSync(plainPath, payload.plain, "utf8");

    const script = `
use framework "AppKit"
use scripting additions

on run argv
  set htmlPath to item 1 of argv
  set plainPath to item 2 of argv
  set htmlData to current application's NSData's dataWithContentsOfFile:htmlPath
  set plainString to current application's NSString's stringWithContentsOfFile:plainPath encoding:(current application's NSUTF8StringEncoding) |error|:(missing value)
  if htmlData is missing value then error "Could not read HTML temp file"
  if plainString is missing value then error "Could not read plain text temp file"
  set pasteboard to current application's NSPasteboard's generalPasteboard()
  pasteboard's clearContents()
  pasteboard's declareTypes:{current application's NSPasteboardTypeHTML, current application's NSPasteboardTypeString} owner:(missing value)
  pasteboard's setData:htmlData forType:(current application's NSPasteboardTypeHTML)
  pasteboard's setString:plainString forType:(current application's NSPasteboardTypeString)
end run
`;

    const result = Bun.spawnSync(["osascript", "-e", script, htmlPath, plainPath], {
      stdout: "pipe",
      stderr: "pipe",
    });

    if (!result.success) {
      jsonExit(1, {
        ok: false,
        error: "Failed to copy rich text to macOS pasteboard",
        stderr: result.stderr.toString().trim(),
      });
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const args = parseArgs(Bun.argv.slice(2));
if (args.help) {
  console.log(help);
  process.exit(0);
}

try {
  const payload = await loadPayload(args);
  validatePayload(payload);
  copyToPasteboard(payload);
  jsonExit(0, {
    ok: true,
    htmlBytes: Buffer.byteLength(payload.html, "utf8"),
    plainBytes: Buffer.byteLength(payload.plain, "utf8"),
  });
} catch (error) {
  jsonExit(1, { ok: false, error: String(error) });
}
