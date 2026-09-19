# Depart By

A dependency-free GitHub Pages prototype that estimates the latest recommended
time to leave downtown Los Angeles for a sample flight at LAX.

## What it uses

- **OSRM** for the current road route, distance, geometry, and free-flow travel
  time.
- **Open-Meteo** for current and forecast weather at LAX.
- **LAX's official wait-time page** for a security snapshot refreshed by a
  scheduled GitHub Action.
- **Caltrans CWWP2 and QuickMap/CHP** for a cached LAX corridor traffic snapshot
  with nearby CHP incidents and District 7 lane closures.
- **Local models** for time-of-day traffic, airport-loop congestion, economy
  parking shuttles, terminal walking, bag drop, and uncertainty.

The interface labels each input as live, a snapshot, or modeled. OSRM does not
provide live traffic, so this prototype never presents the traffic adjustment
as live data.

## Run locally

The app uses ES modules, so serve it over HTTP rather than opening `index.html`
directly:

```powershell
python -m http.server 8000
```

Then open `http://localhost:8000`.

Run the calculation and parser tests with:

```powershell
npm test
```

Refresh the checked-in LAX security snapshot with:

```powershell
node scripts/refresh-lax-data.mjs
```

If LAX blocks or changes the wait-time page, the script preserves the previous
snapshot, records `sourceStatus: "fallback"` plus `lastRefreshError`, and exits
successfully so the scheduled deploy can continue.

Refresh the checked-in open traffic snapshot with:

```powershell
node scripts/refresh-lax-traffic.mjs
```

## Publish on GitHub Pages

1. Push the repository to GitHub.
2. In **Settings > Pages**, set **Source** to **GitHub Actions**.
3. Push to `main`, or run the **Deploy GitHub Pages** workflow manually.

The deployment workflow publishes the static repository. A second workflow
runs every 15 minutes, refreshes `data/lax-security.json` and
`data/traffic-lax.json` inside the workflow, and redeploys the site without
creating bot commits.

## Prototype assumptions

- Origin: Los Angeles Central Library, `630 W 5th St`.
- Airport: Los Angeles International Airport.
- Flights: three generated sample flights departing roughly 5-10 hours after
  the page loads.
- Security: LAX currently publishes TBIT values, used as an airport-level
  signal with small terminal adjustments.
- Traffic: historical time-of-day multiplier, not measured congestion.
- Open traffic snapshot: current CHP incidents and Caltrans District 7 lane
  closures near the OSRM route. It includes a PeMS speed-ratio slot, but PeMS is
  not enabled because it usually requires authenticated access.
- Gate walks and shuttle times: transparent local rules intended to be
  replaced by airport-specific operational feeds.

## Production follow-ups

For a production app, replace the public OSRM demo server with a hosted routing
provider or self-hosted instance, add a licensed traffic-speed feed, use
real flight status and airline cutoff data, and store airport topology in a
versioned graph rather than local constants.

## Sources

- [OSRM route API](https://project-osrm.org/docs/v5.24.0/api/#route-service)
- [Open-Meteo forecast API](https://open-meteo.com/en/docs)
- [Official LAX security wait times](https://www.flylax.com/wait-times)
- [Caltrans CWWP2](https://dot.ca.gov/programs/traffic-operations/traveler-information/cwwp)
- [Caltrans QuickMap FAQ](https://quickmap.dot.ca.gov/trafficMapFaq.html)
- [GitHub Pages custom workflows](https://docs.github.com/en/pages/getting-started-with-github-pages/using-custom-workflows-with-github-pages)
