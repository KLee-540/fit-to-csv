import { convertFit, baseName } from "./convert.js";
import { downloadText, toCsv } from "./csv.js";

const dropzone = document.querySelector("#dropzone");
const fileInput = document.querySelector("#file-input");
const browseBtn = document.querySelector("#browse-btn");
const results = document.querySelector("#results");
const statusEl = document.querySelector("#status");
const timeZoneSelect = document.querySelector("#timezone");
const clearBtn = document.querySelector("#clear-btn");

const state = {
  items: [],
};

browseBtn.addEventListener("click", () => fileInput.click());
fileInput.addEventListener("change", () => {
  handleFiles(fileInput.files);
  fileInput.value = "";
});
clearBtn.addEventListener("click", () => {
  state.items = [];
  render();
});
timeZoneSelect.addEventListener("change", async () => {
  if (state.items.length === 0) return;
  setStatus("Updating timestamps…");
  for (const item of state.items) {
    if (!item.buffer) continue;
    item.result = await convertFit(item.buffer, { timeZone: timeZoneSelect.value });
    item.error = "";
  }
  setStatus("");
  render();
});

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

async function handleFiles(fileList) {
  const files = [...fileList].filter((file) => /\.fit$/i.test(file.name));
  if (files.length === 0) {
    setStatus("Drop one or more .fit files.");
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
      item.result = await convertFit(item.buffer, { timeZone: timeZoneSelect.value });
    } catch (error) {
      item.error = friendlyError(error);
    }
    state.items.unshift(item);
  }

  setStatus("");
  render();
}

function render() {
  clearBtn.hidden = state.items.length === 0;
  results.replaceChildren();

  for (const item of state.items) {
    results.appendChild(renderItem(item));
  }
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
  const html = [
    "<table><thead><tr>",
    ...columns.map((column) => `<th>${escapeHtml(column)}</th>`),
    "</tr></thead><tbody>",
    ...preview.map(
      (row) =>
        `<tr>${columns
          .map((column) => `<td>${escapeHtml(row[column] ?? "")}</td>`)
          .join("")}</tr>`,
    ),
    "</tbody></table>",
  ].join("");

  wrap.innerHTML = html;
  const note = document.createElement("p");
  note.className = "preview-note";
  note.textContent = `Previewing ${preview.length} of ${table.rows.length} rows and ${columns.length} of ${table.columns.length} columns. The CSV download includes everything.`;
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

function setStatus(message) {
  statusEl.textContent = message;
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
