import { parseFitActivity } from "../src/parse-activity.js";
import { applyHeartRateFixes, compareCadenceLock } from "../src/cadence-lock.js";
import { writeCorrectedFit } from "../src/write-corrected-fit.js";
import FitParser from "fit-file-parser";
import { FitBaseType, FitEncoder } from "fit-file-parser/encoder";

const start = new Date("2026-06-01T00:00:00.000Z");
const lockedRecords = [];
const donorRecords = [];

for (let second = 0; second < 180; second += 1) {
  const timestamp = new Date(start.getTime() + second * 1000);
  const cadence = 86;
  const trueHr = 148 + Math.round(Math.sin(second / 18) * 6);
  const lockedHr = second >= 40 && second < 110 ? cadence * 2 : trueHr;
  lockedRecords.push({
    timestamp,
    cadence,
    heartRate: second === 50 ? null : lockedHr,
    omitHeartRateField: second === 51,
    distance: second * 3.1,
    speed: 3.1,
    altitude: 20 + (second % 5),
    power: 210,
    lat: 22.3,
    lon: 114.2,
  });
  donorRecords.push({
    timestamp,
    cadence,
    heartRate: trueHr,
    distance: second * 3.1,
    speed: 3.1,
  });
}

const original = encodeActivity(lockedRecords, { summaries: true, device: true });
const donor = encodeActivity(donorRecords, { summaries: false, device: false });
const locked = await load(original, "watch-corrected-fit.fit");
const good = await load(donor, "strap-corrected-fit.fit");
const analysis = compareCadenceLock(locked.activity, good.activity);
const selected = new Set(
  analysis.suggestions
    .filter((suggestion) => suggestion.canReplace && suggestion.lockedFile === "target")
    .map((suggestion) => suggestion.id),
);
assert(selected.size > 0, "expected replaceable sections");

const applied = applyHeartRateFixes(
  locked.activity.records,
  good.activity.records,
  analysis.suggestions,
  selected,
);
const correctedBytes = writeCorrectedFit(original, applied);
const before = await parseNative(original);
const after = await parseNative(correctedBytes);

assert(after.records.length === before.records.length, "record count changed");
assert((after.laps?.length ?? 0) === (before.laps?.length ?? 0), "lap count changed");
assert((after.sessions?.length ?? 0) === (before.sessions?.length ?? 0), "session count changed");
assert((after.events?.length ?? 0) === (before.events?.length ?? 0), "event count changed");
assert((after.device_infos?.length ?? 0) === (before.device_infos?.length ?? 0), "device info count changed");

const appliedByTime = new Map(applied.map((record) => [record.time, record]));
let changedRecords = 0;
for (let index = 0; index < before.records.length; index += 1) {
  const left = before.records[index];
  const right = after.records[index];
  const appliedRecord = appliedByTime.get(left.timestamp.getTime());
  for (const key of new Set([...Object.keys(left), ...Object.keys(right)])) {
    if (key === "heart_rate") continue;
    assert(sameValue(left[key], right[key]), `record ${index} changed ${key}`);
  }
  if (appliedRecord?.heartRateCorrected && lockedRecords[index].omitHeartRateField !== true) {
    assert(right.heart_rate === appliedRecord.heartRate, `record ${index} heart rate was not corrected`);
    if (left.heart_rate !== right.heart_rate) changedRecords += 1;
  } else {
    assert(sameValue(left.heart_rate, right.heart_rate), `record ${index} heart rate changed unexpectedly`);
  }
}
assert(changedRecords > 0, "expected corrected heart-rate samples");
assert(after.records[51].heart_rate == null, "record without a heart-rate field gained heart rate");
assert(after.records[50].heart_rate === applied[50].heartRate, "missing heart-rate sample was not written");

assertSummary(before.laps[0], after.laps[0], after.records, "lap");
assertSummary(before.sessions[0], after.sessions[0], after.records, "session");
assert(before.sessions[0].total_distance === after.sessions[0].total_distance, "session distance changed");
assert(before.laps[0].total_distance === after.laps[0].total_distance, "lap distance changed");
assert(sameValue(before.device_infos[0], after.device_infos[0]), "device info changed");

console.log("corrected FIT tests passed");

function assertSummary(beforeMessage, afterMessage, records, label) {
  const stats = summarize(records, beforeMessage.start_time, beforeMessage.timestamp);
  for (const key of Object.keys(beforeMessage)) {
    if (key === "avg_heart_rate" || key === "max_heart_rate" || key === "min_heart_rate") continue;
    assert(sameValue(beforeMessage[key], afterMessage[key]), `${label} changed ${key}`);
  }
  assert(afterMessage.avg_heart_rate === stats.avg, `${label} avg heart rate was not updated`);
  assert(afterMessage.max_heart_rate === stats.max, `${label} max heart rate was not updated`);
  assert(afterMessage.min_heart_rate === stats.min, `${label} min heart rate was not updated`);
}

function summarize(records, startTime, endTime) {
  const values = records
    .filter((record) => record.timestamp >= startTime && record.timestamp <= endTime)
    .map((record) => record.heart_rate)
    .filter((value) => Number.isFinite(value) && value >= 1 && value <= 254);
  return {
    avg: Math.round(values.reduce((sum, value) => sum + value, 0) / values.length),
    max: Math.max(...values),
    min: Math.min(...values),
  };
}

async function load(bytes, name) {
  const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  return {
    name,
    activity: await parseFitActivity(buffer.slice(0)),
  };
}

async function parseNative(bytes) {
  const parser = new FitParser({
    force: false,
    strict: true,
    mode: "list",
  });
  return parser.parseAsync(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
}

function encodeActivity(records, options) {
  const encoder = new FitEncoder();
  encoder.writeMessage(0, [
    field(0, FitBaseType.Enum, 4),
    field(1, FitBaseType.Uint16, 1),
    field(4, FitBaseType.Uint32, FitEncoder.toFitTimestamp(records[0].timestamp)),
  ]);

  if (options.device) {
    encoder.writeMessage(23, [
      field(253, FitBaseType.Uint32, FitEncoder.toFitTimestamp(records[0].timestamp)),
      field(2, FitBaseType.Uint16, 1),
      field(3, FitBaseType.Uint16, 1234),
    ]);
  }

  for (const record of records) {
    const fields = [
      field(253, FitBaseType.Uint32, FitEncoder.toFitTimestamp(record.timestamp)),
      field(4, FitBaseType.Uint8, record.cadence),
      field(5, FitBaseType.Uint32, Math.round(record.distance * 100)),
      field(6, FitBaseType.Uint16, Math.round(record.speed * 1000)),
    ];
    if (!record.omitHeartRateField) {
      fields.push(field(3, FitBaseType.Uint8, record.heartRate == null ? 0xff : record.heartRate));
    }
    if (record.altitude != null) {
      fields.push(field(2, FitBaseType.Uint16, Math.round((record.altitude + 500) * 5)));
    }
    if (record.power != null) {
      fields.push(field(7, FitBaseType.Uint16, record.power));
    }
    if (record.lat != null) {
      fields.push(field(0, FitBaseType.Sint32, Math.round(record.lat / (180 / 2 ** 31))));
      fields.push(field(1, FitBaseType.Sint32, Math.round(record.lon / (180 / 2 ** 31))));
    }
    encoder.writeMessage(20, fields, 1);
  }

  const heartRates = records.map((record) => record.heartRate).filter((value) => value != null);
  const avg = Math.round(heartRates.reduce((sum, value) => sum + value, 0) / heartRates.length);
  const max = Math.max(...heartRates);
  const min = Math.min(...heartRates);
  const end = records[records.length - 1].timestamp;
  const startTime = FitEncoder.toFitTimestamp(records[0].timestamp);
  const endTime = FitEncoder.toFitTimestamp(end);

  if (options.summaries) {
    encoder.writeMessage(19, [
      field(253, FitBaseType.Uint32, endTime),
      field(2, FitBaseType.Uint32, startTime),
      field(9, FitBaseType.Uint32, Math.round(records[records.length - 1].distance * 100)),
      field(15, FitBaseType.Uint8, avg),
      field(16, FitBaseType.Uint8, max),
      field(63, FitBaseType.Uint8, min),
    ], 2);
    encoder.writeMessage(18, [
      field(253, FitBaseType.Uint32, endTime),
      field(2, FitBaseType.Uint32, startTime),
      field(5, FitBaseType.Enum, 1),
      field(7, FitBaseType.Uint32, (records.length - 1) * 1000),
      field(8, FitBaseType.Uint32, (records.length - 1) * 1000),
      field(9, FitBaseType.Uint32, Math.round(records[records.length - 1].distance * 100)),
      field(16, FitBaseType.Uint8, avg),
      field(17, FitBaseType.Uint8, max),
      field(64, FitBaseType.Uint8, min),
    ], 3);
  } else {
    encoder.writeMessage(18, [
      field(253, FitBaseType.Uint32, endTime),
      field(2, FitBaseType.Uint32, startTime),
      field(5, FitBaseType.Enum, 1),
      field(7, FitBaseType.Uint32, (records.length - 1) * 1000),
      field(8, FitBaseType.Uint32, (records.length - 1) * 1000),
    ], 2);
  }

  return encoder.close();
}

function field(number, baseType, value) {
  const size = baseType === FitBaseType.Sint32 || baseType === FitBaseType.Uint32
    ? 4
    : baseType === FitBaseType.Uint16
      ? 2
      : 1;
  return { number, size, baseType, value };
}

function sameValue(left, right) {
  if (left instanceof Date && right instanceof Date) return left.getTime() === right.getTime();
  if (left && right && typeof left === "object") return JSON.stringify(left) === JSON.stringify(right);
  return Object.is(left, right);
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}
