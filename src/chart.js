const SERIES = [
  { key: "heartRate", label: "Heart rate", unit: "bpm", color: "#8d2f2f" },
  { key: "pace", label: "Pace", unit: "min/km", color: "#2f5d8d", invert: true },
  { key: "cadence", label: "Cadence", unit: "rpm", color: "#6b4c9a" },
];
const COMPARE_COLOR = "#c47b2b";
const COMPARE_KEYS = {
  heartRate: "compareHeartRate",
  pace: "comparePace",
  cadence: "compareCadence",
};
const ELEVATION_SERIES = { key: "elevation", label: "Elevation", unit: "m", color: "#215c45" };

const MAX_POINTS = 900;

export function renderActivityChart(rows, options = {}) {
  const wrap = document.createElement("div");
  wrap.className = "chart-wrap";

  const sync = options.compareRows ? options.sync : null;
  const points = downsample(toPoints(rows, options.compareRows, sync));
  const available = SERIES.filter((series) =>
    points.some((point) => point[series.key] != null || point[COMPARE_KEYS[series.key]] != null),
  );
  if (!available.some((series) => series.key === "heartRate") && points.some((point) => point.elevation != null)) {
    available.unshift({ ...ELEVATION_SERIES, shadeOnly: true });
  }
  const compareLabel = options.compareRows ? options.compareLabel ?? "Second file" : null;
  const primaryLabel = options.compareRows ? options.primaryLabel ?? null : null;
  const compareSeries = new Set(
    SERIES.filter((series) => points.some((point) => point[COMPARE_KEYS[series.key]] != null)).map((series) => series.key),
  );
  const highlightRanges = Array.isArray(options.highlightRanges) ? options.highlightRanges : [];

  const heading = document.createElement("div");
  heading.className = "chart-head";
  heading.innerHTML = `<h3>Activity graph</h3>`;
  const legend = document.createElement("div");
  legend.className = "chart-legend";
  for (const series of available) {
    const item = document.createElement("span");
    const primaryPrefix = primaryLabel ? `${escapeHtml(primaryLabel)} ` : "";
    item.innerHTML = series.key === "elevation" || (series.key === "heartRate" && points.some((point) => point.elevation != null))
      ? `<i class="shade" style="background:${ELEVATION_SERIES.color}"></i>Elevation shade`
      : `<i style="background:${series.color}"></i>${primaryPrefix}${series.label}`;
    if (series.key === "heartRate" && points.some((point) => point.elevation != null)) {
      legend.appendChild(item);
      const hr = document.createElement("span");
      hr.innerHTML = `<i style="background:${series.color}"></i>${primaryPrefix}${series.label}`;
      legend.appendChild(hr);
    } else {
      legend.appendChild(item);
    }
    if (compareSeries.has(series.key)) {
      const compareItem = document.createElement("span");
      compareItem.innerHTML = `<i style="background:${COMPARE_COLOR}"></i>${escapeHtml(compareLabel)} ${series.label.toLowerCase()}`;
      legend.appendChild(compareItem);
    }
    if (series.key === "heartRate" && highlightRanges.some((range) => range.selected)) {
      const selectedItem = document.createElement("span");
      selectedItem.innerHTML = `<i class="shade selected"></i>Selected for replacement`;
      legend.appendChild(selectedItem);
    }
  }
  heading.appendChild(legend);
  wrap.appendChild(heading);

  if (sync) {
    const note = document.createElement("p");
    note.className = "chart-sync";
    note.textContent = syncSummary(sync);
    wrap.appendChild(note);
  }

  if (rows.some((row) => row.heart_rate_interpolated === true || row.heart_rate_interpolated === "true")
    || (options.compareRows ?? []).some((row) => row.heart_rate_interpolated === true || row.heart_rate_interpolated === "true")) {
    const fillNote = document.createElement("p");
    fillNote.className = "chart-sync";
    fillNote.textContent = "Missing heart-rate samples are connected with a linear line from the previous and next recorded values.";
    wrap.appendChild(fillNote);
  }

  if (points.length === 0 || available.length === 0) {
    const empty = document.createElement("p");
    empty.className = "empty";
    empty.textContent = "No heart rate, pace, cadence, or elevation samples to graph.";
    wrap.appendChild(empty);
    return wrap;
  }

  const svgNS = "http://www.w3.org/2000/svg";
  const width = 920;
  const panelHeight = 132;
  const gap = 18;
  const hasElevationShade = points.some((point) => point.elevation != null);
  const pad = { top: 28, right: hasElevationShade ? 52 : 18, bottom: 28, left: 58 };
  const height = pad.top + available.length * panelHeight + (available.length - 1) * gap + 8;
  const plotWidth = width - pad.left - pad.right;
  const plotHeight = panelHeight - pad.top - pad.bottom;

  const svg = document.createElementNS(svgNS, "svg");
  svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", "Heart rate, elevation, and pace graphs");
  svg.classList.add("activity-chart");

  const xMin = points[0].elapsed;
  const xMax = points[points.length - 1].elapsed || 1;
  const xScale = (elapsed) => pad.left + ((elapsed - xMin) / Math.max(xMax - xMin, 1)) * plotWidth;

  const panels = available.map((series, index) => {
    const top = pad.top + index * (panelHeight + gap);
    const scale = valueScale(points, series, top, plotHeight);
    drawPanel(
      svg,
      svgNS,
      series,
      points,
      pad,
      plotWidth,
      plotHeight,
      top,
      xMin,
      xMax,
      xScale,
      scale,
      hasElevationShade,
      series.key === "heartRate" ? highlightRanges : [],
    );
    return { series, top, scale };
  });

  const hoverLines = panels.map(({ top }) => {
    const line = document.createElementNS(svgNS, "line");
    line.setAttribute("y1", String(top));
    line.setAttribute("y2", String(top + plotHeight));
    line.setAttribute("stroke", "#5d675c");
    line.setAttribute("stroke-dasharray", "3 3");
    line.setAttribute("visibility", "hidden");
    svg.appendChild(line);
    return line;
  });

  const hoverDots = panels.map(({ series }) => {
    const dot = document.createElementNS(svgNS, "circle");
    dot.setAttribute("r", "5");
    dot.setAttribute("fill", series.color);
    dot.setAttribute("stroke", "#fffdf8");
    dot.setAttribute("stroke-width", "2");
    dot.setAttribute("visibility", "hidden");
    svg.appendChild(dot);
    return dot;
  });

  const compareHoverDots = panels.map(() => {
    const dot = document.createElementNS(svgNS, "circle");
    dot.setAttribute("r", "4.5");
    dot.setAttribute("fill", COMPARE_COLOR);
    dot.setAttribute("stroke", "#fffdf8");
    dot.setAttribute("stroke-width", "2");
    dot.setAttribute("visibility", "hidden");
    svg.appendChild(dot);
    return dot;
  });

  wrap.appendChild(svg);

  const tooltip = document.createElement("div");
  tooltip.className = "chart-tooltip";
  tooltip.hidden = true;
  wrap.appendChild(tooltip);

  const formatTime = options.formatTime ?? ((value) => value);

  svg.addEventListener("mousemove", (event) => {
    const rect = svg.getBoundingClientRect();
    const x = ((event.clientX - rect.left) / rect.width) * width;
    const point = nearestPoint(points, x, xScale);
    if (!point) return;

    const px = xScale(point.elapsed);
    hoverLines.forEach((line) => {
      line.setAttribute("x1", String(px));
      line.setAttribute("x2", String(px));
      line.setAttribute("visibility", "visible");
    });

    panels.forEach(({ series, scale }, index) => {
      placeHoverDot(hoverDots[index], point[series.key], px, scale);
      placeHoverDot(compareHoverDots[index], point[COMPARE_KEYS[series.key]], px, scale);
    });

    tooltip.hidden = false;
    tooltip.innerHTML = tooltipHtml(point, available, formatTime, compareLabel, compareSeries, primaryLabel, points);
    const wrapRect = wrap.getBoundingClientRect();
    const tooltipWidth = tooltip.offsetWidth || 240;
    const left = Math.min(Math.max(event.clientX - wrapRect.left + 14, 8), wrapRect.width - tooltipWidth - 8);
    const top = Math.max(event.clientY - wrapRect.top - 18, 8);
    tooltip.style.left = `${left}px`;
    tooltip.style.top = `${top}px`;
  });

  svg.addEventListener("mouseleave", () => {
    hoverLines.forEach((line) => line.setAttribute("visibility", "hidden"));
    hoverDots.forEach((dot) => dot.setAttribute("visibility", "hidden"));
    compareHoverDots.forEach((dot) => dot.setAttribute("visibility", "hidden"));
    tooltip.hidden = true;
  });

  if (typeof options.onToggleSection === "function" && highlightRanges.length > 0) {
    svg.addEventListener("click", (event) => {
      const rect = svg.getBoundingClientRect();
      const x = ((event.clientX - rect.left) / rect.width) * width;
      const point = nearestPoint(points, x, xScale);
      if (!point || !Number.isFinite(point.time)) return;
      const range = highlightRanges.find(
        (item) => item.canReplace !== false && point.time >= item.startMs && point.time <= item.endMs,
      );
      if (range) options.onToggleSection(range.id);
    });
  }

  return wrap;
}

function drawPanel(svg, svgNS, series, points, pad, plotWidth, plotHeight, top, xMin, xMax, xScale, yScale, hasElevationShade, highlightRanges = []) {
  const values = seriesValues(points, series);
  const min = Math.min(...values);
  const max = Math.max(...values);
  const shadeElevation = hasElevationShade && (series.key === "heartRate" || series.shadeOnly);

  const title = document.createElementNS(svgNS, "text");
  title.setAttribute("x", String(pad.left));
  title.setAttribute("y", String(top - 12));
  title.setAttribute("fill", series.color);
  title.setAttribute("font-size", "12");
  title.setAttribute("font-weight", "700");
  title.textContent = series.shadeOnly
    ? "Elevation shade (m)"
    : shadeElevation
      ? `${series.label} (${series.unit}) with elevation shade`
      : `${series.label} (${series.unit})`;
  svg.appendChild(title);

  if (shadeElevation) {
    drawElevationShade(svg, svgNS, points, pad, plotWidth, plotHeight, top, xScale);
  }

  if (highlightRanges.length > 0) {
    drawSelectionHighlights(svg, svgNS, highlightRanges, points, plotHeight, top, xScale);
  }

  if (series.shadeOnly) {
    drawTimeLabels(svg, svgNS, pad, plotHeight, top, xMin, xMax, xScale);
    return;
  }

  for (let i = 0; i <= 2; i += 1) {
    const y = top + (plotHeight * i) / 2;
    const line = document.createElementNS(svgNS, "line");
    line.setAttribute("x1", String(pad.left));
    line.setAttribute("x2", String(pad.left + plotWidth));
    line.setAttribute("y1", String(y));
    line.setAttribute("y2", String(y));
    line.setAttribute("stroke", "#e4dccf");
    svg.appendChild(line);

    const value = series.invert
      ? min + ((max - min) * i) / 2
      : max - ((max - min) * i) / 2;
    const label = document.createElementNS(svgNS, "text");
    label.setAttribute("x", String(pad.left - 8));
    label.setAttribute("y", String(y + 4));
    label.setAttribute("text-anchor", "end");
    label.setAttribute("fill", "#5d675c");
    label.setAttribute("font-size", "11");
    label.textContent = formatValue(value, series.key);
    svg.appendChild(label);
  }

  const path = document.createElementNS(svgNS, "path");
  path.setAttribute("d", linePath(points, series.key, xScale, yScale));
  path.setAttribute("fill", "none");
  path.setAttribute("stroke", series.color);
  path.setAttribute("stroke-width", "3");
  path.setAttribute("stroke-linejoin", "round");
  path.setAttribute("stroke-linecap", "round");
  svg.appendChild(path);

  const compareKey = COMPARE_KEYS[series.key];
  if (compareKey && points.some((point) => point[compareKey] != null)) {
    const comparePath = document.createElementNS(svgNS, "path");
    comparePath.setAttribute("d", linePath(points, compareKey, xScale, yScale));
    comparePath.setAttribute("fill", "none");
    comparePath.setAttribute("stroke", COMPARE_COLOR);
    comparePath.setAttribute("stroke-width", "2.5");
    comparePath.setAttribute("stroke-linejoin", "round");
    comparePath.setAttribute("stroke-linecap", "round");
    svg.appendChild(comparePath);
  }

  drawTimeLabels(svg, svgNS, pad, plotHeight, top, xMin, xMax, xScale);
}

function drawSelectionHighlights(svg, svgNS, ranges, points, plotHeight, top, xScale) {
  for (const range of ranges) {
    const startElapsed = elapsedForTime(points, range.startMs);
    const endElapsed = elapsedForTime(points, range.endMs);
    if (startElapsed == null || endElapsed == null) continue;

    const x1 = xScale(Math.min(startElapsed, endElapsed));
    const x2 = xScale(Math.max(startElapsed, endElapsed));
    const rect = document.createElementNS(svgNS, "rect");
    rect.setAttribute("x", String(x1));
    rect.setAttribute("y", String(top));
    rect.setAttribute("width", String(Math.max(x2 - x1, 8)));
    rect.setAttribute("height", String(plotHeight));
    rect.setAttribute("class", range.selected ? "chart-selection is-selected" : "chart-selection");
    rect.setAttribute("data-section-id", range.id);
    rect.setAttribute("data-selected", range.selected ? "true" : "false");
    svg.appendChild(rect);
  }
}

function elapsedForTime(points, time) {
  if (!points.length || !Number.isFinite(time)) return null;

  let best = points[0];
  let bestDelta = Math.abs((best.time ?? 0) - time);
  for (const point of points) {
    if (!Number.isFinite(point.time)) continue;
    const delta = Math.abs(point.time - time);
    if (delta < bestDelta) {
      best = point;
      bestDelta = delta;
    }
  }

  if (bestDelta > 5000 && Number.isFinite(points[0].time)) {
    return points[0].elapsed + (time - points[0].time) / 1000;
  }
  return best.elapsed;
}

function drawTimeLabels(svg, svgNS, pad, plotHeight, top, xMin, xMax, xScale) {
  for (let i = 0; i <= 4; i += 1) {
    const elapsed = xMin + ((xMax - xMin) * i) / 4;
    const label = document.createElementNS(svgNS, "text");
    label.setAttribute("x", String(xScale(elapsed)));
    label.setAttribute("y", String(top + plotHeight + 18));
    label.setAttribute("text-anchor", "middle");
    label.setAttribute("fill", "#5d675c");
    label.setAttribute("font-size", "11");
    label.textContent = formatElapsed(elapsed);
    svg.appendChild(label);
  }
}

function drawElevationShade(svg, svgNS, points, pad, plotWidth, plotHeight, top, xScale) {
  const elevationSeries = ELEVATION_SERIES;
  const elevations = points.map((point) => point.elevation).filter((value) => value != null);
  let min = Math.min(...elevations);
  let max = Math.max(...elevations);
  if (min === max) {
    min -= 1;
    max += 1;
  }
  const padRange = (max - min) * 0.08;
  min -= padRange;
  max += padRange;
  const yScale = valueScale(points, elevationSeries, top, plotHeight);
  const baseline = top + plotHeight;
  const gradientId = `elevation-shade-${crypto.randomUUID()}`;

  const defs = document.createElementNS(svgNS, "defs");
  const gradient = document.createElementNS(svgNS, "linearGradient");
  gradient.setAttribute("id", gradientId);
  gradient.setAttribute("x1", "0");
  gradient.setAttribute("x2", "0");
  gradient.setAttribute("y1", "0");
  gradient.setAttribute("y2", "1");
  const high = document.createElementNS(svgNS, "stop");
  high.setAttribute("offset", "0%");
  high.setAttribute("stop-color", "#1f7a4d");
  high.setAttribute("stop-opacity", "0.55");
  const low = document.createElementNS(svgNS, "stop");
  low.setAttribute("offset", "100%");
  low.setAttribute("stop-color", "#cfe6d6");
  low.setAttribute("stop-opacity", "0.35");
  gradient.append(high, low);
  defs.appendChild(gradient);
  svg.appendChild(defs);

  const area = document.createElementNS(svgNS, "path");
  area.setAttribute("d", areaPath(points, "elevation", xScale, yScale, baseline));
  area.setAttribute("fill", `url(#${gradientId})`);
  area.setAttribute("stroke", "#215c45");
  area.setAttribute("stroke-width", "1.25");
  area.setAttribute("stroke-opacity", "0.7");
  svg.appendChild(area);

  for (let i = 0; i <= 2; i += 1) {
    const y = top + (plotHeight * i) / 2;
    const value = max - ((max - min) * i) / 2;
    const label = document.createElementNS(svgNS, "text");
    label.setAttribute("x", String(pad.left + plotWidth + 8));
    label.setAttribute("y", String(y + 4));
    label.setAttribute("text-anchor", "start");
    label.setAttribute("fill", "#215c45");
    label.setAttribute("font-size", "11");
    label.textContent = `${value.toFixed(1)} m`;
    svg.appendChild(label);
  }
}

function areaPath(points, key, xScale, yScale, baseline) {
  const segments = [];
  let current = [];
  for (const point of points) {
    const value = point[key];
    if (value == null) {
      if (current.length > 0) segments.push(current);
      current = [];
      continue;
    }
    current.push(point);
  }
  if (current.length > 0) segments.push(current);

  return segments
    .map((segment) => {
      const start = segment[0];
      const end = segment[segment.length - 1];
      const line = segment
        .map((point, index) => `${index === 0 ? "M" : "L"}${xScale(point.elapsed).toFixed(2)} ${yScale(point[key]).toFixed(2)}`)
        .join(" ");
      return `${line} L${xScale(end.elapsed).toFixed(2)} ${baseline.toFixed(2)} L${xScale(start.elapsed).toFixed(2)} ${baseline.toFixed(2)} Z`;
    })
    .join(" ");
}

function toPoints(rows, compareRows, sync) {
  const compare = sync?.secondary ?? [];
  const start = Date.parse(rows[0]?.timestamp) || 0;
  return rows
    .map((row, index) => {
      const time = Date.parse(row.timestamp);
      const match = compare.length && Number.isFinite(time)
        ? nearestCompare(compare, time)
        : null;
      const latitude = numberOrNull(row.latitude);
      const longitude = numberOrNull(row.longitude);
      return {
        index,
        timestamp: row.timestamp ?? "",
        time,
        elapsed: numberOrNull(row.elapsed_time_s) ?? (Number.isFinite(time) ? (time - start) / 1000 : index),
        heartRate: numberOrNull(row.heart_rate_filled_bpm) ?? numberOrNull(row.heart_rate_bpm),
        heartRateInterpolated: row.heart_rate_interpolated === true || row.heart_rate_interpolated === "true",
        compareHeartRate: match?.heartRate ?? null,
        elevation: numberOrNull(row.enhanced_altitude_m) ?? numberOrNull(row.altitude_m),
        compareElevation: match?.elevation ?? null,
        pace: usefulPace(row.pace_min_per_km),
        comparePace: usefulPace(match?.pace),
        cadence: usefulCadence(row.cadence),
        compareCadence: usefulCadence(match?.cadence),
        latitude,
        longitude,
        compareLatitude: match?.latitude ?? null,
        compareLongitude: match?.longitude ?? null,
        gpsDistance: gpsDistanceOrNull(latitude, longitude, match?.latitude, match?.longitude),
      };
    })
    .filter((point) =>
      point.heartRate != null ||
      point.compareHeartRate != null ||
      point.elevation != null ||
      point.compareElevation != null ||
      point.pace != null ||
      point.comparePace != null ||
      point.cadence != null ||
      point.compareCadence != null,
    );
}

function nearestCompare(rows, time) {
  if (!rows.length) return null;

  let low = 0;
  let high = rows.length - 1;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (rows[mid].time < time) low = mid + 1;
    else high = mid;
  }

  let best = rows[low];
  let bestDelta = Math.abs(best.time - time);
  if (low > 0) {
    const previousDelta = Math.abs(rows[low - 1].time - time);
    if (previousDelta <= bestDelta) {
      best = rows[low - 1];
      bestDelta = previousDelta;
    }
  }
  return bestDelta <= 3000 ? best : null;
}

function downsample(points) {
  if (points.length <= MAX_POINTS) return points;
  const sampled = [];
  const last = points.length - 1;
  for (let i = 0; i < MAX_POINTS; i += 1) {
    sampled.push(points[Math.round((i * last) / (MAX_POINTS - 1))]);
  }
  return sampled;
}

function valueScale(points, series, top, plotHeight) {
  const values = seriesValues(points, series);
  let min = Math.min(...values);
  let max = Math.max(...values);
  if (min === max) {
    min -= 1;
    max += 1;
  }
  const pad = (max - min) * 0.08;
  min -= pad;
  max += pad;
  return (value) => {
    const ratio = (value - min) / (max - min);
    const y = series.invert ? ratio : 1 - ratio;
    return top + y * plotHeight;
  };
}

function linePath(points, key, xScale, yScale) {
  let path = "";
  let drawing = false;
  for (const point of points) {
    const value = point[key];
    if (value == null) {
      drawing = false;
      continue;
    }
    const command = drawing ? "L" : "M";
    path += `${command}${xScale(point.elapsed).toFixed(2)} ${yScale(value).toFixed(2)} `;
    drawing = true;
  }
  return path.trim();
}

function nearestPoint(points, x, xScale) {
  let best = points[0];
  let bestDelta = Infinity;
  for (const point of points) {
    const delta = Math.abs(xScale(point.elapsed) - x);
    if (delta < bestDelta) {
      best = point;
      bestDelta = delta;
    }
  }
  return best;
}

const COMPARE_LABELS = {
  heartRate: "Heart rate",
  pace: "Pace",
  elevation: "Elevation",
  cadence: "Cadence",
};

function tooltipHtml(point, seriesList, formatTime, compareLabel, compareSeries, primaryLabel, points = []) {
  if (compareLabel || primaryLabel) {
    return compareTooltipHtml(point, seriesList, formatTime, primaryLabel, points);
  }
  const rows = [
    `<strong>${escapeHtml(formatTime(point.timestamp))}</strong>`,
    `<span>Activity elapsed time: ${escapeHtml(formatElapsed(point.elapsed))}</span>`,
  ];
  for (const series of seriesList) {
    if (series.shadeOnly) {
      rows.push(`<span><i class="shade" style="background:${series.color}"></i>Elevation: ${point.elevation == null ? "n/a" : `${point.elevation.toFixed(1)} m`}</span>`);
      continue;
    }
    const value = point[series.key];
    rows.push(
      `<span><i style="background:${series.color}"></i>${series.label}: ${
        value == null ? "n/a" : `${formatValue(value, series.key)} ${series.unit}`
      }</span>`,
    );
    if (series.key === "heartRate" && point.elevation != null) {
      rows.push(`<span><i class="shade" style="background:#215c45"></i>Elevation: ${point.elevation.toFixed(1)} m</span>`);
    }
  }
  if (point.latitude != null && point.longitude != null) {
    rows.push(`<span>GPS ${point.latitude.toFixed(5)}, ${point.longitude.toFixed(5)}</span>`);
  }
  return rows.join("");
}

function compareTooltipHtml(point, seriesList, formatTime, primaryLabel, points) {
  const rows = [
    `<strong>${escapeHtml(formatTime(point.timestamp))} (${escapeHtml(formatElapsed(point.elapsed))})</strong>`,
  ];
  const keys = new Set(seriesList.map((series) => series.key));
  const aIsPrimary = primaryLabel !== "B";
  const aHeartRate = aIsPrimary ? point.heartRate : point.compareHeartRate;
  const bHeartRate = aIsPrimary ? point.compareHeartRate : point.heartRate;
  const aPace = aIsPrimary ? point.pace : point.comparePace;
  const aElevation = aIsPrimary ? point.elevation : point.compareElevation;
  const aCadence = aIsPrimary ? point.cadence : point.compareCadence;
  const aLatitude = aIsPrimary ? point.latitude : point.compareLatitude;
  const aLongitude = aIsPrimary ? point.longitude : point.compareLongitude;
  const aHasElevation = points.some((item) => (aIsPrimary ? item.elevation : item.compareElevation) != null);
  if (keys.has("heartRate")) rows.push(compareHeartRateRow(aHeartRate, bHeartRate));
  if (keys.has("pace")) rows.push(comparePrimaryRow("pace", aPace));
  if (aHasElevation || keys.has("elevation")) {
    rows.push(comparePrimaryRow("elevation", aElevation, " m"));
  }
  if (keys.has("cadence")) rows.push(comparePrimaryRow("cadence", aCadence));
  if (aLatitude != null && aLongitude != null) {
    rows.push(`<span>GPS ${aLatitude.toFixed(5)}, ${aLongitude.toFixed(5)}</span>`);
  }
  return rows.join("");
}

function compareHeartRateRow(aValue, bValue) {
  return `<span class="chart-tooltip-row"><span class="chart-tooltip-label">${COMPARE_LABELS.heartRate}:</span><span>${formatCompareTooltipNumber(aValue, "heartRate")}, ${formatCompareTooltipNumber(bValue, "heartRate")}</span></span>`;
}

function comparePrimaryRow(key, value, unit = "") {
  return `<span class="chart-tooltip-row"><span class="chart-tooltip-label">${COMPARE_LABELS[key]}:</span><span>${formatCompareTooltipNumber(value, key)}${unit}</span></span>`;
}

function formatCompareTooltipNumber(value, key) {
  if (value == null) return "-";
  if (key === "heartRate" || key === "elevation" || key === "cadence") {
    return String(Math.round(value));
  }
  return formatValue(value, key);
}

function seriesValues(points, series) {
  const values = points.map((point) => point[series.key]).filter((value) => value != null);
  const compareKey = COMPARE_KEYS[series.key];
  if (compareKey) {
    values.push(...points.map((point) => point[compareKey]).filter((value) => value != null));
  }
  if (series.shadeOnly) {
    values.push(...points.map((point) => point.elevation).filter((value) => value != null));
  }
  return values;
}

function syncSummary(sync) {
  const shift = sync.offsetMs === 0
    ? "Time sync: files already aligned by timestamp"
    : `Time sync: shifted second file by ${formatOffset(sync.offsetMs)} using ${sync.method === "gps" ? "GPS" : "start time"}`;
  return `${shift}. ${sync.gps.message}`;
}

function formatOffset(offsetMs) {
  const seconds = Math.round(offsetMs / 1000);
  const sign = seconds > 0 ? "+" : "";
  return `${sign}${seconds} s`;
}

function gpsDistanceOrNull(lat1, lon1, lat2, lon2) {
  if (![lat1, lon1, lat2, lon2].every(Number.isFinite)) return null;
  const toRad = (value) => (value * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 6371000 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function usefulCadence(value) {
  const cadence = numberOrNull(value);
  return cadence != null && cadence > 0 ? cadence : null;
}

function formatValue(value, key) {
  if (key === "pace") return formatPace(value);
  if (key === "heartRate") return Number.isInteger(value) ? String(value) : value.toFixed(1);
  return value.toFixed(1);
}

function formatPace(pace) {
  const minutes = Math.floor(pace);
  const seconds = Math.round((pace - minutes) * 60);
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

function formatElapsed(seconds) {
  const total = Math.max(0, Math.round(seconds));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  }
  return `${minutes}:${String(secs).padStart(2, "0")}`;
}

function placeHoverDot(dot, value, px, scale) {
  if (value == null) {
    dot.setAttribute("visibility", "hidden");
    return;
  }
  dot.setAttribute("cx", String(px));
  dot.setAttribute("cy", String(scale(value)));
  dot.setAttribute("visibility", "visible");
}

function usefulPace(value) {
  const pace = numberOrNull(value);
  if (pace == null || pace <= 0 || pace > 30) return null;
  return pace;
}

function numberOrNull(value) {
  if (value === "" || value == null) return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}
