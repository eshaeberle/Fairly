# Fairly

Fairly compares estimated Madrid Taxi, PideTaxi, Freenow Taxi, Cabify, Uber and Bolt fares for trips between selected Madrid landmarks. Choose pickup and destination in the planner. The comparison draws the route while preparing fares, then lets you pick a ride and sort by cheapest or fastest.

## Code guide

| File | What it does |
| --- | --- |
| `index.html`, `results.html` | Define the planner and comparison screens. Their element IDs are shared with the scripts. |
| `css/style.css` | Defines the mobile-first layout, selected states, map markers, and reduced-motion behavior. |
| `js/app.js` | Transfers trip inputs through the URL, coordinates route loading, and updates the fare list, sort order, and provider action. |
| `js/places.js` | Defines the Madrid landmarks used by route requests and price lookups. |
| `js/map.js` | Draws the Leaflet map and route, loads the optional traffic overlays, and exports route GeoJSON. |
| `js/prices.js` | Matches trip conditions to workbook prices and derives the Madrid Taxi and PideTaxi estimates. |
| `js/weather.js` | Requests current or forecast pickup weather and maps it to a workbook scenario. |
| `server.py`, `START-FAIRLY.command` | Run the local preview. The server serves the app and proxies TomTom and city traffic requests. The launcher starts it on macOS. |
| `scripts/import_pricing.py` | Validates Excel's saved values and regenerates the pricing snapshot. |
| `fairly.webmanifest` | Sets the installed name, start page, scope, standalone display, colors, and icons. It uses standard JSON. |
| `data/`, `vendor/` | Store the generated data snapshots and prebuilt dependencies. |

## Run locally

Open `index.html` in a recent browser for the basic demo. The saved routes, Madrid overview and pricing work offline. Detailed OpenStreetMap streets appear after the visible tiles load. Fairly keeps the overview and route visible when tiles stall or fail. The bundled overview uses [OpenStreetMap data under ODbL](https://www.openstreetmap.org/copyright), via [OpenFreeMap](https://openfreemap.org/) and [OpenMapTiles](https://openmaptiles.org/).

For the local server, run `python3 server.py` from the Fairly folder and open `http://127.0.0.1:8080/`. The server also enables the optional Madrid municipal traffic layer. The macOS launcher `START-FAIRLY.command` starts the same local server.

## View on your phone

Connect your phone and Mac to the same Wi-Fi network. Find the Mac's IPv4 address in **System Settings → Wi-Fi → Details → TCP/IP**. Run `env -u TOMTOM_API_KEY python3 server.py --host YOUR_MAC_IP --port 8081` from the Fairly folder, then open the printed address in the phone's browser. Keep the Mac awake while previewing. This phone preview uses OSRM and saved routes. Press **Ctrl+C** in the server's terminal to close it.

To add Fairly to an iPhone Home Screen, open the planner in Safari and use **Share → Add to Home Screen**. If an earlier Fairly shortcut uses a letter icon, remove that shortcut and add the page again to pick up the branded icon.

## Test TomTom traffic routing

1. Sign in to MyTomTom. Under **Keys → API & SDK Keys**, copy your key and check that its **Products** include **Routing API** for Orbis Maps. For the road traffic overlay, also enable the **Traffic API** for Orbis Maps. [TomTom key setup](https://docs.tomtom.com/platform/documentation/my-tomtom/how-to-get-a-tomtom-api-key)
2. From the Fairly folder, run `python3 server.py --tomtom`. Paste the key at the hidden Terminal prompt and press Enter. The key stays with the running server and clears when it stops. An existing `TOMTOM_API_KEY` environment variable also works with `python3 server.py`.
3. Keep the server running and open `http://127.0.0.1:8080/`. Select **Leave now** and compare IE Tower → IE María de Molina. **Routing → TomTom traffic** confirms that TomTom calculated the route with traffic enabled.

The `file://` preview skips the local routing server. **OSRM** and **Saved OSRM** indicate fallback routing. Open **Traffic & map details** for the reason. A future Madrid departure is passed to TomTom when available. Under **Traffic & map details**, turn on **Show TomTom road traffic** to load vector tiles for the visible Madrid area. The separate Madrid City Council sensor layer provides map context. Restart a previously running Fairly server after updating the project.

[Orbis v2 Calculate Route](https://docs.tomtom.com/routing-api/documentation/tomtom-orbis-maps/v2/calculate-route) · [Orbis v2 Vector Flow Tiles](https://docs.tomtom.com/traffic-api/documentation/tomtom-orbis-maps/v2/traffic-flow/vector-flow-tiles)

## Pricing inputs

The predictions read `data/pricing-db.js`, an offline snapshot of the workbook’s `Price_DB` sheet. The import includes 13,440 fare rows covering all 20 directional routes between the five Madrid stops. Fairly matches the trip, departure day and time band in Europe/Madrid, weather and event setting. It ranks options by expected fare and shows the workbook’s saved range where available. For Freenow departures from 1 January 2027 it shows the workbook’s future expected fare.

Open-Meteo provides pickup weather and forecast data. Automatic weather chooses the workbook’s dry, rain, or heavy rain/storm category. Choose a weather override or mark a major event in the trip planner. Either setting can be changed on the results page to recalculate fares. Fairly uses the dry scenario with a visible notice if the forecast is unavailable or out of range. The forecast affects fare selection. The map shows TomTom or OSRM routing and the fare screen shows the workbook’s modelled distance and drive time. Pickup times are illustrative.

The workbook models Freenow Taxi. Madrid Taxi and PideTaxi are additional point estimates derived from its taxi meter. For metered trips, the street/rank price removes the workbook’s €1.60 typical booking pickup amount and €0.80 Freenow fee. PideTaxi keeps the modeled pickup and removes the Freenow fee. Neither option has a pickup-time estimate. The Fastest sort places options with unknown pickup times after options with total-time estimates.

All three taxi options use the same flat fare on routes the workbook marks as eligible. The map and fare cards do not quote a provider's actual price. App logos come from the group’s Logos folder. [Madrid taxi tariffs](https://www.madrid.es/portales/munimadrid/es/Aparcamientos-Residentes/Taxi/?idCapitulo=11086871&vgnextchannel=a0c6fa8136ab4410VgnVCM2000000c205a0aRCRD&vgnextoid=4813dc0bffa41110VgnVCM1000000b205a0aRCRD) · [PideTaxi terms](https://pidetaxi.es/legal/)

### Refresh the workbook snapshot

From the Fairly folder, run `python3 scripts/import_pricing.py` after saving updated `Price_DB` rows in the workbook. The default source is `../Madrid ride pricing database.xlsx`. If needed, install `openpyxl` into your Python environment for this import. You can also pass a workbook path as the first argument. The running site reads the new snapshot after reload. The forecast and main app run without Python packages.

[Open-Meteo Weather Forecast API](https://open-meteo.com/en/docs) · [Madrid holiday calendar 2027](https://www.madrid.es/portales/munimadrid/es/Inicio/Actividad-economica-y-hacienda/Empresa-y-comercio/Direcciones-y-telefonos/Calendario-oficial-laboral-y-de-dias-inhabiles-y-festivos-2027-para-Madrid/?vgnextchannel=ed0c6d5ef88fe410VgnVCM1000000b205a0aRCRD&vgnextfmt=default&vgnextoid=f67c646ba5011a10VgnVCM100000891ecb1aRCRD)

The original 12 directional routes, saved sensor readings, Leaflet, and Proj4 came from the Fairly Map Team Handoff. Eight additional directional airport routes were saved from OSRM for the offline demo.
