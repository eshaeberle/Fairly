/* Scenario lookup for the saved Price_DB workbook rows. */
(() => {
  // A local public holiday uses the workbook's Sunday/Holiday scenario.
  const holidays = {
    2026: new Set(['01-01', '01-06', '04-02', '04-03', '05-01', '05-02', '05-15', '08-15',
      '10-12', '11-02', '11-09', '12-07', '12-08', '12-25']),
    2027: new Set(['01-01', '01-06', '03-19', '03-25', '03-26', '05-01', '05-15', '08-16',
      '10-12', '11-01', '11-09', '12-06', '12-08', '12-25'])
  };
  const timeFormatter = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/Madrid', month: '2-digit', day: '2-digit', year: 'numeric',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23', weekday: 'short'
  });
  // Pickup times here are illustrative. Provider links open their own sites.
  const providers = {
    taxi: {name: 'Freenow Taxi', logo: 'Freenow-logo.png', url: 'https://www.free-now.com/es/viaja/taxi/', pickup: 7},
    cabify: {name: 'Cabify', logo: 'cabify-logo.png', url: 'https://cabify.com/es/pasajeros', pickup: 5},
    uber: {name: 'Uber', logo: 'ubers-logo.webp', url: 'https://m.uber.com/looking', pickup: 4},
    bolt: {name: 'Bolt', logo: 'bolt-logo.png', url: 'https://bolt.eu/es-es/cities/madrid/', pickup: 6}
  };
  // These two taxi options use the Freenow meter estimate as a starting point.
  const taxiOptions = {
    streetTaxi: {
      name: 'Madrid Taxi', url: 'https://www.madrid.es/portales/munimadrid/es/Taxi/?idCapitulo=50377538&vgnextchannel=a68fed8a96b06010VgnVCM1000000c205a0aRCRD&vgnextoid=4813dc0bffa41110VgnVCM1000000b205a0aRCRD',
      linkLabel: 'Taxi rank information', basis: 'Street hail or taxi rank'
    },
    pidetaxi: {
      name: 'PideTaxi', logo: 'pidetaxi-logo.png', url: 'https://pidetaxi.es/pide-un-taxi/',
      basis: 'Taxi meter + app pickup'
    }
  };
  // The workbook Fare_Rules sheet assumes €1.60 of typical pickup and a €0.80 Freenow fee.
  const taxiPickupCents = 160;
  const freenowFeeCents = 80;
  const fareLabels = {
    vtc: 'Ride-hailing estimate',
    'taxi-day': 'Taxi meter · Tarifa 1',
    'taxi-night': 'Taxi meter · Tarifa 2',
    airport: 'Airport flat fare in workbook'
  };
  const weatherOptions = ['Dry', 'Rain', 'Heavy rain/storm'];

  // Extract the same Madrid calendar fields regardless of the phone's timezone.
  function madridParts(date) {
    return Object.fromEntries(timeFormatter.formatToParts(date).map(({type, value}) => [type, value]));
  }

  // Format a Date for the planner's datetime-local input, which has no timezone.
  function localValue(date) {
    const {year, month, day, hour, minute} = madridParts(date);
    return `${year}-${month}-${day}T${hour}:${minute}`;
  }

  // Check both Madrid UTC offsets. A skipped clock hour is invalid.
  function parseDeparture(value) {
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return null;
    return [2, 1].map(offset => new Date(Date.parse(value + 'Z') - offset * 3600000))
      .find(date => Number.isFinite(date.getTime()) && localValue(date) === value) ?? null;
  }

  // Match the exact day categories that were imported from the workbook.
  function dayType({year, month, day, weekday}) {
    if (holidays[year]?.has(`${month}-${day}`) || weekday === 'Sun') return 'Sunday/Holiday';
    if (weekday === 'Fri') return 'Friday';
    if (weekday === 'Sat') return 'Saturday';
    return 'Mon-Thu';
  }

  // Derive taxi estimates in cents. The workbook's airport flat fare applies to all three.
  function additionalTaxis(taxiRow, driveTime, futureTaxi) {
    const airportFare = taxiRow.kind === 'airport';
    const freenowCents = Math.round((futureTaxi ? taxiRow.expected2027 : taxiRow.expected) * 100);
    const taxiMeter = airportFare ? freenowCents : freenowCents - freenowFeeCents - taxiPickupCents;
    return Object.entries(taxiOptions).map(([id, option]) => {
      const pickupCents = !airportFare && id === 'pidetaxi' ? taxiPickupCents : 0;
      return {
        ...option, id, basis: airportFare ? fareLabels.airport : option.basis,
        expected: (taxiMeter + pickupCents) / 100, futureTaxi,
        low: null, high: null, driveTime, totalTime: null, pickup: null
      };
    });
  }

  // Look up a directional route and its day, time, weather and event combination.
  function estimate(from, to, date, {weather = 'Dry', majorEvent = false} = {}) {
    const data = window.FairlyPricingData;
    const route = data?.routes[`${from}-${to}`];
    if (!route) return null;

    const local = madridParts(date);
    const day = dayType(local);
    // The active band is the last one whose start hour has passed in Madrid.
    const [startHour, band] = data.timeBands.findLast(([hour]) => hour <= Number(local.hour));
    const event = majorEvent ? 'Major event nearby' : 'No event';
    const scenario = route.scenarios[[day, startHour, weather, event].join('|')];
    if (!scenario) return null;

    const offers = Object.entries(providers).map(([id, provider]) => {
      const row = scenario.fares[id];
      // The workbook has one future taxi estimate, so only show its saved 2027 amount.
      const futureTaxi = id === 'taxi' && Number(local.year) >= 2027;
      return {
        ...provider, id, basis: fareLabels[row.kind], futureTaxi,
        expected: futureTaxi ? row.expected2027 : row.expected,
        low: futureTaxi ? null : row.low,
        high: futureTaxi ? null : row.high,
        totalTime: scenario.minutes + provider.pickup
      };
    });
    offers.push(...additionalTaxis(scenario.fares.taxi, scenario.minutes, Number(local.year) >= 2027));
    return {offers, day, band, minutes: scenario.minutes, km: route.km};
  }

  window.FairlyPrices = {estimate, localValue, parseDeparture, weatherOptions};
})();
