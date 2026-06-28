import { calculateDeparture } from "./calculator.js";

const TIME_ZONE = "America/Los_Angeles";
const ORIGIN = {
  name: "Los Angeles Central Library",
  latitude: 34.0505,
  longitude: -118.2551,
};
const AIRPORT = {
  name: "Los Angeles International Airport",
  latitude: 33.9416,
  longitude: -118.4085,
};

const state = {
  flights: buildFlights(),
  selectedFlight: 0,
  route: {
    baseMinutes: 34,
    distanceMiles: 18.5,
    source: "fallback",
    geometry: null,
  },
  security: null,
  traffic: null,
  weatherForecast: null,
  loading: false,
};

const elements = {};

function byId(id) {
  return document.getElementById(id);
}

function roundToFiveMinutes(date) {
  const result = new Date(date);
  result.setSeconds(0, 0);
  result.setMinutes(Math.ceil(result.getMinutes() / 5) * 5);
  return result;
}

function buildFlights() {
  const now = Date.now();
  const definitions = [
    {
      airline: "American",
      code: "AA",
      number: "2034",
      destination: "Dallas",
      airport: "DFW",
      terminal: "4",
      gate: "46B",
      walkMinutes: 11,
      offsetHours: 5.3,
    },
    {
      airline: "Delta",
      code: "DL",
      number: "447",
      destination: "Seattle",
      airport: "SEA",
      terminal: "3",
      gate: "25B",
      walkMinutes: 15,
      offsetHours: 7.1,
    },
    {
      airline: "United",
      code: "UA",
      number: "1238",
      destination: "Denver",
      airport: "DEN",
      terminal: "7",
      gate: "72B",
      walkMinutes: 13,
      offsetHours: 9.4,
    },
  ];

  return definitions.map((flight) => ({
    ...flight,
    departure: roundToFiveMinutes(new Date(now + flight.offsetHours * 3600000)),
  }));
}

function timeFormatter(options = {}) {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: TIME_ZONE,
    ...options,
  });
}

function formatFlightDay(date) {
  const today = timeFormatter({ year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
  const flightDay = timeFormatter({ year: "numeric", month: "2-digit", day: "2-digit" }).format(date);
  const tomorrow = timeFormatter({ year: "numeric", month: "2-digit", day: "2-digit" }).format(
    new Date(Date.now() + 86400000),
  );

  if (flightDay === today) return "Today";
  if (flightDay === tomorrow) return "Tomorrow";
  return timeFormatter({ weekday: "short" }).format(date);
}

function renderFlightOptions() {
  elements.flightOptions.innerHTML = state.flights
    .map(
      (flight, index) => `
        <button
          class="flight-option"
          type="button"
          data-flight-index="${index}"
          aria-pressed="${index === state.selectedFlight}"
        >
          <span>${formatFlightDay(flight.departure)}</span>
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
  elements.flightDetails.textContent = `Terminal ${flight.terminal}, Gate ${flight.gate}`;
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

function calculate() {
  const flight = selectedFlight();
  const approximateLeave = new Date(flight.departure.getTime() - 2.5 * 3600000);
  return calculateDeparture({
    flight,
    route: state.route,
    weather: weatherFor(approximateLeave),
    security: state.security,
    traffic: state.traffic,
    mode: modeValue(),
    precheck: elements.precheck.checked,
    checkedBag: elements.checkedBag.checked,
    risk: Number(elements.risk.value),
    now: new Date(),
    timeZone: TIME_ZONE,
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
  const roadDetail =
    result.trafficSource === "Caltrans/CHP snapshot"
      ? "OSRM plus cached Caltrans/CHP traffic"
      : "OSRM route plus modeled traffic";
  const labels = [
    ["road", "Drive to LAX", roadDetail, "#f3c84b"],
    ["parking", "Park the car", "Economy garage entry and parking", "#8caaa0"],
    ["shuttle", "Parking shuttle", "Wait, board, and transfer to terminal", "#7ab8d5"],
    ["terminalAccess", "Reach the checkpoint", "Airport loop and curb congestion", "#ff805d"],
    ["bagDrop", "Bag drop", "Airline counter processing", "#b191d1"],
    ["security", "Security", `${result.securitySource} estimate`, "#5cb084"],
    ["gateWalk", "Walk to the gate", "Terminal and gate-distance model", "#7d8dd4"],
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
  const result = calculate();
  const leaveTime = result.leaveTime;
  const weather = weatherFor(new Date(selectedFlight().departure.getTime() - 2.5 * 3600000));

  elements.leaveTime.textContent = timeFormatter({
    hour: "numeric",
    minute: "2-digit",
  }).format(leaveTime);
  elements.leaveDate.textContent = `${timeFormatter({
    weekday: "long",
    month: "long",
    day: "numeric",
  }).format(leaveTime)} from downtown Los Angeles`;
  elements.countdown.textContent = formatCountdown(leaveTime);
  elements.confidence.textContent = `${result.confidence}% signal confidence`;
  elements.totalBuffer.textContent = `${result.totalMinutes} min total`;
  elements.timeline.innerHTML = timelineItems(result);
  elements.routeDistance.textContent = `${state.route.distanceMiles.toFixed(1)} mi`;
  elements.roadBaseline.textContent = `${Math.round(state.route.baseMinutes)} min`;
  elements.trafficFactor.textContent = `x${result.multiplier.toFixed(2)}`;
  elements.riskLabel.textContent = result.riskLabel;
  if (state.traffic?.fetchedAt && result.trafficSource === "Caltrans/CHP snapshot") {
    elements.trafficSignalDetail.textContent = `${state.traffic.incidents?.length || 0} CHP incident(s), ${
      state.traffic.closures?.length || 0
    } closure(s); x${state.traffic.multiplier.toFixed(2)} snapshot`;
  } else {
    elements.trafficSignalDetail.textContent = `${Math.round(
      (result.multiplier - 1) * 100,
    )}% time-of-day road uplift; ${result.riskLabel.toLowerCase()} uncertainty`;
  }

  const expired = leaveTime.getTime() <= Date.now();
  elements.answerNote.textContent = expired
    ? "The recommended departure time has passed. Choose a later sample flight or leave now."
    : `Plan to be at Gate ${selectedFlight().gate} 15 minutes before departure. Weather ${
        weather ? "and current airport signals are included" : "is using a conservative fallback"
      }.`;
}

function renderRouteGeometry(coordinates) {
  if (!coordinates?.length) return;

  const width = 420;
  const height = 180;
  const padding = 28;
  const longitudes = coordinates.map(([longitude]) => longitude);
  const latitudes = coordinates.map(([, latitude]) => latitude);
  const minLon = Math.min(...longitudes);
  const maxLon = Math.max(...longitudes);
  const minLat = Math.min(...latitudes);
  const maxLat = Math.max(...latitudes);
  const lonRange = maxLon - minLon || 1;
  const latRange = maxLat - minLat || 1;

  const points = coordinates.map(([longitude, latitude]) => ({
    x: padding + ((longitude - minLon) / lonRange) * (width - padding * 2),
    y: height - padding - ((latitude - minLat) / latRange) * (height - padding * 2),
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

  elements.routeStartLabel.setAttribute("x", Math.max(8, start.x - 12));
  elements.routeStartLabel.setAttribute("y", Math.max(14, start.y - 13));
  elements.routeEndLabel.setAttribute("x", Math.max(8, end.x - 8));
  elements.routeEndLabel.setAttribute("y", Math.min(176, end.y + 24));
}

function setSourceType(element, text, type) {
  element.textContent = text;
  element.className = `source-type ${type}`;
}

async function fetchWithTimeout(url, timeout = 8000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    const response = await fetch(url, { signal: controller.signal, cache: "no-store" });
    if (!response.ok) throw new Error(`Request failed with ${response.status}`);
    return response;
  } finally {
    clearTimeout(timer);
  }
}

async function loadRoute() {
  const coordinates = `${ORIGIN.longitude},${ORIGIN.latitude};${AIRPORT.longitude},${AIRPORT.latitude}`;
  const url = `https://router.project-osrm.org/route/v1/driving/${coordinates}?overview=full&geometries=geojson`;

  try {
    const response = await fetchWithTimeout(url);
    const data = await response.json();
    const route = data.routes?.[0];
    if (!route) throw new Error("No route returned");

    state.route = {
      baseMinutes: route.duration / 60,
      distanceMiles: route.distance / 1609.344,
      source: "live",
      geometry: route.geometry.coordinates,
    };
    renderRouteGeometry(state.route.geometry);
    setSourceType(elements.routeSourceType, "Live", "live");
    elements.routeSignalDetail.textContent = `${state.route.distanceMiles.toFixed(
      1,
    )} mi route refreshed just now`;
  } catch {
    setSourceType(elements.routeSourceType, "Fallback", "fallback");
    elements.routeSignalDetail.textContent = "Using stored downtown-to-LAX baseline";
  }

  renderCalculation();
}

async function loadWeather() {
  const params = new URLSearchParams({
    latitude: String(AIRPORT.latitude),
    longitude: String(AIRPORT.longitude),
    current: "temperature_2m,precipitation,wind_speed_10m",
    hourly: "temperature_2m,precipitation_probability,rain,wind_speed_10m",
    forecast_days: "3",
    temperature_unit: "fahrenheit",
    wind_speed_unit: "mph",
    timezone: TIME_ZONE,
    timeformat: "unixtime",
  });

  try {
    const response = await fetchWithTimeout(`https://api.open-meteo.com/v1/forecast?${params}`);
    const data = await response.json();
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

async function loadSecurity() {
  try {
    const response = await fetchWithTimeout(`./data/lax-security.json?ts=${Date.now()}`);
    const data = await response.json();
    state.security = data;
    const fetchedAt = new Date(data.fetchedAt);
    const ageMinutes = Math.max(0, (Date.now() - fetchedAt.getTime()) / 60000);

    if (ageMinutes > 150) {
      setSourceType(elements.securitySourceType, "Stale", "fallback");
      elements.securitySignalDetail.textContent = `Snapshot ${relativeAge(
        fetchedAt,
      )}; using time-of-day security model`;
    } else {
      setSourceType(elements.securitySourceType, "Snapshot", "snapshot");
      elements.securitySignalDetail.textContent = `${data.generalMinutes} min general, ${
        data.precheckMinutes
      } min PreCheck; ${relativeAge(fetchedAt)}`;
    }
  } catch {
    state.security = null;
    setSourceType(elements.securitySourceType, "Modeled", "model");
    elements.securitySignalDetail.textContent = "Official snapshot unavailable; using time-of-day model";
  }

  renderCalculation();
}

async function loadTraffic() {
  try {
    const response = await fetchWithTimeout(`./data/traffic-lax.json?ts=${Date.now()}`);
    const data = await response.json();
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
      } closure(s); ${relativeAge(fetchedAt)}`;
    }
  } catch {
    state.traffic = null;
    setSourceType(elements.trafficSourceType, "Modeled", "model");
    elements.trafficSignalDetail.textContent = "Open traffic snapshot unavailable; using time-of-day model";
  }

  renderCalculation();
}

async function refreshSignals() {
  if (state.loading) return;
  state.loading = true;
  elements.refreshData.classList.add("loading");
  elements.refreshData.disabled = true;

  await Promise.allSettled([loadRoute(), loadWeather(), loadSecurity(), loadTraffic()]);

  const liveCount = [
    state.route.source === "live",
    state.weatherForecast?.current?.source === "live",
    snapshotFresh(state.security?.fetchedAt, 150),
    snapshotFresh(state.traffic?.fetchedAt, 90),
  ].filter(Boolean).length;
  elements.headerSignal.innerHTML = `<span class="signal-dot"></span>${liveCount} of 4 signals ready`;
  elements.refreshData.classList.remove("loading");
  elements.refreshData.disabled = false;
  state.loading = false;
}

function selectFlight(index) {
  state.selectedFlight = Number(index);
  renderFlightOptions();
  renderSelectedFlight();
  renderCalculation();
}

function bindEvents() {
  elements.flightOptions.addEventListener("click", (event) => {
    const button = event.target.closest("[data-flight-index]");
    if (button) selectFlight(button.dataset.flightIndex);
  });

  elements.randomFlight.addEventListener("click", () => {
    const nextIndex = (state.selectedFlight + 1 + Math.floor(Math.random() * 2)) % state.flights.length;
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
    "flight-options",
    "random-flight",
    "airline-badge",
    "flight-title",
    "flight-details",
    "flight-time",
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
    "route-path",
    "route-start",
    "route-end",
    "route-start-label",
    "route-end-label",
    "route-source-type",
    "route-signal-detail",
    "security-source-type",
    "security-signal-detail",
    "weather-source-type",
    "weather-signal-detail",
    "traffic-source-type",
    "traffic-signal-detail",
    "refresh-data",
    "header-signal",
  ].forEach((id) => {
    elements[id.replace(/-([a-z])/g, (_, letter) => letter.toUpperCase())] = byId(id);
  });
}

function init() {
  cacheElements();
  renderFlightOptions();
  renderSelectedFlight();
  bindEvents();
  renderCalculation();
  refreshSignals();
}

init();
