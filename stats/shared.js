// Used by the server (worker.js) and by the sample numbers in the preview (sample.js), so both count the same way.
export const TZ = 330 * 60e3, HOUR = 3600e3, DAY = 24 * HOUR; // days and hours are shown in India time
export const RANGES = { '24h': [HOUR, 24], '7d': [DAY, 7], '30d': [DAY, 30], '12m': [7 * DAY, 52] };
export const FILTERS = ['page', 'source', 'country', 'place', 'network', 'device', 'browser', 'system'];
export function period(range, now) {
  const [unit, n] = RANGES[Object.hasOwn(RANGES, range) ? range : '30d'], step = Math.min(unit, DAY), end = (Math.floor((now + TZ) / step) + 1) * step - TZ;
  return { unit, n, from: end - unit * n, len: unit * n };
}
