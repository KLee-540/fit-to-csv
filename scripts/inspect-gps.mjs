import { readFile } from "node:fs/promises";
import FitParser from "fit-file-parser";

const file = process.argv[2];
const parser = new FitParser({
  force: false,
  mode: "list",
  speedUnit: "km/h",
  lengthUnit: "m",
  elapsedRecordField: true,
});

const data = await parser.parseAsync(await readFile(file));
const records = data.records ?? [];
const withGps = records.find((r) => r.position_lat != null && r.position_long != null);
const mid = records[Math.floor(records.length / 2)];
console.log("gps sample", JSON.stringify(withGps, dateReplacer, 2));
console.log("mid sample", JSON.stringify(mid, dateReplacer, 2));
console.log("lap keys", Object.keys(data.laps?.[0] ?? {}).sort().join(", "));
console.log("lap 0", JSON.stringify(data.laps?.[0], dateReplacer, 2));
console.log("sport", JSON.stringify(data.sports?.[0], dateReplacer, 2));
console.log("file_id", JSON.stringify(data.file_ids?.[0], dateReplacer, 2));

function dateReplacer(_key, value) {
  return value instanceof Date ? value.toISOString() : value;
}
