import { readFile } from "node:fs/promises";
import { convertFit } from "../src/convert.js";
import { syncActivityRows } from "../src/sync-activities.js";

const afternoon = await convert("/tmp/user-fit/Afternoon_Run.fit");
const coros = await convert("/tmp/user-fit/482628318642864232_e5a9357d42.fit");

const alignedStart = performance.now();
const aligned = syncActivityRows(coros.records.rows, afternoon.records.rows);
const alignedMs = performance.now() - alignedStart;
assert(aligned.offsetMs === 0, `expected aligned files to keep a 0 ms offset, got ${aligned.offsetMs}`);
assert(aligned.method === "timestamp", `expected timestamp sync, got ${aligned.method}`);
assert(aligned.gps.status === "matched", `expected GPS match, got ${aligned.gps.status}`);
assert(aligned.gps.median_m < 20, `expected GPS median under 20 m, got ${aligned.gps.median_m}`);
assert(alignedMs < 500, `aligned compare sync took ${Math.round(alignedMs)} ms`);

const fenix = await convert("/tmp/fit-samples/fenix-run.fit");
const shifted = fenix.records.rows.map((row) => ({
  ...row,
  timestamp: new Date(Date.parse(row.timestamp) + 12000).toISOString(),
  latitude: row.latitude,
  longitude: row.longitude,
}));
const shiftStart = performance.now();
const recovered = syncActivityRows(fenix.records.rows, shifted);
const shiftMs = performance.now() - shiftStart;
assert(recovered.method === "gps", `expected GPS recovery for a 12 s shift, got ${recovered.method}`);
assert(recovered.offsetMs === -12000, `expected -12 s GPS offset, got ${recovered.offsetMs}`);
assert(shiftMs < 1500, `shifted GPS sync took ${Math.round(shiftMs)} ms`);

console.log("sync speed tests passed");
console.log(
  JSON.stringify(
    {
      alignedMs: Math.round(alignedMs),
      alignedGps: aligned.gps,
      shiftMs: Math.round(shiftMs),
      recoveredOffsetMs: recovered.offsetMs,
    },
    null,
    2,
  ),
);

async function convert(path) {
  const buffer = await readFile(path);
  return convertFit(buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength), { timeZone: "local" });
}

function assert(condition, message) {
  if (!condition) {
    console.error(message);
    process.exit(1);
  }
}
