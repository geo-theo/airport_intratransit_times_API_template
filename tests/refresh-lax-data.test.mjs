import test from "node:test";
import assert from "node:assert/strict";
import { parseLaxWaitTimes, snapshotWithStatus } from "../scripts/refresh-lax-data.mjs";

test("parses LAX general and PreCheck rows", () => {
  const html = `
    <div id="wait-time-container">
      <table>
        <tbody>
          <tr>
            <td>TBIT</td>
            <td>General Boarding</td>
            <td>17 minutes</td>
          </tr>
          <tr>
            <td>TBIT</td>
            <td>TSA PreCheck</td>
            <td>5 minutes</td>
          </tr>
        </tbody>
        <tfoot>
          <tr><td><div>Data Last Updated:</div><div>06/10/2026 04:35:13 PM</div></td></tr>
        </tfoot>
      </table>
    </div>
  `;

  assert.deepEqual(parseLaxWaitTimes(html), {
    airport: "LAX",
    terminal: "TBIT",
    generalMinutes: 17,
    precheckMinutes: 5,
    sourceUpdatedAt: "06/10/2026 04:35:13 PM",
  });
});

test("adds success status metadata to LAX wait snapshots", () => {
  const snapshot = snapshotWithStatus(
    {
      airport: "LAX",
      terminal: "TBIT",
      generalMinutes: 17,
      precheckMinutes: 5,
      fetchedAt: "2026-09-17T12:00:00.000Z",
    },
    {
      refreshAttemptedAt: "2026-09-17T12:00:00.000Z",
      sourceStatus: "ok",
    },
  );

  assert.equal(snapshot.sourceStatus, "ok");
  assert.equal(snapshot.lastRefreshError, null);
  assert.equal(snapshot.source, "https://www.flylax.com/wait-times");
});

test("preserves previous LAX wait snapshot with fallback metadata", () => {
  const snapshot = snapshotWithStatus(
    {
      airport: "LAX",
      terminal: "TBIT",
      generalMinutes: 10,
      precheckMinutes: 5,
      fetchedAt: "2026-06-28T21:00:22.278Z",
      source: "https://www.flylax.com/wait-times",
    },
    {
      refreshAttemptedAt: "2026-09-17T12:00:00.000Z",
      sourceStatus: "fallback",
      lastRefreshError: "LAX wait-time table was not found",
    },
  );

  assert.equal(snapshot.generalMinutes, 10);
  assert.equal(snapshot.fetchedAt, "2026-06-28T21:00:22.278Z");
  assert.equal(snapshot.sourceStatus, "fallback");
  assert.match(snapshot.lastRefreshError, /table was not found/);
});
