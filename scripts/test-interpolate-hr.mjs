import { readFile } from "node:fs/promises";
import { convertFit } from "../src/convert.js";
import { parseFitActivity } from "../src/parse-activity.js";
import { compareCadenceLock } from "../src/cadence-lock.js";
import { interpolateHeartRates } from "../src/interpolate-heart-rate.js";

const samples = interpolateHeartRates([
  { time: 0, heartRate: 80 },
  { time: 1000, heartRate: null },
  { time: 2000, heartRate: null },
  { time: 3000, heartRate: null },
  { time: 4000, heartRate: null },
  { time: 5000, heartRate: 90 },
  { time: 6000, heartRate: null },
]);
assert(samples[0].filled === 80 && samples[0].interpolated === false, "recorded start should stay unchanged");
assert(samples[1].filled === 82 && samples[1].interpolated === true, `expected 82 at 1s, got ${samples[1].filled}`);
assert(samples[2].filled === 84 && samples[2].interpolated === true, `expected 84 at 2s, got ${samples[2].filled}`);
assert(samples[3].filled === 86 && samples[3].interpolated === true, `expected 86 at 3s, got ${samples[3].filled}`);
assert(samples[4].filled === 88 && samples[4].interpolated === true, `expected 88 at 4s, got ${samples[4].filled}`);
assert(samples[5].filled === 90 && samples[5].interpolated === false, "recorded end should stay unchanged");
assert(samples[6].filled == null && samples[6].interpolated === false, "do not guess past the last recorded heart rate");

const linearGap = interpolateHeartRates([
  { time: 0, heartRate: 81 },
  { time: 1000, heartRate: null },
  { time: 2000, heartRate: null },
  { time: 3000, heartRate: null },
  { time: 4000, heartRate: null },
  { time: 5000, heartRate: 84 },
]).map((sample) => sample.filled);
assert(
  JSON.stringify(linearGap) === JSON.stringify([81, 81.6, 82.2, 82.8, 83.4, 84]),
  `expected linear gap values, got ${linearGap.join(", ")}`,
);

const afternoonPath = process.argv[2] ?? "/tmp/user-fit/Afternoon_Run.fit";
const corosPath = process.argv[3] ?? "/tmp/user-fit/482628318642864232_e5a9357d42.fit";

const afternoon = await load(afternoonPath);
const converted = await convertFit(afternoon.buffer, { timeZone: "local" });
const rows = converted.records.rows;
const recorded = rows.filter((row) => row.heart_rate_bpm !== "" && row.heart_rate_bpm != null);
const filled = rows.filter((row) => row.heart_rate_filled_bpm !== "" && row.heart_rate_filled_bpm != null);
const interpolated = rows.filter((row) => row.heart_rate_interpolated === true);

assert(recorded.length === 882, `expected 882 recorded Afternoon_Run heart-rate samples, got ${recorded.length}`);
assert(interpolated.length > 3000, `expected most Afternoon_Run gaps to be filled, got ${interpolated.length}`);
assert(filled.length === recorded.length + interpolated.length, "filled heart rate should include recorded and interpolated samples");
assert(
  recorded.every((row) => Number(row.heart_rate_filled_bpm) === Number(row.heart_rate_bpm) && row.heart_rate_interpolated === false),
  "recorded heart-rate samples should be copied unchanged into the filled column",
);

const firstGap = firstInteriorGap(rows);
assert(firstGap, "expected an interior Afternoon_Run heart-rate gap");
assert(
  firstGap.interpolated.every((row, index) => {
    const expected = Math.round(
      (firstGap.startHr + ((firstGap.endHr - firstGap.startHr) * (index + 1)) / (firstGap.interpolated.length + 1)) * 10,
    ) / 10;
    return Number(row.heart_rate_filled_bpm) === expected && row.heart_rate_bpm === "";
  }),
  `first Afternoon_Run gap was not filled from ${firstGap.startHr} to ${firstGap.endHr}`,
);

const coros = await load(corosPath);
const analysis = compareCadenceLock(
  { ...coros.activity, name: "coros" },
  { ...afternoon.activity, name: "afternoon" },
);
assert(analysis.suggestions.length > 0, "expected cadence-lock sections on the COROS file");
assert(
  analysis.suggestions.every((suggestion) => suggestion.donorCoverage >= 0.9),
  `filled donor heart rate should cover the locked sections, got ${analysis.suggestions.map((item) => item.donorCoverage).join(", ")}`,
);
assert(
  analysis.suggestions.some((suggestion) => suggestion.canReplace),
  "at least one COROS lock section should be replaceable after filling the 5-second donor heart rate",
);
const reported = analysis.suggestions.filter(
  (suggestion) => suggestion.lockedFile === "target" && (suggestion.deltaBpm == null || suggestion.deltaBpm >= 5),
);
assert(
  reported.some((suggestion) => suggestion.kind === "cadence_lock" && suggestion.canReplace),
  "expected replaceable cadence-lock sections to stay in the review",
);
assert(
  reported.some(
    (suggestion) =>
      suggestion.kind === "heart_rate_difference" &&
      suggestion.canReplace &&
      suggestion.startMs <= Date.parse("2026-12-22T16:05:00+08:00") &&
      suggestion.endMs >= Date.parse("2026-12-22T16:11:00+08:00"),
  ),
  "expected the 4:05 pm to 4:11 pm heart-rate difference to be included even without cadence lock",
);
assert(
  reported.every((suggestion) => suggestion.deltaBpm == null || suggestion.deltaBpm >= 5),
  "reported sections should differ by at least 5 bpm",
);
assert(
  analysis.suggestions
    .filter((suggestion) => suggestion.lockedFile === "target" && suggestion.kind === "cadence_lock" && suggestion.deltaBpm < 5)
    .every((suggestion) => !suggestion.canReplace),
  "cadence-lock sections within 5 bpm of the other file should stay hidden from the review",
);

const dense = await convertFit((await load("/tmp/fit-samples/strap-good-hr.fit")).buffer, { timeZone: "utc" });
assert(
  dense.records.rows.every((row) => row.heart_rate_interpolated === false),
  "a 1-second heart-rate file should not invent interpolated samples",
);

console.log("heart-rate interpolation tests passed");
console.log(
  JSON.stringify(
    {
      recorded: recorded.length,
      interpolated: interpolated.length,
      filled: filled.length,
      firstGap: {
        start: firstGap.startHr,
        end: firstGap.endHr,
        filled: firstGap.interpolated.map((row) => row.heart_rate_filled_bpm),
      },
      linearSample: interpolateHeartRates([
        { time: 0, heartRate: 81 },
        { time: 1000, heartRate: null },
        { time: 2000, heartRate: null },
        { time: 3000, heartRate: null },
        { time: 4000, heartRate: null },
        { time: 5000, heartRate: 84 },
      ]).map((sample) => sample.filled),
      replaceable: analysis.suggestions.filter((suggestion) => suggestion.canReplace).length,
      blocked: analysis.suggestions.filter((suggestion) => !suggestion.canReplace).map((suggestion) => suggestion.reason),
    },
    null,
    2,
  ),
);

async function load(file) {
  const buffer = await readFile(file);
  const arrayBuffer = buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength);
  return { buffer: arrayBuffer, activity: await parseFitActivity(arrayBuffer) };
}

function firstInteriorGap(convertedRows) {
  let start = -1;
  for (let index = 0; index < convertedRows.length; index += 1) {
    if (convertedRows[index].heart_rate_bpm === "" || convertedRows[index].heart_rate_bpm == null) continue;
    if (start >= 0 && index > start + 1) {
      return {
        startHr: Number(convertedRows[start].heart_rate_bpm),
        endHr: Number(convertedRows[index].heart_rate_bpm),
        interpolated: convertedRows.slice(start + 1, index),
      };
    }
    start = index;
  }
  return null;
}

function assert(condition, message) {
  if (!condition) {
    console.error(message);
    process.exit(1);
  }
}
