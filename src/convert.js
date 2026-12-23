import FitParser from "fit-file-parser";
import { fillConvertedHeartRate } from "./interpolate-heart-rate.js";

const RECORD_COLUMNS = [
  ["timestamp", "timestamp"],
  ["elapsed_time", "elapsed_time_s"],
  ["timer_time", "timer_time_s"],
  ["paused", "paused"],
  ["position_lat", "latitude"],
  ["position_long", "longitude"],
  ["distance", "distance_m"],
  ["speed", "speed_kmh"],
  ["pace_min_per_km", "pace_min_per_km"],
  ["enhanced_altitude", "enhanced_altitude_m"],
  ["altitude", "altitude_m"],
  ["heart_rate", "heart_rate_bpm"],
  ["heart_rate_filled", "heart_rate_filled_bpm"],
  ["heart_rate_interpolated", "heart_rate_interpolated"],
  ["cadence", "cadence"],
  ["power", "power_w"],
  ["temperature", "temperature_c"],
  ["gps_accuracy", "gps_accuracy_m"],
  ["vertical_oscillation", "vertical_oscillation_mm"],
  ["vertical_ratio", "vertical_ratio_pct"],
  ["stance_time", "stance_time_ms"],
  ["step_length", "step_length_mm"],
];

const LAP_COLUMNS = [
  ["start_time", "start_time"],
  ["timestamp", "timestamp"],
  ["sport", "sport"],
  ["total_elapsed_time", "elapsed_time_s"],
  ["total_timer_time", "timer_time_s"],
  ["total_distance", "distance_m"],
  ["avg_speed", "avg_speed_kmh"],
  ["max_speed", "max_speed_kmh"],
  ["avg_heart_rate", "avg_heart_rate_bpm"],
  ["max_heart_rate", "max_heart_rate_bpm"],
  ["min_heart_rate", "min_heart_rate_bpm"],
  ["avg_cadence", "avg_cadence"],
  ["max_cadence", "max_cadence"],
  ["avg_power", "avg_power_w"],
  ["total_ascent", "ascent_m"],
  ["total_descent", "descent_m"],
  ["total_calories", "calories"],
  ["lap_trigger", "lap_trigger"],
];

const PAUSE_COLUMNS = [
  ["pause", "pause"],
  ["start_time", "start_time"],
  ["end_time", "end_time"],
  ["duration_s", "duration_s"],
  ["stop_type", "stop_type"],
];

const SESSION_COLUMNS = [
  ["sport", "sport"],
  ["sub_sport", "sub_sport"],
  ["start_time", "start_time"],
  ["timestamp", "timestamp"],
  ["total_elapsed_time", "elapsed_time_s"],
  ["total_timer_time", "timer_time_s"],
  ["paused_time_s", "paused_time_s"],
  ["pause_count", "pause_count"],
  ["total_distance", "distance_m"],
  ["avg_speed", "avg_speed_kmh"],
  ["max_speed", "max_speed_kmh"],
  ["avg_heart_rate", "avg_heart_rate_bpm"],
  ["max_heart_rate", "max_heart_rate_bpm"],
  ["min_heart_rate", "min_heart_rate_bpm"],
  ["avg_cadence", "avg_cadence"],
  ["avg_power", "avg_power_w"],
  ["total_ascent", "ascent_m"],
  ["total_descent", "descent_m"],
  ["total_calories", "calories"],
  ["total_cycles", "cycles"],
];

export async function convertFit(arrayBuffer, options = {}) {
  const timeZone = options.timeZone ?? "local";
  const parser = new FitParser({
    force: true,
    mode: "list",
    speedUnit: "km/h",
    lengthUnit: "m",
    temperatureUnit: "celsius",
    elapsedRecordField: true,
  });

  const data = await parser.parseAsync(arrayBuffer);
  const pauseIntervals = extractPauses(data.events ?? [], data.records ?? [], data.sessions?.[0]);
  const records = fillConvertedHeartRate(
    (data.records ?? []).map((record) =>
      normalizeRow(withPace(withPaused(record, pauseIntervals)), RECORD_COLUMNS, timeZone),
    ),
  );
  const laps = (data.laps ?? []).map((lap) =>
    normalizeRow(lap, LAP_COLUMNS, timeZone),
  );
  const pauses = pauseIntervals.map((pause, index) =>
    normalizeRow(
      {
        pause: index + 1,
        start_time: pause.start,
        end_time: pause.end,
        duration_s: pause.duration_s,
        stop_type: pause.stop_type,
      },
      PAUSE_COLUMNS,
      timeZone,
    ),
  );
  const pausedTime = pausedTimeSeconds(pauseIntervals, data.sessions?.[0]);
  const sessions = (data.sessions ?? []).map((session) =>
    normalizeRow(
      { ...session, pause_count: pauses.length, paused_time_s: pausedTime },
      SESSION_COLUMNS,
      timeZone,
    ),
  );

  return {
    manufacturer: data.file_ids?.[0]?.manufacturer ?? "",
    product: data.file_ids?.[0]?.product_name ?? data.file_ids?.[0]?.product ?? "",
    sport: sessions[0]?.sport ?? records[0]?.activity_type ?? "",
    records: {
      columns: collectColumns(records, RECORD_COLUMNS),
      rows: records,
    },
    laps: {
      columns: collectColumns(laps, LAP_COLUMNS),
      rows: laps,
    },
    pauses: {
      columns: pauses.length > 0 ? collectColumns(pauses, PAUSE_COLUMNS) : PAUSE_COLUMNS.map(([, to]) => to),
      rows: pauses,
    },
    sessions: {
      columns: collectColumns(sessions, SESSION_COLUMNS),
      rows: sessions,
    },
    summary: buildSummary(sessions[0], records, data, pauses, pausedTime),
  };
}

export function baseName(filename) {
  return filename.replace(/\.fit$/i, "");
}

function withPace(record) {
  const speed = Number(record.speed);
  if (!Number.isFinite(speed) || speed <= 0) return record;
  return { ...record, pace_min_per_km: round(60 / speed, 3) };
}

function withPaused(record, pauses) {
  return { ...record, paused: isPausedAt(record.timestamp, pauses) };
}

function extractPauses(events, records, session) {
  const pauses = [];
  let openStop = null;

  for (const event of events) {
    if (event?.event !== "timer" || !isValidDate(event.timestamp)) continue;
    const type = String(event.event_type ?? "");

    if (isTimerStop(type)) {
      if (!openStop) openStop = event;
      continue;
    }

    if (type === "start" && openStop) {
      const duration = (event.timestamp.getTime() - openStop.timestamp.getTime()) / 1000;
      if (duration > 0) {
        pauses.push({
          start: openStop.timestamp,
          end: event.timestamp,
          duration_s: round(duration, 3),
          stop_type: String(openStop.event_type ?? "stop"),
        });
      }
      openStop = null;
    }
  }

  if (openStop) {
    const end = trailingPauseEnd(openStop.timestamp, records, session);
    if (end) {
      pauses.push({
        start: openStop.timestamp,
        end,
        duration_s: round((end.getTime() - openStop.timestamp.getTime()) / 1000, 3),
        stop_type: String(openStop.event_type ?? "stop"),
        inclusiveEnd: true,
      });
    }
  }

  return pauses;
}

function trailingPauseEnd(stopTime, records, session) {
  const candidates = [];
  const lastRecord = [...records].reverse().find((record) => isValidDate(record?.timestamp));
  if (lastRecord) candidates.push(lastRecord.timestamp);

  const elapsedEnd = sessionElapsedEnd(session);
  if (elapsedEnd) candidates.push(elapsedEnd);

  const end = candidates.reduce((latest, candidate) => {
    if (!latest || candidate.getTime() > latest.getTime()) return candidate;
    return latest;
  }, null);

  if (!end || end.getTime() <= stopTime.getTime()) return null;
  return end;
}

function sessionElapsedEnd(session) {
  if (!isValidDate(session?.start_time)) return null;
  const elapsed = Number(session.total_elapsed_time);
  if (!Number.isFinite(elapsed) || elapsed < 0) return null;
  return new Date(session.start_time.getTime() + elapsed * 1000);
}

function isTimerStop(type) {
  return type === "stop" || type === "stop_all" || type === "stop_disable" || type === "stop_disable_all";
}

function isPausedAt(timestamp, pauses) {
  if (!isValidDate(timestamp) || pauses.length === 0) return false;
  const time = timestamp.getTime();
  return pauses.some((pause) => {
    const start = pause.start.getTime();
    const end = pause.end.getTime();
    return time >= start && (pause.inclusiveEnd ? time <= end : time < end);
  });
}

function pausedTimeSeconds(pauses, session) {
  if (pauses.length > 0) {
    return round(
      pauses.reduce((sum, pause) => sum + pause.duration_s, 0),
      3,
    );
  }

  const elapsed = Number(session?.total_elapsed_time);
  const timer = Number(session?.total_timer_time);
  if (Number.isFinite(elapsed) && Number.isFinite(timer) && elapsed > timer) {
    return round(elapsed - timer, 3);
  }
  return 0;
}

function isValidDate(value) {
  return value instanceof Date && !Number.isNaN(value.getTime());
}

function normalizeRow(source, preferred, timeZone) {
  const row = {};
  const used = new Set();

  for (const [from, to] of preferred) {
    if (source[from] === undefined) continue;
    row[to] = normalizeValue(source[from], timeZone);
    used.add(from);
  }

  for (const [key, value] of Object.entries(source)) {
    if (used.has(key) || value === undefined) continue;
    row[sanitizeKey(key)] = normalizeValue(value, timeZone);
  }

  return row;
}

function collectColumns(rows, preferred) {
  const columns = [];
  const seen = new Set();

  for (const [, to] of preferred) {
    if (rows.some((row) => row[to] !== undefined && row[to] !== "")) {
      columns.push(to);
      seen.add(to);
    }
  }

  for (const row of rows) {
    for (const key of Object.keys(row)) {
      if (!seen.has(key)) {
        columns.push(key);
        seen.add(key);
      }
    }
  }

  return columns;
}

function normalizeValue(value, timeZone) {
  if (value instanceof Date) return formatTimestamp(value, timeZone);
  if (typeof value === "number") return Number.isFinite(value) ? round(value, 6) : "";
  if (typeof value === "string" || typeof value === "boolean") return value;
  if (Array.isArray(value)) {
    return value.map((item) => normalizeValue(item, timeZone)).join(";");
  }
  if (value && typeof value === "object") {
    if ("value" in value && (typeof value.value !== "object" || value.value == null)) {
      return normalizeValue(value.value, timeZone);
    }
    return JSON.stringify(value);
  }
  return value == null ? "" : String(value);
}

export function formatDisplayTimestamp(value) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return value == null ? "" : String(value);

  const parts = new Intl.DateTimeFormat("en-US", {
    hour: "numeric",
    minute: "2-digit",
    second: "2-digit",
    hour12: true,
  }).formatToParts(date);
  const get = (type) => parts.find((part) => part.type === type)?.value ?? "";
  return `${get("hour")}:${get("minute")}:${get("second")} ${get("dayPeriod").toLowerCase()}`;
}

export function formatTimestamp(date, timeZone) {
  if (Number.isNaN(date.getTime())) return "";
  if (timeZone === "utc") return date.toISOString();

  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: timeZone === "local" ? undefined : timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);

  const get = (type) => parts.find((part) => part.type === type)?.value ?? "00";
  const offset = formatOffset(date, timeZone);
  return `${get("year")}-${get("month")}-${get("day")}T${get("hour")}:${get("minute")}:${get("second")}${offset}`;
}

function formatOffset(date, timeZone) {
  if (timeZone === "local" || !timeZone) {
    const minutes = -date.getTimezoneOffset();
    return offsetFromMinutes(minutes);
  }

  const utc = new Date(date.toLocaleString("en-US", { timeZone: "UTC" }));
  const zoned = new Date(date.toLocaleString("en-US", { timeZone }));
  return offsetFromMinutes(Math.round((zoned - utc) / 60000));
}

function offsetFromMinutes(total) {
  const sign = total >= 0 ? "+" : "-";
  const abs = Math.abs(total);
  const hours = String(Math.floor(abs / 60)).padStart(2, "0");
  const minutes = String(abs % 60).padStart(2, "0");
  return `${sign}${hours}:${minutes}`;
}

function sanitizeKey(key) {
  return String(key).trim().replaceAll(/\s+/g, "_");
}

function round(value, digits) {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function buildSummary(session, records, data, pauses, pausedTime) {
  const first = records[0] ?? {};
  const last = records[records.length - 1] ?? {};
  return {
    sport: session?.sport ?? "",
    start: session?.start_time ?? first.timestamp ?? "",
    end: session?.timestamp ?? last.timestamp ?? "",
    distance_m: session?.distance_m ?? last.distance_m ?? "",
    elapsed_time_s: session?.elapsed_time_s ?? last.elapsed_time_s ?? "",
    timer_time_s: session?.timer_time_s ?? last.timer_time_s ?? "",
    paused_time_s: pausedTime,
    ascent_m: session?.ascent_m ?? "",
    descent_m: session?.descent_m ?? "",
    avg_heart_rate_bpm: session?.avg_heart_rate_bpm ?? "",
    calories: session?.calories ?? "",
    records: records.length,
    laps: data.laps?.length ?? 0,
    pauses: pauses.length,
    manufacturer: data.file_ids?.[0]?.manufacturer ?? "",
    product: data.file_ids?.[0]?.product_name ?? "",
  };
}
