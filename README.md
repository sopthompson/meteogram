# Ensemble Meteogram

A static, installable weather tool for exploring forecast uncertainty. It compares several global ensemble prediction systems and renders either a traditional fan meteogram or side-by-side box–whisker plots.

## Views

**Overview** answers three questions: what is likely, how sure is it, and what is still open.

- A headline and short summary, written from the ensemble members. They always cover the next week.
- Rain in the next hour, from radar. It shows when rain should start or stop, how heavy it could be, and how likely it is.
- One timeline for temperature, chance of rain and wind. Shading gets paler as the forecasts spread out. Switch it to one line per model, or to every forecast.
- A day list. Solid temperature bars show the middle forecast and faded ends show the 10–90% range. Open a day for times of day and for what each model says.

**Explore** holds the full charts, scenarios, pressure patterns, day cards and data table. History and seasonal data always open here. Models, units, history and export are in **Settings**.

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

## How the overview decides what to say

The logic is in `insight.mjs`. It has no display code, and each model has equal weight.

- **Temperature change.** For each hour, it compares the mean of the next 24 hours with the mean of the previous 24 hours. Whole days cancel the daily cycle. A change of 4 °C or more in the all-model mean is reported. Each member is then timed separately.
- **Timing.** If the models' middle times are 6 hours or more apart, the summary names each model. Otherwise it gives a range when the 10–90% spread is 12 hours or more.
- **Rain.** The overview treats three questions separately: whether it rains, when, and how much. A day counts as wet from 0.4 mm, the same limit as the "light rain" type, or from the threshold in Settings if that is higher. Timeline bars use the threshold for each 1, 3 or 6-hour period. Explore applies the threshold to a single hour.

## Rain in the next hour

`nowcast.mjs` holds the logic and `radar.js` loads and draws it.

- **Source.** The last hour of radar comes from [RainViewer](https://www.rainviewer.com/api.html), at 10-minute steps. It is free for personal use only. The app rounds the place to 0.1° in these requests.
- **Motion.** The app compares each picture with the one before it to find how the rain moved, then carries the latest pictures forward.
- **Chance.** It runs 90 versions with slightly different motion, position, starting picture and strength. The chance is the share with at least 0.1 mm an hour.
- **Limits.** It cannot foresee showers that form or die out. Where no radar covers the place, the app says so. Radar older than 35 minutes is not used.

### Radar loop

The map under the next-hour forecast plays the last 30 minutes of radar, then the next hour in 10-minute steps. The forecast steps use the same 90 versions as the next-hour chart: colour shows how heavy the rain would be, and it fades as fewer versions have rain there. Grey marks places where the rain is unknown, because it would come from outside the radar picture. With reduced motion switched on, the loop waits for you to press play.

The map is drawn from [Natural Earth](https://www.naturalearthdata.com/) (public domain). `tools/build-map.mjs` cuts it into the tiles in `map/`.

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

## Install on an iPhone

Open the published site in Safari. Tap **Share**, then **Add to Home Screen**. The app opens without the browser bars and starts at the last place you used in it.

## Structure

- `index.html` — semantic application shell
- `styles.css` — responsive presentation
- `app.js` — API, state, interaction and canvas rendering
- `overview.js` — headline, timeline and day list
- `insight.mjs` — testable logic that turns members into statements
- `radar.js` — radar loading and next-hour chart
- `nowcast.mjs` — testable radar decoding, motion and next-hour chance
- `loop.js` / `map.mjs` — animated radar map, and its testable map helpers
- `lib.mjs` — model definitions and testable statistics/data helpers
- `sw.js` / `manifest.webmanifest` — installable offline shell
- `test/` — Node test suite

## Data interpretation

Forecasts come from the [Open-Meteo Ensemble API](https://open-meteo.com/en/docs/ensemble-api). Model output is natively produced at varying intervals; Open-Meteo may interpolate it to an hourly time series. The control member is drawn separately and is not included in perturbed-member quantiles.

History explicitly requests ERA5. Reanalysis combines a numerical model with observations to reconstruct past conditions; it is not a direct station observation record and generally has several days of latency.

Forecast data is cached for one hour in IndexedDB. When a refresh fails, an older cached response can be displayed and is clearly marked stale.

## Licence and use

Underlying ECMWF open data is CC-BY-4.0. Open-Meteo's free API is intended for non-commercial use; review its current terms before commercial deployment. This project is forecast guidance, not an official meteorological warning service.
