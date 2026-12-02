import test from "node:test";
import assert from "node:assert/strict";
import { AIRPORTS } from "../airports.js";
import { calculateDeparture, trafficMultiplier } from "../calculator.js";

const route = {
  baseMinutes: 30,
  distanceMiles: 18,
  source: "live",
};

const baseFlight = {
  departure: new Date("2026-06-11T01:00:00.000Z"),
  terminal: "4",
  gate: "46B",
  walkMinutes: 11,
};

const freshSecurity = {
  generalMinutes: 18,
  precheckMinutes: 6,
  fetchedAt: "2026-06-10T20:00:00.000Z",
};

test("traffic model recognizes weekday Los Angeles rush hour", () => {
  assert.equal(trafficMultiplier(new Date("2026-06-10T15:00:00.000Z")), 1.48);
  assert.equal(trafficMultiplier(new Date("2026-06-11T00:00:00.000Z")), 1.58);
});

test("PreCheck produces a later recommended departure", () => {
  const common = {
    flight: baseFlight,
    route,
    security: freshSecurity,
    weather: null,
    now: new Date("2026-06-10T20:00:00.000Z"),
    risk: 1,
  };
  const general = calculateDeparture({ ...common, precheck: false });
  const precheck = calculateDeparture({ ...common, precheck: true });

  assert.ok(precheck.totalMinutes < general.totalMinutes);
  assert.ok(precheck.leaveTime > general.leaveTime);
  assert.equal(precheck.securitySource, "official snapshot");
});

test("economy parking adds parking and shuttle time", () => {
  const common = {
    flight: baseFlight,
    route,
    security: freshSecurity,
    weather: null,
    now: new Date("2026-06-10T20:00:00.000Z"),
    risk: 1,
  };
  const dropOff = calculateDeparture({ ...common, mode: "rideshare" });
  const parking = calculateDeparture({ ...common, mode: "parking" });

  assert.equal(dropOff.components.shuttle, 0);
  assert.ok(parking.components.shuttle > 0);
  assert.ok(parking.components.parking > 0);
  assert.ok(parking.totalMinutes > dropOff.totalMinutes);
});

test("relaxed mode adds more uncertainty than tight mode", () => {
  const common = {
    flight: baseFlight,
    route,
    security: freshSecurity,
    weather: null,
    now: new Date("2026-06-10T20:00:00.000Z"),
  };
  const tight = calculateDeparture({ ...common, risk: 0 });
  const relaxed = calculateDeparture({ ...common, risk: 2 });

  assert.equal(relaxed.components.uncertainty - tight.components.uncertainty, 22);
  assert.ok(relaxed.leaveTime < tight.leaveTime);
});

test("stale security data falls back to the time-of-day model", () => {
  const result = calculateDeparture({
    flight: baseFlight,
    route,
    security: {
      generalMinutes: 4,
      precheckMinutes: 2,
      fetchedAt: "2026-06-09T12:00:00.000Z",
    },
    weather: null,
    now: new Date("2026-06-10T20:00:00.000Z"),
    risk: 1,
  });

  assert.equal(result.securitySource, "model");
  assert.ok(result.components.uncertainty > 16);
});

test("fresh Caltrans and CHP traffic snapshot can increase road time", () => {
  const common = {
    flight: baseFlight,
    route,
    security: freshSecurity,
    weather: null,
    now: new Date("2026-06-10T20:00:00.000Z"),
    risk: 1,
  };
  const modeled = calculateDeparture(common);
  const withTraffic = calculateDeparture({
    ...common,
    traffic: {
      fetchedAt: "2026-06-10T19:58:00.000Z",
      multiplier: 2.05,
      confidence: 78,
      incidents: [{ title: "Traffic collision" }],
      closures: [{ route: "I-105" }],
    },
  });

  assert.equal(withTraffic.trafficSource, "Caltrans/CHP snapshot");
  assert.ok(withTraffic.components.road > modeled.components.road);
  assert.ok(withTraffic.confidence > modeled.confidence);
});

test("stale traffic snapshot falls back to the time-of-day model", () => {
  const result = calculateDeparture({
    flight: baseFlight,
    route,
    security: freshSecurity,
    weather: null,
    now: new Date("2026-06-10T20:00:00.000Z"),
    risk: 1,
    traffic: {
      fetchedAt: "2026-06-10T17:00:00.000Z",
      multiplier: 2.2,
      confidence: 78,
    },
  });

  assert.equal(result.trafficSource, "time-of-day model");
});

test("Denver and Phoenix use their own local hour during daylight saving time", () => {
  const departure = new Date("2026-06-10T15:30:00.000Z");
  const now = new Date("2026-06-10T10:00:00.000Z");
  const denver = calculateDeparture({
    airport: AIRPORTS.DEN, flight: { ...AIRPORTS.DEN.flights[0], departure }, route, now,
  });
  const phoenix = calculateDeparture({
    airport: AIRPORTS.PHX, flight: { ...AIRPORTS.PHX.flights[0], departure }, route, now,
  });

  assert.equal(denver.components.security, 17);
  assert.equal(phoenix.components.security, 24);
  assert.equal(denver.securitySource, "model");
  assert.equal(phoenix.securitySource, "model");
});

test("Phoenix economy parking includes the Sky Train transfer for the selected terminal", () => {
  const airport = AIRPORTS.PHX;
  const departure = baseFlight.departure;
  const common = { airport, route, mode: "parking", now: new Date("2026-06-10T20:00:00.000Z") };
  const terminalFour = calculateDeparture({ ...common, flight: { ...airport.flights[0], departure } });
  const terminalThree = calculateDeparture({ ...common, flight: { ...airport.flights[1], departure } });

  assert.equal(terminalFour.components.shuttle, 10);
  assert.equal(terminalThree.components.shuttle, 13);
});

test("SEA garage parking adds parking and terminal access without a shuttle", () => {
  const airport = AIRPORTS.SEA;
  const flight = { ...airport.flights[0], departure: baseFlight.departure };
  const common = { airport, flight, route, now: new Date("2026-06-10T20:00:00.000Z") };
  const parking = calculateDeparture({ ...common, mode: "parking" });
  const dropOff = calculateDeparture(common);

  assert.equal(parking.components.parking, 9);
  assert.equal(parking.components.terminalAccess, 9);
  assert.equal(parking.components.shuttle, 0);
  assert.ok(parking.leaveTime < dropOff.leaveTime);
});

test("an old security observation falls back even if the page was fetched recently", () => {
  const result = calculateDeparture({
    airport: AIRPORTS.SFO,
    flight: { ...AIRPORTS.SFO.flights[0], departure: baseFlight.departure },
    route,
    security: { ...freshSecurity, observedAt: "2026-06-10T17:00:00.000Z" },
    now: new Date("2026-06-10T20:00:00.000Z"),
  });

  assert.equal(result.securitySource, "model");
});
