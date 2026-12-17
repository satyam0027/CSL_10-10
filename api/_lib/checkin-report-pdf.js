"use strict";

/**
 * PDFKit Life Reset detailed report renderer.
 * Embeds Libre Baskerville, Source Sans 3, and Noto Sans Devanagari (Hindi).
 * No phone number or postal address. No AI content.
 */

const fs = require("fs");
const path = require("path");
const PDFDocument = require("pdfkit");

const IVORY = "#F7F3E8";
const PAPER = "#FFFFFF";
const FOREST = "#12362D";
const SAGE = "#789587";
const GOLD = "#E8C782";
const CHARCOAL = "#202923";
const MUTED = "#53655B";
const TRACK = "#E4D3B0";
const M = 54;
const BOTTOM = 96;

const DEVANAGARI_RE = /[\u0900-\u097F]/;

function fontDir() {
  // Bundled with the checkin serverless function via vercel.json includeFiles.
  return path.join(__dirname, "..", "..", "assets", "fonts");
}

function logoPath() {
  return path.join(__dirname, "..", "..", "assets", "logo.png");
}

function pdfText(value) {
  return String(value == null ? "" : value)
    .replace(/\u2013/g, "-")
    .replace(/\u2014/g, "-")
    .replace(/\u2018/g, "'")
    .replace(/\u2019/g, "'")
    .replace(/\u201C/g, '"')
    .replace(/\u201D/g, '"')
    .replace(/\u2026/g, "...")
    .replace(/\u00B7/g, "-")
    .replace(/\u00A0/g, " ");
}

function pickBodyFont(str, bold) {
  if (DEVANAGARI_RE.test(str)) return "Hindi";
  return bold ? "BodyBold" : "Body";
}

function paint(doc) {
  doc.save();
  doc.rect(0, 0, doc.page.width, doc.page.height).fill(IVORY);
  doc.restore();
}

class Layout {
  constructor(doc) {
    this.doc = doc;
    this.y = M;
    paint(doc);
  }

  width() {
    return this.doc.page.width - M * 2;
  }

  addPage() {
    this.doc.addPage({ size: "A4", margin: 0 });
    this.drawHeader();
  }

  drawHeader() {
    const doc = this.doc;
    doc.save();
    doc.rect(0, 0, doc.page.width, 7).fill(FOREST);
    doc.fillColor(FOREST).font("BodyBold").fontSize(9);
    doc.text("CURESOULLIFE", M, 22, { lineBreak: false });
    doc.fillColor(GOLD).font("Body").fontSize(9);
    doc.text("LIFE RESET REPORT", M + 88, 22, { lineBreak: false });
    doc
      .moveTo(M, 40)
      .lineTo(doc.page.width - M, 40)
      .lineWidth(0.8)
      .strokeColor("#E4D3B0")
      .stroke();
    doc.restore();
    this.y = 56;
  }

  ensure(height) {
    if (this.y + height > this.doc.page.height - BOTTOM) this.addPage();
  }

  text(value, options) {
    options = options || {};
    const str = pdfText(value);
    if (!str.trim()) return;
    const indent = options.indent || 0;
    const width = options.width || this.width() - indent;
    const x = M + indent;
    const font =
      options.font ||
      pickBodyFont(str, options.font === "BodyBold" || options.bold);
    this.doc.font(font).fontSize(options.size || 11);
    const height = this.doc.heightOfString(str, {
      width: width,
      lineGap: options.lineGap != null ? options.lineGap : 2
    });
    this.ensure(height + 4);
    this.doc.fillColor(options.color || CHARCOAL);
    this.doc.text(str, x, this.y, {
      width: width,
      lineGap: options.lineGap != null ? options.lineGap : 2,
      align: options.align || "left"
    });
    this.y = this.doc.y + (options.gap != null ? options.gap : 8);
  }

  rule() {
    this.ensure(12);
    const y = this.y;
    this.doc
      .moveTo(M, y)
      .lineTo(M + 72, y)
      .lineWidth(1.4)
      .strokeColor(GOLD)
      .stroke();
    this.y = y + 14;
  }

  heading(value, size) {
    this.text(value, {
      font: "DisplayBold",
      size: size || 22,
      color: FOREST,
      gap: 4
    });
    this.rule();
  }

  scoreRow(item) {
    this.ensure(48);
    const y = this.y;
    const width = this.width();
    this.doc.font("DisplayBold").fontSize(12).fillColor(FOREST);
    this.doc.text(pdfText(item.name), M, y, { width: width - 100, lineBreak: false });
    this.doc.font("BodyBold").fontSize(11).fillColor(CHARCOAL);
    const label = item.status === "scored" ? item.scoreLabel + " / 15" : "Not scored";
    this.doc.text(label, M, y + 1, { width: width, align: "right", lineBreak: false });
    const barY = y + 22;
    this.doc.roundedRect(M, barY, width, 8, 4).fill(TRACK);
    if (item.status === "scored" && item.score > 0) {
      const fill = Math.min(width, Math.max(8, width * (item.score / 15)));
      this.doc.roundedRect(M, barY, fill, 8, 4).fill(FOREST);
    }
    this.y = barY + 16;
    if (item.status !== "scored" && item.message) {
      this.text(item.message, { size: 10, color: MUTED, gap: 6 });
    }
  }

  callout(lines) {
    const body = (lines || [])
      .filter(Boolean)
      .map(pdfText)
      .join("\n");
    if (!body.trim()) return;
    const inner = this.width() - 28;
    const font = pickBodyFont(body, false);
    this.doc.font(font).fontSize(11);
    const textHeight = this.doc.heightOfString(body, { width: inner, lineGap: 2 });
    const boxHeight = textHeight + 20;
    this.ensure(boxHeight + 6);
    const y = this.y;
    this.doc.save();
    this.doc.roundedRect(M, y, this.width(), boxHeight, 8).fill(PAPER);
    this.doc.rect(M, y, 3.5, boxHeight).fill(GOLD);
    this.doc.fillColor(CHARCOAL).font(font).fontSize(11);
    this.doc.text(body, M + 16, y + 10, { width: inner, lineGap: 2 });
    this.doc.restore();
    this.y = y + boxHeight + 12;
  }
}

function registerFonts(doc) {
  const dir = fontDir();
  doc.registerFont("Display", path.join(dir, "LibreBaskerville-Regular.ttf"));
  doc.registerFont("DisplayBold", path.join(dir, "LibreBaskerville-Bold.ttf"));
  doc.registerFont("DisplayItalic", path.join(dir, "LibreBaskerville-Italic.ttf"));
  doc.registerFont("Body", path.join(dir, "SourceSans3-Regular.ttf"));
  doc.registerFont("BodyBold", path.join(dir, "SourceSans3-Semibold.ttf"));
  doc.registerFont("Hindi", path.join(dir, "NotoSansDevanagari-Regular.ttf"));
}

function drawCover(layout, report) {
  const doc = layout.doc;
  doc.save();
  doc.rect(0, 0, doc.page.width, 8).fill(GOLD);
  doc.rect(0, doc.page.height - 72, doc.page.width, 72).fill(FOREST);
  doc.fillColor(IVORY).font("Body").fontSize(9);
  doc.text("CureSoulLife · Life Reset Report", M, doc.page.height - 42, {
    width: doc.page.width - M * 2,
    lineBreak: false
  });
  doc.restore();

  layout.y = 70;
  const logo = logoPath();
  if (fs.existsSync(logo)) {
    try {
      doc.image(logo, M, layout.y, { height: 48 });
      layout.y += 64;
    } catch (_err) {
      /* continue without logo */
    }
  }

  layout.text("CURESOULLIFE", {
    font: "BodyBold",
    size: 11,
    color: GOLD,
    gap: 12
  });
  layout.text("Life Reset Report", {
    font: "DisplayBold",
    size: 30,
    color: FOREST,
    gap: 6,
    lineGap: 1
  });
  layout.text(report.coverSubtitle || "A personal reflection on the last 14 days.", {
    font: "DisplayItalic",
    size: 13,
    color: MUTED,
    gap: 14
  });
  layout.rule();
  layout.text("Prepared for", { font: "BodyBold", size: 9, color: SAGE, gap: 2 });
  layout.text(report.memberName, { size: 14, gap: 8 });
  layout.text("Assessment ID", { font: "BodyBold", size: 9, color: SAGE, gap: 2 });
  layout.text(report.assessmentId, { size: 11, gap: 8 });
  layout.text("Report ID", { font: "BodyBold", size: 9, color: SAGE, gap: 2 });
  layout.text(report.reportId, { size: 11, gap: 8 });
  layout.text("Report date", { font: "BodyBold", size: 9, color: SAGE, gap: 2 });
  layout.text(report.createdAtLabel, { size: 11, gap: 14 });
  layout.text("Selected priority: " + report.priority.label, {
    font: "BodyBold",
    size: 12,
    gap: 4
  });
  layout.text("Daily time: " + report.priority.time_label, { size: 11, gap: 10 });
  if (report.hindiSmokeLine) {
    layout.text(report.hindiSmokeLine, { size: 11, gap: 8 });
  }
}

function drawIntro(layout, report) {
  layout.heading("Introduction");
  (report.intro.paragraphs || []).forEach(function (p) {
    layout.text(p, { size: 11.5, gap: 8 });
  });
  layout.heading("Method", 18);
  (report.method.paragraphs || []).forEach(function (p) {
    layout.text(p, { size: 11, gap: 8 });
  });
  layout.heading("Limits", 18);
  (report.limits.paragraphs || []).forEach(function (p) {
    layout.text(p, { size: 11, gap: 8 });
  });
  layout.text(report.scoreCaption, { size: 10, color: MUTED, gap: 6 });
}

function drawAreas(layout, report) {
  (report.categories || []).forEach(function (category, index) {
    if (index > 0) layout.addPage();
    layout.text(category.name, {
      font: "DisplayBold",
      size: 16,
      color: FOREST,
      gap: 3
    });
    const scoreLine =
      category.status === "scored"
        ? category.scoreLabel +
          " / 15" +
          (category.validCount != null ? ", from " + category.validCount + " answers" : "")
        : category.message || "Insufficient responses";
    layout.text(scoreLine, { font: "BodyBold", size: 11, color: GOLD, gap: 6 });
    layout.text(category.explanation, { size: 11 });
    layout.text("Your answers", { font: "BodyBold", size: 11, color: FOREST, gap: 3 });
    (category.responses || []).forEach(function (response) {
      const label = response.usedInScore
        ? response.answerLabel
        : response.answerLabel + " (not counted in the score)";
      layout.text("Question " + response.number + ": " + label, {
        font: "BodyBold",
        size: 10,
        gap: 1
      });
      layout.text(response.text, { size: 10, color: MUTED, gap: 6 });
    });
    layout.text("What your answers suggest", {
      font: "BodyBold",
      size: 11,
      color: FOREST,
      gap: 3
    });
    (category.interpretationParagraphs || []).forEach(function (paragraph) {
      layout.text(paragraph, { size: 11 });
    });
    layout.text("Key observation", { font: "BodyBold", size: 11, color: FOREST, gap: 3 });
    layout.text(category.keyObservation, { size: 11 });
    if (category.exercise) {
      layout.callout([category.exercise.title, category.exercise.text]);
    }
    layout.y += 6;
  });
}

function drawReport(layout, report) {
  drawCover(layout, report);

  layout.addPage();
  drawIntro(layout, report);

  layout.addPage();
  layout.heading("Your six scores");
  layout.text(report.scoreCaption, { size: 10, color: MUTED, gap: 10 });
  layout.text("Priority you selected: " + report.priority.label, {
    font: "BodyBold",
    size: 12,
    gap: 4
  });
  layout.text(report.priority.note, { size: 11, gap: 10 });
  (report.scores || []).forEach(function (score) {
    layout.scoreRow(score);
  });

  layout.addPage();
  layout.heading("Six assessment areas");
  drawAreas(layout, report);

  layout.addPage();
  layout.heading("Priorities and strengths");
  layout.text(report.prioritiesAndStrengths.intro, { size: 11, gap: 8 });
  if (report.prioritiesAndStrengths.priorityAreas.length) {
    layout.text(
      "More frequently reported: " + report.prioritiesAndStrengths.priorityAreas.join(", "),
      { font: "BodyBold", size: 11, gap: 8 }
    );
  }
  layout.text(report.prioritiesAndStrengths.strengthsIntro, { size: 11, gap: 8 });
  if (report.prioritiesAndStrengths.strengthAreas.length) {
    layout.text(
      "Steadier areas (lower frequency): " +
        report.prioritiesAndStrengths.strengthAreas.join(", "),
      { font: "BodyBold", size: 11, gap: 10 }
    );
  }
  (report.prioritiesAndStrengths.observations || []).forEach(function (obs) {
    layout.callout([obs.text]);
  });

  layout.heading("Personal pattern connection", 18);
  (report.patternConnection.paragraphs || []).forEach(function (paragraph) {
    layout.text(paragraph, { size: 12, gap: 8 });
  });
  layout.heading("The priority you chose", 18);
  layout.text(report.priority.label, {
    font: "DisplayBold",
    size: 14,
    color: FOREST,
    gap: 4
  });
  layout.text(report.priority.note);

  layout.addPage();
  layout.heading("Seven-day Life Reset Plan");
  layout.text(
    "Sized for about " + report.plan.time_minutes + " minutes a day.",
    { size: 11, color: MUTED, gap: 6 }
  );
  layout.text(report.plan.intro, { size: 12, gap: 10 });
  (report.plan.days || []).forEach(function (day) {
    layout.text("Day " + day.day + ". " + day.title, {
      font: "DisplayBold",
      size: 13,
      color: FOREST,
      gap: 3
    });
    layout.text(day.body, { size: 11, gap: 8 });
  });

  layout.addPage();
  layout.heading("Reflection exercises");
  (report.reflectionExercises || []).forEach(function (item) {
    layout.text(item.title, { font: "BodyBold", size: 12, color: FOREST, gap: 2 });
    layout.text(item.text, { size: 11, gap: 8 });
  });

  layout.heading("Recommended free resources", 18);
  layout.text(report.resources.intro, { size: 11, gap: 8 });
  if (!(report.resources.items || []).length) {
    layout.text("Free practices will appear here when published.", {
      size: 11,
      color: MUTED,
      gap: 8
    });
  } else {
    (report.resources.items || []).forEach(function (item) {
      layout.text(item.title, { font: "BodyBold", size: 11, gap: 2 });
      if (item.summary) layout.text(item.summary, { size: 10, color: MUTED, gap: 2 });
      if (item.href && item.available !== false) {
        layout.text(item.href, { size: 9, color: SAGE, gap: 8 });
      }
    });
  }

  layout.addPage();
  layout.heading("Your next step with CureSoulLife");
  layout.text(report.recommendation.title, {
    font: "DisplayBold",
    size: 16,
    color: FOREST,
    gap: 6
  });
  (report.recommendation.paragraphs || []).forEach(function (paragraph) {
    layout.text(paragraph, { size: 11 });
  });
  if ((report.recommendation.exercises || []).length) {
    layout.text("Exercises from your answers", {
      font: "BodyBold",
      size: 12,
      color: FOREST,
      gap: 4
    });
    report.recommendation.exercises.forEach(function (item) {
      layout.text(item.name, { font: "BodyBold", size: 11, gap: 2 });
      layout.text(item.text, { size: 11 });
    });
  }
  layout.text(report.recommendation.recordedPreference, {
    size: 10,
    color: MUTED,
    gap: 10
  });
  layout.text(report.disclaimer, { size: 9, color: MUTED, gap: 4 });
  layout.text("Report version " + report.version, { size: 9, color: SAGE, gap: 0 });
}

function stampPages(doc) {
  const range = doc.bufferedPageRange();
  for (let index = 0; index < range.count; index += 1) {
    doc.switchToPage(range.start + index);
    const onCover = index === 0;
    doc.save();
    doc.font("Body").fontSize(9).fillColor(onCover ? IVORY : SAGE);
    doc.text(String(index + 1), doc.page.width - M - 30, doc.page.height - (onCover ? 28 : 34), {
      width: 30,
      align: "right",
      lineBreak: false
    });
    doc.restore();
  }
  return range.count;
}

function renderPdf(report) {
  return new Promise(function (resolve, reject) {
    const doc = new PDFDocument({
      size: "A4",
      margin: 0,
      bufferPages: true,
      info: {
        Title: "CureSoulLife - Life Reset Report",
        Author: "CureSoulLife",
        Subject: "Life Reset Check-in personal report"
      }
    });
    registerFonts(doc);
    const chunks = [];
    let pages = 0;
    doc.on("data", function (chunk) {
      chunks.push(chunk);
    });
    doc.on("error", reject);
    doc.on("end", function () {
      resolve({ buffer: Buffer.concat(chunks), pages: pages });
    });
    doc.on("pageAdded", function () {
      paint(doc);
    });
    try {
      const layout = new Layout(doc);
      drawReport(layout, report);
      pages = stampPages(doc);
      doc.end();
    } catch (error) {
      reject(error);
    }
  });
}

module.exports = {
  renderPdf,
  registerFonts,
  DEVANAGARI_RE,
  fontDir,
  logoPath
};
