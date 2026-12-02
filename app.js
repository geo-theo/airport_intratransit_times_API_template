import { AIRPORTS } from "./airports.js";
import { calculateDeparture, securitySnapshotFresh } from "./calculator.js";

const sampleTime = Date.now();
let state = createTrip(AIRPORTS.LAX);
const elements = {};

function byId(id) {
  return document.getElementById(id);
}

function createTrip(airport) {
  const fiveMinutes = 5 * 60000;
  return {
    airport,
    flights: airport.flights.map((flight) => {
      const departure = sampleTime + flight.offsetHours * 3600000;
      return { ...flight, departure: new Date(Math.ceil(departure / fiveMinutes) * fiveMinutes) };
    }),
    selectedFlight: 0,
    route: { ...airport.fallbackRoute, source: "fallback", geometry: null },
    security: airport.securitySnapshot ? undefined : null,
    traffic: null,
    weatherForecast: null,
    refresh: null,
  };
}

function timeFormatter(options = {}) {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: state.airport.timeZone,
    ...options,
  });
}

function localDay(date) {
  const parts = timeFormatter({ year: "numeric", month: "numeric", day: "numeric" }).formatToParts(date);
  const { year, month, day } = Object.fromEntries(parts.map(({ type, value }) => [type, Number(value)]));
  return Date.UTC(year, month - 1, day) / 86400000;
}

function formatFlightDay(date, today) {
  const daysAhead = localDay(date) - today;
  if (daysAhead === 0) return "Today";
  if (daysAhead === 1) return "Tomorrow";
  return timeFormatter({ weekday: "short" }).format(date);
}

function renderFlightOptions() {
  const today = localDay(new Date());
  elements.flightOptions.innerHTML = state.flights
    .map(
      (flight, index) => `
        <button
          class="flight-option"
          type="button"
          data-flight-index="${index}"
          aria-pressed="${index === state.selectedFlight}"
        >
          <span>${formatFlightDay(flight.departure, today)}</span>
          <strong>${timeFormatter({ hour: "numeric", minute: "2-digit" }).format(flight.departure)}</strong>
        </button>
      `,
    )
    .join("");
}

function selectedFlight() {
  return state.flights[state.selectedFlight];
}

function renderSelectedFlight() {
  const flight = selectedFlight();
  elements.airlineBadge.textContent = flight.code;
  elements.flightTitle.textContent = `${flight.airline} ${flight.number} to ${flight.destination}`;
  const concourse = state.airport.concourseLabel || "Terminal";
  elements.flightDetails.textContent = `${concourse} ${flight.terminal}, Gate ${flight.gate}`;
  elements.flightTime.textContent = timeFormatter({ hour: "numeric", minute: "2-digit" }).format(
    flight.departure,
  );
}

function modeValue() {
  return document.querySelector('input[name="travel-mode"]:checked')?.value || "rideshare";
}

function weatherFor(date) {
  const forecast = state.weatherForecast;
  if (!forecast?.hourly?.time?.length) return forecast?.current || null;

  let closestIndex = 0;
  let closestDistance = Number.POSITIVE_INFINITY;
  forecast.hourly.time.forEach((time, index) => {
    const forecastTime = typeof time === "number" ? new Date(time * 1000) : new Date(time);
    const distance = Math.abs(forecastTime.getTime() - date.getTime());
    if (distance < closestDistance) {
      closestIndex = index;
      closestDistance = distance;
    }
  });

  return {
    temperature: forecast.hourly.temperature_2m[closestIndex],
    precipitationProbability: forecast.hourly.precipitation_probability[closestIndex],
    rain: forecast.hourly.rain[closestIndex],
    windSpeed: forecast.hourly.wind_speed_10m[closestIndex],
    source: "live",
  };
}

function selectedSecurity() {
  const snapshot = state.security;
  if (!snapshot?.checkpoints) return snapshot;

  const { checkpoint } = selectedFlight();
  const waits = snapshot.checkpoints[checkpoint];
  return waits ? { ...waits, observedAt: snapshot.observedAt, checkpoint } : null;
}

function calculate(security) {
  const flight = selectedFlight();
  const approximateLeave = new Date(flight.departure.getTime() - 2.5 * 3600000);
  return calculateDeparture({
    flight,
    route: state.route,
    weather: weatherFor(approximateLeave),
    security,
    traffic: state.traffic,
    mode: modeValue(),
    precheck: elements.precheck.checked,
    checkedBag: elements.checkedBag.checked,
    risk: Number(elements.risk.value),
    now: new Date(),
    airport: state.airport,
  });
}

function formatCountdown(date) {
  const minutes = Math.round((date.getTime() - Date.now()) / 60000);
  if (minutes <= 0) return "leave now";

  const hours = Math.floor(minutes / 60);
  const remainder = minutes % 60;
  if (!hours) return `${remainder} min`;
  return `${hours} hr ${remainder} min`;
}

function timelineItems(result) {
  const airport = state.airport;
  const roadBaseline = state.route.source === "live" ? "OSRM route" : "Stored route baseline";
  const trafficDetail = result.trafficWeight > 0 ? "cached Caltrans/CHP traffic" : "modeled traffic";
  const accessDetail = modeValue() === "parking" && airport.parkingAccessDetail
    ? airport.parkingAccessDetail
    : "Airport loop and terminal access";
  const securityDetail = result.securitySource === "official snapshot"
    ? "Official checkpoint snapshot"
    : "Time-of-day estimate";
  const labels = [
    ["road", `Drive to ${airport.code}`, `${roadBaseline} plus ${trafficDetail}`, "#f3c84b"],
    ["parking", "Park the car", airport.parkingDetail, "#8caaa0"],
    ["shuttle", airport.transfer?.name, "Wait and transfer from parking to the terminal", "#7ab8d5"],
    ["terminalAccess", "Reach the checkpoint", accessDetail, "#ff805d"],
    ["bagDrop", "Bag drop", "Airline counter processing", "#b191d1"],
    ["security", "Security", securityDetail, "#5cb084"],
    ["gateWalk", "Get to the gate", airport.gateDetail, "#7d8dd4"],
    ["boardingCutoff", "Boarding cutoff", "Be at the gate before doors close", "#c98b5c"],
    ["uncertainty", "Uncertainty margin", `${result.riskLabel} buffer style`, "#4f6156"],
  ];

  return labels
    .filter(([key]) => result.components[key] > 0)
    .map(
      ([key, title, detail, color]) => `
        <div class="timeline-item">
          <span class="timeline-dot" style="--dot-color:${color}"></span>
          <div class="timeline-copy">
            <strong>${title}</strong>
            <span>${detail}</span>
          </div>
          <span class="timeline-minutes">${result.components[key]} min</span>
        </div>
      `,
    )
    .join("");
}

function renderCalculation() {
  const security = selectedSecurity();
  const result = calculate(security);
  const leaveTime = result.leaveTime;
  const weather = weatherFor(new Date(selectedFlight().departure.getTime() - 2.5 * 3600000));
  const timeZoneLabel = timeFormatter({ timeZoneName: "short" })
    .formatToParts(leaveTime).find(({ type }) => type === "timeZoneName").value;

  elements.leaveTime.textContent = timeFormatter({
    hour: "numeric",
    minute: "2-digit",
  }).format(leaveTime);
  elements.leaveDate.textContent = `${timeFormatter({
    weekday: "long",
    month: "long",
    day: "numeric",
  }).format(leaveTime)} from downtown ${state.airport.city} · ${timeZoneLabel}`;
  elements.countdown.textContent = formatCountdown(leaveTime);
  elements.confidence.textContent = `${result.confidence}% signal confidence`;
  elements.totalBuffer.textContent = `${result.totalMinutes} min total`;
  elements.timeline.innerHTML = timelineItems(result);
  elements.routeDistance.textContent = `${state.route.distanceMiles.toFixed(1)} mi`;
  elements.roadBaseline.textContent = `${Math.round(state.route.baseMinutes)} min`;
  elements.trafficFactor.textContent = `x${result.multiplier.toFixed(2)}`;
  elements.riskLabel.textContent = result.riskLabel;
  renderSecuritySignal(security, result.securitySource);
  const expired = leaveTime.getTime() <= Date.now();
  const weatherNote = weather ? "Airport weather is included." : "Weather data is unavailable.";
  elements.answerNote.textContent = expired
    ? "The recommended departure time has passed. Choose a later sample flight or leave now."
    : `Plan to be at Gate ${selectedFlight().gate} 15 minutes before departure. ${weatherNote}`;
}

function renderRoute() {
  const { airport, route } = state;
  const { origin } = airport;
  const coordinates = route.geometry ?? [
    [origin.longitude, origin.latitude],
    [airport.longitude, airport.latitude],
  ];
  const trafficDescription = airport.trafficSnapshot
    ? "The traffic factor blends a time-of-day model with recent Caltrans and CHP snapshots when available."
    : "The traffic factor uses a time-of-day model.";
  const routeDescription = route.geometry
    ? "OSRM supplies the free-flow road route."
    : "The dashed line shows the approximate direction. Distance and time use a stored baseline.";
  elements.routeDisclaimer.textContent = `${routeDescription} ${trafficDescription}`;
  elements.routePath.classList.toggle("route-approximate", !route.geometry);

  const width = 420;
  const height = 180;
  const padding = 36;
  const longitudes = coordinates.map(([longitude]) => longitude);
  const latitudes = coordinates.map(([, latitude]) => latitude);
  const minLon = Math.min(...longitudes);
  const maxLon = Math.max(...longitudes);
  const minLat = Math.min(...latitudes);
  const maxLat = Math.max(...latitudes);
  const lonScale = Math.cos(((minLat + maxLat) / 2) * Math.PI / 180);
  const lonRange = (maxLon - minLon) * lonScale;
  const latRange = maxLat - minLat;
  const scale = Math.min((width - padding * 2) / (lonRange || 1), (height - padding * 2) / (latRange || 1));
  const centerLon = (minLon + maxLon) / 2;
  const centerLat = (minLat + maxLat) / 2;

  const points = coordinates.map(([longitude, latitude]) => ({
    x: width / 2 + (longitude - centerLon) * lonScale * scale,
    y: height / 2 - (latitude - centerLat) * scale,
  }));

  elements.routePath.setAttribute(
    "d",
    points.map((point, index) => `${index ? "L" : "M"}${point.x.toFixed(1)} ${point.y.toFixed(1)}`).join(" "),
  );

  const start = points[0];
  const end = points.at(-1);
  elements.routeStart.setAttribute("cx", start.x);
  elements.routeStart.setAttribute("cy", start.y);
  elements.routeEnd.setAttribute("cx", end.x);
  elements.routeEnd.setAttribute("cy", end.y);

  elements.routeStartLabel.setAttribute("x", start.x);
  elements.routeStartLabel.setAttribute("y", start.y - 13);
  elements.routeEndLabel.setAttribute("x", end.x);
  elements.routeEndLabel.setAttribute("y", end.y + 22);
}

function setSourceType(element, text, type) {
  element.textContent = text;
  element.className = `source-type ${type}`;
}

async function fetchJson(url, trip) {
  const signal = AbortSignal.any([trip.refresh.signal, AbortSignal.timeout(8000)]);
  const response = await fetch(url, { signal, cache: "no-store" });
  if (!response.ok) throw new Error(`Request failed with ${response.status}`);
  return response.json();
}

async function loadRoute(trip) {
  const { airport } = trip;
  const { origin } = airport;
  const coordinates = `${origin.longitude},${origin.latitude};${airport.longitude},${airport.latitude}`;
  const url = `https://router.project-osrm.org/route/v1/driving/${coordinates}?overview=full&geometries=geojson`;

  try {
    const data = await fetchJson(url, trip);
    if (state !== trip) return;
    const route = data.routes?.[0];
    const geometry = route?.geometry?.coordinates;
    if (!geometry || geometry.length < 2 ||
        !Number.isFinite(route?.duration) || !Number.isFinite(route?.distance)) {
      throw new Error("No usable route returned");
    }

    state.route = {
      baseMinutes: route.duration / 60,
      distanceMiles: route.distance / 1609.344,
      source: "live",
      geometry,
    };
    renderRoute();
    setSourceType(elements.routeSourceType, "Live", "live");
    elements.routeSignalDetail.textContent = `${state.route.distanceMiles.toFixed(
      1,
    )} mi route refreshed just now`;
  } catch {
    if (state !== trip) return;
    const hasPreviousRoute = trip.route.source === "live";
    setSourceType(elements.routeSourceType, "Fallback", "fallback");
    elements.routeSignalDetail.textContent = hasPreviousRoute
      ? "Using the last route returned by OSRM"
      : `Using the stored downtown-to-${airport.code} baseline`;
  }

  renderCalculation();
}

async function loadWeather(trip) {
  const { airport } = trip;
  const params = new URLSearchParams({
    latitude: String(airport.latitude),
    longitude: String(airport.longitude),
    current: "temperature_2m,precipitation,wind_speed_10m",
    hourly: "temperature_2m,precipitation_probability,rain,wind_speed_10m",
    forecast_days: "3",
    temperature_unit: "fahrenheit",
    wind_speed_unit: "mph",
    timezone: airport.timeZone,
    timeformat: "unixtime",
  });

  try {
    const data = await fetchJson(`https://api.open-meteo.com/v1/forecast?${params}`, trip);
    if (state !== trip) return;
    state.weatherForecast = {
      ...data,
      current: {
        temperature: data.current.temperature_2m,
        precipitationProbability: data.current.precipitation > 0 ? 70 : 10,
        rain: data.current.precipitation,
        windSpeed: data.current.wind_speed_10m,
        source: "live",
      },
    };

    setSourceType(elements.weatherSourceType, "Live", "live");
    elements.weatherSignalDetail.textContent = `${Math.round(
      data.current.temperature_2m,
    )} F, ${data.current.precipitation > 0 ? "precipitation" : "dry"}, winds ${Math.round(
      data.current.wind_speed_10m,
    )} mph`;
  } catch {
    if (state !== trip) return;
    state.weatherForecast = null;
    setSourceType(elements.weatherSourceType, "Fallback", "fallback");
    elements.weatherSignalDetail.textContent = "Weather unavailable; no delay added";
  }

  renderCalculation();
}

function relativeAge(date) {
  const minutes = Math.max(0, Math.round((Date.now() - date.getTime()) / 60000));
  if (minutes < 2) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  return `${hours} hr ago`;
}

function snapshotFresh(fetchedAt, maxAgeMinutes) {
  if (!fetchedAt) return false;
  return Date.now() - new Date(fetchedAt).getTime() <= maxAgeMinutes * 60000;
}

function renderSecuritySignal(security, estimateSource) {
  const sourceType = elements.securitySourceType;
  const detail = elements.securitySignalDetail;

  if (security === undefined) {
    setSourceType(sourceType, "Loading", "model");
    detail.textContent = "Loading official snapshot";
    return;
  }

  if (!security) {
    setSourceType(sourceType, "Modeled", "model");
    detail.textContent = state.airport.securitySnapshot
      ? "Official wait unavailable. Using the time-of-day estimate."
      : "Time-of-day checkpoint estimate";
    return;
  }

  const age = relativeAge(new Date(security.observedAt));
  const checkpoint = security.checkpoint ? `Checkpoint ${security.checkpoint} · ` : "";
  if (!securitySnapshotFresh(security)) {
    setSourceType(sourceType, "Stale", "fallback");
    detail.textContent = `${checkpoint}Updated ${age}. Using the time-of-day estimate.`;
    return;
  }

  const selectedWait = elements.precheck.checked ? security.precheckMinutes : security.generalMinutes;
  const hasSelectedWait = Number.isFinite(selectedWait);
  setSourceType(sourceType, hasSelectedWait ? "Snapshot" : "Modeled", hasSelectedWait ? "snapshot" : "model");
  const general = Number.isFinite(security.generalMinutes) ? `${security.generalMinutes} min general` : "General modeled";
  const precheck = Number.isFinite(security.precheckMinutes) ? `${security.precheckMinutes} min PreCheck` : "PreCheck modeled";
  const horizonNote = hasSelectedWait && estimateSource === "model" ? " · modeled for this flight" : "";
  detail.textContent = `${checkpoint}${general} · ${precheck} · updated ${age}${horizonNote}`;
}

async function loadSecurity(trip) {
  try {
    const data = await fetchJson(`${trip.airport.securitySnapshot}?ts=${Date.now()}`, trip);
    if (state !== trip) return;
    if (data.airport !== trip.airport.code) throw new Error("Security snapshot airport mismatch");
    const observedAt = data.checkpoints ? data.sourceUpdatedAt : data.fetchedAt;
    if (!Number.isFinite(Date.parse(observedAt))) throw new Error("Invalid security snapshot timestamp");
    state.security = { ...data, observedAt };
  } catch {
    if (state !== trip) return;
    state.security = null;
  }

  renderCalculation();
}

async function loadTraffic(trip) {
  try {
    const data = await fetchJson(`${trip.airport.trafficSnapshot}?ts=${Date.now()}`, trip);
    if (state !== trip) return;
    if (data.airport !== trip.airport.code) throw new Error("Traffic snapshot airport mismatch");
    state.traffic = data;
    const fetchedAt = new Date(data.fetchedAt);
    const ageMinutes = Math.max(0, (Date.now() - fetchedAt.getTime()) / 60000);

    if (ageMinutes > 90) {
      setSourceType(elements.trafficSourceType, "Stale", "fallback");
      elements.trafficSignalDetail.textContent = `Snapshot ${relativeAge(
        fetchedAt,
      )}; using time-of-day model until refreshed`;
    } else {
      setSourceType(elements.trafficSourceType, "Snapshot", "snapshot");
      elements.trafficSignalDetail.textContent = `${data.incidents?.length || 0} CHP incident(s), ${
        data.closures?.length || 0
      } closure(s); x${data.multiplier.toFixed(2)} snapshot; ${relativeAge(fetchedAt)}`;
    }
  } catch {
    if (state !== trip) return;
    state.traffic = null;
    setSourceType(elements.trafficSourceType, "Modeled", "model");
    elements.trafficSignalDetail.textContent = "Open traffic snapshot unavailable; using time-of-day model";
  }

  renderCalculation();
}

async function refreshSignals() {
  const trip = state;
  if (trip.refresh) return;
  trip.refresh = new AbortController();
  elements.refreshData.classList.add("loading");
  elements.refreshData.disabled = true;

  const requests = [loadRoute(trip), loadWeather(trip)];
  if (trip.airport.securitySnapshot) requests.push(loadSecurity(trip));
  if (trip.airport.trafficSnapshot) requests.push(loadTraffic(trip));
  await Promise.allSettled(requests);
  if (state !== trip) return;

  const readyCount = [
    state.route.source === "live",
    state.weatherForecast?.current?.source === "live",
    securitySnapshotFresh(state.security),
    snapshotFresh(state.traffic?.fetchedAt, 90),
  ].filter(Boolean).length;
  elements.headerSignalText.textContent = `${readyCount} of ${requests.length} data sources ready`;
  elements.refreshData.classList.remove("loading");
  elements.refreshData.disabled = false;
  trip.refresh = null;
}

function selectFlight(index) {
  state.selectedFlight = Number(index);
  renderFlightOptions();
  renderSelectedFlight();
  renderCalculation();
}

function renderAirport() {
  const { airport } = state;
  elements.airportSelect.value = airport.code;
  elements.flightAirport.textContent = `${airport.code} prototype`;
  elements.originName.textContent = airport.origin.name;
  elements.originAddress.textContent = airport.origin.address;
  elements.routeTitle.textContent = `Downtown to ${airport.code}`;
  elements.routeMap.setAttribute("aria-label", `Route from ${airport.origin.name} to ${airport.name}`);
  elements.routeEndLabel.textContent = airport.code;
  elements.securitySignal.textContent = `${airport.code} security`;
  elements.parkingLabel.textContent = airport.parkingLabel || "Economy parking";
  elements.headerSignalText.textContent = "Refreshing data sources";

  setSourceType(elements.routeSourceType, "Loading", "live");
  elements.routeSignalDetail.textContent = "Contacting OSRM";
  setSourceType(elements.weatherSourceType, "Loading", "live");
  elements.weatherSignalDetail.textContent = "Contacting Open-Meteo";
  setSourceType(elements.trafficSourceType, airport.trafficSnapshot ? "Loading" : "Modeled", "model");
  elements.trafficSignalDetail.textContent = airport.trafficSnapshot
    ? "Loading open traffic snapshot"
    : "Time-of-day driving estimate";

  elements.airportSources.replaceChildren(...airport.sources.map(([label, url]) => {
    const link = document.createElement("a");
    link.href = url;
    link.textContent = label;
    return link;
  }));

  renderFlightOptions();
  renderSelectedFlight();
  renderRoute();
  renderCalculation();
}

function bindEvents() {
  elements.airportSelect.addEventListener("change", () => {
    const airport = AIRPORTS[elements.airportSelect.value];
    if (airport === state.airport) return;
    state.refresh?.abort();
    state = createTrip(airport);
    renderAirport();
    refreshSignals();
  });

  elements.flightOptions.addEventListener("click", (event) => {
    const button = event.target.closest("[data-flight-index]");
    if (button) selectFlight(button.dataset.flightIndex);
  });

  elements.randomFlight.addEventListener("click", () => {
    const otherFlightCount = state.flights.length - 1;
    const nextIndex = (state.selectedFlight + 1 + Math.floor(Math.random() * otherFlightCount)) % state.flights.length;
    selectFlight(nextIndex);
  });

  document.querySelectorAll('input[name="travel-mode"]').forEach((input) => {
    input.addEventListener("change", renderCalculation);
  });
  elements.precheck.addEventListener("change", renderCalculation);
  elements.checkedBag.addEventListener("change", renderCalculation);
  elements.risk.addEventListener("input", renderCalculation);
  elements.refreshData.addEventListener("click", refreshSignals);

  setInterval(() => {
    if (!document.hidden) renderCalculation();
  }, 60000);
}

function cacheElements() {
  [
    "airport-select",
    "flight-airport",
    "origin-name",
    "origin-address",
    "flight-options",
    "random-flight",
    "airline-badge",
    "flight-title",
    "flight-details",
    "flight-time",
    "parking-label",
    "precheck",
    "checked-bag",
    "risk",
    "risk-label",
    "leave-time",
    "leave-date",
    "countdown",
    "confidence",
    "answer-note",
    "total-buffer",
    "timeline",
    "route-distance",
    "road-baseline",
    "traffic-factor",
    "route-title",
    "route-map",
    "route-disclaimer",
    "route-path",
    "route-start",
    "route-end",
    "route-start-label",
    "route-end-label",
    "route-source-type",
    "route-signal-detail",
    "security-signal",
    "security-source-type",
    "security-signal-detail",
    "weather-source-type",
    "weather-signal-detail",
    "traffic-source-type",
    "traffic-signal-detail",
    "refresh-data",
    "header-signal-text",
    "airport-sources",
  ].forEach((id) => {
    elements[id.replace(/-([a-z])/g, (_, letter) => letter.toUpperCase())] = byId(id);
  });
}

function init() {
  cacheElements();
  elements.airportSelect.replaceChildren(...Object.values(AIRPORTS).map((airport) =>
    new Option(`${airport.code} · ${airport.city}`, airport.code),
  ));
  renderAirport();
  bindEvents();
  refreshSignals();
}

init();
