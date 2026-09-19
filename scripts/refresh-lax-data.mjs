import { mkdir, readFile, writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";

const SOURCE_URL = "https://www.flylax.com/wait-times";
const OUTPUT_PATH = new URL("../data/lax-security.json", import.meta.url);
const MAX_ATTEMPTS = 3;
const REQUEST_TIMEOUT_MS = 12000;

function decodeHtml(value) {
  return value
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&#039;/gi, "'")
    .replace(/&quot;/gi, '"')
    .replace(/\s+/g, " ")
    .trim();
}

function parseMinutes(value) {
  const match = value.match(/\d+/);
  return match ? Number(match[0]) : null;
}

export function snapshotWithStatus(snapshot, status) {
  return {
    ...snapshot,
    source: snapshot.source || SOURCE_URL,
    refreshAttemptedAt: status.refreshAttemptedAt,
    sourceStatus: status.sourceStatus,
    lastRefreshError: status.lastRefreshError || null,
  };
}

export function parseLaxWaitTimes(html) {
  const table = html.match(/<div[^>]+id=["']wait-time-container["'][^>]*>([\s\S]*?)<\/table>/i)?.[1];
  if (!table) throw new Error("LAX wait-time table was not found");

  const rows = [];
  const rowPattern =
    /<tr[^>]*>\s*<td[^>]*>([\s\S]*?)<\/td>\s*<td[^>]*>([\s\S]*?)<\/td>\s*<td[^>]*>([\s\S]*?)<\/td>\s*<\/tr>/gi;

  for (const match of table.matchAll(rowPattern)) {
    rows.push({
      terminal: decodeHtml(match[1]),
      lane: decodeHtml(match[2]),
      minutes: parseMinutes(decodeHtml(match[3])),
    });
  }

  const usableRows = rows.filter((row) => Number.isFinite(row.minutes));
  if (!usableRows.length) throw new Error("LAX wait-time table did not contain numeric waits");

  const preferredTerminal = usableRows.find((row) => /TBIT|Terminal B/i.test(row.terminal))?.terminal;
  const terminalRows = preferredTerminal
    ? usableRows.filter((row) => row.terminal === preferredTerminal)
    : usableRows;
  const general = terminalRows.find((row) => /general/i.test(row.lane));
  const precheck = terminalRows.find((row) => /pre.?check/i.test(row.lane));
  const sourceUpdatedAt = decodeHtml(
    html.match(/Data Last Updated:\s*<\/div>\s*<div[^>]*>([\s\S]*?)<\/div>/i)?.[1] || "",
  );

  return {
    airport: "LAX",
    terminal: preferredTerminal || terminalRows[0].terminal,
    generalMinutes: general?.minutes ?? terminalRows[0].minutes,
    precheckMinutes: precheck?.minutes ?? Math.max(2, Math.round((general?.minutes ?? 10) * 0.45)),
    sourceUpdatedAt: sourceUpdatedAt || null,
  };
}

async function fetchWithTimeout(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      headers: {
        Accept: "text/html",
        "User-Agent": "depart-by-github-pages-prototype/1.0",
      },
    });

    if (!response.ok) {
      throw new Error(`LAX returned HTTP ${response.status}`);
    }

    return response.text();
  } finally {
    clearTimeout(timer);
  }
}

async function loadExistingSnapshot() {
  try {
    return JSON.parse(await readFile(OUTPUT_PATH, "utf8"));
  } catch {
    return null;
  }
}

async function fetchFreshSnapshot(now = new Date()) {
  let lastError;

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
    try {
      const html = await fetchWithTimeout(SOURCE_URL);
      const parsed = parseLaxWaitTimes(html);
      return snapshotWithStatus(
        {
          ...parsed,
          fetchedAt: now.toISOString(),
        },
        {
          refreshAttemptedAt: now.toISOString(),
          sourceStatus: "ok",
        },
      );
    } catch (error) {
      lastError = error;
      if (attempt < MAX_ATTEMPTS) {
        await new Promise((resolve) => setTimeout(resolve, attempt * 1000));
      }
    }
  }

  throw lastError;
}

export async function refresh({ now = new Date() } = {}) {
  await mkdir(new URL("../data/", import.meta.url), { recursive: true });

  try {
    const data = await fetchFreshSnapshot(now);
    await writeFile(OUTPUT_PATH, `${JSON.stringify(data, null, 2)}\n`, "utf8");
    console.log(
      `Saved LAX waits: ${data.generalMinutes} min general, ${data.precheckMinutes} min PreCheck`,
    );
    return data;
  } catch (error) {
    const existing = await loadExistingSnapshot();
    if (!existing) {
      throw error;
    }

    const fallback = snapshotWithStatus(existing, {
      refreshAttemptedAt: now.toISOString(),
      sourceStatus: "fallback",
      lastRefreshError: error.message,
    });
    await writeFile(OUTPUT_PATH, `${JSON.stringify(fallback, null, 2)}\n`, "utf8");
    console.warn(
      `LAX wait refresh failed; preserved previous snapshot from ${fallback.fetchedAt}: ${error.message}`,
    );
    return fallback;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  refresh().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}
