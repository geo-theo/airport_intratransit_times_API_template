import { randomUUID } from "node:crypto";
import { rename, rm, writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";

const SOURCE_URL = "https://www.flysfo.com/passengers/flight-info/security-wait-times";
const OUTPUT_PATH = new URL("../data/sfo-security.json", import.meta.url);
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const LOCAL_TIME_FORMAT = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/Los_Angeles",
  year: "numeric",
  month: "numeric",
  day: "numeric",
  hour: "numeric",
  minute: "numeric",
  hourCycle: "h23",
});

function textContent(html) {
  return html.replace(/<[^>]+>|&nbsp;|&#160;/gi, " ").replace(/\s+/g, " ").trim();
}

function localTimeParts(date) {
  return Object.fromEntries(LOCAL_TIME_FORMAT.formatToParts(date)
    .filter(({ type }) => type !== "literal")
    .map(({ type, value }) => [type, Number(value)]));
}

function publishedTime(text, now) {
  const match = text.match(/^Checkpoint data last updated:\s*([a-z]{3}) (\d{1,2}) at (\d{1,2}):(\d{2}) ([ap]m)$/i);
  if (!match) throw new Error("SFO wait-time update timestamp is missing or invalid");

  const [, monthName, dayText, hourText, minuteText, period] = match;
  const month = MONTHS.indexOf(monthName.toLowerCase()) + 1;
  const day = Number(dayText);
  const hour = Number(hourText);
  const minute = Number(minuteText);
  if (!month || day < 1 || day > 31 || hour < 1 || hour > 12 || minute > 59) {
    throw new Error("SFO wait-time update timestamp is invalid");
  }

  const today = localTimeParts(now);
  const wrapsYear = month > today.month || (month === today.month && day > today.day);
  const year = today.year - Number(wrapsYear);
  const hour24 = hour % 12 + (period.toLowerCase() === "pm" ? 12 : 0);

  // Try both Pacific offsets. In the repeated fall hour, use the latest match
  // that has already happened. A skipped spring hour has no matching local time.
  for (const offsetHours of [8, 7]) {
    const candidate = new Date(Date.UTC(year, month - 1, day, hour24 + offsetHours, minute));
    const local = localTimeParts(candidate);
    if (candidate <= now && local.year === year && local.month === month && local.day === day &&
        local.hour === hour24 && local.minute === minute) {
      return candidate.toISOString();
    }
  }
  throw new Error("SFO wait-time update timestamp is invalid or in the future");
}

function parseMinutes(text) {
  if (/^not available$/i.test(text)) return null;
  const match = text.match(/^(\d+)\s+min(?:s|utes?)?$/i);
  const minutes = Number(match?.[1]);
  if (!Number.isSafeInteger(minutes)) throw new Error("Invalid SFO wait-time value");
  return minutes;
}

export function parseSfoWaitTimes(html, now = new Date()) {
  const table = html.match(
    /<table\b[^>]*\sclass\s*=\s*["'][^"']*\bflysfo-checkpoints-table\b[^"']*["'][^>]*>([\s\S]*?)<\/table>/i,
  )?.[1];
  if (!table) throw new Error("SFO wait-time table was not found");

  const headers = [...table.matchAll(/<th\b[^>]*>([\s\S]*?)<\/th>/gi)]
    .map(([, header]) => textContent(header).toLowerCase());
  if (headers.join("|") !== "checkpoint|general|tsa precheck") {
    throw new Error("Unrecognized SFO wait-time table columns");
  }

  const checkpoints = {};
  for (const [, row] of table.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)) {
    const cells = [...row.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)];
    if (!cells.length) continue;
    const checkpoint = textContent(cells[0][1]).match(/^Checkpoint ([A-Z])(?:\s*[-–]\s*.+)?$/i)?.[1].toUpperCase();
    if (!checkpoint || cells.length !== 3) throw new Error("Invalid SFO wait-time row");

    const previous = checkpoints[checkpoint];
    const generalMinutes = parseMinutes(textContent(cells[1][1]));
    const precheckMinutes = parseMinutes(textContent(cells[2][1]));
    checkpoints[checkpoint] = {
      generalMinutes: generalMinutes ?? previous?.generalMinutes ?? null,
      precheckMinutes: precheckMinutes ?? previous?.precheckMinutes ?? null,
    };
  }
  if (!Object.keys(checkpoints).length) throw new Error("SFO wait-time table contained no checkpoints");

  const updated = html.match(
    /<([a-z][\w-]*)\b[^>]*\sclass\s*=\s*["'][^"']*\bflysfo-checkpoints-updated\b[^"']*["'][^>]*>([\s\S]*?)<\/\1>/i,
  )?.[2];
  return { sourceUpdatedAt: publishedTime(textContent(updated ?? ""), now), checkpoints };
}

async function refresh() {
  let snapshot;
  try {
    const response = await fetch(SOURCE_URL, {
      signal: AbortSignal.timeout(12000),
      headers: { Accept: "text/html", "User-Agent": "depart-by-github-pages-prototype/1.0" },
    });
    if (!response.ok) throw new Error(`SFO returned HTTP ${response.status}`);
    const html = await response.text();
    const now = new Date();
    snapshot = {
      airport: "SFO",
      source: SOURCE_URL,
      fetchedAt: now.toISOString(),
      ...parseSfoWaitTimes(html, now),
    };
  } catch (error) {
    console.warn(`SFO wait refresh skipped: ${error.message}`);
    return;
  }

  const tempPath = new URL(`./sfo-security-${randomUUID()}.tmp`, OUTPUT_PATH);
  try {
    await writeFile(tempPath, `${JSON.stringify(snapshot, null, 2)}\n`);
    await rename(tempPath, OUTPUT_PATH);
  } finally {
    await rm(tempPath, { force: true });
  }
  console.log(`Saved SFO waits published at ${snapshot.sourceUpdatedAt}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  refresh().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}
