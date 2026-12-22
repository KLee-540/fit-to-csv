import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { convertFit, baseName } from "../src/convert.js";
import { toCsv } from "../src/csv.js";

const files = process.argv.slice(2);
if (files.length === 0) {
  console.error("Usage: node scripts/convert-cli.mjs <file.fit>...");
  process.exit(1);
}

const outDir = path.resolve("output");
await mkdir(outDir, { recursive: true });

for (const file of files) {
  const buffer = await readFile(file);
  const arrayBuffer = buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength);
  const result = await convertFit(arrayBuffer, { timeZone: "local" });
  const name = baseName(path.basename(file));

  await writeFile(path.join(outDir, `${name}_records.csv`), toCsv(result.records.rows, result.records.columns));
  await writeFile(path.join(outDir, `${name}_laps.csv`), toCsv(result.laps.rows, result.laps.columns));
  await writeFile(path.join(outDir, `${name}_pauses.csv`), toCsv(result.pauses.rows, result.pauses.columns));
  await writeFile(path.join(outDir, `${name}_summary.csv`), toCsv(result.sessions.rows, result.sessions.columns));

  console.log(
    `${path.basename(file)} -> ${result.records.rows.length} records, ${result.laps.rows.length} laps, ${result.pauses.rows.length} pauses, ${result.summary.distance_m} m`,
  );
}
