const FIT_EPOCH_MS = 631065600000;
const RECORD = 20;
const LAP = 19;
const SESSION = 18;
const SPLIT = 312;
const HEART_RATE = 3;
const TIMESTAMP = 253;
const START_TIME = 2;
const CRC_TABLE = [
  0, 0xcc01, 0xd801, 0x1400, 0xf001, 0x3c00, 0x2800, 0xe401, 0xa001, 0x6c00, 0x7800, 0xb401, 0x5000,
  0x9c01, 0x8801, 0x4400,
];

const SUMMARY_FIELDS = {
  [SESSION]: { avg: 16, max: 17, min: 64 },
  [LAP]: { avg: 15, max: 16, min: 63 },
  [SPLIT]: { avg: 15, max: 16, min: 55 },
};

export function writeCorrectedFit(buffer, appliedRecords) {
  const source = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  const bytes = source.slice();
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const headerSize = bytes[0];
  if (headerSize !== 12 && headerSize !== 14) {
    throw new Error("This file could not be read as a FIT activity file.");
  }

  const dataEnd = headerSize + view.getUint32(4, true);
  if (dataEnd + 2 > bytes.length) {
    throw new Error("This file could not be read as a FIT activity file.");
  }

  const corrections = correctionsByFitSecond(appliedRecords);
  const records = [];
  const summaries = [];
  walkFit(bytes, view, headerSize, dataEnd, (message) => {
    if (message.globalMessageNumber === RECORD) {
      const heartRate = applyRecordHeartRate(bytes, message, corrections);
      if (message.timestamp != null) {
        records.push({ timestamp: message.timestamp, heartRate });
      }
      return;
    }

    const summaryFields = SUMMARY_FIELDS[message.globalMessageNumber];
    if (summaryFields) {
      summaries.push({
        start: readUint32(bytes, message.fields.get(START_TIME), message.littleEndian),
        end: message.timestamp ?? readUint32(bytes, message.fields.get(TIMESTAMP), message.littleEndian),
        fields: summaryFields,
        message,
      });
    }
  });

  for (const summary of summaries) {
    const stats = heartRateStats(records, summary.start, summary.end);
    if (!stats) continue;
    writeSummaryField(bytes, summary.message, summary.fields.avg, stats.avg);
    writeSummaryField(bytes, summary.message, summary.fields.max, stats.max);
    writeSummaryField(bytes, summary.message, summary.fields.min, stats.min);
  }

  view.setUint16(dataEnd, calculateCRC(bytes.subarray(0, dataEnd)), true);
  return bytes;
}

function correctionsByFitSecond(appliedRecords) {
  const corrections = new Map();
  for (const record of appliedRecords ?? []) {
    if (!record?.heartRateCorrected || !Number.isFinite(record.time)) continue;
    const second = Math.round((record.time - FIT_EPOCH_MS) / 1000);
    const queue = corrections.get(second) ?? [];
    queue.push(Math.round(record.heartRate));
    corrections.set(second, queue);
  }
  return corrections;
}

function applyRecordHeartRate(bytes, message, corrections) {
  const field = message.fields.get(HEART_RATE);
  const current = readHeartRate(bytes, field);
  if (message.timestamp == null) return current;

  const queue = corrections.get(message.timestamp);
  if (!queue?.length) return current;
  if (!canHoldHeartRate(field)) return current;

  const next = queue.shift();
  if (!Number.isInteger(next) || next < 0 || next > 254) return current;
  bytes[field.offset] = next;
  return next;
}

function canHoldHeartRate(field) {
  return Boolean(field && field.size === 1);
}

function readHeartRate(bytes, field) {
  if (!canHoldHeartRate(field)) return null;
  const value = bytes[field.offset];
  return value === 0xff ? null : value;
}

function writeSummaryField(bytes, message, fieldNumber, value) {
  const field = message.fields.get(fieldNumber);
  if (!canHoldHeartRate(field)) return;
  bytes[field.offset] = value;
}

function heartRateStats(records, start, end) {
  const values = records
    .filter((record) => {
      if (record.heartRate == null || record.heartRate < 1 || record.heartRate > 254) return false;
      if (start != null && record.timestamp < start) return false;
      if (end != null && record.timestamp > end) return false;
      return true;
    })
    .map((record) => record.heartRate);
  if (values.length === 0) return null;
  const sum = values.reduce((total, value) => total + value, 0);
  return {
    avg: Math.round(sum / values.length),
    max: Math.max(...values),
    min: Math.min(...values),
  };
}

function walkFit(bytes, view, headerSize, dataEnd, onMessage) {
  const definitions = new Map();
  let cursor = headerSize;
  let lastTimestamp;

  const take = (size) => {
    if (cursor + size > dataEnd) {
      throw new Error("This file could not be read as a FIT activity file.");
    }
    const start = cursor;
    cursor += size;
    return start;
  };

  while (cursor < dataEnd) {
    const recordHeader = bytes[take(1)];
    const compressed = (recordHeader & 0x80) !== 0;
    const localMessageNumber = compressed ? (recordHeader >> 5) & 3 : recordHeader & 15;

    if (!compressed && (recordHeader & 0x40) !== 0) {
      const definitionStart = take(5);
      const littleEndian = bytes[definitionStart + 1] === 0;
      const globalMessageNumber = littleEndian
        ? bytes[definitionStart + 2] | (bytes[definitionStart + 3] << 8)
        : (bytes[definitionStart + 2] << 8) | bytes[definitionStart + 3];
      const fields = [];
      for (let index = 0; index < bytes[definitionStart + 4]; index += 1) {
        const fieldStart = take(3);
        fields.push({
          fieldNumber: bytes[fieldStart],
          size: bytes[fieldStart + 1],
          baseType: bytes[fieldStart + 2],
        });
      }
      const developerFields = [];
      if ((recordHeader & 0x20) !== 0) {
        const count = bytes[take(1)];
        for (let index = 0; index < count; index += 1) {
          const fieldStart = take(3);
          developerFields.push({ size: bytes[fieldStart + 1] });
        }
      }
      definitions.set(localMessageNumber, {
        globalMessageNumber,
        littleEndian,
        fields,
        developerFields,
      });
      continue;
    }

    const definition = definitions.get(localMessageNumber);
    if (!definition) {
      throw new Error("This file could not be read as a FIT activity file.");
    }

    let timestamp;
    if (compressed) {
      if (lastTimestamp == null) {
        throw new Error("This file could not be read as a FIT activity file.");
      }
      timestamp = Math.floor(lastTimestamp / 32) * 32 + (recordHeader & 31);
      if (timestamp < lastTimestamp) timestamp += 32;
      lastTimestamp = timestamp;
    }

    const fields = new Map();
    for (const field of definition.fields) {
      if (compressed && field.fieldNumber === TIMESTAMP) continue;
      const offset = take(field.size);
      fields.set(field.fieldNumber, { offset, size: field.size, baseType: field.baseType });
      if (field.fieldNumber === TIMESTAMP && field.size === 4) {
        timestamp = readUint32(bytes, { offset, size: 4 }, definition.littleEndian);
        lastTimestamp = timestamp;
      }
    }
    for (const field of definition.developerFields) {
      take(field.size);
    }

    onMessage({
      globalMessageNumber: definition.globalMessageNumber,
      littleEndian: definition.littleEndian,
      timestamp,
      fields,
    });
  }
}

function readUint32(bytes, field, littleEndian) {
  if (!field || field.size !== 4) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const value = view.getUint32(field.offset, littleEndian);
  return value === 0xffffffff ? null : value;
}

function calculateCRC(bytes) {
  let value = 0;
  for (const byte of bytes) {
    value = (value >>> 4) ^ CRC_TABLE[value & 15] ^ CRC_TABLE[byte & 15];
    value = (value >>> 4) ^ CRC_TABLE[value & 15] ^ CRC_TABLE[byte >>> 4];
  }
  return value;
}
