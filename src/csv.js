export function toCsv(rows, columns) {
  const header = columns.map(escapeCsv).join(",");
  const lines = rows.map((row) =>
    columns.map((column) => escapeCsv(formatCell(row[column]))).join(","),
  );
  return [header, ...lines].join("\r\n") + "\r\n";
}

export function downloadText(filename, text, mime = "text/csv;charset=utf-8") {
  downloadBlob(filename, new Blob(["\uFEFF", text], { type: mime }));
}

export function downloadBytes(filename, bytes, mime = "application/octet-stream") {
  downloadBlob(filename, new Blob([bytes], { type: mime }));
}

function downloadBlob(filename, blob) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

function formatCell(value) {
  if (value == null) return "";
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return "";
    return String(value);
  }
  if (typeof value === "boolean") return value ? "true" : "false";
  return String(value);
}

function escapeCsv(value) {
  if (/[",\r\n]/.test(value)) {
    return `"${value.replaceAll('"', '""')}"`;
  }
  return value;
}
