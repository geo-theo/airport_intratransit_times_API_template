import { mkdir, writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";

const SOURCE_URL = "https://www.flylax.com/wait-times";
const OUTPUT_PATH = new URL("../data/lax-security.json", import.meta.url);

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

async function refresh() {
  const response = await fetch(SOURCE_URL, {
    headers: {
      Accept: "text/html",
      "User-Agent": "depart-by-github-pages-prototype/1.0",
    },
  });

  if (!response.ok) {
    throw new Error(`LAX returned HTTP ${response.status}`);
  }

  const html = await response.text();
  const data = {
    ...parseLaxWaitTimes(html),
    fetchedAt: new Date().toISOString(),
    source: SOURCE_URL,
  };

  await mkdir(new URL("../data/", import.meta.url), { recursive: true });
  await writeFile(OUTPUT_PATH, `${JSON.stringify(data, null, 2)}\n`, "utf8");
  console.log(
    `Saved LAX waits: ${data.generalMinutes} min general, ${data.precheckMinutes} min PreCheck`,
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  refresh().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}
