const SERIES = [
  { key: "heartRate", label: "Heart rate", unit: "bpm", color: "#8d2f2f" },
  { key: "elevation", label: "Elevation", unit: "m", color: "#215c45" },
  { key: "pace", label: "Pace", unit: "min/km", color: "#2f5d8d", invert: true },
];

const MAX_POINTS = 900;

export function renderActivityChart(rows, options = {}) {
  const wrap = document.createElement("div");
  wrap.className = "chart-wrap";

  const points = downsample(toPoints(rows));
  const available = SERIES.filter((series) => points.some((point) => point[series.key] != null));

  const heading = document.createElement("div");
  heading.className = "chart-head";
  heading.innerHTML = `<h3>Activity graph</h3>`;
  const legend = document.createElement("div");
  legend.className = "chart-legend";
  for (const series of available) {
    const item = document.createElement("span");
    item.innerHTML = `<i style="background:${series.color}"></i>${series.label}`;
    legend.appendChild(item);
  }
  heading.appendChild(legend);
  wrap.appendChild(heading);

  if (points.length === 0 || available.length === 0) {
    const empty = document.createElement("p");
    empty.className = "empty";
    empty.textContent = "No heart rate, elevation, or pace samples to graph.";
    wrap.appendChild(empty);
    return wrap;
  }

  const svgNS = "http://www.w3.org/2000/svg";
  const width = 920;
  const panelHeight = 132;
  const gap = 18;
  const pad = { top: 28, right: 18, bottom: 28, left: 58 };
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
    drawPanel(svg, svgNS, series, points, pad, plotWidth, plotHeight, top, xMin, xMax, xScale, scale);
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
      const value = point[series.key];
      const dot = hoverDots[index];
      if (value == null) {
        dot.setAttribute("visibility", "hidden");
        return;
      }
      dot.setAttribute("cx", String(px));
      dot.setAttribute("cy", String(scale(value)));
      dot.setAttribute("visibility", "visible");
    });

    tooltip.hidden = false;
    tooltip.innerHTML = tooltipHtml(point, available, formatTime);
    const wrapRect = wrap.getBoundingClientRect();
    const left = Math.min(Math.max(event.clientX - wrapRect.left + 14, 8), wrapRect.width - 210);
    const top = Math.max(event.clientY - wrapRect.top - 18, 8);
    tooltip.style.left = `${left}px`;
    tooltip.style.top = `${top}px`;
  });

  svg.addEventListener("mouseleave", () => {
    hoverLines.forEach((line) => line.setAttribute("visibility", "hidden"));
    hoverDots.forEach((dot) => dot.setAttribute("visibility", "hidden"));
    tooltip.hidden = true;
  });

  return wrap;
}

function drawPanel(svg, svgNS, series, points, pad, plotWidth, plotHeight, top, xMin, xMax, xScale, yScale) {
  const values = points.map((point) => point[series.key]).filter((value) => value != null);
  const min = Math.min(...values);
  const max = Math.max(...values);

  const title = document.createElementNS(svgNS, "text");
  title.setAttribute("x", String(pad.left));
  title.setAttribute("y", String(top - 12));
  title.setAttribute("fill", series.color);
  title.setAttribute("font-size", "12");
  title.setAttribute("font-weight", "700");
  title.textContent = `${series.label} (${series.unit})`;
  svg.appendChild(title);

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

function toPoints(rows) {
  return rows
    .map((row, index) => ({
      index,
      timestamp: row.timestamp ?? "",
      elapsed: numberOrNull(row.elapsed_time_s) ?? index,
      heartRate: numberOrNull(row.heart_rate_bpm),
      elevation: numberOrNull(row.enhanced_altitude_m) ?? numberOrNull(row.altitude_m),
      pace: usefulPace(row.pace_min_per_km),
    }))
    .filter((point) => point.heartRate != null || point.elevation != null || point.pace != null);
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
  const values = points.map((point) => point[series.key]).filter((value) => value != null);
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

function tooltipHtml(point, seriesList, formatTime) {
  const rows = [
    `<strong>${escapeHtml(formatTime(point.timestamp))}</strong>`,
    `<span>Elapsed ${escapeHtml(formatElapsed(point.elapsed))}</span>`,
  ];
  for (const series of seriesList) {
    const value = point[series.key];
    rows.push(
      `<span><i style="background:${series.color}"></i>${series.label}: ${
        value == null ? "n/a" : `${formatValue(value, series.key)} ${series.unit}`
      }</span>`,
    );
  }
  return rows.join("");
}

function formatValue(value, key) {
  if (key === "pace") return formatPace(value);
  if (key === "heartRate") return String(Math.round(value));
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

function usefulPace(value) {
  const pace = numberOrNull(value);
  if (pace == null || pace <= 0 || pace > 30) return null;
  return pace;
}

function numberOrNull(value) {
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
