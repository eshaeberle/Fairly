/* Map Open-Meteo weather codes to the workbook's three pricing scenarios. */
(() => {
  const endpoint = 'https://api.open-meteo.com/v1/forecast';
  const heavyCodes = new Set([65, 67, 75, 82, 86, 95, 96, 99]);
  const hourMs = 3600000, dayMs = 24 * hourMs;

  // Use both weather codes and measured precipitation to match the workbook's categories.
  function scenario(code, precipitation) {
    if (!Number.isFinite(code) && !Number.isFinite(precipitation)) return null;
    if (heavyCodes.has(code)) return 'Heavy rain/storm';
    if (precipitation > 0 || (code >= 51 && code <= 86)) return 'Rain';
    return 'Dry';
  }

  // Request current conditions for Leave now, or an hourly forecast for Leave later.
  async function forDeparture([longitude, latitude], departure, signal, now = new Date()) {
    const params = new URLSearchParams({longitude, latitude, timeformat: 'unixtime', timezone: 'GMT'});
    // Hourly precipitation fields describe the preceding hour.
    const hourEnd = departure ? (Math.floor(departure.getTime() / hourMs) + 1) * hourMs : null;
    if (departure) {
      const forecastDays = Math.floor(hourEnd / dayMs) - Math.floor(now.getTime() / dayMs) + 1;
      if (forecastDays < 1 || forecastDays > 16) return {state: 'outside-forecast'};
      params.set('hourly', 'weather_code,precipitation');
      params.set('forecast_days', String(forecastDays));
    } else {
      params.set('current', 'weather_code,precipitation');
    }

    // Bound the request and let a newer weather choice cancel it.
    try {
      const response = await fetch(`${endpoint}?${params}`, {signal: AbortSignal.any([signal, AbortSignal.timeout(5000)])});
      if (!response.ok) return {state: 'unavailable'};
      const data = await response.json();
      const hour = departure ? data.hourly?.time?.indexOf(hourEnd / 1000) : null;
      const code = departure ? data.hourly?.weather_code?.[hour] : data.current?.weather_code;
      const precipitation = departure ? data.hourly?.precipitation?.[hour] : data.current?.precipitation;
      const weather = scenario(code, precipitation);
      return weather ? {state: 'available', weather} : {state: 'unavailable'};
    } catch {
      return {state: 'unavailable'};
    }
  }

  window.FairlyWeather = {forDeparture};
})();
