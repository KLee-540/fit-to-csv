export function interpolateHeartRates(points) {
  const filled = points.map((point) => {
    const recorded = finiteHeartRate(point.heartRate);
    return {
      recorded,
      filled: recorded,
      interpolated: false,
    };
  });

  let lastIndex = -1;
  for (let index = 0; index < points.length; index += 1) {
    if (filled[index].recorded == null) continue;

    if (lastIndex >= 0) {
      fillGap(points, filled, lastIndex, index);
    }
    lastIndex = index;
  }

  return filled;
}

export function fillConvertedHeartRate(rows) {
  const filled = interpolateHeartRates(
    rows.map((row) => ({
      time: Date.parse(row.timestamp),
      heartRate: row.heart_rate_bpm,
    })),
  );

  return rows.map((row, index) => {
    const sample = filled[index];
    return {
      ...row,
      heart_rate_bpm: sample.recorded ?? "",
      heart_rate_filled_bpm: sample.filled ?? "",
      heart_rate_interpolated: sample.interpolated,
    };
  });
}

export function fillActivityHeartRate(records) {
  const filled = interpolateHeartRates(records);
  return records.map((record, index) => ({
    ...record,
    heartRate: filled[index].recorded,
    filledHeartRate: filled[index].filled,
    heartRateInterpolated: filled[index].interpolated,
  }));
}

export function filledHeartRate(record) {
  return finiteHeartRate(record?.filledHeartRate) ?? finiteHeartRate(record?.heartRate);
}

function fillGap(points, filled, startIndex, endIndex) {
  const startTime = points[startIndex]?.time;
  const endTime = points[endIndex]?.time;
  const startHr = filled[startIndex].recorded;
  const endHr = filled[endIndex].recorded;
  const span = endTime - startTime;
  if (!Number.isFinite(span) || span <= 0) return;

  for (let index = startIndex + 1; index < endIndex; index += 1) {
    const time = points[index]?.time;
    if (!Number.isFinite(time)) continue;
    const ratio = (time - startTime) / span;
    filled[index].filled = roundHeartRate(startHr + (endHr - startHr) * ratio);
    filled[index].interpolated = true;
  }
}

function finiteHeartRate(value) {
  if (value === "" || value == null) return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function roundHeartRate(value) {
  return Math.round(value * 10) / 10;
}
