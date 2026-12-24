import { filledHeartRate } from "./interpolate-heart-rate.js";

const LOCK_TOLERANCE_BPM = 6;
const MIN_LOCKED_RATIO = 0.7;
const MAX_GAP_SECONDS = 3;
const MATCH_WINDOW_MS = 2000;
const MAX_SOURCE_LOCK_RATIO = 0.4;

export const DEFAULT_DETECTION_RULES = {
  hrDifferenceThresholdBpm: 5,
  hrDifferenceDurationSeconds: 10,
  cadenceLockMinDurationSeconds: 20,
  cadenceLockListThresholdBpm: 5,
  cadenceLockReplacementThresholdBpm: 8,
};

export function resolveDetectionRules(rules = {}) {
  return {
    hrDifferenceThresholdBpm: finiteRule(rules.hrDifferenceThresholdBpm, DEFAULT_DETECTION_RULES.hrDifferenceThresholdBpm),
    hrDifferenceDurationSeconds: finiteRule(
      rules.hrDifferenceDurationSeconds,
      DEFAULT_DETECTION_RULES.hrDifferenceDurationSeconds,
    ),
    cadenceLockMinDurationSeconds: finiteRule(
      rules.cadenceLockMinDurationSeconds,
      DEFAULT_DETECTION_RULES.cadenceLockMinDurationSeconds,
    ),
    cadenceLockListThresholdBpm: finiteRule(
      rules.cadenceLockListThresholdBpm,
      DEFAULT_DETECTION_RULES.cadenceLockListThresholdBpm,
    ),
    cadenceLockReplacementThresholdBpm: finiteRule(
      rules.cadenceLockReplacementThresholdBpm,
      DEFAULT_DETECTION_RULES.cadenceLockReplacementThresholdBpm,
    ),
  };
}

export function shouldReportCadenceLock(suggestion, rules) {
  const resolved = resolveDetectionRules(rules);
  if (suggestion.deltaBpm == null) return true;
  const delta = Math.abs(suggestion.deltaBpm);
  if (suggestion.kind === "heart_rate_difference") {
    return delta >= resolved.hrDifferenceThresholdBpm;
  }
  return delta >= resolved.cadenceLockListThresholdBpm;
}

export function compareCadenceLock(target, source, rules) {
  const resolved = resolveDetectionRules(rules);
  const overlap = overlapRange(target.records, source.records);
  const targetSections = detectCadenceLockSections(target, resolved);
  const sourceSections = detectCadenceLockSections(source, resolved);

  const suggestions = targetSections.map((section, index) =>
    buildSuggestion({
      id: `target-${index + 1}`,
      lockedFile: "target",
      section,
      lockedActivity: target,
      donorActivity: source,
      rules: resolved,
    }),
  );

  const reverse = sourceSections.map((section, index) =>
    buildSuggestion({
      id: `source-${index + 1}`,
      lockedFile: "source",
      section,
      lockedActivity: source,
      donorActivity: target,
      rules: resolved,
    }),
  );

  const targetDisagreements = detectHeartRateDisagreementSections(target, source, targetSections, resolved).map(
    (section, index) =>
      buildSuggestion({
        id: `target-diff-${index + 1}`,
        lockedFile: "target",
        section,
        lockedActivity: target,
        donorActivity: source,
        rules: resolved,
      }),
  );

  const sourceDisagreements = detectHeartRateDisagreementSections(source, target, sourceSections, resolved).map(
    (section, index) =>
      buildSuggestion({
        id: `source-diff-${index + 1}`,
        lockedFile: "source",
        section,
        lockedActivity: source,
        donorActivity: target,
        rules: resolved,
      }),
  );

  return {
    overlap,
    targetSections,
    sourceSections,
    suggestions: [...suggestions, ...reverse, ...targetDisagreements, ...sourceDisagreements].sort(
      (a, b) => a.startMs - b.startMs,
    ),
  };
}

export function detectCadenceLockSections(activity, rules) {
  const resolved = resolveDetectionRules(rules);
  const records = activity.records ?? [];
  const flags = records.map((record) => lockMatch(record, activity.sport));
  const sections = [];
  let start = -1;
  let lastLocked = -1;

  for (let index = 0; index < records.length; index += 1) {
    if (flags[index]) {
      if (start < 0) start = index;
      lastLocked = index;
      continue;
    }

    if (start < 0) continue;
    const gap = (records[index].time - records[lastLocked].time) / 1000;
    if (gap <= MAX_GAP_SECONDS) continue;
    pushSection(sections, records, flags, start, lastLocked, activity.sport, resolved);
    start = -1;
    lastLocked = -1;
  }

  if (start >= 0) pushSection(sections, records, flags, start, lastLocked, activity.sport, resolved);
  return sections;
}

export function detectHeartRateDisagreementSections(target, source, lockSections = [], rules) {
  const resolved = resolveDetectionRules(rules);
  const records = target.records ?? [];
  const flags = records.map((record) => heartRatesDisagree(record, source.records ?? [], resolved));
  const sections = [];
  let start = -1;
  let lastDisagree = -1;

  for (let index = 0; index < records.length; index += 1) {
    if (flags[index]) {
      if (start < 0) start = index;
      lastDisagree = index;
      continue;
    }

    if (start < 0) continue;
    const gap = (records[index].time - records[lastDisagree].time) / 1000;
    if (gap <= MAX_GAP_SECONDS) continue;
    pushDisagreementSections(sections, records, start, lastDisagree, lockSections, target.sport, resolved);
    start = -1;
    lastDisagree = -1;
  }

  if (start >= 0) {
    pushDisagreementSections(sections, records, start, lastDisagree, lockSections, target.sport, resolved);
  }
  return sections;
}

export function applyHeartRateFixes(targetRecords, donorRecords, suggestions, selectedIds) {
  const selected = suggestions.filter(
    (suggestion) => selectedIds.has(suggestion.id) && suggestion.canReplace && suggestion.lockedFile === "target",
  );

  return targetRecords.map((record) => {
    const section = selected.find((item) => record.time >= item.startMs && record.time <= item.endMs);
    if (!section) {
      return { ...record, heartRateOriginal: record.heartRate, heartRateCorrected: false };
    }

    const donor = nearestRecord(donorRecords, record.time);
    const donorHr = filledHeartRate(donor);
    if (!donor || donorHr == null || !isPlausibleHeartRate(donorHr)) {
      return { ...record, heartRateOriginal: record.heartRate, heartRateCorrected: false };
    }

    return {
      ...record,
      heartRateOriginal: record.heartRate,
      heartRate: Math.round(donorHr),
      heartRateCorrected: true,
    };
  });
}

export function lockMatch(record, sport) {
  if (!isPlausibleHeartRate(record.heartRate) || !isUsefulCadence(record.cadence)) return null;

  for (const target of cadenceTargets(record.cadence, sport)) {
    if (Math.abs(record.heartRate - target.value) <= LOCK_TOLERANCE_BPM) {
      return target;
    }
  }
  return null;
}

function buildSuggestion({ id, lockedFile, section, lockedActivity, donorActivity, rules }) {
  const resolved = resolveDetectionRules(rules);
  const donorSamples = samplesInRange(donorActivity.records, section.startMs, section.endMs);
  const donorHeartRates = donorSamples.map((record) => filledHeartRate(record)).filter(isPlausibleHeartRate);
  const donorLockRatio = lockRatio(donorSamples, donorActivity.sport);
  const lockedMedian = median(section.heartRates);
  const donorMedian = median(donorHeartRates);
  const coverage = donorCoverage(section, lockedActivity.records, donorActivity.records);
  const delta = lockedMedian == null || donorMedian == null ? null : Math.abs(donorMedian - lockedMedian);

  let reason = "";
  let canReplace = true;
  if (!overlapEnough(section, donorActivity.records)) {
    canReplace = false;
    reason = "The other file has no overlapping heart-rate samples for this section.";
  } else if (coverage < 0.5) {
    canReplace = false;
    reason = "The other file is missing heart rate for most of this section.";
  } else if (donorLockRatio >= MAX_SOURCE_LOCK_RATIO) {
    canReplace = false;
    reason = "The other file also looks cadence-locked in this section.";
  } else if (section.kind === "heart_rate_difference") {
    if (delta == null || delta <= resolved.hrDifferenceThresholdBpm) {
      canReplace = false;
      reason = "The other file's heart rate is too close to treat as a correction.";
    }
  } else if (delta == null || delta < resolved.cadenceLockReplacementThresholdBpm) {
    canReplace = false;
    reason = "The other file's heart rate is too close to the locked values to treat as a correction.";
  }

  return {
    id,
    lockedFile,
    start: section.start,
    end: section.end,
    startMs: section.startMs,
    endMs: section.endMs,
    duration_s: section.duration_s,
    sampleCount: section.sampleCount,
    kind: section.kind ?? "cadence_lock",
    lockedRatio: section.lockedRatio,
    lockKind: section.lockKind,
    lockedMedianHr: lockedMedian,
    lockedMedianCadence: median(section.cadences),
    donorMedianHr: donorMedian,
    donorCoverage: round(coverage, 3),
    donorLockRatio: round(donorLockRatio, 3),
    deltaBpm: delta == null ? null : round(delta, 1),
    canReplace,
    reason,
    lockedName: lockedActivity.name ?? "",
    donorName: donorActivity.name ?? "",
  };
}

function pushSection(sections, records, flags, start, end, sport, rules) {
  const slice = records.slice(start, end + 1);
  const duration = (slice[slice.length - 1].time - slice[0].time) / 1000;
  if (duration < rules.cadenceLockMinDurationSeconds) return;

  const lockedCount = flags.slice(start, end + 1).filter(Boolean).length;
  const lockedRatio = lockedCount / slice.length;
  if (lockedRatio < MIN_LOCKED_RATIO) return;

  const kinds = flags.slice(start, end + 1).filter(Boolean).map((flag) => flag.kind);
  sections.push({
    start: slice[0].timestamp,
    end: slice[slice.length - 1].timestamp,
    startMs: slice[0].time,
    endMs: slice[slice.length - 1].time,
    duration_s: round(duration, 1),
    sampleCount: slice.length,
    lockedRatio: round(lockedRatio, 3),
    lockKind: majority(kinds),
    kind: "cadence_lock",
    heartRates: slice.map((record) => record.heartRate).filter(isPlausibleHeartRate),
    cadences: slice.map((record) => record.cadence).filter(isUsefulCadence),
    sport,
  });
}

function pushDisagreementSections(sections, records, start, end, lockSections, sport, rules) {
  const pieces = subtractLockRanges(records, start, end, lockSections);
  for (const piece of pieces) {
    const slice = records.slice(piece.start, piece.end + 1);
    const duration = (slice[slice.length - 1].time - slice[0].time) / 1000;
    if (duration <= rules.hrDifferenceDurationSeconds) continue;
    sections.push({
      start: slice[0].timestamp,
      end: slice[slice.length - 1].timestamp,
      startMs: slice[0].time,
      endMs: slice[slice.length - 1].time,
      duration_s: round(duration, 1),
      sampleCount: slice.length,
      lockedRatio: 0,
      lockKind: "heart_rate_difference",
      kind: "heart_rate_difference",
      heartRates: slice.map((record) => filledHeartRate(record) ?? record.heartRate).filter(isPlausibleHeartRate),
      cadences: slice.map((record) => record.cadence).filter(isUsefulCadence),
      sport,
    });
  }
}

function subtractLockRanges(records, start, end, lockSections) {
  const pieces = [];
  let pieceStart = start;
  for (let index = start; index <= end; index += 1) {
    const covered = lockSections.some(
      (section) => records[index].time >= section.startMs && records[index].time <= section.endMs,
    );
    if (!covered) continue;
    if (index > pieceStart) pieces.push({ start: pieceStart, end: index - 1 });
    pieceStart = index + 1;
  }
  if (pieceStart <= end) pieces.push({ start: pieceStart, end });
  return pieces;
}

function heartRatesDisagree(record, donorRecords, rules) {
  const heartRate = filledHeartRate(record) ?? record.heartRate;
  if (!isPlausibleHeartRate(heartRate)) return false;
  const donor = nearestRecord(donorRecords, record.time);
  const donorHr = filledHeartRate(donor);
  return isPlausibleHeartRate(donorHr) && Math.abs(heartRate - donorHr) > rules.hrDifferenceThresholdBpm;
}

function finiteRule(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? number : fallback;
}

function cadenceTargets(cadence, sport) {
  const targets = [{ value: cadence, kind: "cadence" }];
  if (cadence <= 120 && (isFootSport(sport) || cadence <= 110)) {
    targets.push({ value: cadence * 2, kind: "double_cadence" });
  }
  return targets;
}

function isFootSport(sport) {
  return /run|walk|hik|trail/i.test(String(sport ?? ""));
}

function isUsefulCadence(cadence) {
  return Number.isFinite(cadence) && cadence >= 50 && cadence <= 220;
}

function isPlausibleHeartRate(heartRate) {
  return Number.isFinite(heartRate) && heartRate >= 40 && heartRate <= 220;
}

function lockRatio(records, sport) {
  if (records.length === 0) return 0;
  return records.filter((record) => lockMatch(record, sport)).length / records.length;
}

function samplesInRange(records, startMs, endMs) {
  return records.filter((record) => record.time >= startMs - MATCH_WINDOW_MS && record.time <= endMs + MATCH_WINDOW_MS);
}

function nearestRecord(records, time) {
  if (records.length === 0) return null;
  let best = records[0];
  let bestDelta = Math.abs(best.time - time);
  for (const record of records) {
    const delta = Math.abs(record.time - time);
    if (delta < bestDelta) {
      best = record;
      bestDelta = delta;
    }
  }
  return bestDelta <= MATCH_WINDOW_MS ? best : null;
}

function overlapRange(left, right) {
  if (left.length === 0 || right.length === 0) {
    return { overlap_s: 0, start: null, end: null };
  }
  const startMs = Math.max(left[0].time, right[0].time);
  const endMs = Math.min(left[left.length - 1].time, right[right.length - 1].time);
  return {
    overlap_s: endMs > startMs ? round((endMs - startMs) / 1000, 1) : 0,
    start: endMs > startMs ? new Date(startMs) : null,
    end: endMs > startMs ? new Date(endMs) : null,
  };
}

function overlapEnough(section, donorRecords) {
  return samplesInRange(donorRecords, section.startMs, section.endMs).some((record) =>
    isPlausibleHeartRate(filledHeartRate(record)),
  );
}

function donorCoverage(section, lockedRecords, donorRecords) {
  const locked = lockedRecords.filter((record) => record.time >= section.startMs && record.time <= section.endMs);
  if (locked.length === 0) return 0;
  const covered = locked.filter((record) => {
    const donor = nearestRecord(donorRecords, record.time);
    return donor != null && isPlausibleHeartRate(filledHeartRate(donor));
  }).length;
  return covered / locked.length;
}

function median(values) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

function majority(values) {
  const counts = new Map();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "cadence";
}

function round(value, digits) {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}
