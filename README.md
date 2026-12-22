# Ensemble Meteogram

A static, installable weather tool for exploring forecast uncertainty. It compares several global ensemble prediction systems and renders either a traditional fan meteogram or side-by-side box–whisker plots.

## Features

- ECMWF IFS and AIFS, NOAA GEFS, DWD ICON EPS and CMC GEPS
- Fan charts with 10–90% and 25–75% ranges, ensemble median and control run
- Comparative box–whisker charts (10–90% whiskers, interquartile box and median), shown at 3–12-hour intervals
- Optional combined multi-model boxes with equal weighting per forecasting system
- Temperature, precipitation, sustained wind and gusts, wind direction, cloud, pressure, snowfall and freezing level
- Configurable rain probability thresholds
- 48-hour, 7-day and 15-day views with synchronized pointer, touch and keyboard inspection
- Daily ensemble summaries, model selection and explicit primary-model control
- Weather-type chances on each day card: the share of members whose day is sunny, cloudy, light rain, rain, heavy rain or snow, plus frost and strong-gust chances
- Scenarios: members grouped by how temperature and rainfall develop, each with a percentage; select one to highlight its members on the charts
- Pressure patterns: the chance of each large-scale pattern (anticyclonic, cyclonic, or flow from each quarter) per day, from objective Lamb weather types
- Axes that fit the data on screen, with round ticks, a minimum span per variable and a time axis that adapts from hours to years
- Disambiguated place search, geolocation, a clickable global map, favourites and recents
- Metric, UK and US units; location-local or UTC display
- Shareable URLs, member-level CSV export and PNG export
- Explicit ERA5 reanalysis history mode
- Accessible data table, responsive layout, offline shell and stale-data fallback

Models retain their own ensemble distributions. Members from different forecasting centres are not pooled: fan mode shows the primary model distribution with peer medians, while box–whisker mode places the selected models alongside one another.

Combined box mode is an explicit exception: it constructs an equal-model-weight mixture by sampling the same quantile grid from each available model. This prevents larger ensembles from dominating simply because they contain more members. It is useful consensus guidance, not a calibrated grand ensemble.

The primary model supplies the fan distribution, daily cards, detailed tooltip and master time axis. Other selected models are comparison overlays in fan mode and peers in box mode.

## Weather types and scenarios

Both use every selected ensemble with at least five members. Each model has equal weight, so a large ensemble does not dominate.

- **Weather types.** Each member's local day gets one type from its rain total, snowfall and mean daytime cloud. The limits are in `TYPE_LIMITS` in `lib.mjs`. The percentage is the share of members with that type.
- **Scenarios.** Members are grouped with k-means on daily mean temperature and daily rain total, over the full days that all models cover in the selected range. The app shows two scenarios, or three when the third holds at least 10% of the weight and explains a real part of the spread. Names compare each scenario with the all-member average. The grouping uses a fixed seed, so the same data gives the same scenarios.

- **Pressure patterns.** The app fetches member sea-level pressure at 16 points, six-hourly. It types each member's daily mean field with the Jenkinson–Collison method (objective Lamb weather types). Places in or near the British Isles use the standard grid centred on 55°N 5°W. Other places between 30°N and 70°N use a grid centred on the place. The 27 types are grouped into seven patterns; a hybrid type such as anticyclonic-westerly counts half to each part.

These figures are raw member counts. They are not calibrated probabilities.

## Run locally

No build step is required. ES modules and the service worker do require an HTTP origin rather than opening `index.html` directly:

```sh
npm run serve
```

Open <http://localhost:8080>. Run the pure data/statistics tests with:

```sh
npm test
```

## Structure

- `index.html` — semantic application shell
- `styles.css` — responsive presentation
- `app.js` — API, state, interaction and canvas rendering
- `lib.mjs` — model definitions and testable statistics/data helpers
- `sw.js` / `manifest.webmanifest` — installable offline shell
- `test/` — Node test suite

## Data interpretation

Forecasts come from the [Open-Meteo Ensemble API](https://open-meteo.com/en/docs/ensemble-api). Model output is natively produced at varying intervals; Open-Meteo may interpolate it to an hourly time series. The control member is drawn separately and is not included in perturbed-member quantiles.

History explicitly requests ERA5. Reanalysis combines a numerical model with observations to reconstruct past conditions; it is not a direct station observation record and generally has several days of latency.

Forecast data is cached for one hour in IndexedDB. When a refresh fails, an older cached response can be displayed and is clearly marked stale.

## Licence and use

Underlying ECMWF open data is CC-BY-4.0. Open-Meteo's free API is intended for non-commercial use; review its current terms before commercial deployment. This project is forecast guidance, not an official meteorological warning service.
