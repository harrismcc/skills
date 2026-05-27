#!/usr/bin/env bun

import { mkdir, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { parseArgs } from "node:util";

const { values } = parseArgs({
  args: Bun.argv.slice(2),
  options: {
    pr: { type: "string" },
    "current-branch": { type: "boolean", default: false },
    out: { type: "string" },
    help: { type: "boolean", default: false },
  },
});

if (values.help || !values.out || (!values.pr && !values["current-branch"])) {
  console.error("Usage: bun run scripts/pr-demo-plan.ts (--pr <url-or-number> | --current-branch) --out <pr-context.json>");
  process.exit(values.help ? 0 : 1);
}

async function run(command: string[], allowFailure = false): Promise<string> {
  const proc = Bun.spawn(command, { stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);

  if (exitCode !== 0 && !allowFailure) {
    throw new Error(`${command.join(" ")} failed with ${exitCode}\n${stderr}`);
  }

  return stdout.trim();
}

function parseChangedFiles(diffNameStatus: string): Array<{ status: string; path: string }> {
  return diffNameStatus
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const [status, ...pathParts] = line.split(/\s+/);
      return { status, path: pathParts.join(" ") };
    });
}

async function resolvePrMetadata(pr: string) {
  const json = await run([
    "gh",
    "pr",
    "view",
    pr,
    "--json",
    "number,title,body,url,headRefName,baseRefName,author,files",
  ]);
  return JSON.parse(json);
}

async function main() {
  const out = String(values.out);
  let source: Record<string, unknown>;
  let diffNameStatus = "";
  let diffSummary = "";

  if (values.pr) {
    const pr = await resolvePrMetadata(String(values.pr));
    source = { kind: "pr", ...pr };
    diffNameStatus = await run(["gh", "pr", "diff", String(values.pr), "--name-status"]);
    diffSummary = await run(["gh", "pr", "diff", String(values.pr), "--stat"], true);
  } else {
    const branch = await run(["git", "branch", "--show-current"]);
    const base = await run(["git", "merge-base", "HEAD", "origin/main"], true) || "origin/main";
    source = { kind: "current-branch", branch, base };
    diffNameStatus = await run(["git", "diff", "--name-status", `${base}...HEAD`]);
    diffSummary = await run(["git", "diff", "--stat", `${base}...HEAD`], true);
  }

  const changedFiles = parseChangedFiles(diffNameStatus);
  const context = {
    generatedAt: new Date().toISOString(),
    source,
    changedFiles,
    diffSummary,
  };

  await mkdir(dirname(out), { recursive: true });
  await writeFile(out, `${JSON.stringify(context, null, 2)}\n`);
  console.log(JSON.stringify({ ok: true, out, changedFiles: changedFiles.length }, null, 2));
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
