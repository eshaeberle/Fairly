/* The trip lives in the URL so edit, refresh and browser back preserve the selection. */
(() => {
  const $ = id => document.getElementById(id);
  const places = FairlyPlaces;
  // Both pages read the same trip parameters. A bare URL previews the two IE campuses.
  const query = new URLSearchParams(location.search);
  const from = query.has('from') ? query.get('from') : 'tower';
  const to = query.has('to') ? query.get('to') : 'molina';
  const depart = query.get('depart');
  const madridDate = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/Madrid', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit'
  });
  const decimalEuro = new Intl.NumberFormat('en-IE', {
    style: 'currency', currency: 'EUR', minimumFractionDigits: 2, maximumFractionDigits: 2
  });

  // Only the landmarks in places.js can be used as endpoints.
  function tripError(start, end) {
    if (!Object.hasOwn(places, start) || !Object.hasOwn(places, end)) return 'Choose a pickup and destination.';
    if (start === end) return 'Choose two different places.';
    return '';
  }

  // Unknown or omitted conditions fall back to automatic weather and no event.
  function restoreConditions(weather, majorEvent) {
    const savedWeather = query.get('weather');
    weather.value = FairlyPrices.weatherOptions.includes(savedWeather) ? savedWeather : 'auto';
    majorEvent.checked = query.get('event') === '1';
  }

  // Omit defaults so an unchanged trip URL stays short.
  function writeConditions(params, weather, majorEvent) {
    if (weather.value === 'auto') params.delete('weather');
    else params.set('weather', weather.value);
    if (majorEvent.checked) params.set('event', '1');
    else params.delete('event');
  }

  // Wire the trip planner and refresh its map as the user edits the endpoints.
  function setupHome() {
    const origin = $('origin'), destination = $('destination'), later = $('later');
    const weather = $('fare-weather'), eventToggle = $('fare-event');
    restoreConditions(weather, eventToggle);
    const whenNow = document.querySelector('[name="when"][value="now"]');
    const whenLater = document.querySelector('[name="when"][value="later"]');
    for (const [select, selected] of [[origin, from], [destination, to]]) {
      select.add(new Option('Choose a place', ''));
      for (const [key, place] of Object.entries(places)) select.add(new Option(place.name, key));
      select.value = Object.hasOwn(places, selected) ? selected : '';
    }
    later.min = FairlyPrices.localValue(new Date());
    if (depart) {
      whenLater.checked = true;
      later.value = depart;
    }

    // The preview uses a scheduled time only after it becomes a valid future Madrid time.
    function updatePreview() {
      $('later-field').hidden = !whenLater.checked;
      const date = whenLater.checked ? FairlyPrices.parseDeparture(later.value) : null;
      const validTime = date && date > new Date() ? date : null;
      if (tripError(origin.value, destination.value)) {
        FairlyMap.showRoute('', '', null);
      } else {
        FairlyMap.showRoute(origin.value, destination.value, validTime);
      }
    }

    // Clear the error and the accessibility associations from the previous submit.
    function clearError() {
      $('form-error').hidden = true;
      for (const input of [origin, destination, later]) {
        input.removeAttribute('aria-invalid');
        input.removeAttribute('aria-describedby');
      }
    }

    // Link the error to the field and focus it so the user can correct it.
    function fail(message, input) {
      $('form-error').textContent = message;
      $('form-error').hidden = false;
      input.setAttribute('aria-invalid', 'true');
      input.setAttribute('aria-describedby', 'form-error');
      input.focus();
    }

    for (const input of [origin, destination, whenNow, whenLater, later]) {
      input.addEventListener('change', () => {
        clearError();
        updatePreview();
      });
    }
    $('swap').addEventListener('click', () => {
      [origin.value, destination.value] = [destination.value, origin.value];
      clearError();
      updatePreview();
    });
    for (const button of document.querySelectorAll('[data-from]')) {
      button.addEventListener('click', () => {
        origin.value = button.dataset.from;
        destination.value = button.dataset.to;
        clearError();
        updatePreview();
      });
    }
    // Validate before navigating to the separate results page with the serialized trip.
    $('route-form').addEventListener('submit', event => {
      event.preventDefault();
      clearError();
      const error = tripError(origin.value, destination.value);
      if (error) {
        fail(error, origin.value ? destination : origin);
        return;
      }
      const params = new URLSearchParams({from: origin.value, to: destination.value});
      writeConditions(params, weather, eventToggle);
      if (whenLater.checked) {
        const date = FairlyPrices.parseDeparture(later.value);
        if (!date || date <= new Date()) {
          fail('Choose a valid future departure in Madrid time.', later);
          return;
        }
        params.set('depart', later.value);
      }
      location.href = `results.html?${params}`;
    });
    updatePreview();
  }

  // Use the workbook's saved range only when the current estimate has one.
  function fareDetail(offer) {
    if (offer.futureTaxi) return '2027 estimate';
    if (offer.low === null) return 'Expected fare';
    if (offer.low === offer.high) return 'Expected fare';
    return `${decimalEuro.format(offer.low)}–${decimalEuro.format(offer.high)}`;
  }

  // Sort a copy, keeping unknown pickup times last and honoring an explicit selection.
  function drawCards(offers, sortBy, chosenRideId) {
    const cheapest = offers.reduce((first, offer) => offer.expected < first.expected ? offer : first);
    const timeRank = offer => offer.totalTime ?? Number.MAX_SAFE_INTEGER;
    const sorted = [...offers].sort((a, b) =>
      sortBy === 'time' ? (timeRank(a) - timeRank(b) || a.expected - b.expected) : a.expected - b.expected);
    const selected = offers.find(offer => offer.id === chosenRideId) ?? sorted[0];
    // All interpolated values here come from the local provider model, never user fields.
    $('fare-cards').innerHTML = sorted.map(offer => {
      const best = offer === cheapest;
      const badge = best ? '<span class="cheapest-badge">Cheapest estimate</span>' : '';
      const icon = offer.logo
        ? `<img class="provider-logo" src="assets/logos/${offer.logo}" alt="" width="47" height="41">`
        : '<span class="provider-logo taxi-rank-icon" aria-hidden="true">TX</span>';
      const time = offer.totalTime === null ? `~${Math.round(offer.driveTime)} min drive · Pickup varies`
        : `~${Math.round(offer.totalTime)} min total · ~${offer.pickup} min pickup`;
      return `<div class="fare-card${best ? ' cheapest' : ''}">
        <input class="ride-radio" type="radio" name="ride-option" id="ride-${offer.id}" value="${offer.id}" aria-labelledby="ride-name-${offer.id}" aria-describedby="ride-price-${offer.id} ride-time-${offer.id}" ${offer === selected ? 'checked' : ''}>
        <label class="ride-choice" for="ride-${offer.id}">
          ${badge}
          <span class="fare-top">
            ${icon}
            <span class="fare-identity"><span class="fare-name" id="ride-name-${offer.id}">${offer.name}</span><small>${offer.basis}</small></span>
            <span class="fare-price" id="ride-price-${offer.id}"><strong>${decimalEuro.format(offer.expected)}</strong><small>${fareDetail(offer)}</small></span>
          </span>
          <span class="fare-time" id="ride-time-${offer.id}">${time}</span>
        </label>
      </div>`;
    }).join('');
    showRideAction(selected);
  }

  // The selected card sets the provider link and its label in the sticky action.
  function showRideAction(offer) {
    $('selected-fare-link').href = offer.url;
    $('selected-fare-label').textContent = offer.linkLabel ?? `Open ${offer.name}`;
  }

  // Restore the trip, calculate the fare cards, and start the route animation.
  function setupResults() {
    const validDeparture = depart ? FairlyPrices.parseDeparture(depart) : null;
    const departureDate = validDeparture ?? new Date();
    if (query.size) $('edit-trip').href = `index.html?${query}`;
    const error = tripError(from, to) || (depart && (!validDeparture || validDeparture <= new Date()) ?
      'That departure has passed or is invalid. Edit your trip to choose a new time.' : '');
    if (error) {
      failResults(error);
      return;
    }
    $('itinerary-from').textContent = places[from].name;
    $('itinerary-to').textContent = places[to].name;
    $('departure-note').textContent = validDeparture ? `${madridDate.format(departureDate)} · Madrid time` : 'Leaving now · Madrid time';
    const weather = $('fare-weather'), eventToggle = $('fare-event');
    let chosenRideId = null, currentOffers = [];
    let introComplete = FairlyMap.introDuration === 0;
    let autoWeather = null, weatherRequest;
    restoreConditions(weather, eventToggle);

    // Keep the loading state until estimates are ready and the intro has elapsed.
    function revealOptions() {
      if (!introComplete || !currentOffers.length) return;
      $('loading').hidden = true;
      $('comparison-results').hidden = false;
    }

    // Fare estimates use the workbook scenario. The map independently displays road routing.
    function renderPrices() {
      const selectedWeather = weather.value === 'auto' ? autoWeather ?? 'Dry' : weather.value;
      const majorEvent = eventToggle.checked;
      const model = FairlyPrices.estimate(from, to, departureDate, {weather: selectedWeather, majorEvent});
      if (!model) {
        failResults('Pricing data is unavailable for this trip and scenario.');
        return;
      }
      $('fare-basis').textContent = `${model.day} · ${model.band} Madrid time. Workbook drive estimate: ${model.minutes} min over ${model.km} km. Pickup times are illustrative.`;
      currentOffers = model.offers;
      drawCards(currentOffers, $('sort').querySelector('input:checked').value, chosenRideId);
      const appliedConditions = `${selectedWeather} · ${majorEvent ? 'Major event nearby' : 'No major event'}`;
      if ($('fare-scenario').textContent !== appliedConditions) {
        $('fare-scenario').textContent = appliedConditions;
      }
      revealOptions();
    }

    // Preserve edited conditions across refresh and when returning to the trip planner.
    function saveConditions() {
      writeConditions(query, weather, eventToggle);
      $('edit-trip').href = `index.html?${query}`;
      if (location.protocol !== 'file:') {
        const url = new URL(location.href);
        url.search = query.toString();
        try {
          history.replaceState(null, '', url);
        } catch {
          // Embedded previews can limit history updates. The edit-trip link still keeps the selections.
        }
      }
    }

    // Show dry-weather fares while Open-Meteo is pending, then recalculate if it responds.
    async function updateWeather() {
      weatherRequest?.abort();
      $('weather-credit').hidden = weather.value !== 'auto';
      if (weather.value !== 'auto') {
        $('weather-status').textContent = `Using ${weather.value.toLowerCase()} (manual).`;
        renderPrices();
        return;
      }
      autoWeather = null;
      $('weather-status').textContent = 'Checking pickup weather. Showing dry-weather fares for now.';
      renderPrices();
      weatherRequest = new AbortController();
      const {signal} = weatherRequest;
      const result = await FairlyWeather.forDeparture(places[from].coords, validDeparture, signal);
      if (signal.aborted) return;
      if (result.state === 'available') {
        autoWeather = result.weather;
        const source = validDeparture ? 'Forecast for departure hour' : 'Current pickup weather';
        $('weather-status').textContent = `${source} · ${autoWeather}`;
        renderPrices();
      } else {
        $('weather-status').textContent = result.state === 'outside-forecast'
          ? 'Departure is beyond the forecast window. Using dry-weather fares. You can choose a weather scenario.'
          : 'Pickup weather is unavailable. Using dry-weather fares. You can choose a weather scenario.';
      }
    }

    weather.addEventListener('change', () => {
      updateWeather();
      saveConditions();
    });
    eventToggle.addEventListener('change', () => {
      renderPrices();
      saveConditions();
    });
    $('sort').addEventListener('change', renderPrices);
    // Delegate the change handler to the container because repricing replaces the cards.
    $('fare-cards').addEventListener('change', event => {
      const offer = currentOffers.find(ride => ride.id === event.target.value);
      if (offer) {
        chosenRideId = offer.id;
        showRideAction(offer);
      }
    });
    updateWeather();
    if (!introComplete) {
      setTimeout(() => {
        introComplete = true;
        revealOptions();
      }, FairlyMap.introDuration);
    }
    FairlyMap.showRoute(from, to, validDeparture, {animate: true}).then(route => {
      if (!route) $('routing-status').textContent = 'A road route could not be loaded for this trip.';
    }).catch(() => {
      $('routing-status').textContent = 'A road route could not be loaded for this trip.';
    });
  }

  // Replace the loading state with an accessible error for an invalid or unavailable trip.
  function failResults(message) {
    $('loading').hidden = true;
    $('result-error').textContent = message;
    $('result-error').hidden = false;
  }

  // Both pages load this module and identify themselves with a body attribute.
  if (document.body.dataset.page === 'home') setupHome();
  else setupResults();
})();
