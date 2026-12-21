/**
 * Part 7 Step 3 — CSV reader for the module import. Well-formed input,
 * Hindi, BOM, line endings, and hostile or broken input.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const csv = require("../../api/_lib/module-import-csv.js");
const { parseCsv, readImportTable } = csv;

const HEADER = "sequence_number,title,language,knowledge_domain,hos_dimensions";

function cellsOf(text) {
  return parseCsv(text).records.map((r) => r.cells);
}

describe("parseCsv", () => {
  test("quoted cells, commas and line breaks inside quotes, doubled quotes", () => {
    const parsed = parseCsv('a,"b, c","say ""hi""","two\nlines"\nx,y,z,w');
    assert.deepEqual(parsed.problems, []);
    assert.deepEqual(parsed.records, [
      { line: 1, cells: ["a", "b, c", 'say "hi"', "two\nlines"] },
      { line: 3, cells: ["x", "y", "z", "w"] }
    ]);
  });

  test("CRLF, LF and lone CR all end a row; CRLF inside quotes becomes one line break", () => {
    assert.deepEqual(cellsOf("a,b\r\nc,d\re,f\ng,h"), [["a", "b"], ["c", "d"], ["e", "f"], ["g", "h"]]);
    const parsed = parseCsv('a,"x\r\ny"\r\nb,c\r\n');
    assert.deepEqual(parsed.records, [
      { line: 1, cells: ["a", "x\ny"] },
      { line: 3, cells: ["b", "c"] }
    ]);
  });

  test("Hindi (Devanagari) text is kept exactly", () => {
    const hindi = "ध्यान और श्वास — परीक्षण";
    assert.deepEqual(cellsOf("913," + hindi + ',"' + hindi + ', दो"'), [["913", hindi, hindi + ", दो"]]);
  });

  test("blank lines and rows of empty cells are skipped; line numbers stay physical", () => {
    const parsed = parseCsv("a,b\n\n , \n,,\nc,d\n\n");
    assert.deepEqual(parsed.records, [
      { line: 1, cells: ["a", "b"] },
      { line: 5, cells: ["c", "d"] }
    ]);
  });

  test("an empty quoted cell and a trailing comma give empty cells", () => {
    assert.deepEqual(cellsOf('a,"",b,'), [["a", "", "b", ""]]);
  });

  test("unterminated quote is reported with the line where it starts", () => {
    const parsed = parseCsv('h1,h2\n1,ok\n2,"never closed\n3,more\n4,rows');
    assert.equal(parsed.unterminated, true);
    assert.deepEqual(parsed.records.map((r) => r.line), [1, 2]);
    assert.equal(parsed.problems.length, 1);
    assert.equal(parsed.problems[0].row, 3);
    assert.match(parsed.problems[0].message, /never closed/);
  });

  test("a stray quote and text after a closing quote are problems, reported once per row", () => {
    const parsed = parseCsv('ab"c"d,x\n"ok"tail,y\nfine,z');
    assert.deepEqual(
      parsed.problems.map((p) => [p.row, /quote mark must start/.test(p.message) ? "stray" : "after"]),
      [[1, "stray"], [2, "after"]]
    );
    assert.equal(parsed.records.length, 3);
  });

  test("a huge cell is cut at the cell limit with one problem", () => {
    const parsed = parseCsv("a," + "x".repeat(50000) + "\nb,c");
    assert.equal(parsed.records[0].cells[1].length, csv.MAX_CELL_CHARS);
    assert.equal(parsed.problems.length, 1);
    assert.match(parsed.problems[0].message, /longer than 2,000 characters/);
    assert.deepEqual(parsed.records[1].cells, ["b", "c"]);
  });

  test("a row with too many cells keeps only the first 20 and reports it", () => {
    const parsed = parseCsv(Array.from({ length: 5000 }, (_v, i) => "c" + i).join(","));
    assert.equal(parsed.records[0].cells.length, csv.MAX_COLUMNS);
    assert.equal(parsed.problems.length, 1);
    assert.match(parsed.problems[0].message, /more than 20 cells/);
  });

  test("more than 500 data rows is refused early", () => {
    const ok = parseCsv(HEADER + "\n" + "1,t,en,d,body\n".repeat(500));
    assert.equal(ok.records.length, 501);
    const tooMany = parseCsv(HEADER + "\n" + "1,t,en,d,body\n".repeat(501));
    assert.equal(tooMany.fatal.error, "too_many_rows");
    const noTrailingNewline = parseCsv(HEADER + "\n" + "1,t,en,d,body\n".repeat(500) + "1,t,en,d,body");
    assert.equal(noTrailingNewline.fatal.error, "too_many_rows");
  });

  test("hostile 300,000-character inputs parse quickly", () => {
    for (const text of ['"'.repeat(300000), ",".repeat(300000), '"",'.repeat(100000), "\n".repeat(300000), 'a"'.repeat(150000)]) {
      const started = Date.now();
      const parsed = parseCsv(text);
      assert.ok(Date.now() - started < 1500, "too slow for " + JSON.stringify(text.slice(0, 6)));
      assert.ok(parsed.records || parsed.fatal);
    }
  });
});

describe("readImportTable", () => {
  test("strips a leading BOM, accepts columns in any order and maps rows by name", () => {
    const table = readImportTable("\uFEFFtitle,hos_dimensions,slug,sequence_number,knowledge_domain,language\r\nzz,body,zz-a,911,living-well,en\r\n");
    assert.equal(table.headerOk, true);
    assert.deepEqual(table.problems, []);
    assert.deepEqual(table.rows, [
      {
        line: 2,
        broken: false,
        values: { title: "zz", hos_dimensions: "body", slug: "zz-a", sequence_number: "911", knowledge_domain: "living-well", language: "en" }
      }
    ]);
  });

  test("unknown, duplicate and missing header names are named; rows are not read", () => {
    const table = readImportTable("sequence_number,title,Title,colour,title,knowledge_domain\n1,a,b,c,d,e");
    assert.equal(table.headerOk, false);
    const text = table.problems.map((p) => p.message).join(" | ");
    assert.match(text, /Unknown column names: Title, colour\./);
    assert.match(text, /Column named more than once: title\./);
    assert.match(text, /Missing required columns: language, hos_dimensions\./);
    assert.ok(table.problems.every((p) => p.row === 1));
    assert.deepEqual(table.rows, []);
  });

  test("an empty header cell is a problem", () => {
    const table = readImportTable(HEADER + ",\n1,t,en,living-well,body,");
    assert.equal(table.headerOk, false);
    assert.match(table.problems[0].message, /Header cell 6 is empty/);
  });

  test("missing cells and extra non-empty cells mark the row broken; extra empty cells are fine", () => {
    const table = readImportTable(HEADER + "\n1,t,en\n2,t,en,living-well,body,EXTRA\n3,t,en,living-well,body,,\n");
    assert.deepEqual(table.rows.map((r) => [r.line, r.broken]), [[2, true], [3, true], [4, false]]);
    assert.match(table.problems[0].message, /has 3 cells but the header has 5/);
    assert.match(table.problems[1].message, /more cells than the header/);
  });

  test("size, empty, not UTF-8 and binary-looking input are refused with clear messages", () => {
    assert.equal(readImportTable(undefined).fatal.error, "csv_required");
    assert.equal(readImportTable({ csv: "x" }).fatal.error, "csv_required");
    assert.equal(readImportTable("  \n\n").fatal.error, "csv_empty");
    assert.equal(readImportTable("\uFEFF").fatal.error, "csv_empty");
    const big = readImportTable("x".repeat(300001));
    assert.equal(big.fatal.status, 413);
    assert.match(big.fatal.message, /300,000 characters/);
    assert.equal(readImportTable("\uFEFF" + "x".repeat(300000)).fatal, undefined, "the BOM does not count");
    assert.equal(readImportTable(HEADER + "\n1,caf\uFFFD,en,living-well,body").fatal.error, "not_utf8");
    assert.equal(readImportTable("PK\u0003\u0004\u0000\u0000binary").fatal.error, "not_text");
    assert.equal(readImportTable(HEADER + "\n1,a\u0007b,en,living-well,body").fatal.error, "not_text");
    assert.equal(readImportTable(HEADER + "\n1,\"tab\there\",en,living-well,body").fatal, undefined, "tabs are text");
  });

  test("the template header and the docs template file are the same single line", () => {
    const file = fs.readFileSync(path.join(root, "docs/module-import-template.csv"), "utf8");
    assert.equal(file.replace(/\r?\n$/, ""), csv.TEMPLATE_HEADER);
    assert.equal(file.trim().split(/\r?\n/).length, 1);
    const table = readImportTable(file);
    assert.equal(table.headerOk, true);
    assert.deepEqual(table.rows, []);
  });
});
