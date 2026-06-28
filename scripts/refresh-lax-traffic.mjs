import { mkdir, writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { trafficMultiplier } from "../calculator.js";

const TIME_ZONE = "America/Los_Angeles";
const OUTPUT_PATH = new URL("../data/traffic-lax.json", import.meta.url);
const OSRM_URL =
  "https://router.project-osrm.org/route/v1/driving/-118.2551,34.0505;-118.4085,33.9416?overview=full&geometries=geojson";
const CHP_KML_URL = "https://quickmap.dot.ca.gov/data/chp-only.kml";
const LCS_D7_URL = "https://cwwp2.dot.ca.gov/data/d7/lcs/lcsStatusD07.json";

const FALLBACK_ROUTE = {
  source: "fallback",
  baseMinutes: 34,
  distanceMiles: 18.5,
  geometry: [
    [-118.2551, 34.0505],
    [-118.28, 34.02],
    [-118.34, 33.99],
    [-118.39, 33.95],
    [-118.4085, 33.9416],
  ],
};
const RELEVANT_CLOSURE_ROUTES = new Set(["I-105", "I-110", "SR-110", "I-405", "SR-1", "CA-1"]);

function decodeHtml(value = "") {
  return value
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&#039;|&apos;/gi, "'")
    .replace(/&quot;/gi, '"')
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/\s+/g, " ")
    .trim();
}

function toNumber(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function parseEpoch(value) {
  const seconds = Number(value);
  return Number.isFinite(seconds) && seconds > 0 ? new Date(seconds * 1000).toISOString() : null;
}

function point(latitude, longitude) {
  return { latitude: Number(latitude), longitude: Number(longitude) };
}

function isValidPoint(candidate) {
  return Number.isFinite(candidate?.latitude) && Number.isFinite(candidate?.longitude);
}

function milesBetween(a, b) {
  const earthRadiusMiles = 3958.7613;
  const lat1 = (a.latitude * Math.PI) / 180;
  const lat2 = (b.latitude * Math.PI) / 180;
  const deltaLat = ((b.latitude - a.latitude) * Math.PI) / 180;
  const deltaLon = ((b.longitude - a.longitude) * Math.PI) / 180;
  const hav =
    Math.sin(deltaLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(deltaLon / 2) ** 2;

  return 2 * earthRadiusMiles * Math.asin(Math.sqrt(hav));
}

function project(referenceLatitude, candidate) {
  const milesPerDegreeLatitude = 69;
  const milesPerDegreeLongitude = 69.172 * Math.cos((referenceLatitude * Math.PI) / 180);
  return {
    x: candidate.longitude * milesPerDegreeLongitude,
    y: candidate.latitude * milesPerDegreeLatitude,
  };
}

function distanceToSegmentMiles(candidate, start, end) {
  const referenceLatitude = (candidate.latitude + start.latitude + end.latitude) / 3;
  const p = project(referenceLatitude, candidate);
  const a = project(referenceLatitude, start);
  const b = project(referenceLatitude, end);
  const dx = b.x - a.x;
  const dy = b.y - a.y;

  if (dx === 0 && dy === 0) return milesBetween(candidate, start);

  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

export function distanceToRouteMiles(candidate, geometry) {
  if (!isValidPoint(candidate) || !geometry?.length) return Number.POSITIVE_INFINITY;
  const points = geometry.map(([longitude, latitude]) => point(latitude, longitude));
  let nearest = Number.POSITIVE_INFINITY;

  for (let index = 1; index < points.length; index += 1) {
    nearest = Math.min(nearest, distanceToSegmentMiles(candidate, points[index - 1], points[index]));
  }

  return nearest;
}

function classifyIncident(text) {
  const lower = text.toLowerCase();
  if (/sig alert|full closure|hard closure|all lanes|closed|shut down/.test(lower)) {
    return { severity: "severe", penaltyMinutes: 14 };
  }
  if (/assist ct with maintenance|assist with construction|maintenance/.test(lower)) {
    return { severity: "notice", penaltyMinutes: 0 };
  }
  if (/1183|1179|1181|collision|inj|blocking|blkg|1125|traffic hazard/.test(lower)) {
    return { severity: "moderate", penaltyMinutes: 7 };
  }
  if (/debris|stalled|disabled|defective|hazard/.test(lower)) {
    return { severity: "minor", penaltyMinutes: 4 };
  }
  return { severity: "notice", penaltyMinutes: 2 };
}

export function parseChpKml(kml) {
  const incidents = [];
  const placemarkPattern = /<Placemark>([\s\S]*?)<\/Placemark>/gi;

  for (const placemark of kml.matchAll(placemarkPattern)) {
    const content = placemark[1];
    const coordinateText = content.match(/<coordinates>\s*([^<]+)\s*<\/coordinates>/i)?.[1];
    const [longitude, latitude] = (coordinateText || "").split(",").map(Number);
    const descriptionHtml = content.match(/<description><!\[CDATA\[([\s\S]*?)\]\]><\/description>/i)?.[1] || "";
    const id = descriptionHtml.match(/CHP Incident\s+([A-Z0-9]+)/i)?.[1] || "CHP";
    const title = decodeHtml(descriptionHtml.match(/<h2[^>]*>([\s\S]*?)<\/h2>/i)?.[1] || "CHP incident");
    const firstText = decodeHtml(descriptionHtml.match(/<p class="iw-text">([\s\S]*?)<\/p>/i)?.[1] || "");
    const location =
      firstText.replace(/^[A-Z][a-z]{2}\s+\d{1,2}\s+\d{4}\s+\d{1,2}:\d{2}\s*(?:AM|PM)\s*/i, "") ||
      firstText;
    const updatedRaw = decodeHtml(
      descriptionHtml.match(/Last updated:\s*<strong>([^<]+)<\/strong>\s*([^<]+)/i)?.slice(1).join(" ") || "",
    );
    const fullText = decodeHtml(descriptionHtml);
    const classification = classifyIncident(`${title} ${fullText}`);

    if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) continue;

    incidents.push({
      id,
      title,
      location,
      latitude,
      longitude,
      updatedRaw,
      ...classification,
      source: "QuickMap CHP",
    });
  }

  return incidents;
}

function parseLaneCount(value) {
  if (!value) return 0;
  if (/all/i.test(value)) return Number.POSITIVE_INFINITY;
  return value
    .split(",")
    .map((lane) => lane.trim())
    .filter(Boolean).length;
}

function classifyClosure(closure) {
  const closedLanes = parseLaneCount(closure.lanesClosed);
  const totalLanes = Number(closure.totalExistingLanes) || 1;
  const isFull =
    /full/i.test(closure.typeOfClosure || "") ||
    /all/i.test(closure.lanesClosed || "") ||
    closedLanes >= totalLanes;
  const isMainline = /mainline/i.test(closure.facility || "");
  const closedFraction = isFull ? 1 : Math.min(1, closedLanes / totalLanes);
  const reportedDelay = Number(closure.estimatedDelay?.match(/\d+/)?.[0]);

  if (Number.isFinite(reportedDelay)) {
    return {
      severity: reportedDelay >= 15 ? "severe" : reportedDelay >= 6 ? "moderate" : "minor",
      penaltyMinutes: Math.min(20, Math.max(2, reportedDelay)),
    };
  }

  if (isFull) {
    return { severity: "severe", penaltyMinutes: isMainline ? 16 : 9 };
  }
  if (closedFraction >= 0.5) {
    return { severity: "moderate", penaltyMinutes: isMainline ? 9 : 5 };
  }
  return { severity: "minor", penaltyMinutes: isMainline ? 4 : 2 };
}

export function parseLaneClosures(payload) {
  return (payload.data || [])
    .map((item) => item.lcs)
    .filter(Boolean)
    .map(({ index, location, closure }) => {
      const begin = location?.begin || {};
      const end = location?.end || {};
      const beginPoint = point(begin.beginLatitude, begin.beginLongitude);
      const endPoint = point(end.endLatitude, end.endLongitude);
      const startAt = parseEpoch(closure?.closureTimestamp?.closureStartEpoch);
      const endAt = parseEpoch(closure?.closureTimestamp?.closureEndEpoch);
      const classification = classifyClosure(closure || {});

      return {
        id: index,
        route: begin.beginRoute || end.endRoute || "Unknown",
        direction: location?.travelFlowDirection || "",
        location:
          begin.beginLocationName && end.endLocationName
            ? `${begin.beginLocationName} to ${end.endLocationName}`
            : begin.beginLocationName || end.endLocationName || begin.beginNearbyPlace || "District 7",
        facility: closure?.facility || "",
        closureType: closure?.typeOfClosure || "",
        workType: closure?.typeOfWork || "",
        lanesClosed: closure?.lanesClosed || "",
        totalExistingLanes: toNumber(closure?.totalExistingLanes),
        startAt,
        endAt,
        begin: isValidPoint(beginPoint) ? beginPoint : null,
        end: isValidPoint(endPoint) ? endPoint : null,
        ...classification,
        source: "Caltrans LCS D7",
      };
    });
}

function nearestDistanceForEvent(event, geometry) {
  const distances = [];
  if (isValidPoint(event)) distances.push(distanceToRouteMiles(event, geometry));
  if (isValidPoint(event.begin)) distances.push(distanceToRouteMiles(event.begin, geometry));
  if (isValidPoint(event.end)) distances.push(distanceToRouteMiles(event.end, geometry));

  if (event.begin && event.end) {
    distances.push(
      distanceToRouteMiles(
        {
          latitude: (event.begin.latitude + event.end.latitude) / 2,
          longitude: (event.begin.longitude + event.end.longitude) / 2,
        },
        geometry,
      ),
    );
  }

  return distances.length ? Math.min(...distances) : Number.POSITIVE_INFINITY;
}

function eventDistanceWeight(distanceMiles) {
  if (distanceMiles <= 0.35) return 1;
  if (distanceMiles <= 1) return 0.75;
  if (distanceMiles <= 2.5) return 0.45;
  return 0;
}

function routeIsRelevant(route) {
  return RELEVANT_CLOSURE_ROUTES.has(String(route || "").toUpperCase());
}

function closureRelevantAt(closure, now) {
  if (!closure.startAt || !closure.endAt) return false;
  const start = new Date(closure.startAt).getTime();
  const end = new Date(closure.endAt).getTime();
  const current = now.getTime();
  const nextSixHours = current + 6 * 3600000;

  return end >= current && start <= nextSixHours;
}

export function buildTrafficSnapshot({ route, incidents, closures, now = new Date(), sourceStatus = {} }) {
  const geometry = route.geometry || FALLBACK_ROUTE.geometry;
  const nearbyIncidentCandidates = incidents
    .map((incident) => ({
      ...incident,
      distanceMiles: nearestDistanceForEvent(incident, geometry),
    }))
    .filter((incident) => incident.penaltyMinutes > 0 && incident.distanceMiles <= 2.5)
    .sort((a, b) => a.distanceMiles - b.distanceMiles);

  const nearbyIncidents = [];
  for (const incident of nearbyIncidentCandidates) {
    const duplicate = nearbyIncidents.some((kept) => {
      const sameKind = kept.title.toLowerCase() === incident.title.toLowerCase();
      const closeBy = milesBetween(kept, incident) <= 0.18;
      return sameKind && closeBy;
    });
    if (!duplicate) nearbyIncidents.push(incident);
    if (nearbyIncidents.length >= 8) break;
  }

  const nearbyClosures = closures
    .filter((closure) => closureRelevantAt(closure, now) && routeIsRelevant(closure.route))
    .map((closure) => ({
      ...closure,
      distanceMiles: nearestDistanceForEvent(closure, geometry),
    }))
    .filter((closure) => {
      const isMainline = /mainline/i.test(closure.facility || "");
      return closure.distanceMiles <= (isMainline ? 2.5 : 1.25);
    })
    .sort((a, b) => {
      if (b.penaltyMinutes !== a.penaltyMinutes) return b.penaltyMinutes - a.penaltyMinutes;
      return a.distanceMiles - b.distanceMiles;
    })
    .slice(0, 12);

  const incidentPenaltyMinutes = Math.min(
    14,
    Math.round(
      nearbyIncidents.reduce(
        (total, incident) => total + incident.penaltyMinutes * eventDistanceWeight(incident.distanceMiles),
        0,
      ),
    ),
  );
  const closurePenaltyMinutes = Math.min(
    14,
    Math.round(
      nearbyClosures.reduce(
        (total, closure) => total + closure.penaltyMinutes * eventDistanceWeight(closure.distanceMiles),
        0,
      ),
    ),
  );
  const eventPenaltyMinutes = Math.min(24, incidentPenaltyMinutes + closurePenaltyMinutes);
  const timeOfDayMultiplier = trafficMultiplier(now, TIME_ZONE);
  const eventMultiplier = eventPenaltyMinutes / Math.max(1, route.baseMinutes);
  const multiplier = Math.min(2.05, Math.max(1.0, timeOfDayMultiplier + eventMultiplier));
  const modeledSpeedRatio = Number((1 / multiplier).toFixed(2));
  const confidence = Math.max(
    40,
    Math.min(
      82,
      42 +
        (route.source === "live" ? 14 : 0) +
        (sourceStatus.incidents === "ok" ? 12 : 0) +
        (sourceStatus.closures === "ok" ? 12 : 0) +
        Math.min(8, nearbyIncidents.length * 2 + nearbyClosures.length),
    ),
  );

  return {
    airport: "LAX",
    corridor: "Los Angeles Central Library to LAX",
    fetchedAt: now.toISOString(),
    route: {
      source: route.source,
      baseMinutes: Number(route.baseMinutes.toFixed(1)),
      distanceMiles: Number(route.distanceMiles.toFixed(1)),
    },
    multiplier: Number(multiplier.toFixed(2)),
    timeOfDayMultiplier: Number(timeOfDayMultiplier.toFixed(2)),
    eventPenaltyMinutes,
    incidentPenaltyMinutes,
    closurePenaltyMinutes,
    speedRatio: {
      observed: null,
      modeled: modeledSpeedRatio,
      source: "time-of-day plus open incidents and closures",
    },
    pems: {
      configured: false,
      speedRatio: null,
      note: "Caltrans PeMS usually requires an authenticated account; this prototype leaves a slot for that feed.",
    },
    confidence,
    incidents: nearbyIncidents.map((incident) => ({
      id: incident.id,
      title: incident.title,
      location: incident.location,
      latitude: Number(incident.latitude.toFixed(6)),
      longitude: Number(incident.longitude.toFixed(6)),
      severity: incident.severity,
      penaltyMinutes: incident.penaltyMinutes,
      distanceMiles: Number(incident.distanceMiles.toFixed(2)),
      source: incident.source,
    })),
    closures: nearbyClosures.map((closure) => ({
      id: closure.id,
      route: closure.route,
      direction: closure.direction,
      location: closure.location,
      facility: closure.facility,
      closureType: closure.closureType,
      lanesClosed: closure.lanesClosed,
      totalExistingLanes: closure.totalExistingLanes,
      startAt: closure.startAt,
      endAt: closure.endAt,
      severity: closure.severity,
      penaltyMinutes: closure.penaltyMinutes,
      distanceMiles: Number(closure.distanceMiles.toFixed(2)),
      source: closure.source,
    })),
    sourceStatus,
    sources: {
      route: OSRM_URL,
      incidents: CHP_KML_URL,
      closures: LCS_D7_URL,
    },
  };
}

async function fetchJson(url) {
  const response = await fetch(url, { headers: { Accept: "application/json" } });
  if (!response.ok) throw new Error(`${url} returned HTTP ${response.status}`);
  return response.json();
}

async function fetchText(url) {
  const response = await fetch(url, { headers: { Accept: "text/plain, application/vnd.google-earth.kml+xml" } });
  if (!response.ok) throw new Error(`${url} returned HTTP ${response.status}`);
  return response.text();
}

async function loadRoute() {
  const data = await fetchJson(OSRM_URL);
  const route = data.routes?.[0];
  if (!route) throw new Error("OSRM did not return a route");

  return {
    source: "live",
    baseMinutes: route.duration / 60,
    distanceMiles: route.distance / 1609.344,
    geometry: route.geometry.coordinates,
  };
}

async function refresh() {
  const now = new Date();
  const sourceStatus = {};

  let route = FALLBACK_ROUTE;
  try {
    route = await loadRoute();
    sourceStatus.route = "ok";
  } catch (error) {
    sourceStatus.route = `fallback: ${error.message}`;
  }

  let incidents = [];
  try {
    incidents = parseChpKml(await fetchText(CHP_KML_URL));
    sourceStatus.incidents = "ok";
  } catch (error) {
    sourceStatus.incidents = `unavailable: ${error.message}`;
  }

  let closures = [];
  try {
    closures = parseLaneClosures(await fetchJson(LCS_D7_URL));
    sourceStatus.closures = "ok";
  } catch (error) {
    sourceStatus.closures = `unavailable: ${error.message}`;
  }

  const snapshot = buildTrafficSnapshot({ route, incidents, closures, now, sourceStatus });
  await mkdir(new URL("../data/", import.meta.url), { recursive: true });
  await writeFile(OUTPUT_PATH, `${JSON.stringify(snapshot, null, 2)}\n`, "utf8");
  console.log(
    `Saved LAX traffic: x${snapshot.multiplier}, ${snapshot.incidents.length} incidents, ${snapshot.closures.length} closures`,
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  refresh().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}
