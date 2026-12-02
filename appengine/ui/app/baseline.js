// Expected incident volume from the same hour of the week in the 4 weeks before, and how far each window strays from it.
// Pure functions, no platform calls, so they can be tested on their own.
export const WEEK = 7 * 864e5;
export const REF_WEEKS = 4;

/** Window size for a period: 1 h up to 2 days, 3 h up to 8 days, 12 h up to 31 days, 1 day beyond. All divide a week, so slots line up week to week. */
export function bucketFor(spanMs) {
  return spanMs <= 2 * 864e5 ? 36e5 : spanMs <= 8 * 864e5 ? 3 * 36e5 : spanMs <= 31 * 864e5 ? 12 * 36e5 : 864e5;
}
export const bucketLabel = (b) => (b === 36e5 ? "hour" : b === 864e5 ? "day" : `${b / 36e5} hours`);
export const floorTo = (t, b) => Math.floor(t / b) * b;

/** Counts per window start. */
export function countBy(times, bucket) {
  const m = new Map();
  for (const t of times) { if (!Number.isFinite(t)) continue; const k = floorTo(t, bucket); m.set(k, (m.get(k) ?? 0) + 1); }
  return m;
}
const median = (xs) => { const s = [...xs].sort((a, b) => a - b), n = s.length; return n ? (n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2) : 0; };

/** Expected range for a window from the same slot in earlier weeks. A week counts only when the platform had data that week (`weeks`),
    so a quiet week is a 0, while a week before monitoring started is no reference at all. Needs at least 2 reference weeks. */
export function bandAt(counts, t, weeks) {
  const xs = [];
  for (let k = 1; k <= REF_WEEKS; k++) { const r = t - k * WEEK; if (weeks.has(floorTo(r, WEEK))) xs.push(counts.get(r) ?? 0); }
  if (xs.length < 2) return null;
  return { expected: median(xs), low: Math.min(...xs), high: Math.max(...xs), refs: xs.length };
}

/** Above when the window beats every reference week and the median by at least 3; below when it is under every reference week
    and the median was at least 3 (a drop from 1 to 0 is not news). */
export function classify(actual, band) {
  if (!band) return "none";
  if (actual > band.high && actual - band.expected >= 3) return "above";
  if (actual < band.low && band.expected >= 3) return "below";
  return "within";
}

/** Every window of the period with its count, expected range and state. */
export function profile(times, refTimes, from, to, bucket, weeks) {
  const counts = countBy([...times, ...refTimes], bucket), out = [];
  for (let t = floorTo(from, bucket); t < to; t += bucket) {
    const actual = counts.get(t) ?? 0, band = bandAt(counts, t, weeks);
    out.push({ t, actual, band, state: classify(actual, band) });
  }
  return out;
}

/** Consecutive windows above (or below) expected, merged into runs, biggest excess first. */
export function runs(points, bucket) {
  const out = []; let cur = null;
  for (const p of points) {
    if (p.state === "above" || p.state === "below") {
      if (cur && cur.state === p.state && p.t === cur.to) { cur.to = p.t + bucket; cur.actual += p.actual; cur.expected += p.band.expected; }
      else { cur = { state: p.state, from: p.t, to: p.t + bucket, actual: p.actual, expected: p.band.expected }; out.push(cur); }
    } else cur = null;
  }
  return out.map((r) => ({ ...r, excess: Math.abs(r.actual - r.expected), ratio: r.actual / Math.max(r.expected, 1) })).sort((a, b) => b.excess - a.excess);
}
