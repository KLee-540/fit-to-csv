import FitParser from "fit-file-parser";
import { fillActivityHeartRate } from "./interpolate-heart-rate.js";

export async function parseFitActivity(arrayBuffer) {
  const parser = new FitParser({
    force: true,
    mode: "list",
    speedUnit: "km/h",
    lengthUnit: "m",
    temperatureUnit: "celsius",
    elapsedRecordField: true,
  });

  const data = await parser.parseAsync(arrayBuffer);
  const session = data.sessions?.[0] ?? {};
  const sport = String(session.sport ?? data.sports?.[0]?.sport ?? data.records?.[0]?.activity_type ?? "");
  const records = fillActivityHeartRate(
    (data.records ?? [])
      .filter((record) => record?.timestamp instanceof Date && !Number.isNaN(record.timestamp.getTime()))
      .map((record) => ({
        timestamp: record.timestamp,
        time: record.timestamp.getTime(),
        heartRate: finiteOrNull(record.heart_rate),
        cadence: finiteOrNull(record.cadence),
        speed: finiteOrNull(record.speed),
      })),
  );

  return {
    sport,
    manufacturer: data.file_ids?.[0]?.manufacturer ?? "",
    product: data.file_ids?.[0]?.product_name ?? data.file_ids?.[0]?.product ?? "",
    start: records[0]?.timestamp ?? session.start_time ?? null,
    end: records[records.length - 1]?.timestamp ?? session.timestamp ?? null,
    records,
  };
}

function finiteOrNull(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}
