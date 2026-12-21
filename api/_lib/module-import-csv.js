"use strict";

/**
 * CSV reader for the learning module catalogue import (Part 7 Step 3).
 * Quoted cells, commas and line breaks inside quotes, doubled quotes,
 * CRLF / LF / CR line ends. One pass over the text, no backtracking, and every
 * output is capped (rows, cells per row, characters per cell).
 * Cell text is returned to the caller only; nothing here logs.
 */

const MAX_CHARS = 300000;
const MAX_DATA_ROWS = 500;
const MAX_COLUMNS = 20;
const MAX_CELL_CHARS = 2000;

const REQUIRED_COLUMNS = ["sequence_number", "title", "language", "knowledge_domain", "hos_dimensions"];
const OPTIONAL_COLUMNS = ["summary", "estimated_minutes", "slug"];
const ALL_COLUMNS = REQUIRED_COLUMNS.concat(OPTIONAL_COLUMNS);
const TEMPLATE_HEADER = ALL_COLUMNS.join(",");

const NOT_TEXT = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;
const REPLACEMENT_CHAR = /\uFFFD/;

function fatal(status, error, message) {
  return { fatal: { status: status, error: error, message: message } };
}

function problem(row, column, message) {
  return { row: row, column: column || null, message: message };
}

/**
 * Returns { records: [{ line, cells }], problems } or { fatal }.
 * `line` is the physical line where the record starts (the header is line 1).
 * Records whose cells are all empty (blank lines, ",,,,") are skipped.
 */
function parseCsv(text) {
  const records = [];
  const problems = [];
  const n = text.length;
  let i = 0;
  let line = 1;
  let recordLine = 1;
  let quoteLine = 1;
  let cells = [];
  let cell = "";
  let inQuotes = false;
  let startedQuoted = false;
  let afterClosingQuote = false;
  let cellTooLong = false;
  let rowFlags = {};

  function flagOnce(key, message) {
    if (rowFlags[key]) return;
    rowFlags[key] = true;
    problems.push(problem(recordLine, null, message));
  }

  function add(ch) {
    if (cell.length < MAX_CELL_CHARS) {
      cell += ch;
    } else if (!cellTooLong) {
      cellTooLong = true;
      flagOnce(
        "long",
        "A cell on this row is longer than " + MAX_CELL_CHARS.toLocaleString("en-US") + " characters."
      );
    }
  }

  function pushCell() {
    if (cells.length < MAX_COLUMNS) {
      cells.push(cell);
    } else {
      flagOnce("wide", "This row has more than " + MAX_COLUMNS + " cells.");
    }
    cell = "";
    startedQuoted = false;
    afterClosingQuote = false;
    cellTooLong = false;
  }

  /** false when the row limit is passed (header + MAX_DATA_ROWS). */
  function endRecord() {
    pushCell();
    const blank = cells.every(function (c) {
      return c.trim() === "";
    });
    if (!blank) records.push({ line: recordLine, cells: cells });
    cells = [];
    rowFlags = {};
    return records.length <= MAX_DATA_ROWS + 1;
  }

  while (i < n) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          add('"');
          i += 2;
          continue;
        }
        inQuotes = false;
        afterClosingQuote = true;
        i += 1;
        continue;
      }
      if (ch === "\r" || ch === "\n") {
        if (ch === "\r" && text[i + 1] === "\n") i += 1;
        add("\n");
        line += 1;
        i += 1;
        continue;
      }
      add(ch);
      i += 1;
      continue;
    }
    if (ch === ",") {
      pushCell();
      i += 1;
      continue;
    }
    if (ch === "\r" || ch === "\n") {
      if (ch === "\r" && text[i + 1] === "\n") i += 1;
      i += 1;
      if (!endRecord()) return tooManyRows();
      line += 1;
      recordLine = line;
      continue;
    }
    if (ch === '"') {
      if (cell === "" && !startedQuoted && !afterClosingQuote) {
        inQuotes = true;
        startedQuoted = true;
        quoteLine = line;
        i += 1;
        continue;
      }
      flagOnce(
        "quote",
        "A quote mark must start the cell, or be doubled (\"\") inside a quoted cell."
      );
      add(ch);
      i += 1;
      continue;
    }
    if (afterClosingQuote) {
      flagOnce("after", "There is text after a closing quote. Put the whole cell inside the quotes.");
    }
    add(ch);
    i += 1;
  }

  if (inQuotes) {
    problems.push(
      problem(
        quoteLine,
        null,
        "A quoted cell that starts on line " + quoteLine + " is never closed. Add the missing quote mark (\")."
      )
    );
    return { records: records, problems: problems, unterminated: true };
  }
  if (cell !== "" || cells.length || startedQuoted) {
    if (!endRecord()) return tooManyRows();
  }
  return { records: records, problems: problems };
}

function tooManyRows() {
  return fatal(
    400,
    "too_many_rows",
    "A CSV import can have at most " + MAX_DATA_ROWS + " data rows. Split the file and import it in parts."
  );
}

/**
 * Strips a leading BOM, enforces the size / text rules, parses, checks the
 * header row and maps each data row to { line, values, broken }.
 * Returns { rows, problems, header } or { fatal }.
 */
function readImportTable(raw) {
  if (typeof raw !== "string") {
    return fatal(400, "csv_required", "Choose a CSV file to check.");
  }
  const text = raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw;
  if (text.length > MAX_CHARS) {
    return fatal(
      413,
      "too_large",
      "The file is too big. A CSV import can have at most " +
        MAX_CHARS.toLocaleString("en-US") +
        " characters and " +
        MAX_DATA_ROWS +
        " rows."
    );
  }
  if (!text.trim()) {
    return fatal(400, "csv_empty", "The file is empty. It needs the header row and at least one data row.");
  }
  if (REPLACEMENT_CHAR.test(text)) {
    return fatal(
      400,
      "not_utf8",
      "The file is not UTF-8 text. In your spreadsheet choose Save As, then CSV UTF-8, and try again."
    );
  }
  if (NOT_TEXT.test(text)) {
    return fatal(400, "not_text", "This does not look like a CSV text file. Save the sheet as CSV UTF-8 and try again.");
  }

  const parsed = parseCsv(text);
  if (parsed.fatal) return parsed;
  const problems = parsed.problems.slice();
  const records = parsed.records;
  if (!records.length) {
    return fatal(400, "csv_empty", "The file is empty. It needs the header row and at least one data row.");
  }

  const headerRecord = records[0];
  const header = headerRecord.cells.map(function (name) {
    return name.trim();
  });
  const headerLine = headerRecord.line;
  const unknown = [];
  const seen = {};
  const duplicates = [];
  header.forEach(function (name, index) {
    if (!name) {
      problems.push(
        problem(headerLine, null, "Header cell " + (index + 1) + " is empty. Remove the extra comma from the header row.")
      );
      return;
    }
    if (ALL_COLUMNS.indexOf(name) === -1) unknown.push(name.slice(0, 40));
    if (seen[name]) duplicates.push(name.slice(0, 40));
    seen[name] = true;
  });
  if (unknown.length) {
    problems.push(
      problem(
        headerLine,
        null,
        "Unknown column name" +
          (unknown.length > 1 ? "s" : "") +
          ": " +
          unknown.join(", ") +
          ". Allowed: " +
          ALL_COLUMNS.join(", ") +
          "."
      )
    );
  }
  if (duplicates.length) {
    problems.push(problem(headerLine, null, "Column named more than once: " + duplicates.join(", ") + "."));
  }
  const missing = REQUIRED_COLUMNS.filter(function (name) {
    return !seen[name];
  });
  if (missing.length) {
    problems.push(
      problem(
        headerLine,
        null,
        "Missing required column" + (missing.length > 1 ? "s" : "") + ": " + missing.join(", ") + "."
      )
    );
  }
  const headerOk = !unknown.length && !duplicates.length && !missing.length && header.every(Boolean);

  const rows = [];
  if (headerOk) {
    for (let r = 1; r < records.length; r += 1) {
      const record = records[r];
      const values = {};
      let broken = false;
      if (record.cells.length < header.length) {
        broken = true;
        problems.push(
          problem(
            record.line,
            null,
            "This row has " +
              record.cells.length +
              " cells but the header has " +
              header.length +
              ". A column is missing; check for a missing comma."
          )
        );
      } else if (
        record.cells.slice(header.length).some(function (c) {
          return c.trim() !== "";
        })
      ) {
        broken = true;
        problems.push(
          problem(
            record.line,
            null,
            "This row has more cells than the header (" +
              header.length +
              "). Remove the extra cells, or put text that contains commas inside quotes."
          )
        );
      }
      header.forEach(function (name, index) {
        values[name] = index < record.cells.length ? record.cells[index] : "";
      });
      rows.push({ line: record.line, values: values, broken: broken });
    }
  }

  return {
    header: header,
    headerOk: headerOk,
    rows: rows,
    problems: problems,
    unterminated: !!parsed.unterminated
  };
}

module.exports = {
  parseCsv,
  readImportTable,
  MAX_CHARS,
  MAX_DATA_ROWS,
  MAX_COLUMNS,
  MAX_CELL_CHARS,
  REQUIRED_COLUMNS,
  OPTIONAL_COLUMNS,
  ALL_COLUMNS,
  TEMPLATE_HEADER
};
