import { AIRPORTS } from "./airports.js";

const RISK_BUFFER = [6, 16, 28];
const RISK_LABELS = ["Tight", "Balanced", "Relaxed"];

function zonedParts(date, timeZone = "America/Los_Angeles") {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    weekday: "short",
    hour: "numeric",
    hourCycle: "h23",
  }).formatToParts(date);

  return Object.fromEntries(parts.map(({ type, value }) => [type, value]));
}

export function trafficMultiplier(date, timeZone = "America/Los_Angeles") {
  const parts = zonedParts(date, timeZone);
  const hour = Number(parts.hour);
  const weekend = parts.weekday === "Sat" || parts.weekday === "Sun";

  if (weekend) {
    if (hour >= 10 && hour < 18) return 1.24;
    if (hour >= 18 && hour < 21) return 1.16;
    return 1.08;
  }

  if (hour >= 6 && hour < 10) return 1.48;
  if (hour >= 10 && hour < 15) return 1.2;
  if (hour >= 15 && hour < 20) return 1.58;
  if (hour >= 20 && hour < 22) return 1.22;
  return 1.08;
}

function modeledSecurity(date, precheck, timeZone) {
  const hour = Number(zonedParts(date, timeZone).hour);
  let generalMinutes = 11;

  if (hour >= 5 && hour < 9) generalMinutes = 24;
  else if (hour >= 9 && hour < 13) generalMinutes = 17;
  else if (hour >= 13 && hour < 18) generalMinutes = 21;
  else if (hour >= 18 && hour < 22) generalMinutes = 15;

  return precheck ? Math.max(5, Math.round(generalMinutes * 0.45)) : generalMinutes;
}

function weatherRoadPenalty(weather, roadMinutes) {
  if (!weather) return 0;

  let penalty = 0;
  if (weather.precipitationProbability >= 55 || weather.rain > 0.2) {
    penalty += Math.max(4, Math.round(roadMinutes * 0.12));
  } else if (weather.precipitationProbability >= 30 || weather.rain > 0) {
    penalty += 3;
  }

  if (weather.windSpeed >= 32) penalty += 4;
  else if (weather.windSpeed >= 24) penalty += 2;

  return penalty;
}

function selectTraffic({
  leaveTime,
  now,
  traffic,
  modeledMultiplier,
  timeZone,
}) {
  if (!traffic?.fetchedAt) {
    return {
      multiplier: modeledMultiplier,
      source: "time-of-day model",
      stale: true,
      confidence: 0,
      weight: 0,
    };
  }

  const fetchedAt = new Date(traffic.fetchedAt);
  const ageMinutes = Math.max(0, (now.getTime() - fetchedAt.getTime()) / 60000);
  if (ageMinutes > 90) {
    return {
      multiplier: modeledMultiplier,
      source: "time-of-day model",
      stale: true,
      confidence: traffic.confidence || 0,
      weight: 0,
    };
  }

  const currentModeledMultiplier = trafficMultiplier(now, timeZone);
  const snapshotMultiplier = Number(traffic.multiplier) || currentModeledMultiplier;
  const horizonHours = Math.max(0, (leaveTime.getTime() - now.getTime()) / 3600000);
  const horizonWeight = Math.max(0, Math.min(1, 1 - horizonHours / 4));
  const recencyWeight = Math.max(0, Math.min(1, 1 - ageMinutes / 90));
  const weight = horizonWeight * recencyWeight;
  const multiplierDelta = snapshotMultiplier - currentModeledMultiplier;

  return {
    multiplier: Math.max(1, modeledMultiplier + multiplierDelta * weight),
    source: "Caltrans/CHP snapshot",
    stale: false,
    confidence: traffic.confidence || 0,
    weight,
  };
}

export function securitySnapshotFresh(security, now = new Date()) {
  const observedAt = security?.observedAt ?? security?.fetchedAt;
  if (!observedAt) return false;
  const ageMinutes = Math.abs(now.getTime() - new Date(observedAt).getTime()) / 60000;
  return ageMinutes <= 150;
}

function selectSecurity({
  departure,
  now,
  precheck,
  security,
  terminalAdjustment = 0,
  timeZone,
}) {
  const fallback = modeledSecurity(departure, precheck, timeZone) + terminalAdjustment;
  const stale = !securitySnapshotFresh(security, now);
  const flightHoursAway = (departure.getTime() - now.getTime()) / 3600000;
  const waitMinutes = precheck ? security?.precheckMinutes : security?.generalMinutes;
  const usable = Number.isFinite(waitMinutes) && !stale && flightHoursAway <= 7;

  if (!usable) {
    return { minutes: fallback, source: "model", stale };
  }

  return {
    minutes: Math.max(2, Math.round(waitMinutes + terminalAdjustment)),
    source: "official snapshot",
    stale: false,
  };
}

export function calculateDeparture({
  flight,
  route,
  weather,
  security,
  traffic,
  mode = "rideshare",
  precheck = false,
  checkedBag = false,
  risk = 1,
  now = new Date(),
  airport = AIRPORTS.LAX,
  timeZone = airport.timeZone,
}) {
  const departure = new Date(flight.departure);
  const baseRoadMinutes = Math.max(1, Math.round(route.baseMinutes || airport.fallbackRoute.baseMinutes));
  const riskIndex = Math.min(2, Math.max(0, Number(risk) || 0));

  let provisionalLeave = new Date(departure.getTime() - 150 * 60000);
  let trafficEstimate = selectTraffic({
    leaveTime: provisionalLeave,
    now,
    traffic,
    modeledMultiplier: trafficMultiplier(provisionalLeave, timeZone),
    timeZone,
  });
  let multiplier = trafficEstimate.multiplier;
  let roadMinutes = Math.ceil(baseRoadMinutes * multiplier);
  roadMinutes += weatherRoadPenalty(weather, roadMinutes);

  const terminalAdjustment = airport.securityAdjustment?.[flight.terminal] ??
    airport.securityAdjustment?.default ?? 0;
  const securityEstimate = selectSecurity({
    departure,
    now,
    precheck,
    security,
    terminalAdjustment,
    timeZone,
  });

  const drivingAndParking = mode === "parking";
  const access = drivingAndParking ? airport.parkingAccess : airport.dropOffAccess;
  const terminalAccess = Math.ceil(access.minutes + (multiplier - 1) * access.trafficFactor);
  const parking = drivingAndParking ? airport.parkingMinutes : 0;
  const transfer = airport.transfer;
  const shuttle = drivingAndParking && transfer ? Math.ceil(
    transfer.minutes + (multiplier - 1) * transfer.trafficFactor +
    (transfer.terminalExtraMinutes?.[flight.terminal] ?? 0),
  ) : 0;
  const bagDrop = checkedBag ? 18 : 0;
  const gateWalk = Math.max(8, Math.round(flight.walkMinutes || 12));
  const boardingCutoff = 15;
  const staleDataPenalty = securityEstimate.stale ? 5 : 0;
  const uncertainty = RISK_BUFFER[riskIndex] + staleDataPenalty;

  let components = {
    road: roadMinutes,
    terminalAccess,
    parking,
    shuttle,
    bagDrop,
    security: securityEstimate.minutes,
    gateWalk,
    boardingCutoff,
    uncertainty,
  };

  let totalMinutes = Object.values(components).reduce((total, minutes) => total + minutes, 0);
  provisionalLeave = new Date(departure.getTime() - totalMinutes * 60000);
  const refinedTrafficEstimate = selectTraffic({
    leaveTime: provisionalLeave,
    now,
    traffic,
    modeledMultiplier: trafficMultiplier(provisionalLeave, timeZone),
    timeZone,
  });
  const refinedMultiplier = refinedTrafficEstimate.multiplier;

  if (Math.abs(refinedMultiplier - multiplier) > 0.01) {
    trafficEstimate = refinedTrafficEstimate;
    multiplier = refinedMultiplier;
    roadMinutes = Math.ceil(baseRoadMinutes * multiplier);
    roadMinutes += weatherRoadPenalty(weather, roadMinutes);
    components = { ...components, road: roadMinutes };
    totalMinutes = Object.values(components).reduce((total, minutes) => total + minutes, 0);
  }

  const leaveTime = new Date(departure.getTime() - totalMinutes * 60000);
  let confidence = 52;
  if (route.source === "live") confidence += 14;
  if (weather?.source === "live") confidence += 10;
  if (trafficEstimate.source === "Caltrans/CHP snapshot") confidence += Math.round(trafficEstimate.confidence / 8);
  if (securityEstimate.source === "official snapshot") confidence += 14;
  if (trafficEstimate.stale) confidence -= 5;
  if (securityEstimate.stale) confidence -= 7;
  confidence = Math.max(40, Math.min(92, confidence));

  return {
    leaveTime,
    totalMinutes,
    multiplier,
    confidence,
    riskLabel: RISK_LABELS[riskIndex],
    securitySource: securityEstimate.source,
    trafficSource: trafficEstimate.source,
    trafficWeight: trafficEstimate.weight,
    components,
  };
}
