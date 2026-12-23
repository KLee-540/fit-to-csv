import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { FitBaseType, FitEncoder } from "fit-file-parser/encoder";

const outDir = path.resolve(process.argv[2] ?? "/tmp/fit-samples");
await mkdir(outDir, { recursive: true });

const start = new Date("2026-06-01T00:00:00.000Z");
const locked = [];
const good = [];

for (let second = 0; second < 180; second += 1) {
  const timestamp = new Date(start.getTime() + second * 1000);
  const cadence = 86;
  const trueHr = 148 + Math.round(Math.sin(second / 18) * 6);
  const lockedHr = second >= 40 && second < 110 ? cadence * 2 : trueHr;
  locked.push({ timestamp, cadence, heartRate: lockedHr, distance: second * 3.1, speed: 3.1 });
  good.push({ timestamp, cadence, heartRate: trueHr, distance: second * 3.1, speed: 3.1 });
}

await writeFile(path.join(outDir, "watch-cadence-lock.fit"), encodeActivity(locked, "running"));
await writeFile(path.join(outDir, "strap-good-hr.fit"), encodeActivity(good, "running"));
console.log(`Wrote cadence-lock samples to ${outDir}`);

function encodeActivity(records, sport) {
  const encoder = new FitEncoder();
  encoder.writeMessage(0, [
    field(0, FitBaseType.Enum, 4),
    field(1, FitBaseType.Uint16, 1),
    field(4, FitBaseType.Uint32, FitEncoder.toFitTimestamp(records[0].timestamp)),
  ]);

  for (const record of records) {
    encoder.writeMessage(
      20,
      [
        field(253, FitBaseType.Uint32, FitEncoder.toFitTimestamp(record.timestamp)),
        field(3, FitBaseType.Uint8, record.heartRate),
        field(4, FitBaseType.Uint8, record.cadence),
        field(5, FitBaseType.Uint32, Math.round(record.distance * 100)),
        field(6, FitBaseType.Uint16, Math.round(record.speed * 1000)),
      ],
      1,
    );
  }

  encoder.writeMessage(
    18,
    [
      field(253, FitBaseType.Uint32, FitEncoder.toFitTimestamp(records[records.length - 1].timestamp)),
      field(2, FitBaseType.Uint32, FitEncoder.toFitTimestamp(records[0].timestamp)),
      field(5, FitBaseType.Enum, sport === "running" ? 1 : 2),
      field(7, FitBaseType.Uint32, (records.length - 1) * 1000),
      field(8, FitBaseType.Uint32, (records.length - 1) * 1000),
    ],
    2,
  );

  return encoder.close();
}

function field(number, baseType, value) {
  const size = baseType === FitBaseType.Uint32 ? 4 : baseType === FitBaseType.Uint16 ? 2 : 1;
  return { number, size, baseType, value };
}
