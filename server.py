#!/usr/bin/env python3
"""Local preview with a city traffic cache and server-side TomTom routing."""
import http.server
import json
import math
import os
from datetime import datetime, timezone
from urllib.parse import parse_qs, urlencode, urlsplit
import pathlib
import re
import subprocess
import threading
import time
import xml.etree.ElementTree as ET
from functools import partial

# Serve the project folder regardless of the terminal's working directory.
ROOT = pathlib.Path(__file__).resolve().parent
FEED = 'https://informo.madrid.es/informo/tmadrid/pm.xml'
MADRID_BOUNDS = (-3.76, 40.38, -3.58, 40.52)  # west, south, east, north
# Share one city feed cache across the server's request threads.
CACHE = {'body': None, 'time': 0}
LOCK = threading.Lock()

class Handler(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        # Revalidate app files so the phone picks up changes during development.
        path = getattr(self, 'path', '').split('?', 1)[0]
        if not path.startswith('/api/') and path.endswith(('/', '.html', '.js', '.css')):
            self.send_header('Cache-Control', 'no-cache')
        super().end_headers()

    def do_GET(self):
        # Handle Fairly's three API paths here and delegate static files to Python.
        url = urlsplit(self.path)
        if url.path == '/api/route':
            return self.get_route(parse_qs(url.query))
        tile = re.fullmatch(r'/api/tomtom/traffic/(1[2-5])/(\d{1,5})/(\d{1,5})', url.path)
        if tile:
            return self.get_tomtom_traffic(*map(int, tile.groups()))
        if url.path != '/api/traffic':
            return super().do_GET()
        try:
            # Refresh together after five minutes, and cache only validated city XML.
            with LOCK:
                if CACHE['body'] is None or time.monotonic() - CACHE['time'] > 300:
                    # Fixed URL, no shell or user-supplied upstream. curl uses normal TLS verification.
                    result = subprocess.run(['curl', '-fsSL', '--max-time', '12', FEED], capture_output=True, check=True)
                    root = ET.fromstring(result.stdout)
                    if root.tag != 'pms' or root.find('fecha_hora') is None:
                        raise ValueError('Invalid city feed')
                    CACHE.update(body=result.stdout, time=time.monotonic())
                body = CACHE['body']
            self.send_response(200)
            self.send_header('Content-Type', 'application/xml; charset=utf-8')
            self.send_header('Cache-Control', 'no-store')
            self.send_header('Content-Length', str(len(body)))
            self.end_headers()
            self.wfile.write(body)
        except (subprocess.SubprocessError, OSError, ValueError, ET.ParseError):
            self.send_error(502, 'City traffic feed unavailable; saved snapshot remains labelled in the UI.')

    def send_json(self, status, payload):
        return self.send_data(status, 'application/json; charset=utf-8', json.dumps(payload).encode())

    def send_data(self, status, content_type, body):
        # API replies describe the request or current traffic, so prevent caching.
        self.send_response(status)
        self.send_header('Content-Type', content_type)
        self.send_header('Cache-Control', 'no-store')
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def request_tomtom(self, path, params, product):
        # The browser adds this header on same-origin requests. No cross-origin access is enabled.
        if self.headers.get('X-Fairly-Route') != '1':
            self.send_json(400, {'error': 'Missing route header'})
            return None
        key = self.server.tomtom_key
        if not key:
            self.send_json(200, {'configured': False})
            return None
        url = f'https://api.tomtom.com{path}?{urlencode({**params, "key": key})}'
        try:
            # Keep the key and the upstream URL out of argv and out of the server logs.
            result = subprocess.run(['curl', '-q', '-sS', '--compressed', '--max-time', '4.5',
                                     '--write-out', '\n%{http_code}', '--config', '-'],
                                    input=f'url = "{url}"\n'.encode(), capture_output=True, check=True)
            body, _, status = result.stdout.rpartition(b'\n')
        except (subprocess.SubprocessError, OSError):
            body, status = b'', b''
        if status == b'200':
            return body
        if status in (b'401', b'403'):
            self.log_error('TomTom denied access. Check the key and its %s API access.', product)
            self.send_json(502, {'error': 'tomtom_access_denied'})
        elif status == b'429':
            self.log_error('TomTom rate limit reached. Check key usage in MyTomTom.')
            self.send_json(502, {'error': 'tomtom_rate_limited'})
        else:
            self.log_error('TomTom %s request unavailable.', product)
            self.send_json(502, {'error': 'tomtom_unavailable'})
        return None

    def get_route(self, query):
        # Request a traffic-aware car route from Orbis v2.
        params = {'apiVersion': 2, 'traffic': 'live', 'routeType': 'fastest',
                  'travelMode': 'car', 'routeRepresentation': 'polyline'}
        try:
            points = [tuple(map(float, item.split(','))) for item in query.get('points', [''])[0].split(':')]
            west, south, east, north = MADRID_BOUNDS
            if len(points) != 2 or points[0] == points[1]:
                raise ValueError
            if any(not (west <= lon <= east and south <= lat <= north) for lon, lat in points):
                raise ValueError
            if 'departAt' in query:
                departure = datetime.fromisoformat(query['departAt'][0].replace('Z', '+00:00'))
                if departure.tzinfo is None or departure <= datetime.now(timezone.utc):
                    raise ValueError
                params['departAt'] = departure.isoformat()
        except ValueError:
            return self.send_json(400, {'error': 'Invalid Madrid route or departure'})
        # The browser sends longitude first. TomTom's waypoint path uses latitude first.
        waypoints = ':'.join(f'{lat},{lon}' for lon, lat in points)
        body = self.request_tomtom(f'/maps/orbis/routing/calculateRoute/{waypoints}/json', params, 'Routing')
        if body is None:
            return
        try:
            # Normalize TomTom's legs and summary to the shape the browser route code uses.
            route = json.loads(body)['routes'][0]
            summary = route['summary']
            coords = [[point['longitude'], point['latitude']] for leg in route['legs'] for point in leg['points']]
            distance = summary['lengthInMeters']
            duration = summary['travelTimeInSeconds']
            if len(coords) < 2 or any(not math.isfinite(value) or value <= 0 for value in (distance, duration)):
                raise ValueError
            payload = {'geometry': {'type': 'LineString', 'coordinates': coords},
                       'distance': distance, 'duration': duration, 'delay': summary.get('trafficDelayInSeconds'),
                       'capturedAt': datetime.now(timezone.utc).isoformat()}
        except (ValueError, KeyError, IndexError, TypeError):
            self.log_error('TomTom returned an invalid route.')
            return self.send_json(502, {'error': 'tomtom_unavailable'})
        return self.send_json(200, payload)

    def get_tomtom_traffic(self, zoom, x, y):
        # Only pass through tiles that overlap the map's Madrid coverage.
        west, south, east, north = MADRID_BOUNDS
        # Convert the geographic bounds into tile coordinates at the requested zoom.
        scale = 2 ** zoom
        west_x, east_x = ((lon + 180) * scale / 360 for lon in (west, east))
        north_y, south_y = ((1 - math.asinh(math.tan(math.radians(lat))) / math.pi) * scale / 2
                            for lat in (north, south))
        if not (x < east_x and x + 1 > west_x and y < south_y and y + 1 > north_y):
            return self.send_json(404, {'error': 'Traffic tile outside Madrid'})
        body = self.request_tomtom(f'/maps/orbis/traffic/flow/vector/tile/{zoom}/{x}/{y}',
                                  {'apiVersion': 2}, 'Traffic')
        if body is not None:
            return self.send_data(200, 'application/vnd.mapbox-vector-tile', body)


if __name__ == '__main__':
    import argparse
    import getpass
    import ipaddress
    import warnings

    parser = argparse.ArgumentParser()
    parser.add_argument('--port', type=int, default=8080)
    parser.add_argument('--host', default='127.0.0.1', help='Local IPv4 address to bind to')
    parser.add_argument('--tomtom', action='store_true', help='Prompt for a TomTom Routing API key')
    args = parser.parse_args()
    # Bind to loopback or a specific private IPv4 address for the Wi-Fi preview.
    try:
        host = ipaddress.IPv4Address(args.host)
    except ipaddress.AddressValueError:
        parser.error('Use the Mac’s local IPv4 address for --host.')
    if not host.is_private or host.is_unspecified:
        parser.error('Use a specific private IPv4 address for --host.')
    key = os.environ.get('TOMTOM_API_KEY', '').strip()
    if args.tomtom:
        # Read the key without echoing it to the terminal or putting it in the command.
        try:
            with warnings.catch_warnings():
                warnings.simplefilter('error', getpass.GetPassWarning)
                key = getpass.getpass('TomTom API key (input hidden): ').strip()
        except (EOFError, getpass.GetPassWarning):
            parser.error('Run with --tomtom from an interactive Terminal window.')
        except KeyboardInterrupt:
            raise SystemExit(130)
        if not key:
            parser.error('Enter a TomTom API key to use --tomtom.')
    # Threading lets the browser fetch traffic tiles and static assets concurrently.
    server = http.server.ThreadingHTTPServer((str(host), args.port), partial(Handler, directory=str(ROOT)))
    server.tomtom_key = key
    print(f'Fairly: http://{host}:{server.server_port}/  (Ctrl+C to stop)', flush=True)
    print('TomTom key loaded. Open Fairly to test traffic routing.' if key else
          'TomTom key missing. Run again with --tomtom to enable traffic routing.', flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        server.server_close()
