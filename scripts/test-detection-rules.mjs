import {
  compareCadenceLock,
  DEFAULT_DETECTION_RULES,
  detectCadenceLockSections,
  detectHeartRateDisagreementSections,
  shouldReportCadenceLock,
} from "../src/cadence-lock.js";

assert(
  DEFAULT_DETECTION_RULES.hrDifferenceThresholdBpm === 5 &&
    DEFAULT_DETECTION_RULES.hrDifferenceDurationSeconds === 10 &&
    DEFAULT_DETECTION_RULES.cadenceLockMinDurationSeconds === 20 &&
    DEFAULT_DETECTION_RULES.cadenceLockThresholdBpm === 5,
  "defaults should match the detection rules",
);

const lockTarget = activity("watch", lockSamples({ lockSeconds: 26, lockedHr: 172, trueHr: 148, cadence: 86 }));
const lockDonor = activity("strap", lockSamples({ lockSeconds: 26, lockedHr: 148, trueHr: 148, cadence: 86 }));

const defaultLocks = detectCadenceLockSections(lockTarget);
assert(defaultLocks.length === 1, `default 25s lock should be detected, got ${defaultLocks.length}`);
assert(defaultLocks[0].duration_s === 25, `expected a 25s lock, got ${defaultLocks[0].duration_s}`);
assert(
  detectCadenceLockSections(lockTarget, { cadenceLockMinDurationSeconds: 25 }).length === 1,
  "cadence-lock duration uses at-least, so 25s should still match a 25s minimum",
);
assert(
  detectCadenceLockSections(lockTarget, { cadenceLockMinDurationSeconds: 26 }).length === 0,
  "raising cadence-lock minimum duration should hide a 25s lock",
);

const defaultLockAnalysis = compareCadenceLock(lockTarget, lockDonor);
const defaultLockSuggestion = listed(defaultLockAnalysis, "cadence_lock")[0];
assert(defaultLockSuggestion?.canReplace, "default lock with a large HR gap should be replaceable");

const closeLockTarget = activity("watch-close", lockSamples({ lockSeconds: 26, lockedHr: 172, trueHr: 165, cadence: 86 }));
const closeLockDonor = activity("strap-close", lockSamples({ lockSeconds: 26, lockedHr: 165, trueHr: 165, cadence: 86 }));
const closeLock = compareCadenceLock(closeLockTarget, closeLockDonor);
const closeLockSuggestion = closeLock.suggestions.find((item) => item.lockedFile === "target" && item.kind === "cadence_lock");
assert(closeLockSuggestion, "expected a close cadence-lock suggestion");
assert(
  shouldReportCadenceLock(closeLockSuggestion),
  "a 7 bpm cadence-lock gap should be listed at the default 5 bpm threshold",
);
assert(closeLockSuggestion.canReplace, "a 7 bpm cadence-lock gap should be correctable at the default 5 bpm threshold");
assert(
  !shouldReportCadenceLock(closeLockSuggestion, { cadenceLockThresholdBpm: 8 }),
  "raising the cadence-lock heart-rate threshold should hide a 7 bpm lock",
);
assert(
  compareCadenceLock(closeLockTarget, closeLockDonor, { cadenceLockThresholdBpm: 7 }).suggestions.find(
    (item) => item.lockedFile === "target" && item.kind === "cadence_lock",
  )?.canReplace,
  "cadence-lock uses at-least, so a 7 bpm gap should be correctable at a 7 bpm threshold",
);
assert(
  !compareCadenceLock(closeLockTarget, closeLockDonor, { cadenceLockThresholdBpm: 8 }).suggestions.find(
    (item) => item.lockedFile === "target" && item.kind === "cadence_lock",
  )?.canReplace,
  "raising the cadence-lock heart-rate threshold to 8 should make a 7 bpm gap uncorrectable",
);

const diffTarget = activity("watch-diff", differenceSamples({ seconds: 13, targetHr: 160, donorHr: 148 }));
const diffDonor = activity("strap-diff", differenceSamples({ seconds: 13, targetHr: 148, donorHr: 148 }));
assert(
  detectHeartRateDisagreementSections(diffTarget, diffDonor).length === 1,
  "a 12s heart-rate difference should be detected by default",
);
assert(
  detectHeartRateDisagreementSections(diffTarget, diffDonor, [], { hrDifferenceDurationSeconds: 12 }).length === 0,
  "heart-rate difference duration uses more-than, so 12s should not match a 12s minimum",
);
assert(
  detectHeartRateDisagreementSections(diffTarget, diffDonor, [], { hrDifferenceThresholdBpm: 12 }).length === 0,
  "heart-rate difference uses more-than, so a 12 bpm gap should not match a 12 bpm threshold",
);

const sixBpmTarget = activity("watch-six", differenceSamples({ seconds: 13, targetHr: 154, donorHr: 148 }));
const sixBpmDonor = activity("strap-six", differenceSamples({ seconds: 13, targetHr: 148, donorHr: 148 }));
assert(
  detectHeartRateDisagreementSections(sixBpmTarget, sixBpmDonor).length === 1,
  "a 6 bpm heart-rate difference should be detected by default",
);
assert(
  detectHeartRateDisagreementSections(sixBpmTarget, sixBpmDonor, [], { hrDifferenceThresholdBpm: 6 }).length === 0,
  "raising the heart-rate difference threshold to 6 should hide a 6 bpm gap",
);

const defaultDiff = compareCadenceLock(diffTarget, diffDonor);
const defaultDiffSuggestion = listed(defaultDiff, "heart_rate_difference")[0];
assert(defaultDiffSuggestion?.canReplace, "a 12 bpm heart-rate difference should be replaceable by default");

console.log("detection-rule tests passed");

function listed(analysis, kind) {
  return analysis.suggestions.filter(
    (item) => item.lockedFile === "target" && item.kind === kind && shouldReportCadenceLock(item),
  );
}

function lockSamples({ lockSeconds, lockedHr, trueHr, cadence }) {
  const samples = [];
  for (let second = 0; second < 40; second += 1) {
    const locked = second >= 8 && second < 8 + lockSeconds;
    samples.push({
      heartRate: locked ? lockedHr : trueHr,
      cadence,
    });
  }
  return samples;
}

function differenceSamples({ seconds, targetHr, donorHr }) {
  const samples = [];
  for (let second = 0; second < 30; second += 1) {
    const differ = second >= 8 && second < 8 + seconds;
    samples.push({
      heartRate: differ ? targetHr : donorHr,
      cadence: 86,
    });
  }
  return samples;
}

function activity(name, samples) {
  const start = Date.parse("2026-06-01T00:00:00.000Z");
  return {
    name,
    sport: "running",
    records: samples.map((sample, index) => ({
      timestamp: new Date(start + index * 1000),
      time: start + index * 1000,
      heartRate: sample.heartRate,
      filledHeartRate: sample.heartRate,
      cadence: sample.cadence,
    })),
  };
}

function assert(condition, message) {
  if (!condition) {
    console.error(message);
    process.exit(1);
  }
}
