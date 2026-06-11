import test from "node:test";
import assert from "node:assert/strict";
import { parseLaxWaitTimes } from "../scripts/refresh-lax-data.mjs";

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
