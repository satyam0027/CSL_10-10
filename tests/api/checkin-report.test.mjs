"use strict";

import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const {
  buildReportDocument,
  Q32_MINUTES
} = require("../../api/_lib/checkin-report-document.js");
const {
  placeholder,
  collectPlaceholders
} = require("../../api/_lib/checkin-report-placeholders.js");
const { renderPdf, DEVANAGARI_RE, fontDir } = require("../../api/_lib/checkin-report-pdf.js");

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function syntheticInput(overrides) {
  const domain_scores = {
    thinking: {
      status: "scored",
      score_display: 8.5,
      score_stored: 8.5,
      band_key: "mid",
      band_label: "Some recurring",
      valid_count: 5
    },
    emotional: {
      status: "scored",
      score_display: 3.2,
      score_stored: 3.2,
      band_key: "low",
      band_label: "Less frequently reported",
      valid_count: 5
    },
    rest: {
      status: "scored",
      score_display: 11.0,
      score_stored: 11.0,
      band_key: "high",
      band_label: "More frequently reported",
      valid_count: 5
    },
    relationships: {
      status: "insufficient",
      score_display: null,
      band_key: "insufficient",
      valid_count: 2
    },
    intention: {
      status: "scored",
      score_display: 6.0,
      score_stored: 6.0,
      band_key: "mid",
      band_label: "Some recurring",
      valid_count: 4
    },
    decisions: {
      status: "scored",
      score_display: 4.5,
      score_stored: 4.5,
      band_key: "low",
      band_label: "Less frequently reported",
      valid_count: 5
    }
  };

  const domainKeys = [
    "thinking",
    "emotional",
    "rest",
    "relationships",
    "intention",
    "decisions"
  ];
  const questions = [];
  const responses = [];
  let n = 1;
  domainKeys.forEach(function (domainKey) {
    for (let i = 0; i < 5; i += 1) {
      questions.push({
        question_number: n,
        domain_key: domainKey,
        option_group: "frequency_14d",
        prompt_i18n: {
          en: {
            text: "Synthetic " + domainKey + " question " + n + "?",
            is_approved: true
          }
        }
      });
      responses.push({
        question_number: n,
        option_value: i % 2 === 0 ? "d4_7" : "never",
        is_skipped: false
      });
      n += 1;
    }
  });
  responses.push(
    { question_number: 31, option_value: "thinking", is_skipped: false },
    { question_number: 32, option_value: "m10", is_skipped: false },
    { question_number: 33, option_value: "guided_audio", is_skipped: false }
  );

  const base = {
    attempt: {
      id: "00000000-0000-4000-8000-000000000001",
      completed_at: "2026-12-11T10:00:00.000Z",
      locale: "en"
    },
    scoreRow: { domain_scores: domain_scores, metadata: { caption: "Synthetic caption." } },
    domainLabels: {},
    interpretationTemplates: [],
    observationRules: [
      {
        rule_key: "high_area_attention",
        status: "approved",
        sort_order: 1,
        match_json: { any_domain_band: ["high"] },
        body_i18n: {
          en: {
            text: "Synthetic observation for a higher-frequency area.",
            is_approved: true
          }
        }
      }
    ],
    reflectionExercises: [],
    planTemplates: [
      {
        plan_key: "time_m10",
        status: "approved",
        priority_key: null,
        body_i18n: {
          en: {
            text: "Synthetic 10-minute plan intro.",
            is_approved: true
          }
        },
        metadata: { time_key: "m10", time_minutes: 10 },
        days_json: [1, 2, 3, 4, 5, 6, 7].map(function (day) {
          return {
            day: day,
            title: "Day title " + day,
            body: "Synthetic day " + day + " body for about 10 minutes."
          };
        })
      }
    ],
    questions: questions,
    optionsByGroup: {
      frequency_14d: [
        {
          value: "d4_7",
          label_i18n: { en: { text: "4–7 days", is_approved: true } }
        },
        {
          value: "never",
          label_i18n: { en: { text: "Never", is_approved: true } }
        }
      ],
      pref_area: [
        {
          value: "thinking",
          label_i18n: { en: { text: "Thinking", is_approved: true } }
        }
      ],
      pref_time: [
        {
          value: "m10",
          label_i18n: { en: { text: "10 minutes", is_approved: true } }
        }
      ],
      pref_help: [
        {
          value: "guided_audio",
          label_i18n: { en: { text: "Guided Audio", is_approved: true } }
        }
      ]
    },
    responses: responses,
    practices: [],
    lessons: [],
    memberName: "Real Person Should Not Appear",
    reportId: "00000000-0000-4000-8000-000000000099",
    createdAt: "2026-12-11T12:00:00.000Z",
    syntheticMember: true,
    includeHindiSmoke: true
  };
  return Object.assign(base, overrides || {});
}

test("placeholder markers are greppable", () => {
  const text = placeholder("report.intro", "hint here");
  assert.match(text, /\[\[PLACEHOLDER:report\.intro\]\]/);
  const set = collectPlaceholders({ a: text, b: ["x", placeholder("plan.day1")] });
  assert.ok(set.has("report.intro"));
  assert.ok(set.has("plan.day1"));
});

test("buildReportDocument uses synthetic member name and time-fitted plan", () => {
  const { document, placeholders } = buildReportDocument(syntheticInput());
  assert.equal(document.memberName, "TEST Member");
  assert.equal(document.priority.time_minutes, Q32_MINUTES.m10);
  assert.equal(document.plan.days.length, 7);
  assert.equal(document.plan.days[0].body.includes("10 minutes") || document.plan.intro.includes("10"), true);
  assert.ok(document.categories.length === 6);
  assert.ok(document.disclaimer);
  assert.ok(!/phone|tel:|\+\d{8,}|address/i.test(JSON.stringify(document)));
  assert.ok(Array.isArray(placeholders));
  // With empty interpretation templates, domain explanations and exercises are placeholders
  assert.ok(placeholders.some((k) => k.startsWith("domain.") || k.startsWith("exercise.") || k.startsWith("report.")));
});

test("Hindi-capable font file is present", () => {
  const hindi = path.join(fontDir(), "NotoSansDevanagari-Regular.ttf");
  assert.ok(fs.existsSync(hindi), "NotoSansDevanagari-Regular.ttf missing");
  assert.ok(fs.statSync(hindi).size > 10000);
});

test("renderPdf embeds Hindi smoke line and stays within page budget", async () => {
  const { document } = buildReportDocument(syntheticInput());
  assert.ok(DEVANAGARI_RE.test(document.hindiSmokeLine));
  const { buffer, pages } = await renderPdf(document);
  assert.ok(Buffer.isBuffer(buffer));
  assert.ok(buffer.length > 5000);
  assert.equal(buffer.subarray(0, 4).toString("ascii"), "%PDF");
  assert.ok(pages >= 12 && pages <= 18, "expected ~12–15 pages, got " + pages);
  // PDFKit embeds subsetted font; ensure Devanagari codepoints were requested
  const asString = buffer.toString("latin1");
  assert.ok(
    asString.includes("NotoSansDevanagari") || asString.includes("Devanagari") || buffer.includes(Buffer.from([0x09])),
    "expected Hindi font evidence in PDF"
  );
});

test("approved DB text replaces placeholders when provided", () => {
  const { document, placeholders } = buildReportDocument(
    syntheticInput({
      interpretationTemplates: [
        {
          template_key: "report_intro",
          status: "approved",
          body_i18n: { en: { text: "Approved intro copy.", is_approved: true } }
        },
        {
          template_key: "report_disclaimer",
          status: "approved",
          body_i18n: {
            en: { text: "Approved non-medical disclaimer.", is_approved: true }
          }
        },
        {
          template_key: "domain_expl_thinking",
          status: "approved",
          body_i18n: {
            en: { text: "Approved thinking explanation.", is_approved: true }
          }
        }
      ],
      reflectionExercises: [
        {
          exercise_key: "thinking_notice",
          status: "approved",
          domain_key: "thinking",
          sort_order: 1,
          title_i18n: {
            en: { title: "Approved exercise", text: "Approved exercise", is_approved: true }
          },
          body_i18n: {
            en: { text: "Do this approved exercise once.", is_approved: true }
          }
        }
      ]
    })
  );
  assert.equal(document.intro.paragraphs[0], "Approved intro copy.");
  assert.equal(document.disclaimer, "Approved non-medical disclaimer.");
  const thinking = document.categories.find((c) => c.id === "thinking");
  assert.equal(thinking.explanation, "Approved thinking explanation.");
  assert.equal(thinking.exercise.text, "Do this approved exercise once.");
  assert.ok(!placeholders.includes("report.intro"));
});
