# Depart By

A dependency-free GitHub Pages prototype that estimates the latest recommended
time to leave downtown for a sample flight. Choose LAX, DEN, PHX, DFW, SFO, or
SEA to switch the airport, sample origin, flight options, and local time zone.

## What it uses

- **OSRM** for the current road route, distance, geometry, and free-flow travel
  time.
- **Open-Meteo** for current and forecast weather at the selected airport.
- **Official LAX and SFO wait-time pages** for security snapshots refreshed by
  a scheduled GitHub Action.
- **Caltrans CWWP2 and QuickMap/CHP** for a cached LAX corridor traffic snapshot
  with nearby CHP incidents and District 7 lane closures.
- **Local models** for time-of-day traffic, airport-loop congestion, parking
  transfers, terminal walking, bag drop, and uncertainty.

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

Refresh the SFO checkpoint snapshot with:

```powershell
node scripts/refresh-sfo-data.mjs
```

The SFO script leaves the previous snapshot in place if the fetch or parser
fails. The planner uses the airport's published timestamp to decide when to
fall back to its model.

Refresh the checked-in open traffic snapshot with:

```powershell
node scripts/refresh-lax-traffic.mjs
```

## Publish on GitHub Pages

1. Push the repository to GitHub.
2. In **Settings > Pages**, set **Source** to **GitHub Actions**.
3. Push to `main`, or run the **Deploy GitHub Pages** workflow manually.

Pushes and scheduled runs use the same workflow. It runs the tests, refreshes
`data/lax-security.json`, `data/traffic-lax.json`, and `data/sfo-security.json`,
then uploads the site without creating bot commits. A separate job deploys
that upload and retries once after 30 seconds if deployment fails.

GitHub Actions schedules refreshes at minutes 7, 22, 37, and 52 of each hour.
GitHub can delay or skip scheduled runs. Check the deployed JSON timestamps
to determine how fresh the data is.

## Prototype assumptions

- **LAX** starts at Los Angeles Central Library. The security snapshot uses
  published TBIT waits as an airport-level signal with terminal adjustments.
  The traffic snapshot uses CHP incidents and Caltrans District 7 closures
  near the route. PeMS speed data requires separate access and is disabled.
- **DEN** starts at Denver Union Station. Parking models the East Economy
  shuttle, and sample gate times use DEN's published estimates.
- **PHX** starts at Phoenix City Hall. Parking models the PHX Sky Train from
  East Economy, with an extra stop for Terminal 3.
- **DFW** starts at Eddie Bernice Johnson Union Station in Dallas. Parking
  models the Remote South shuttle. The planner links to DFW's official wait
  map and uses modeled security times.
- **SFO** starts at San Francisco City Hall. Parking models the AirTrain Blue
  Line from Long-Term Parking. Checkpoint snapshots are matched to the sample
  flight and selected lane.
- **SEA** starts at Seattle City Hall. Parking models the walk from the airport
  garage via skybridge. The planner links to SEA's published forecasts and uses
  modeled security times.
- Each airport has three generated flights departing roughly 5–10 hours after
  page load. Traffic uses a time-of-day model at each airport, with LAX's
  recent incident and closure snapshots when available. DEN and PHX also link
  to the airport's wait information and use modeled security times.

Airport settings, sample flights, time zones, and source links live in
`airports.js`.

## Production follow-ups

For a production app, replace the public OSRM demo server with a hosted routing
provider or self-hosted instance, add a licensed traffic-speed feed, use
real flight status and airline cutoff data, and store airport topology in a
versioned graph rather than local constants.

## Sources

- [OSRM route API](https://project-osrm.org/docs/v5.24.0/api/#route-service)
- [Open-Meteo forecast API](https://open-meteo.com/en/docs)
- [Official LAX security wait times](https://www.flylax.com/wait-times)
- [DEN security and average gate times](https://www.flydenver.com/security/)
- [DEN airport parking](https://www.flydenver.com/parking-and-transportation/parking-lots/)
- [PHX official checkpoint waits](https://www.skyharbor.com/)
- [PHX Sky Train](https://www.skyharbor.com/ground-transportation/phx-sky-train/)
- [DFW checkpoint waits](https://www.dfwairport.com/security/)
- [DFW Remote parking shuttle](https://www.dfwairport.com/shuttles/remote/)
- [SFO checkpoint waits](https://www.flysfo.com/passengers/flight-info/security-wait-times)
- [SFO Long-Term Parking and AirTrain](https://www.flysfo.com/to-from/parking/long-term)
- [SEA checkpoint forecasts](https://www.portseattle.org/page/live-estimated-checkpoint-wait-times)
- [SEA parking garage](https://www.portseattle.org/sea/parking)
- [Caltrans CWWP2](https://dot.ca.gov/programs/traffic-operations/traveler-information/cwwp)
- [Caltrans QuickMap FAQ](https://quickmap.dot.ca.gov/trafficMapFaq.html)
- [GitHub Pages custom workflows](https://docs.github.com/en/pages/getting-started-with-github-pages/using-custom-workflows-with-github-pages)
