import test from "node:test";
import assert from "node:assert/strict";
import {
  buildTrafficSnapshot,
  distanceToRouteMiles,
  parseChpKml,
  parseLaneClosures,
} from "../scripts/refresh-lax-traffic.mjs";

const route = {
  source: "live",
  baseMinutes: 30,
  distanceMiles: 18,
  geometry: [
    [-118.2551, 34.0505],
    [-118.33, 34.0],
    [-118.4085, 33.9416],
  ],
};

test("parses QuickMap CHP KML incidents", () => {
  const kml = `
    <kml><Document>
      <Placemark>
        <description><![CDATA[
          <div>CHP Incident 260628LA0001</div>
          <h2 class="iw-title">1125-Traffic Hazard</h2>
          <p class="iw-text">Jun 28 2026 1:35PM <br> I105 W / Sepulveda Blvd</p>
          <span class="iw-timestamp">Last updated: <strong>06/28/2026</strong> 1:52pm</span>
        ]]></description>
        <Point><coordinates>-118.389,33.945,0</coordinates></Point>
      </Placemark>
    </Document></kml>
  `;

  const incidents = parseChpKml(kml);

  assert.equal(incidents.length, 1);
  assert.equal(incidents[0].id, "260628LA0001");
  assert.equal(incidents[0].severity, "moderate");
  assert.equal(incidents[0].latitude, 33.945);
});

test("parses Caltrans District 7 lane closure records", () => {
  const closures = parseLaneClosures({
    data: [
      {
        lcs: {
          index: "CLOSURE-1",
          location: {
            travelFlowDirection: "West",
            begin: {
              beginRoute: "I-105",
              beginLocationName: "Sepulveda Blvd",
              beginLatitude: "33.945",
              beginLongitude: "-118.389",
            },
            end: {
              endRoute: "I-105",
              endLocationName: "World Way",
              endLatitude: "33.943",
              endLongitude: "-118.405",
            },
          },
          closure: {
            closureTimestamp: {
              closureStartEpoch: "1782680000",
              closureEndEpoch: "1782683600",
            },
            facility: "Mainline",
            typeOfClosure: "Lane",
            typeOfWork: "Pavement",
            lanesClosed: "1, 2",
            totalExistingLanes: "4",
          },
        },
      },
    ],
  });

  assert.equal(closures.length, 1);
  assert.equal(closures[0].route, "I-105");
  assert.equal(closures[0].severity, "moderate");
  assert.equal(closures[0].penaltyMinutes, 9);
});

test("builds a traffic snapshot from nearby incidents and closures", () => {
  const now = new Date("2026-06-28T20:50:00.000Z");
  const snapshot = buildTrafficSnapshot({
    route,
    now,
    sourceStatus: { route: "ok", incidents: "ok", closures: "ok" },
    incidents: [
      {
        id: "CHP1",
        title: "1183-Trfc Collision-Unkn Inj",
        location: "I105 W / Sepulveda Blvd",
        latitude: 33.945,
        longitude: -118.389,
        severity: "moderate",
        penaltyMinutes: 7,
        source: "QuickMap CHP",
      },
    ],
    closures: [
      {
        id: "C1",
        route: "I-105",
        direction: "West",
        location: "Sepulveda Blvd to World Way",
        facility: "Mainline",
        closureType: "Lane",
        lanesClosed: "1",
        totalExistingLanes: 4,
        startAt: "2026-06-28T20:00:00.000Z",
        endAt: "2026-06-28T23:00:00.000Z",
        severity: "minor",
        penaltyMinutes: 4,
        begin: { latitude: 33.945, longitude: -118.389 },
        end: { latitude: 33.943, longitude: -118.405 },
        source: "Caltrans LCS D7",
      },
    ],
  });

  assert.equal(snapshot.incidents.length, 1);
  assert.equal(snapshot.closures.length, 1);
  assert.ok(snapshot.eventPenaltyMinutes > 0);
  assert.ok(snapshot.multiplier > snapshot.timeOfDayMultiplier);
});

test("distance to route is small for nearby LAX points", () => {
  const distance = distanceToRouteMiles({ latitude: 33.945, longitude: -118.389 }, route.geometry);
  assert.ok(distance < 2);
});
