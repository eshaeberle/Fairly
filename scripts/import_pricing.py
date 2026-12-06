#!/usr/bin/env python3
"""Read the workbook's saved model rows and update the browser pricing snapshot."""
import argparse
import json
import math
import os
from itertools import product
from pathlib import Path
from tempfile import NamedTemporaryFile

from openpyxl import load_workbook

# Map workbook labels to the stable identifiers used in Fairly's route data.
PLACES = {
    'IE Tower': 'tower',
    'IE María de Molina': 'molina',
    'Puerta de Alcalá': 'alcala',
    'Intercambiador de Moncloa': 'moncloa',
    'Madrid-Barajas Airport T4': 'airport',
}
PROVIDERS = {'Uber': 'uber', 'Cabify': 'cabify', 'Bolt': 'bolt', 'FreeNow': 'taxi'}
DAYS = ('Mon-Thu', 'Friday', 'Saturday', 'Sunday/Holiday')
WEATHER = ('Dry', 'Rain', 'Heavy rain/storm')
EVENTS = ('No event', 'Major event nearby')
TYPES = {
    'VTC dynamic (upfront)': 'vtc',
    'Taxi meter (T1)': 'taxi-day',
    'Taxi meter (T2)': 'taxi-night',
    'Taxi flat fare (Tarifa 4)': 'airport',
}
FARE_COLUMNS = ('Low (€)', 'Expected (€)', 'High (€)', 'Expected from 1 Jan 2027 (€)')
PROJECT = Path(__file__).resolve().parents[1]
FILENAME = 'Madrid ride pricing database.xlsx'


def number(row, field):
    # Formula cells must have a finite, positive numeric result saved in the workbook.
    value = row[field]
    if type(value) not in (int, float) or not math.isfinite(value) or value <= 0:
        raise ValueError(f'{field} must have a positive saved value')
    return value


def read_pricing(path):
    # Read cached values from Excel. This script does not evaluate formulas.
    workbook = load_workbook(path, read_only=True, data_only=True)
    try:
        # The Lists sheet defines the same hour boundaries the workbook calculator uses.
        bands = [(hour, name) for name, hour in workbook['Lists'].iter_rows(
            min_row=2, min_col=2, max_col=3, values_only=True
        ) if name is not None]
        if len(bands) != 7 or [hour for hour, _ in bands] != sorted({hour for hour, _ in bands}) or bands[0][0] != 0:
            raise ValueError('Lists must contain seven ordered time bands starting at midnight')
        if any(type(hour) is not int or not 0 <= hour < 24 for hour, _ in bands):
            raise ValueError('Time bands must start at a whole hour from 0 to 23')
        hours = {name: hour for hour, name in bands}
        if len(hours) != len(bands):
            raise ValueError('Time-band labels must be unique')
        rows = workbook['Price_DB'].values
        headers = next(rows)
        columns = ('Origin', 'Destination', 'App', 'Day type', 'Time band', 'Weather', 'Event',
                   'Road km', 'Pricing type', 'Est. minutes', *FARE_COLUMNS)
        for column in columns:
            if headers.count(column) != 1:
                raise ValueError(f'Price_DB must contain exactly one {column!r} column')
        # Select columns by header so their order in Excel can change.
        positions = {column: headers.index(column) for column in columns}
        routes = {}
        row_count = 0

        for excel_row, values in enumerate(rows, 2):
            if all(value is None for value in values):
                continue
            row = {column: values[index] for column, index in positions.items()}
            try:
                origin, destination = PLACES[row['Origin']], PLACES[row['Destination']]
                provider = PROVIDERS[row['App']]
                if (origin == destination or row['Day type'] not in DAYS or
                        row['Weather'] not in WEATHER or row['Event'] not in EVENTS):
                    raise ValueError('Unrecognized route or scenario')
                scenario_key = '|'.join((row['Day type'], str(hours[row['Time band']]), row['Weather'], row['Event']))
                km, minutes = number(row, 'Road km'), number(row, 'Est. minutes')
                low, expected, high, future = (number(row, field) for field in FARE_COLUMNS)
                if not low <= expected <= high:
                    raise ValueError('Expected fare must fall within the saved range')
                # Group one row per provider under its directional route and fare scenario.
                route = routes.setdefault(f'{origin}-{destination}', {'km': km, 'scenarios': {}})
                scenario = route['scenarios'].setdefault(scenario_key, {'minutes': minutes, 'fares': {}})
                if route['km'] != km or scenario['minutes'] != minutes:
                    raise ValueError('Route distance and scenario drive time must agree across providers')
                if provider in scenario['fares']:
                    raise ValueError('Duplicate provider for this route and scenario')
                scenario['fares'][provider] = {
                    'low': low, 'expected': expected, 'high': high, 'expected2027': future,
                    'kind': TYPES[row['Pricing type']],
                }
                row_count += 1
            except (KeyError, ValueError) as error:
                raise ValueError(f'Price_DB row {excel_row}: {error}') from error

        # Reject an incomplete snapshot before replacing the pricing file.
        all_routes = {f'{a}-{b}' for a, b in product(PLACES.values(), repeat=2) if a != b}
        all_scenarios = {'|'.join(fields) for fields in product(DAYS, map(str, hours.values()), WEATHER, EVENTS)}
        if set(routes) != all_routes:
            raise ValueError('Price_DB must contain every directional Madrid route')
        for pair, route in routes.items():
            if set(route['scenarios']) != all_scenarios:
                raise ValueError(f'{pair} is missing one or more pricing scenarios')
            if any(set(scenario['fares']) != set(PROVIDERS.values()) for scenario in route['scenarios'].values()):
                raise ValueError(f'{pair} has a scenario with missing providers')
        return {'source': path.name, 'rows': row_count, 'timeBands': bands, 'routes': routes}
    finally:
        workbook.close()


def main():
    # Default to the workbook beside the project, with an optional path override.
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('workbook', nargs='?', type=Path, default=PROJECT.parent / FILENAME)
    args = parser.parse_args()
    output = PROJECT / 'data' / 'pricing-db.js'
    try:
        data = read_pricing(args.workbook)
    except (OSError, KeyError, ValueError) as error:
        parser.exit(1, f'Pricing import failed: {error}\n')

    # A failed import keeps the previous snapshot available to the running app.
    with NamedTemporaryFile(mode='w', encoding='utf-8', dir=output.parent, delete=False) as temp:
        temp.write('/* Generated from the saved Price_DB sheet by scripts/import_pricing.py. */\n')
        temp.write('// Keyed by directional route, then scenario, then provider. js/prices.js reads this snapshot.\n')
        temp.write('window.FairlyPricingData = ' + json.dumps(data, ensure_ascii=False, separators=(',', ':')) + ';\n')
    os.chmod(temp.name, 0o644)
    os.replace(temp.name, output)
    print(f"Imported {data['rows']:,} fare rows across {len(data['routes'])} directional routes.")


if __name__ == '__main__':
    main()
