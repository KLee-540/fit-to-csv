import { readFile } from "node:fs/promises";
import FitParser from "fit-file-parser";

const files = process.argv.slice(2);
if (files.length === 0) {
  console.error("Usage: node scripts/inspect-fit.mjs <file.fit>...");
  process.exit(1);
}

const parser = new FitParser({
  force: false,
  mode: "list",
  speedUnit: "km/h",
  lengthUnit: "m",
  temperatureUnit: "celsius",
  elapsedRecordField: true,
});

for (const file of files) {
  const content = await readFile(file);
  const data = await parser.parseAsync(content);
  const records = data.records ?? [];
  const sample = records[0] ?? {};
  const keys = new Set();
  for (const record of records) {
    for (const key of Object.keys(record)) keys.add(key);
  }

  console.log("FILE", file);
  console.log(" top-level keys:", Object.keys(data).sort().join(", "));
  console.log(" sessions:", data.sessions?.length ?? 0);
  console.log(" laps:", data.laps?.length ?? 0);
  console.log(" records:", records.length);
  console.log(" record fields:", [...keys].sort().join(", "));
  console.log(" first record:", JSON.stringify(sample, dateReplacer, 2));
  if (data.sessions?.[0]) {
    console.log(" first session keys:", Object.keys(data.sessions[0]).sort().join(", "));
    console.log(
      " first session summary:",
      JSON.stringify(
        pick(data.sessions[0], [
          "sport",
          "sub_sport",
          "start_time",
          "timestamp",
          "total_elapsed_time",
          "total_timer_time",
          "total_distance",
          "total_ascent",
          "total_descent",
          "avg_heart_rate",
          "max_heart_rate",
          "avg_speed",
          "max_speed",
          "total_calories",
        ]),
        dateReplacer,
        2,
      ),
    );
  }
  console.log("");
}

function pick(obj, keys) {
  const out = {};
  for (const key of keys) {
    if (obj[key] !== undefined) out[key] = obj[key];
  }
  return out;
}

function dateReplacer(_key, value) {
  return value instanceof Date ? value.toISOString() : value;
}
