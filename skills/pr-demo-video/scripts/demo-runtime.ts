import { writeFile } from "node:fs/promises";
import type { Page } from "playwright";

export const SHORT = 1100;
export const MEDIUM = 1800;
export const LONG = 2400;

export type Timing = { id: string; startMs: number; durationMs?: number; endMs?: number };
export type TimelineSegment = {
  id: string;
  text: string;
  subtitle?: string;
  durationMs?: number;
  holdAfterMs?: number;
  minGapAfterMs?: number;
};

export async function ensureCursor(page: Page) {
  await page.evaluate(() => {
    if (document.getElementById("__demo_cursor")) return;
    const cursor = document.createElement("div");
    cursor.id = "__demo_cursor";
    Object.assign(cursor.style, {
      position: "fixed",
      zIndex: "2147483647",
      width: "18px",
      height: "18px",
      borderRadius: "999px",
      background: "#ef4444",
      border: "2px solid white",
      boxShadow: "0 2px 10px rgba(0,0,0,.35)",
      pointerEvents: "none",
      transform: "translate(-50%, -50%)",
      left: "32px",
      top: "32px",
    });
    document.body.appendChild(cursor);
  });
}

export async function moveCursor(page: Page, x: number, y: number) {
  await page.mouse.move(x, y);
  await page.evaluate(
    ([left, top]) => {
      const cursor = document.getElementById("__demo_cursor");
      if (cursor) {
        cursor.style.left = `${left}px`;
        cursor.style.top = `${top}px`;
        cursor.style.display = "block";
      }
    },
    [x, y],
  );
}

export async function showBanner(page: Page, text: string, durationMs = MEDIUM) {
  await page.evaluate((message) => {
    document.getElementById("__demo_banner")?.remove();
    const banner = document.createElement("div");
    banner.id = "__demo_banner";
    banner.textContent = message;
    Object.assign(banner.style, {
      position: "fixed",
      left: "50%",
      bottom: "32px",
      transform: "translateX(-50%)",
      zIndex: "2147483646",
      maxWidth: "900px",
      padding: "14px 22px",
      borderRadius: "14px",
      color: "white",
      background: "#0f172a",
      font: "600 22px system-ui, sans-serif",
      boxShadow: "0 18px 45px rgba(15,23,42,.35)",
      textAlign: "center",
    });
    document.body.appendChild(banner);
  }, text);
  await page.waitForTimeout(durationMs);
  await page.evaluate(() => document.getElementById("__demo_banner")?.remove());
}

export async function playTimelineSegment(
  page: Page,
  timings: Timing[],
  recordingStartedAt: number,
  segment: TimelineSegment,
  action: () => Promise<void> = async () => {},
) {
  const startedAt = Date.now();
  const timing: Timing = {
    id: segment.id,
    startMs: Date.now() - recordingStartedAt,
    durationMs: segment.durationMs,
  };
  timings.push(timing);
  await action();

  const elapsedMs = Date.now() - startedAt;
  const targetMs = Math.max(segment.durationMs ?? 0, elapsedMs) + (segment.holdAfterMs ?? 250) + (segment.minGapAfterMs ?? 150);
  if (targetMs > elapsedMs) await page.waitForTimeout(targetMs - elapsedMs);
  timing.endMs = Date.now() - recordingStartedAt;
}

export async function showCard(page: Page, title: string, durationMs: number, options: { keep?: boolean } = {}) {
  await page.evaluate(
    ({ cardTitle }) => {
      document.getElementById("__demo_card")?.remove();
      const cursor = document.getElementById("__demo_cursor");
      if (cursor) cursor.style.display = "none";
      const card = document.createElement("div");
      card.id = "__demo_card";
      card.textContent = cardTitle;
      Object.assign(card.style, {
        position: "fixed",
        inset: "0",
        zIndex: "2147483647",
        display: "grid",
        placeItems: "center",
        color: "white",
        background: "#020617",
        font: "700 46px system-ui, sans-serif",
        textAlign: "center",
        padding: "56px",
      });
      document.body.appendChild(card);
    },
    { cardTitle: title },
  );
  await page.waitForTimeout(durationMs);
  if (!options.keep) {
    await page.evaluate(() => {
      document.getElementById("__demo_card")?.remove();
      const cursor = document.getElementById("__demo_cursor");
      if (cursor) cursor.style.display = "block";
    });
  }
}

export async function installFauxChrome(page: Page) {
  await page.addInitScript(() => {
    window.addEventListener("DOMContentLoaded", () => {
      if (document.getElementById("__demo_url_bar")) return;
      const bar = document.createElement("div");
      bar.id = "__demo_url_bar";
      bar.innerHTML = `<span style="color:#ef4444">●</span><span style="color:#f59e0b">●</span><span style="color:#22c55e">●</span><span id="__demo_url_text"></span>`;
      Object.assign(bar.style, {
        position: "fixed",
        top: "0",
        left: "0",
        right: "0",
        height: "38px",
        zIndex: "2147483645",
        display: "flex",
        alignItems: "center",
        gap: "8px",
        padding: "0 12px",
        background: "#0f172a",
        color: "#e5e7eb",
        font: "13px system-ui, sans-serif",
      });
      document.body.appendChild(bar);
      document.body.style.paddingTop = "38px";
    });
  });
}

export async function syncUrlBar(page: Page) {
  await page.evaluate((url) => {
    const text = document.getElementById("__demo_url_text");
    if (text) text.textContent = url;
  }, page.url());
}

export async function writeTimings(path: string, timings: Timing[]) {
  await writeFile(path, `${JSON.stringify(timings, null, 2)}\n`);
}
