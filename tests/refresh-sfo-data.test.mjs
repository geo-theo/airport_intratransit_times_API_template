import test from "node:test";
import assert from "node:assert/strict";
import { parseSfoWaitTimes } from "../scripts/refresh-sfo-data.mjs";

const now = new Date("2026-11-28T02:30:00Z");
const checkpointRow = "<tr><td>Checkpoint A</td><td>3 mins</td><td>0 mins</td></tr>";

function waitPage({ rows = checkpointRow, lastUpdated = "Nov 27 at 06:22 pm" } = {}) {
  return `
    <table class="flysfo-checkpoints-table">
      <thead><tr><th>Checkpoint</th><th>General</th><th>TSA PreCheck</th></tr></thead>
      <tbody>${rows}</tbody>
    </table>
    <div class="flysfo-checkpoints-updated">Checkpoint data last updated: ${lastUpdated}</div>`;
}

test("parses SFO checkpoint waits, combining split Checkpoint B lanes and preserving zeros", () => {
  const html = waitPage({ rows: `
    ${checkpointRow}
    <tr><td>Checkpoint B - Departure Level</td><td>2 mins</td><td>Not Available</td></tr>
    <tr><td>Checkpoint B - Mezzanine Level</td><td>Not&nbsp;Available</td><td>0 mins</td></tr>
    <tr><td>Checkpoint D</td><td>0 minutes</td><td>1 minute</td></tr>
    <tr><td>Checkpoint F</td><td>Not Available</td><td>Not Available</td></tr>` });

  assert.deepEqual(parseSfoWaitTimes(html, now), {
    sourceUpdatedAt: "2026-11-28T02:22:00.000Z",
    checkpoints: {
      A: { generalMinutes: 3, precheckMinutes: 0 },
      B: { generalMinutes: 2, precheckMinutes: 0 },
      D: { generalMinutes: 0, precheckMinutes: 1 },
      F: { generalMinutes: null, precheckMinutes: null },
    },
  });
});

test("infers the previous local year for a December update fetched just after New Year", () => {
  const html = waitPage({ lastUpdated: "Dec 31 at 11:58 pm" });
  const afterMidnight = new Date("2027-01-01T08:04:00Z");
  assert.equal(parseSfoWaitTimes(html, afterMidnight).sourceUpdatedAt, "2027-01-01T07:58:00.000Z");
});

test("selects the latest past occurrence when a Pacific timestamp falls in the repeated hour", () => {
  const html = waitPage({ lastUpdated: "Nov 1 at 01:45 am" });
  const firstOccurrence = new Date("2026-11-01T08:55:00Z");
  const secondOccurrence = new Date("2026-11-01T09:55:00Z");
  assert.equal(parseSfoWaitTimes(html, firstOccurrence).sourceUpdatedAt, "2026-11-01T08:45:00.000Z");
  assert.equal(parseSfoWaitTimes(html, secondOccurrence).sourceUpdatedAt, "2026-11-01T09:45:00.000Z");
});

test("rejects a skipped spring hour or a timestamp later than the fetch", () => {
  const springForward = new Date("2026-03-08T12:00:00Z");
  const skippedTime = waitPage({ lastUpdated: "Mar 8 at 02:30 am" });
  const futureTime = waitPage({ lastUpdated: "Nov 27 at 07:00 pm" });
  assert.throws(() => parseSfoWaitTimes(skippedTime, springForward), /timestamp is invalid/);
  assert.throws(() => parseSfoWaitTimes(futureTime, now), /in the future/);
});

test("rejects a changed table, an unrecognized reading, and missing publication metadata", () => {
  assert.throws(() => parseSfoWaitTimes("<html>An error page</html>", now), /table was not found/);
  assert.throws(() => parseSfoWaitTimes(waitPage({ rows: "" }), now), /contained no checkpoints/);
  assert.throws(() => parseSfoWaitTimes(waitPage().replace("TSA PreCheck", "Closed"), now), /table columns/);
  assert.throws(() => parseSfoWaitTimes(waitPage().replace("3 mins", "slow"), now), /wait-time value/);
  assert.throws(() => parseSfoWaitTimes(waitPage({ lastUpdated: "" }), now), /timestamp is missing/);
});
