import { readFile } from "node:fs/promises";
import { parseFitActivity } from "../src/parse-activity.js";
import { applyHeartRateFixes, compareCadenceLock, detectCadenceLockSections } from "../src/cadence-lock.js";
import { convertFit } from "../src/convert.js";

const lockedPath = process.argv[2] ?? "/tmp/fit-samples/watch-cadence-lock.fit";
const goodPath = process.argv[3] ?? "/tmp/fit-samples/strap-good-hr.fit";

const locked = await load(lockedPath, "watch-cadence-lock.fit");
const good = await load(goodPath, "strap-good-hr.fit");

const lockedSections = detectCadenceLockSections(locked.activity);
const goodSections = detectCadenceLockSections(good.activity);
assert(lockedSections.length === 1, `expected 1 lock section, got ${lockedSections.length}`);
assert(goodSections.length === 0, `good file should not look cadence-locked, got ${goodSections.length}`);
assert(lockedSections[0].duration_s >= 60, `lock section too short: ${lockedSections[0].duration_s}`);

const analysis = compareCadenceLock(locked.activity, good.activity);
const suggestion = analysis.suggestions.find((item) => item.lockedFile === "target" && item.canReplace);
assert(suggestion, "expected a replaceable suggestion for the locked file");
assert(suggestion.donorMedianHr < 165, `donor HR should be the true heart rate, got ${suggestion.donorMedianHr}`);

const selected = applyHeartRateFixes(
  locked.activity.records,
  good.activity.records,
  analysis.suggestions,
  new Set([suggestion.id]),
);
const replaced = selected.filter((record) => record.heartRateCorrected);
assert(replaced.length >= 60, `expected most locked samples to be replaced, got ${replaced.length}`);
assert(
  replaced.every((record) => record.heartRate < 165 && record.heartRateOriginal >= 166),
  "replaced samples should swap locked HR for the strap HR",
);

const skipped = applyHeartRateFixes(
  locked.activity.records,
  good.activity.records,
  analysis.suggestions,
  new Set(),
);
assert(
  skipped.every((record) => record.heartRateCorrected === false),
  "skipping every section should leave heart rate unchanged",
);

const converted = await convertFit(locked.buffer, { timeZone: "utc" });
assert(converted.records.rows.length === locked.activity.records.length, "parsed and converted record counts should match");

const fenix = await load("/tmp/fit-samples/fenix-run.fit", "fenix-run.fit");
const fenixLocks = detectCadenceLockSections(fenix.activity);
assert(fenixLocks.length === 0, `fenix sample should not be flagged, got ${fenixLocks.length}`);

console.log("cadence-lock tests passed");
console.log(
  JSON.stringify(
    {
      lockStart: lockedSections[0].start.toISOString(),
      lockEnd: lockedSections[0].end.toISOString(),
      duration_s: lockedSections[0].duration_s,
      lockedMedianHr: suggestion.lockedMedianHr,
      donorMedianHr: suggestion.donorMedianHr,
      replaced: replaced.length,
    },
    null,
    2,
  ),
);

async function load(file, name) {
  const buffer = await readFile(file);
  const arrayBuffer = buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength);
  const activity = await parseFitActivity(arrayBuffer);
  activity.name = name;
  return { buffer: arrayBuffer, activity };
}

function assert(condition, message) {
  if (!condition) {
    console.error(message);
    process.exit(1);
  }
}
