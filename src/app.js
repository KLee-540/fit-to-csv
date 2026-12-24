import { convertFit, baseName, formatDisplayTimestamp } from "./convert.js";
import { downloadBytes, downloadText, toCsv } from "./csv.js";
import { parseFitActivity } from "./parse-activity.js";
import {
  applyHeartRateFixes,
  compareCadenceLock,
  DEFAULT_DETECTION_RULES,
  shouldReportCadenceLock,
} from "./cadence-lock.js";
import { renderActivityChart } from "./chart.js";
import { syncActivityRows } from "./sync-activities.js";
import { writeCorrectedFit } from "./write-corrected-fit.js";

const dropzone = document.querySelector("#dropzone");
const fileInput = document.querySelector("#file-input");
const browseBtn = document.querySelector("#browse-btn");
const results = document.querySelector("#results");
const statusEl = document.querySelector("#status");
const toolbar = document.querySelector(".toolbar");
const clearBtn = document.querySelector("#clear-btn");
const modeButtons = [...document.querySelectorAll("[data-mode]")];
const dropTitle = document.querySelector("#drop-title");
const dropCopy = document.querySelector("#drop-copy");
const ruleControls = document.querySelector("#rule-controls");
const ruleInputs = {
  hrDifferenceThresholdBpm: document.querySelector("#rule-hr-diff-bpm"),
  hrDifferenceDurationSeconds: document.querySelector("#rule-hr-diff-seconds"),
  cadenceLockMinDurationSeconds: document.querySelector("#rule-lock-seconds"),
  cadenceLockThresholdBpm: document.querySelector("#rule-lock-bpm"),
};

const state = {
  mode: "convert",
  items: [],
  compare: null,
  rules: { ...DEFAULT_DETECTION_RULES },
};

browseBtn.addEventListener("click", (event) => {
  event.stopPropagation();
  fileInput.click();
});
dropzone.addEventListener("click", () => fileInput.click());
fileInput.addEventListener("change", () => {
  handleFiles(fileInput.files);
  fileInput.value = "";
});
clearBtn.addEventListener("click", () => {
  state.items = [];
  state.compare = null;
  render();
});
for (const button of modeButtons) {
  button.addEventListener("click", () => {
    state.mode = button.dataset.mode;
    updateModeCopy();
    render();
  });
}

for (const [key, input] of Object.entries(ruleInputs)) {
  input.addEventListener("change", async () => {
    const next = Number(input.value);
    if (!Number.isFinite(next) || next < 0) {
      input.value = String(state.rules[key]);
      return;
    }
    state.rules[key] = next;
    input.value = String(next);
    if (!state.compare) return;
    state.compare.selected = new Set();
    state.compare.selectionReady = false;
    setStatus("Updating sections…");
    await rebuildCompare();
    setStatus("");
    render();
  });
}

["dragenter", "dragover"].forEach((eventName) => {
  dropzone.addEventListener(eventName, (event) => {
    event.preventDefault();
    dropzone.classList.add("is-over");
  });
});
["dragleave", "drop"].forEach((eventName) => {
  dropzone.addEventListener(eventName, (event) => {
    event.preventDefault();
    dropzone.classList.remove("is-over");
  });
});
dropzone.addEventListener("drop", (event) => {
  handleFiles(event.dataTransfer.files);
});

updateModeCopy();

async function handleFiles(fileList) {
  const files = [...fileList].filter((file) => /\.fit$/i.test(file.name));
  if (files.length === 0) {
    setStatus("Drop one or more .fit files.");
    return;
  }

  if (state.mode === "fix") {
    await handleCompareFiles(files);
    return;
  }

  setStatus(`Converting ${files.length} file${files.length === 1 ? "" : "s"}…`);

  for (const file of files) {
    const item = {
      id: crypto.randomUUID(),
      name: file.name,
      size: file.size,
      buffer: await file.arrayBuffer(),
      result: null,
      error: "",
      tab: "records",
    };
    try {
      item.result = await convertFit(item.buffer, { timeZone: "local" });
    } catch (error) {
      item.error = friendlyError(error);
    }
    state.items.unshift(item);
  }

  setStatus("");
  render();
  showResults();
}

async function handleCompareFiles(files) {
  if (files.length !== 2) {
    setStatus("Drop exactly two FIT files of the same activity.");
    return;
  }

  setStatus("Comparing heart rate and cadence…");
  try {
    const loaded = await Promise.all(
      files.map(async (file) => {
        const buffer = await file.arrayBuffer();
        const [activity, result] = await Promise.all([
          parseFitActivity(buffer.slice(0)),
          convertFit(buffer.slice(0), { timeZone: "local" }),
        ]);
        return {
          name: file.name,
          buffer,
          activity,
          result,
        };
      }),
    );

    const [first, second] = loaded;
    const target = pickDefaultTarget(first, second);
    const source = target === first ? second : first;
    state.compare = {
      first: target,
      second: source,
      targetName: target.name,
      selected: new Set(),
      selectionReady: false,
      applied: false,
      corrected: null,
    };
    await rebuildCompare();
    setStatus("");
  } catch (error) {
    state.compare = null;
    setStatus(friendlyError(error));
  }
  render();
  showResults();
}

async function rebuildCompare() {
  const compare = state.compare;
  if (!compare) return;

  assignCorrectedFileAsA(compare);
  const target = compare.first;
  const source = compare.second;
  target.activity.name = target.name;
  source.activity.name = source.name;

  const analysis = compareCadenceLock(target.activity, source.activity, state.rules);
  const replaceableIds = analysis.suggestions
    .filter((suggestion) => suggestion.canReplace && suggestion.lockedFile === "target")
    .map((suggestion) => suggestion.id);
  compare.analysis = analysis;
  compare.target = target;
  compare.source = source;
  compare.selected = compare.selectionReady
    ? new Set([...compare.selected].filter((id) => replaceableIds.includes(id)))
    : new Set(replaceableIds);
  compare.selectionReady = true;
  compare.applied = false;
  compare.corrected = null;
}

function assignCorrectedFileAsA(compare) {
  if (compare.targetName === compare.first.name) return;
  const previousFirst = compare.first;
  compare.first = compare.second;
  compare.second = previousFirst;
}

function pickDefaultTarget(first, second) {
  const firstLocks = compareCadenceLock(
    { ...first.activity, name: first.name },
    { ...second.activity, name: second.name },
    state.rules,
  ).targetSections.length;
  const secondLocks = compareCadenceLock(
    { ...second.activity, name: second.name },
    { ...first.activity, name: first.name },
    state.rules,
  ).targetSections.length;
  return secondLocks > firstLocks ? second : first;
}

function render() {
  const hasResults = state.mode === "fix" ? Boolean(state.compare) : state.items.length > 0;
  clearBtn.hidden = !hasResults;
  toolbar.hidden = !hasResults;
  results.replaceChildren();

  for (const button of modeButtons) {
    button.classList.toggle("is-active", button.dataset.mode === state.mode);
  }
  ruleControls.hidden = state.mode !== "fix";
  syncRuleInputs();

  if (state.mode === "fix") {
    if (state.compare) results.appendChild(renderCompare(state.compare));
    return;
  }

  for (const item of state.items) {
    results.appendChild(renderItem(item));
  }
}

function renderCompare(compare) {
  const card = document.createElement("article");
  card.className = "card";
  const analysis = compare.analysis;
  const replaceable = analysis.suggestions.filter(
    (suggestion) => suggestion.lockedFile === "target" && suggestion.canReplace,
  );

  card.innerHTML = `
    <div class="card-head">
      <div>
        <h2>Cadence lock review</h2>
      </div>
    </div>
  `;

  const fileKey = document.createElement("div");
  fileKey.className = "file-key";
  const fileA = document.createElement("p");
  fileA.textContent = `A: ${compare.first.name}`;
  const fileB = document.createElement("p");
  fileB.textContent = `B: ${compare.second.name}`;
  fileKey.append(fileA, fileB);
  card.appendChild(fileKey);

  const chooser = document.createElement("div");
  chooser.className = "compare-controls";
  chooser.innerHTML = `
    <label>
      File to correct
      <select id="target-file"></select>
    </label>
    <p class="compare-summary"></p>
  `;
  chooser.querySelector(".compare-summary").textContent = describeCompare(compare);
  const select = chooser.querySelector("select");
  for (const file of [compare.first, compare.second]) {
    const option = document.createElement("option");
    option.value = file.name;
    option.textContent = `${compareLetter(compare, file)} · ${file.name}`;
    option.selected = file.name === compare.targetName;
    select.appendChild(option);
  }
  select.addEventListener("change", async () => {
    compare.targetName = select.value;
    compare.selected = new Set();
    compare.selectionReady = false;
    await rebuildCompare();
    render();
  });
  card.appendChild(chooser);

  const chartRows = compare.corrected?.rows ?? compare.target.result.records.rows;
  const syncKey = `${compare.target.name}:${compare.source.name}:${compare.corrected ? "corrected" : "raw"}`;
  if (compare.syncKey !== syncKey || !compare.sync) {
    compare.sync = syncActivityRows(chartRows, compare.source.result.records.rows);
    compare.syncKey = syncKey;
  }
  const sync = compare.sync;
  const targetSuggestions = analysis.suggestions.filter(
    (item) => item.lockedFile === "target" && shouldReportCadenceLock(item, state.rules),
  );
  card.appendChild(renderActivityChart(chartRows, {
    formatTime: formatDisplayTimestamp,
    compareRows: compare.source.result.records.rows,
    compareLabel: compareLetter(compare, compare.source),
    primaryLabel: compareLetter(compare, compare.target),
    sync,
    highlightRanges: targetSuggestions
      .filter((suggestion) => suggestion.canReplace)
      .map((suggestion) => ({
        id: suggestion.id,
        startMs: suggestion.startMs,
        endMs: suggestion.endMs,
        selected: compare.selected.has(suggestion.id),
        canReplace: true,
      })),
    onToggleSection: (id) => toggleSection(compare, id),
  }));

  if (analysis.overlap.overlap_s <= 0) {
    const empty = document.createElement("p");
    empty.className = "empty";
    empty.textContent = "These files do not overlap in time. Load two recordings of the same activity.";
    card.appendChild(empty);
    return card;
  }

  if (targetSuggestions.length === 0) {
    const empty = document.createElement("p");
    empty.className = "empty";
    empty.textContent = `No sections in ${compare.target.name} match the current detection rules for ${compare.source.name}.`;
    card.appendChild(empty);
    return card;
  }

  const selectBar = document.createElement("div");
  selectBar.className = "lock-select-bar";
  const selectAllBtn = document.createElement("button");
  selectAllBtn.type = "button";
  selectAllBtn.className = "btn";
  selectAllBtn.textContent = "Select all replaceable sections";
  selectAllBtn.disabled = replaceable.length === 0 || compare.selected.size === replaceable.length;
  selectAllBtn.addEventListener("click", () => {
    compare.selected = new Set(replaceable.map((suggestion) => suggestion.id));
    compare.applied = false;
    compare.corrected = null;
    render();
  });
  const clearSelectionBtn = document.createElement("button");
  clearSelectionBtn.type = "button";
  clearSelectionBtn.className = "btn";
  clearSelectionBtn.textContent = "Deselect all sections";
  clearSelectionBtn.disabled = compare.selected.size === 0;
  clearSelectionBtn.addEventListener("click", () => {
    compare.selected = new Set();
    compare.applied = false;
    compare.corrected = null;
    render();
  });
  selectBar.append(selectAllBtn, clearSelectionBtn);
  card.appendChild(selectBar);

  const list = document.createElement("div");
  list.className = "lock-list";
  for (const suggestion of targetSuggestions) {
    list.appendChild(renderSuggestion(compare, suggestion));
  }
  card.appendChild(list);

  const actions = document.createElement("div");
  actions.className = "actions";
  const applyBtn = document.createElement("button");
  applyBtn.type = "button";
  applyBtn.className = "btn btn-primary";
  applyBtn.textContent = "Apply selected heart-rate replacements";
  applyBtn.disabled = compare.selected.size === 0;
  applyBtn.addEventListener("click", () => {
    applySelectedFixes(compare);
    render();
  });
  actions.appendChild(applyBtn);

  const downloadBtn = document.createElement("button");
  downloadBtn.type = "button";
  downloadBtn.className = "btn";
  downloadBtn.textContent = "Download corrected records CSV";
  downloadBtn.disabled = !compare.corrected;
  downloadBtn.addEventListener("click", () => {
    downloadText(
      `${baseName(compare.target.name)}_records_hr_corrected.csv`,
      toCsv(compare.corrected.rows, compare.corrected.columns),
    );
  });
  actions.appendChild(downloadBtn);

  const downloadFitBtn = document.createElement("button");
  downloadFitBtn.type = "button";
  downloadFitBtn.className = "btn";
  downloadFitBtn.textContent = "Download corrected FIT";
  downloadFitBtn.disabled = !compare.corrected;
  downloadFitBtn.addEventListener("click", () => {
    try {
      const bytes = writeCorrectedFit(compare.target.buffer, compare.corrected.appliedRecords);
      downloadBytes(`${baseName(compare.target.name)}_hr_corrected.fit`, bytes);
    } catch (error) {
      setStatus(friendlyError(error));
    }
  });
  actions.appendChild(downloadFitBtn);
  card.appendChild(actions);

  if (compare.applied) {
    const note = document.createElement("p");
    note.className = "preview-note";
    note.textContent = `Applied ${compare.corrected.replaced} heart-rate samples from ${compare.source.name}. Unselected sections keep the original values.`;
    card.appendChild(note);
  }

  if (compare.corrected) {
    card.appendChild(renderCorrectedPreview(compare));
  }

  return card;
}

function renderSuggestion(compare, suggestion) {
  const kindClass = suggestion.kind === "heart_rate_difference" ? "is-hr-diff" : "is-cadence-lock";
  const row = document.createElement("label");
  row.className = suggestion.canReplace
    ? `lock-row ${kindClass}${compare.selected.has(suggestion.id) ? " is-selected" : ""}`
    : `lock-row ${kindClass} is-blocked`;

  const checkbox = document.createElement("input");
  checkbox.type = "checkbox";
  checkbox.disabled = !suggestion.canReplace;
  checkbox.checked = compare.selected.has(suggestion.id);
  checkbox.addEventListener("change", () => {
    toggleSection(compare, suggestion.id, checkbox.checked);
  });

  const line = document.createElement("span");
  line.className = "lock-row-line";

  const kind = document.createElement("span");
  kind.className = "lock-row-kind";
  kind.textContent = suggestion.kind === "heart_rate_difference" ? "Heart-rate difference" : "Cadence lock";

  const time = document.createElement("span");
  time.className = "lock-row-time";
  time.textContent = `${formatDisplayTimestamp(suggestion.start)} → ${formatDisplayTimestamp(suggestion.end)}`;

  const duration = document.createElement("span");
  duration.className = "lock-row-duration";
  duration.textContent = formatDuration(suggestion.duration_s);

  const metrics = document.createElement("span");
  metrics.className = "lock-row-metrics";
  if (!suggestion.canReplace) {
    metrics.textContent = suggestion.reason;
  } else if (suggestion.kind === "heart_rate_difference") {
    metrics.append(
      "HR ",
      boldValue(formatBpm(suggestion.lockedMedianHr)),
      " vs HR ",
      boldValue(formatBpm(suggestion.donorMedianHr)),
      " · difference ",
      boldValue(formatBpm(suggestion.deltaBpm)),
    );
  } else {
    metrics.append(
      "locked HR ",
      boldValue(formatBpm(suggestion.lockedMedianHr)),
      " vs cadence ",
      boldValue(formatNumber(suggestion.lockedMedianCadence)),
      " · HR ",
      boldValue(formatBpm(suggestion.donorMedianHr)),
    );
  }

  line.append(kind, time, duration, metrics);
  row.append(checkbox, line);
  return row;
}

function boldValue(text) {
  const value = document.createElement("strong");
  value.textContent = text;
  return value;
}

function toggleSection(compare, id, selected = !compare.selected.has(id)) {
  if (selected) compare.selected.add(id);
  else compare.selected.delete(id);
  compare.applied = false;
  compare.corrected = null;
  render();
}

function applySelectedFixes(compare) {
  const appliedRecords = applyHeartRateFixes(
    compare.target.activity.records,
    compare.source.activity.records,
    compare.analysis.suggestions,
    compare.selected,
  );
  const appliedByTime = new Map(appliedRecords.map((record) => [record.time, record]));
  const rows = compare.target.result.records.rows.map((row, index) => {
    const sourceRecord = compare.target.activity.records[index];
    const applied = sourceRecord ? appliedByTime.get(sourceRecord.time) : null;
    return {
      ...row,
      heart_rate_bpm: applied?.heartRate ?? row.heart_rate_bpm,
      heart_rate_original_bpm: applied?.heartRateOriginal ?? row.heart_rate_bpm,
      heart_rate_corrected: Boolean(applied?.heartRateCorrected),
    };
  });
  const columns = uniqueColumns([
    ...compare.target.result.records.columns,
    "heart_rate_original_bpm",
    "heart_rate_corrected",
  ]);
  compare.corrected = {
    rows,
    columns,
    replaced: appliedRecords.filter((record) => record.heartRateCorrected).length,
    appliedRecords,
  };
  compare.applied = true;
}

function renderItem(item) {
  const card = document.createElement("article");
  card.className = "card";

  const header = document.createElement("div");
  header.className = "card-head";
  header.innerHTML = `
    <div>
      <h2></h2>
      <p class="meta"></p>
    </div>
  `;
  header.querySelector("h2").textContent = item.name;
  header.querySelector(".meta").textContent = item.error
    ? item.error
    : describe(item);

  card.appendChild(header);

  if (item.error || !item.result) {
    card.classList.add("is-error");
    return card;
  }

  const actions = document.createElement("div");
  actions.className = "actions";
  actions.append(
    downloadButton("Download records CSV", item, "records"),
    downloadButton("Download laps CSV", item, "laps"),
    downloadButton("Download pauses CSV", item, "pauses"),
    downloadButton("Download summary CSV", item, "sessions"),
  );
  card.appendChild(actions);

  const tabs = document.createElement("div");
  tabs.className = "tabs";
  for (const tab of ["records", "laps", "pauses", "sessions"]) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = item.tab === tab ? "tab is-active" : "tab";
    button.textContent = tabLabel(tab, item.result[tab].rows.length);
    button.addEventListener("click", () => {
      item.tab = tab;
      render();
    });
    tabs.appendChild(button);
  }
  card.appendChild(tabs);
  if (item.tab === "records") {
    card.appendChild(renderActivityChart(item.result.records.rows, { formatTime: formatDisplayTimestamp }));
  }
  card.appendChild(renderTable(item.result[item.tab], item.tab));
  return card;
}

function downloadButton(label, item, kind) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "btn";
  button.textContent = label;
  button.disabled = item.result[kind].rows.length === 0;
  button.addEventListener("click", () => {
    const table = item.result[kind];
    const suffix = kind === "sessions" ? "summary" : kind;
    downloadText(`${baseName(item.name)}_${suffix}.csv`, toCsv(table.rows, table.columns));
  });
  return button;
}

function renderCorrectedPreview(compare) {
  const correctedRows = compare.corrected.rows.filter((row) => row.heart_rate_corrected);
  const previewRows = (correctedRows.length > 0 ? correctedRows : compare.corrected.rows).slice(0, 12);
  return renderTable(
    {
      rows: previewRows,
      columns: [
        "timestamp",
        "heart_rate_bpm",
        "heart_rate_original_bpm",
        "heart_rate_corrected",
        "cadence",
      ],
      totalRows: compare.corrected.rows.length,
      previewLabel:
        correctedRows.length > 0
          ? `Previewing ${previewRows.length} of ${correctedRows.length} corrected rows. The CSV download includes every record.`
          : undefined,
    },
    "records",
  );
}

function renderTable(table, tab) {
  const wrap = document.createElement("div");
  wrap.className = "table-wrap";

  if (table.rows.length === 0) {
    wrap.innerHTML = `<p class="empty">${
      tab === "pauses" ? "No pauses in this activity." : "No rows in this section."
    }</p>`;
    return wrap;
  }

  const preview = table.rows.slice(0, 12);
  const columns = table.columns.slice(0, 10);
  const totalRows = table.totalRows ?? table.rows.length;
  const html = [
    "<table><thead><tr>",
    ...columns.map((column) => `<th>${escapeHtml(column)}</th>`),
    "</tr></thead><tbody>",
    ...preview.map(
      (row) =>
        `<tr>${columns
          .map((column) => `<td>${escapeHtml(displayCell(column, row[column]))}</td>`)
          .join("")}</tr>`,
    ),
    "</tbody></table>",
  ].join("");

  wrap.innerHTML = html;
  const note = document.createElement("p");
  note.className = "preview-note";
  note.textContent =
    table.previewLabel ??
    `Previewing ${preview.length} of ${totalRows} rows and ${columns.length} of ${table.columns.length} columns. The CSV download includes everything.`;
  wrap.appendChild(note);
  return wrap;
}

function describe(item) {
  const summary = item.result.summary;
  const bits = [
    summary.sport,
    summary.manufacturer,
    summary.product,
    formatDistance(summary.distance_m),
    formatDuration(summary.timer_time_s || summary.elapsed_time_s),
    `${summary.records} points`,
    summary.pauses ? `${summary.pauses} pause${summary.pauses === 1 ? "" : "s"}` : "",
  ].filter(Boolean);
  return bits.join(" · ");
}

function compareLetter(compare, file) {
  return file === compare.first ? "A" : "B";
}

function describeCompare(compare) {
  const overlap = compare.analysis.overlap.overlap_s;
  return [
    `Correcting ${compareLetter(compare, compare.target)}`,
    `using ${compareLetter(compare, compare.source)}`,
    overlap > 0 ? `${formatDuration(overlap)} overlap` : "no overlap",
  ].join(" · ");
}

function tabLabel(tab, count) {
  const names = { records: "Records", laps: "Laps", pauses: "Pauses", sessions: "Summary" };
  return `${names[tab]} (${count})`;
}

function formatDistance(meters) {
  const value = Number(meters);
  if (!Number.isFinite(value) || value <= 0) return "";
  return value >= 1000 ? `${(value / 1000).toFixed(2)} km` : `${Math.round(value)} m`;
}

function formatDuration(seconds) {
  const value = Number(seconds);
  if (!Number.isFinite(value) || value <= 0) return "";
  const total = Math.round(value);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (hours > 0) return `${hours}h ${minutes}m`;
  return `${minutes}m ${secs}s`;
}

function formatBpm(value) {
  return Number.isFinite(value) ? `${Math.round(value)} bpm` : "n/a";
}

function formatNumber(value) {
  return Number.isFinite(value) ? String(Math.round(value)) : "n/a";
}

function uniqueColumns(columns) {
  return [...new Set(columns)];
}

function syncRuleInputs() {
  for (const [key, input] of Object.entries(ruleInputs)) {
    input.value = String(state.rules[key]);
  }
}

function updateModeCopy() {
  ruleControls.hidden = state.mode !== "fix";
  if (state.mode === "fix") {
    dropTitle.textContent = "Drop two .fit files";
    dropCopy.textContent = "one recording with cadence lock, and one with better heart rate";
    dropCopy.hidden = false;
    browseBtn.textContent = "Choose files";
    fileInput.multiple = true;
    return;
  }
  dropTitle.textContent = "Drop .fit files";
  dropCopy.textContent = "";
  dropCopy.hidden = true;
  browseBtn.textContent = "Choose files";
}

function setStatus(message) {
  statusEl.textContent = message;
}

function showResults() {
  results.scrollIntoView({ behavior: "smooth", block: "start" });
}

function displayCell(column, value) {
  if (value == null || value === "") return "";
  if (column === "timestamp" || column === "start_time" || column === "end_time") {
    return formatDisplayTimestamp(value);
  }
  return value;
}

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function friendlyError(error) {
  const message = error instanceof Error ? error.message : String(error);
  if (/header|FIT|crc|checksum/i.test(message)) {
    return "This file could not be read as a FIT activity file.";
  }
  return message || "This file could not be converted.";
}
