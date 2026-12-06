/* Leaflet, OSRM and the saved-route workflow are based on Fairly's team handoff. */
(() => {
  const $ = id => document.getElementById(id);
  const places = FairlyPlaces;
  // Cache live routes by direction and departure for short repeat previews.
  const cache = new Map();
  const mapElement = $('map');
  const introDuration = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 680;
  const map = L.map(mapElement, {zoomControl: false, preferCanvas: true, scrollWheelZoom: false, fadeAnimation: false})
    .setView([40.448, -3.699], 12);
  L.control.zoom({position: 'topright'}).addTo(map);
  const osmCredit = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>';
  const overviewCredit = '&copy; <a href="https://openmaptiles.org/">OpenMapTiles</a>';
  const overviewData = window.FairlyMadridOverview;
  const overviewStyles = {
    river: {color: '#8bb6ce', weight: 3},
    minor: {color: '#cdd2c6', weight: 1},
    road: {color: '#aaa997', weight: 1.7},
    highway: {color: '#c2a983', weight: 2.4}
  };
  // Draw the bundled vector overview beneath the detailed street tiles.
  if (overviewData) {
    map.createPane('overview').style.zIndex = '190';
    L.geoJSON(overviewData, {
      pane: 'overview', interactive: false, attribution: overviewCredit,
      style: feature => overviewStyles[feature.properties.kind]
    }).addTo(map);
    mapElement.classList.add('map-has-overview');
  }
  // Keep the route above street and traffic tiles. SVG supports drawing the line in.
  map.createPane('route').style.zIndex = '450';
  const routeRenderer = L.svg({pane: 'route', padding: .35}) || L.canvas({pane: 'route', padding: .35});
  const tiles = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19, keepBuffer: 0, updateWhenIdle: true, className: 'map-tile',
    opacity: overviewData ? 0 : 1, attribution: osmCredit
  });
  const failedTiles = new Set();
  const tileWarning = $('tile-warning');
  let tileTimer;

  // Explain why the overview is showing after a failed or slow tile batch.
  function reportTileProblem() {
    tileWarning.textContent = overviewData ? 'Madrid overview · Detailed streets unavailable' :
      'Detailed streets unavailable · Route still shown';
    tileWarning.hidden = false;
  }

  // Reveal the detailed layer only when its visible tiles have loaded successfully.
  tiles.on('tileerror', event => failedTiles.add(event.tile));
  tiles.on('tileunload tileload', event => failedTiles.delete(event.tile));
  tiles.on('loading', () => {
    if (overviewData) tiles.setOpacity(0);
    tileWarning.hidden = true;
    clearTimeout(tileTimer);
    tileTimer = setTimeout(reportTileProblem, 1800);
  });
  tiles.on('load', () => {
    clearTimeout(tileTimer);
    if (failedTiles.size) reportTileProblem();
    else {
      tiles.setOpacity(1);
      tileWarning.hidden = true;
    }
  });
  tiles.addTo(map);
  const markers = L.layerGroup().addTo(map);
  const sensors = L.layerGroup();
  const tomtomCredit = '<a href="https://docs.tomtom.com/tomtom-orbis-maps/documentation/copyright">© TomTom</a>';
  const madrid = L.latLngBounds([40.38, -3.76], [40.52, -3.58]);
  const routingMessages = {
    tomtom: 'TomTom calculated this route with traffic enabled.',
    file: 'Open Fairly through its local server to use TomTom traffic routing.',
    missing: 'The Fairly server has no TomTom key. Start it with --tomtom.',
    tomtom_access_denied: 'TomTom denied access. Check your key’s Orbis Routing API access in MyTomTom.',
    tomtom_rate_limited: 'TomTom reached its request limit. Check usage in MyTomTom.',
    tomtom_unavailable: 'TomTom routing is unavailable. Check your connection and try again.'
  };
  let line, activeRoute, sensorRefreshTimer, roadTraffic, roadTrafficController;
  let trafficSnapshot, projection;
  // Cancel obsolete requests and guard against responses arriving out of order.
  let sequence = 0, controller;

  // Leaflet markers use latitude first. The shared place data uses longitude first.
  function pin(id, kind) {
    const place = places[id];
    const [lon, lat] = place.coords;
    const icon = L.divIcon({className: '', html: `<span class="route-pin ${kind === 'B' ? 'finish' : ''}">${kind}</span>`,
      iconSize: [30, 30], iconAnchor: [15, 15]});
    return L.marker([lat, lon], {icon, title: place.name, alt: place.name}).addTo(markers)
      .bindTooltip(place.short, {permanent: true, direction: 'top', offset: [0, -16], className: 'route-label'})
      .bindPopup(place.name + ' · Approximate location');
  }

  // Recalculate the viewport before fitting both pins and the entire road line.
  function fit() {
    if (!mapElement.clientWidth || !mapElement.clientHeight) return;
    map.invalidateSize({animate: false, debounceMoveend: true});
    if (!markers.getLayers().length) {
      map.setView([40.448, -3.699], 12);
      return;
    }
    const bounds = L.latLngBounds(markers.getLayers().map(marker => marker.getLatLng()));
    if (line) bounds.extend(line.getBounds());
    const side = Math.min(93, Math.floor(map.getSize().x * .26));
    map.fitBounds(bounds, {paddingTopLeft: [side, 45], paddingBottomRight: [side, 32], maxZoom: 15, animate: false});
  }

  // Replace the previous route, update its details and draw a high-contrast casing.
  function render(route, from, to, animate = false) {
    if (line) line.remove();
    line = null;
    markers.clearLayers();
    if (Object.hasOwn(places, from)) pin(from, 'A');
    if (to !== from && Object.hasOwn(places, to)) pin(to, 'B');
    if (activeRoute?.source === 'tomtom') map.attributionControl.removeAttribution(tomtomCredit);
    activeRoute = route ? {...route, from, to} : null;
    if (route) {
      const stroke = {pane: 'route', renderer: routeRenderer, interactive: false};
      const outline = L.geoJSON(route.geometry, {...stroke, style: {color: '#fff', weight: 9, opacity: .96}});
      const routePath = L.geoJSON(route.geometry, {...stroke, style: {color: '#173a56', weight: 5}});
      line = L.featureGroup([outline, routePath]).addTo(map);
      if (route.source === 'tomtom') map.attributionControl.addAttribution(tomtomCredit);
    }
    $('distance').textContent = route ? `${(route.distance / 1000).toFixed(1)} km` : '—';
    $('duration').textContent = route ? `${Math.max(1, Math.round(route.duration / 60))} min` : '—';
    $('route-source').textContent = route ? {tomtom: 'TomTom traffic', osrm: 'OSRM', saved: 'Saved OSRM'}[route.source] : '—';
    $('export').disabled = !route;
    fit();
    if (animate && introDuration && line) {
      // Normalize SVG path length so one CSS animation works for any trip distance.
      line.eachLayer(group => group.eachLayer(segment => {
        const path = segment.getElement?.();
        if (path) {
          path.setAttribute('pathLength', '1');
          path.style.animationDuration = `${introDuration}ms`;
          path.classList.add('map-route-reveal');
        }
      }));
    }
    window.dispatchEvent(new CustomEvent('fairly:route', {detail: activeRoute}));
  }

  // Abort the fetch when the caller cancels or the server takes too long to respond.
  function fetchWithTimeout(url, signal, milliseconds, headers) {
    const request = new AbortController();
    const cancel = () => request.abort();
    if (signal?.aborted) cancel();
    else signal?.addEventListener('abort', cancel, {once: true});
    const timeout = setTimeout(cancel, milliseconds);
    return fetch(url, {signal: request.signal, headers}).finally(() => {
      clearTimeout(timeout);
      signal?.removeEventListener('abort', cancel);
    });
  }

  // Project decoded traffic lines into this tile's pixels and color by relative speed.
  function drawRoadTile(canvas, coords, roads) {
    const context = canvas.getContext('2d');
    const origin = coords.scaleBy(L.point(canvas.width, canvas.height));
    context.lineWidth = 2.5;
    context.lineJoin = 'round';
    for (const {geometry, properties} of roads.features) {
      const speed = properties.relative_speed;
      context.strokeStyle = properties.road_closure ? '#92172d' : !Number.isFinite(speed) ? '#657782' :
        speed < 0.35 ? '#dd4935' : speed < 0.75 ? '#ab7507' : '#228057';
      const lines = geometry.type === 'LineString' ? [geometry.coordinates] : geometry.coordinates;
      context.beginPath();
      for (const points of lines) {
        points.forEach(([lon, lat], index) => {
          const pixel = map.project([lat, lon], coords.z).subtract(origin);
          if (index === 0) context.moveTo(pixel.x, pixel.y);
          else context.lineTo(pixel.x, pixel.y);
        });
      }
      context.stroke();
    }
  }

  // Request traffic tiles for the visible Madrid area through Fairly's local server.
  function startRoadTraffic() {
    const status = $('road-traffic-status');
    if (location.protocol === 'file:') {
      $('road-traffic-toggle').checked = false;
      status.textContent = 'Open Fairly through its local server to show TomTom road traffic.';
      return;
    }
    roadTrafficController = new AbortController();
    const {signal} = roadTrafficController;
    let loaded = false;
    const errors = {
      missing: routingMessages.missing,
      tomtom_access_denied: 'TomTom denied access. Check your key’s Orbis Traffic API access in MyTomTom.',
      tomtom_rate_limited: routingMessages.tomtom_rate_limited
    };
    const RoadTiles = L.GridLayer.extend({
      createTile(coords, done) {
        const canvas = document.createElement('canvas');
        const size = this.getTileSize();
        canvas.width = size.x;
        canvas.height = size.y;
        fetchWithTimeout(`/api/tomtom/traffic/${coords.z}/${coords.x}/${coords.y}`, signal, 6500,
          {'X-Fairly-Route': '1'}).then(async response => {
          if (!response.ok || !response.headers.get('Content-Type')?.startsWith('application/vnd.mapbox-vector-tile')) {
            const body = await response.json().catch(() => null);
            throw Error(errors[body?.configured === false ? 'missing' : body?.error] ?? 'TomTom road traffic is unavailable.');
          }
          const roads = FairlyTrafficTile.decode(await response.arrayBuffer(), coords);
          if (signal.aborted) return;
          drawRoadTile(canvas, coords, roads);
          done(null, canvas);
          if (roads.features.length) {
            loaded = true;
            $('road-traffic-legend').hidden = false;
            status.textContent = 'TomTom road speeds · Madrid';
          } else if (!loaded) status.textContent = 'No road traffic in this map area.';
        }).catch(error => {
          if (signal.aborted) return;
          done(error, canvas);
          if (!loaded) status.textContent = error.message;
        });
        return canvas;
      }
    });
    status.textContent = 'Loading TomTom road traffic…';
    roadTraffic = new RoadTiles({
      bounds: madrid, minZoom: 10, minNativeZoom: 12, maxNativeZoom: 15,
      noWrap: true, updateWhenIdle: true, keepBuffer: 0, attribution: tomtomCredit
    }).addTo(map);
  }

  // Reject malformed route geometry and metrics before using them on the map.
  function valid(route) {
    return route?.geometry?.type === 'LineString' && Array.isArray(route.geometry.coordinates) &&
      route.geometry.coordinates.length > 1 &&
      route.geometry.coordinates.every(point => Array.isArray(point) && point.length >= 2 &&
        Number.isFinite(point[0]) && Number.isFinite(point[1])) &&
      Number.isFinite(route.distance) && route.distance > 0 && Number.isFinite(route.duration) && route.duration > 0;
  }

  // Try TomTom first and fall back to OSRM while retaining TomTom's diagnostic status.
  async function fetchRoute(from, to, departure, signal) {
    const points = [places[from].coords, places[to].coords];
    let status = 'file';
    if (location.protocol !== 'file:') {
      status = 'tomtom_unavailable';
      const query = new URLSearchParams({points: points.map(point => point.join(',')).join(':')});
      if (departure) query.set('departAt', departure.toISOString());
      try {
        const response = await fetchWithTimeout(`/api/route?${query}`, signal, 5300, {'X-Fairly-Route': '1'});
        const route = await response.json();
        if (response.ok && valid(route)) return {route: {...route, source: 'tomtom'}, status: 'tomtom'};
        if (route?.configured === false) status = 'missing';
        else if (Object.hasOwn(routingMessages, route?.error)) status = route.error;
      } catch {
        if (signal.aborted) return {route: null, status};
      }
    }
    try {
      const coords = points.map(point => point.join(',')).join(';');
      const response = await fetchWithTimeout(`https://router.project-osrm.org/route/v1/driving/${coords}?overview=full&geometries=geojson&steps=false`, signal, 4200);
      if (response.ok) {
        const data = await response.json();
        if (data?.code === 'Ok' && valid(data.routes?.[0])) {
          return {route: {...data.routes[0], source: 'osrm', capturedAt: new Date().toISOString()}, status};
        }
      }
    } catch {
      // The caller can still display the saved route for the selected pair.
    }
    return {route: null, status};
  }

  // Show real saved geometry immediately, then upgrade to live routing when available.
  async function showRoute(from, to, departure, {animate = false} = {}) {
    const request = ++sequence;
    controller?.abort();
    $('routing-status').textContent = '';
    if (!Object.hasOwn(places, from) || !Object.hasOwn(places, to) || from === to) {
      render(null, from, to);
      return null;
    }
    const pair = `${from}-${to}`;
    const key = `${pair}:${departure?.toISOString() ?? 'now'}`;
    const snapshot = pair.includes('airport') ? window.FAIRLY_AIRPORT_ROUTES : window.FAIRLY_ROUTES;
    const savedRoute = snapshot?.routes[pair];
    const saved = valid(savedRoute) ? {...savedRoute, source: 'saved', capturedAt: savedRoute.capturedAt ?? snapshot.capturedAt} : null;
    const cached = cache.get(key);
    if (cached && Date.now() - cached.time < 300000) {
      render(cached.route, from, to, animate);
      $('routing-status').textContent = routingMessages[cached.status];
      return cached.route;
    }
    render(saved, from, to, animate);
    controller = new AbortController();
    const requestRoute = fetchRoute(from, to, departure, controller.signal);
    // Let the saved route finish drawing even when the network returns immediately.
    const intro = animate && saved && introDuration ? new Promise(resolve => setTimeout(resolve, introDuration)) : null;
    const [{route, status}] = await Promise.all([requestRoute, intro]);
    if (request !== sequence) return null;
    $('routing-status').textContent = routingMessages[status];
    if (route) {
      cache.set(key, {route, status, time: Date.now()});
      render(route, from, to, animate && !saved);
    }
    return route ?? saved;
  }

  // Load projection code and the saved sensor feed only when the sensor layer is used.
  function loadScript(path) {
    return new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = path;
      script.onload = resolve;
      script.onerror = reject;
      document.head.append(script);
    });
  }

  // Keep the handoff's valid-sensor filtering and timestamps. Sensor snapshots are display-only.
  function drawSensors(xml, source) {
    const doc = new DOMParser().parseFromString(xml, 'application/xml');
    const timestamp = doc.querySelector('fecha_hora')?.textContent.trim();
    if (!timestamp) throw Error('Missing sensor timestamp');
    const levels = ['Flowing', 'Slow', 'Queues', 'Congested'];
    const colors = ['#19856a', '#d4a12a', '#e1743e', '#bc4251'];
    sensors.clearLayers();
    for (const point of doc.querySelectorAll('pm')) {
      const read = tag => point.querySelector(tag)?.textContent.trim();
      const levelText = read('nivelServicio');
      const level = Number(levelText);
      const x = Number(read('st_x')?.replace(',', '.')), y = Number(read('st_y')?.replace(',', '.'));
      if (read('error') !== 'N' || !levelText || !levels[level] || !Number.isFinite(x) || !Number.isFinite(y)) continue;
      // Convert the city's UTM meters to the geographic coordinates Leaflet needs.
      const [lon, lat] = proj4('+proj=utm +zone=30 +ellps=GRS80 +units=m +no_defs', 'EPSG:4326', [x, y]);
      if (lat < 40.38 || lat > 40.50 || lon < -3.76 || lon > -3.64) continue;
      const popup = document.createElement('div');
      popup.textContent = `${read('descripcion') || 'Traffic sensor'} · ${levels[level]} · ${timestamp} Madrid`;
      L.circleMarker([lat, lon], {radius: 3, color: 'white', weight: 1, fillColor: colors[level], fillOpacity: .88})
        .bindPopup(popup).addTo(sensors);
    }
    $('traffic-status').textContent = `${source} · ${timestamp} (Madrid) · Madrid City Council`;
  }

  // Prefer the live city XML feed and label saved sensor readings when it is unavailable.
  async function refreshTraffic() {
    $('refresh').disabled = true;
    try {
      await (projection ??= loadScript('vendor/proj4.js'));
      if (location.protocol === 'file:') throw Error('Local server required');
      const response = await fetchWithTimeout('/api/traffic', null, 14000);
      if (!response.ok) throw Error('Feed unavailable');
      drawSensors(await response.text(), 'City feed observation');
    } catch {
      try {
        await (trafficSnapshot ??= loadScript('data/traffic.js'));
        drawSensors(FAIRLY_TRAFFIC.xml, 'Saved snapshot');
      } catch {
        $('traffic-status').textContent = 'City sensor data is unavailable.';
      }
    } finally {
      $('refresh').disabled = false;
    }
  }

  $('fit').addEventListener('click', fit);
  // Turning off TomTom traffic also cancels requests for any tiles still loading.
  $('road-traffic-toggle').addEventListener('change', event => {
    if (event.target.checked) {
      startRoadTraffic();
      return;
    }
    roadTrafficController?.abort();
    roadTraffic?.remove();
    $('road-traffic-status').textContent = '';
    $('road-traffic-legend').hidden = true;
  });
  $('refresh').addEventListener('click', refreshTraffic);
  // Poll the city feed every five minutes only while its sensor layer is enabled.
  $('traffic-toggle').addEventListener('change', event => {
    const visible = event.target.checked;
    $('refresh').hidden = !visible;
    $('traffic-legend').hidden = !visible;
    clearInterval(sensorRefreshTimer);
    if (visible) {
      sensors.addTo(map);
      refreshTraffic();
      sensorRefreshTimer = setInterval(refreshTraffic, 300000);
    } else {
      sensors.remove();
    }
  });
  // Save the active route as a GeoJSON feature with source attribution.
  $('export').addEventListener('click', () => {
    const {geometry, ...properties} = activeRoute;
    properties.attribution = activeRoute.source === 'tomtom' ? 'TomTom' : 'OSRM / OpenStreetMap contributors';
    const url = URL.createObjectURL(new Blob([JSON.stringify({type: 'Feature', properties, geometry}, null, 2)],
      {type: 'application/geo+json'}));
    const link = document.createElement('a');
    link.href = url;
    link.download = `fairly-${activeRoute.from}-${activeRoute.to}.geojson`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
  let resizeFrame;
  // Wait for layout before refitting after a resize or a restored browser tab.
  function refitAfterLayout() {
    cancelAnimationFrame(resizeFrame);
    resizeFrame = requestAnimationFrame(fit);
  }
  new ResizeObserver(refitAfterLayout).observe(mapElement);
  window.addEventListener('pageshow', event => {
    if (event.persisted) refitAfterLayout();
  });
  window.addEventListener('online', () => {
    if (!tileWarning.hidden) tiles.redraw();
  });
  window.FairlyMap = {showRoute, places, introDuration, getRoute: () => activeRoute};
})();
