const MATCH_WINDOW_MS = 3000;
const SEARCH_RANGE_MS = 15 * 60 * 1000;
const COARSE_STEP_MS = 5000;
const FINE_STEP_MS = 1000;
const GPS_MATCH_METERS = 40;
const GPS_ALIGNED_METERS = 15;

export function syncActivityRows(primaryRows, secondaryRows) {
  const primary = normalizeRows(primaryRows);
  const secondary = normalizeRows(secondaryRows);
  const primaryGps = primary.filter(hasGps);
  const secondaryGps = secondary.filter(hasGps);

  let offsetMs = 0;
  let method = "timestamp";

  if (primaryGps.length >= 5 && secondaryGps.length >= 5) {
    const timestampDistance = medianGpsDistance(primaryGps, secondaryGps, 0);
    if (!Number.isFinite(timestampDistance) || timestampDistance > GPS_ALIGNED_METERS) {
      const gpsOffset = estimateGpsOffset(primaryGps, secondaryGps);
      const gpsDistance = medianGpsDistance(primaryGps, secondaryGps, gpsOffset);
      if (Number.isFinite(gpsDistance) && (gpsDistance + 5 < timestampDistance || timestampDistance > 80)) {
        offsetMs = gpsOffset;
        method = "gps";
      }
    }
  } else if (!rangesOverlap(primary, secondary)) {
    offsetMs = (primary[0]?.time ?? 0) - (secondary[0]?.time ?? 0);
    method = "start";
  }

  return {
    offsetMs,
    method,
    gps: summarizeGps(primaryGps, secondaryGps, offsetMs),
    secondary: secondary.map((row) => ({ ...row, time: row.time + offsetMs })),
  };
}

export function nearestSyncedRow(rows, time, windowMs = MATCH_WINDOW_MS) {
  if (!rows.length) return null;

  let low = 0;
  let high = rows.length - 1;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (rows[mid].time < time) low = mid + 1;
    else high = mid;
  }

  let best = rows[low];
  let bestDelta = Math.abs(best.time - time);
  if (low > 0) {
    const previousDelta = Math.abs(rows[low - 1].time - time);
    if (previousDelta <= bestDelta) {
      best = rows[low - 1];
      bestDelta = previousDelta;
    }
  }
  return bestDelta <= windowMs ? best : null;
}

export function gpsDistanceMeters(lat1, lon1, lat2, lon2) {
  const toRad = (value) => (value * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 6371000 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function normalizeRows(rows) {
  return rows
    .map((row) => {
      const time = row.time ?? Date.parse(row.timestamp);
      return {
        time,
        timestamp: row.timestamp ?? "",
        latitude: numberOrNull(row.latitude ?? row.position_lat),
        longitude: numberOrNull(row.longitude ?? row.position_long),
        heartRate: numberOrNull(row.heart_rate_filled_bpm ?? row.filledHeartRate ?? row.heart_rate_bpm ?? row.heartRate),
        pace: numberOrNull(row.pace_min_per_km ?? row.pace),
        cadence: numberOrNull(row.cadence),
        elevation: numberOrNull(row.enhanced_altitude_m ?? row.altitude_m ?? row.elevation),
      };
    })
    .filter((row) => Number.isFinite(row.time))
    .sort((left, right) => left.time - right.time);
}

function estimateGpsOffset(primaryGps, secondaryGps) {
  let bestOffset = 0;
  let bestScore = Infinity;
  for (let offset = -SEARCH_RANGE_MS; offset <= SEARCH_RANGE_MS; offset += COARSE_STEP_MS) {
    const score = medianGpsDistance(primaryGps, secondaryGps, offset);
    if (score < bestScore - 0.05 || (Math.abs(score - bestScore) <= 0.05 && Math.abs(offset) < Math.abs(bestOffset))) {
      bestScore = score;
      bestOffset = offset;
    }
  }
  for (let offset = bestOffset - COARSE_STEP_MS; offset <= bestOffset + COARSE_STEP_MS; offset += FINE_STEP_MS) {
    const score = medianGpsDistance(primaryGps, secondaryGps, offset);
    if (score < bestScore - 0.05 || (Math.abs(score - bestScore) <= 0.05 && Math.abs(offset) < Math.abs(bestOffset))) {
      bestScore = score;
      bestOffset = offset;
    }
  }
  return bestOffset;
}

function medianGpsDistance(primaryGps, secondaryGps, offsetMs) {
  const distances = [];
  for (const point of primaryGps) {
    const match = nearestSyncedRow(secondaryGps, point.time - offsetMs, 1500);
    // secondary time is shifted later by offsetMs, so match against unshifted secondary using point.time - offset
    if (!match) continue;
    distances.push(gpsDistanceMeters(point.latitude, point.longitude, match.latitude, match.longitude));
  }
  if (distances.length < 5) return Infinity;
  distances.sort((a, b) => a - b);
  return distances[Math.floor(distances.length / 2)];
}

function summarizeGps(primaryGps, secondaryGps, offsetMs) {
  if (primaryGps.length === 0 || secondaryGps.length === 0) {
    return {
      available: false,
      matched: 0,
      median_m: null,
      status: "unavailable",
      message: "GPS check unavailable: one or both files have no coordinates.",
    };
  }

  const distances = [];
  for (const point of primaryGps) {
    const match = nearestSyncedRow(secondaryGps, point.time - offsetMs, 1500);
    if (!match) continue;
    distances.push(gpsDistanceMeters(point.latitude, point.longitude, match.latitude, match.longitude));
  }
  if (distances.length === 0) {
    return {
      available: true,
      matched: 0,
      median_m: null,
      status: "unmatched",
      message: "GPS check found no overlapping coordinates after time sync.",
    };
  }

  distances.sort((a, b) => a - b);
  const median = distances[Math.floor(distances.length / 2)];
  const status = median <= GPS_MATCH_METERS ? "matched" : "mismatch";
  return {
    available: true,
    matched: distances.length,
    median_m: Math.round(median * 10) / 10,
    status,
    message:
      status === "matched"
        ? `GPS check matched ${distances.length} points, median ${median.toFixed(1)} m apart.`
        : `GPS check differs: median ${median.toFixed(1)} m apart across ${distances.length} points.`,
  };
}

function rangesOverlap(primary, secondary) {
  if (!primary.length || !secondary.length) return false;
  return primary[0].time <= secondary[secondary.length - 1].time && secondary[0].time <= primary[primary.length - 1].time;
}

function hasGps(row) {
  return Number.isFinite(row.latitude) && Number.isFinite(row.longitude);
}

function numberOrNull(value) {
  if (value === "" || value == null) return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}
