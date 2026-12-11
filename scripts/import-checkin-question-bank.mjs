/**
 * Import Life Reset Check-in question bank as a DRAFT questionnaire version.
 * Q1–30: old catalog.js English (exact). Q31–33: Part 5 preferences.
 * Hindi rows are unapproved drafts. Nothing is served until version status = approved
 * and locale is_approved = true (server enforces; English only for now).
 *
 * Usage:
 *   node scripts/import-checkin-question-bank.mjs
 *   APP_ENV=test node scripts/import-checkin-question-bank.mjs --activate-for-test
 *
 * --activate-for-test only works when APP_ENV=test (marks version approved for local/TEST).
 */
import { createRequire } from "node:module";
import { createClient } from "@supabase/supabase-js";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
require("../api/_lib/load-env.js").loadProjectEnv(root);

const VERSION_CODE = "part5-v1-en-catalog";
const ASSESSMENT_KEY = "life_reset";

const FREQUENCY_PROMPT_EN =
  "On how many days during the last 14 days did this happen?";
const FREQUENCY_PROMPT_HI = "पिछले 14 दिनों में यह कितने दिनों में हुआ?";

const SCORE_CAPTION_EN =
  "A higher number means these experiences were reported on more days in the last 14 days. It is not a rating of health.";
const SCORE_CAPTION_HI =
  "ऊंचा अंक का अर्थ है कि पिछले 14 दिनों में ये अनुभव अधिक दिनों पर बताए गए। यह स्वास्थ्य का मूल्यांकन नहीं है।";

const DOMAINS = [
  {
    key: "thinking",
    en: { name: "Thinking Patterns", section: "Where does your thinking get stuck?", is_approved: true },
    hi: { name: "विचार पैटर्न", section: "आपकी सोच कहाँ अटकती है?", is_approved: false }
  },
  {
    key: "emotional",
    en: { name: "Emotional Patterns", section: "What happens after emotions?", is_approved: true },
    hi: { name: "भावनात्मक पैटर्न", section: "भावनाओं के बाद क्या होता है?", is_approved: false }
  },
  {
    key: "rest",
    en: { name: "Rest and Energy", section: "Rest and energy", is_approved: true },
    hi: { name: "विश्राम और ऊर्जा", section: "विश्राम और ऊर्जा", is_approved: false }
  },
  {
    key: "relationships",
    en: {
      name: "Relationships and Personal Boundaries",
      section: "Relationships and personal space",
      is_approved: true
    },
    hi: { name: "रिश्ते और व्यक्तिगत सीमाएँ", section: "रिश्ते और व्यक्तिगत स्थान", is_approved: false }
  },
  {
    key: "intention",
    en: { name: "Intention to Action", section: "From intention to action", is_approved: true },
    hi: { name: "इरादे से कार्य तक", section: "इरादे से कार्य तक", is_approved: false }
  },
  {
    key: "decisions",
    en: { name: "Decisions and Direction", section: "Decisions and direction", is_approved: true },
    hi: { name: "निर्णय और दिशा", section: "निर्णय और दिशा", is_approved: false }
  },
  {
    key: "preferences",
    en: { name: "Personal preferences", section: "Personal preferences", is_approved: true },
    hi: { name: "व्यक्तिगत प्राथमिकताएँ", section: "व्यक्तिगत प्राथमिकताएँ", is_approved: false }
  }
];

const Q1_30 = [
  [1, "thinking", "Did you keep thinking about a conversation even after it had ended, wondering what you should have said at that moment?"],
  [2, "thinking", "Did you repeatedly think about the same problem without finding any new next step?"],
  [3, "thinking", "While trying to focus on another task, did your mind return to the same worry?"],
  [4, "thinking", "Did you repeatedly imagine a negative outcome of something that was going to happen in the future?"],
  [5, "thinking", "Did you keep revisiting a past mistake to such an extent that it became difficult to concentrate on your work that day?"],
  [6, "emotional", "When something upset you, did you find it difficult to understand what you were actually feeling?"],
  [7, "emotional", 'Did something upset you, but when someone asked about it, you simply replied, "Everything is fine"?'],
  [8, "emotional", "Did frustration from one situation carry over into your next conversation?"],
  [9, "emotional", "After reacting to something, did you feel that it would have been better to pause before responding?"],
  [10, "emotional", "After a difficult conversation, did it take you longer than expected to return to your normal activities?"],
  [11, "rest", "Even when you sat down to relax, did your mind remain occupied with work or other household responsibilities?"],
  [12, "rest", "Did you postpone taking a break despite feeling tired?"],
  [13, "rest", "Even after waking up, did you fail to feel refreshed enough to start your day?"],
  [14, "rest", "Did low energy during the day cause you to postpone an important task?"],
  [15, "rest", "Did your day end without you getting even a little time for yourself, free from responsibilities?"],
  [16, "relationships", "Did you say yes to a task even though you had very little time or capacity to take it on?"],
  [17, "relationships", "Did you postpone saying something important to someone close to you because you were worried about their reaction?"],
  [18, "relationships", "Did you need help but still avoid clearly asking someone for it?"],
  [19, "relationships", "Did you want something from someone and keep expecting them to understand it without you having to say it?"],
  [20, "relationships", "Did the same unresolved issue come up again with someone close to you because your earlier conversation about it was left incomplete?"],
  [21, "intention", "Did you fail to even start working on something that you had identified as your priority?"],
  [22, "intention", "Did you decide to do something but fail to schedule a specific time for it?"],
  [23, "intention", "When your routine was interrupted once, did you give up trying to get back on track that day?"],
  [24, "intention", "Did you postpone the first small step of an important task even though you knew exactly what that step was?"],
  [25, "intention", "Did the best part of your day get consumed by small tasks, leaving the important work you needed to focus on until the end?"],
  [26, "decisions", "Did you remain confused about a decision because you were unclear about what mattered most to you?"],
  [27, "decisions", "Did you postpone a decision because you did not know what information you needed to gather before making it?"],
  [28, "decisions", "After listening to other people's opinions, did you find it difficult to understand what you actually wanted?"],
  [29, "decisions", "After making a decision, did you find yourself getting confused between the same options again without receiving any new information?"],
  [30, "decisions", "While thinking about the coming month, did you struggle to identify which single change you should start with?"]
];

const Q31_33 = [
  {
    n: 31,
    domain: "preferences",
    group: "pref_area",
    en: "Which area of your life would you like to work on first right now?",
    hi: "इस समय आप अपने जीवन के किस क्षेत्र पर सबसे पहले काम करना चाहते हैं?"
  },
  {
    n: 32,
    domain: "preferences",
    group: "pref_time",
    en: "How much time can you set aside for yourself each day?",
    hi: "आप रोज अपने लिए कितना समय निकाल सकते हैं?"
  },
  {
    n: 33,
    domain: "preferences",
    group: "pref_help",
    en: "What type of support would you prefer?",
    hi: "आप किस प्रकार की सहायता पसंद करेंगे?"
  }
];

const FREQUENCY_OPTIONS = [
  { value: "never", score: 0, exclude: false, en: "Never", hi: "कभी नहीं" },
  { value: "d1_3", score: 1, exclude: false, en: "1–3 days", hi: "1–3 दिन" },
  { value: "d4_7", score: 2, exclude: false, en: "4–7 days", hi: "4–7 दिन" },
  { value: "d8_14", score: 3, exclude: false, en: "8–14 days", hi: "8–14 दिन" },
  {
    value: "na",
    score: null,
    exclude: true,
    en: "Not applicable / Cannot remember",
    hi: "लागू नहीं / जवाब नहीं देना चाहता"
  }
];

const PREF_OPTIONS = {
  pref_area: [
    ["thinking", "Thinking", "विचार"],
    ["emotions", "Emotions", "भावनाएं"],
    ["sleep_energy", "Sleep and energy", "नींद एवं ऊर्जा"],
    ["relationships", "Relationships", "रिश्ते"],
    ["habits", "Habits", "आदतें"],
    ["direction", "Life direction", "जीवन की दिशा"],
    ["undecided", "Not decided yet", "अभी निश्चित नहीं"]
  ],
  pref_time: [
    ["m5", "5 minutes", "5 मिनट"],
    ["m10", "10 minutes", "10 मिनट"],
    ["m15_20", "15–20 minutes", "15–20 मिनट"],
    ["m30_plus", "30 minutes or more", "30 मिनट या अधिक"],
    ["undecided", "Not decided yet", "अभी निश्चित नहीं"]
  ],
  pref_help: [
    ["guided_audio", "Guided Audio", "Guided Audio"],
    ["yoga_movement", "Yoga & Movement", "Yoga & Movement"],
    ["learning_videos", "Learning Videos", "Learning Videos"],
    ["reading", "Reading", "Reading"],
    ["expert_guidance", "Expert Guidance", "Expert Guidance"],
    ["self_paced", "Self-paced Learning", "Self-paced Learning"],
    ["undecided", "Not decided yet", "अभी निश्चित नहीं"]
  ]
};

function loc(enText, hiText, enApproved) {
  return {
    en: { text: enText, is_approved: !!enApproved },
    hi: { text: hiText || null, is_approved: false }
  };
}

function requireEnv() {
  const url = process.env.SUPABASE_URL || "";
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
  if (!url || !key) {
    throw new Error("SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required");
  }
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

async function main() {
  const activateForTest = process.argv.includes("--activate-for-test");
  const appEnv = String(process.env.APP_ENV || "").toLowerCase();
  if (activateForTest && appEnv !== "test") {
    throw new Error("--activate-for-test requires APP_ENV=test");
  }

  const db = requireEnv();

  const sharedPrompt = loc(FREQUENCY_PROMPT_EN, FREQUENCY_PROMPT_HI, true);
  const scoreCaption = loc(SCORE_CAPTION_EN, SCORE_CAPTION_HI, true);
  const domainLabels = {};
  for (const d of DOMAINS) {
    domainLabels[d.key] = { en: d.en, hi: d.hi };
  }

  const { data: existing, error: findErr } = await db
    .from("questionnaire_versions")
    .select("id, status")
    .eq("assessment_key", ASSESSMENT_KEY)
    .eq("version_code", VERSION_CODE)
    .maybeSingle();
  if (findErr) throw findErr;

  let versionId = existing && existing.id;
  const status = activateForTest ? "approved" : "draft";

  if (!versionId) {
    const { data: created, error } = await db
      .from("questionnaire_versions")
      .insert({
        assessment_key: ASSESSMENT_KEY,
        version_code: VERSION_CODE,
        status,
        shared_prompt_i18n: sharedPrompt,
        domain_labels_i18n: domainLabels,
        score_caption_i18n: scoreCaption,
        metadata: {
          seed: "part05",
          wording_source: "old_catalog_q1_30_part5_prefs_q31_33",
          noida_in_flow: false
        },
        approved_at: activateForTest ? new Date().toISOString() : null
      })
      .select("id")
      .single();
    if (error) throw error;
    versionId = created.id;
  } else {
    const { error } = await db
      .from("questionnaire_versions")
      .update({
        status,
        shared_prompt_i18n: sharedPrompt,
        domain_labels_i18n: domainLabels,
        score_caption_i18n: scoreCaption,
        metadata: {
          seed: "part05",
          wording_source: "old_catalog_q1_30_part5_prefs_q31_33",
          noida_in_flow: false
        },
        approved_at: activateForTest ? new Date().toISOString() : null,
        updated_at: new Date().toISOString()
      })
      .eq("id", versionId);
    if (error) throw error;
  }

  // Replace questions/options for this version (idempotent re-import).
  await db.from("answer_options").delete().eq("questionnaire_version_id", versionId);
  await db.from("questions").delete().eq("questionnaire_version_id", versionId);

  const questionRows = Q1_30.map(([n, domain, text]) => ({
    questionnaire_version_id: versionId,
    question_number: n,
    domain_key: domain,
    question_kind: "frequency",
    is_scored: true,
    reverse_score: false,
    option_group: "frequency_14d",
    sort_order: n,
    prompt_i18n: loc(text, null, true),
    helper_i18n: loc(FREQUENCY_PROMPT_EN, FREQUENCY_PROMPT_HI, true),
    metadata: { wording_source: "old_catalog" }
  }));

  for (const q of Q31_33) {
    questionRows.push({
      questionnaire_version_id: versionId,
      question_number: q.n,
      domain_key: q.domain,
      question_kind: "preference",
      is_scored: false,
      reverse_score: false,
      option_group: q.group,
      sort_order: q.n,
      prompt_i18n: loc(q.en, q.hi, true),
      helper_i18n: {},
      metadata: { wording_source: "part5_pdf" }
    });
  }

  const { error: qErr } = await db.from("questions").insert(questionRows);
  if (qErr) throw qErr;

  const optionRows = [];
  FREQUENCY_OPTIONS.forEach((o, i) => {
    optionRows.push({
      questionnaire_version_id: versionId,
      option_group: "frequency_14d",
      value: o.value,
      score: o.score,
      excludes_from_scoring: o.exclude,
      sort_order: i + 1,
      label_i18n: loc(o.en, o.hi, true),
      metadata: { seed: "part05" }
    });
  });
  for (const [group, list] of Object.entries(PREF_OPTIONS)) {
    list.forEach(([value, en, hi], i) => {
      optionRows.push({
        questionnaire_version_id: versionId,
        option_group: group,
        value,
        score: null,
        excludes_from_scoring: true,
        sort_order: i + 1,
        label_i18n: loc(en, hi, true),
        metadata: { seed: "part05" }
      });
    });
  }

  const { error: oErr } = await db.from("answer_options").insert(optionRows);
  if (oErr) throw oErr;

  const scoringCode = "part5-v1-domains";
  const bandDefinitions = {
    caption:
      "A higher number means these experiences were reported on more days in the last 14 days. It is not a rating of health.",
    bands: [
      {
        band_key: "low",
        label: "Less frequently reported",
        min_inclusive: 0,
        max_inclusive: 5.0
      },
      {
        band_key: "mid",
        label: "Some recurring",
        min_exclusive: 5.0,
        max_inclusive: 10.0
      },
      {
        band_key: "high",
        label: "More frequently reported",
        min_exclusive: 10.0,
        max_inclusive: 15.0
      },
      {
        band_key: "insufficient",
        label: "Insufficient responses",
        is_insufficient: true
      }
    ],
    option_scores: { never: 0, d1_3: 1, d4_7: 2, d8_14: 3, na: null },
    formula: "(sum_valid / count_valid) * 5",
    min_valid: 4,
    store_decimals: 2,
    display_decimals: 1,
    max_domain: 15,
    overall_score: false
  };

  const { data: existingScore } = await db
    .from("scoring_versions")
    .select("id")
    .eq("assessment_key", ASSESSMENT_KEY)
    .eq("version_code", scoringCode)
    .maybeSingle();

  let scoringVersionId = existingScore && existingScore.id;
  const scoringPayload = {
    assessment_key: ASSESSMENT_KEY,
    version_code: scoringCode,
    status: activateForTest ? "approved" : "draft",
    rules: {
      caption: bandDefinitions.caption,
      reverse_score_supported: true,
      preferences_scored: false
    },
    band_definitions: bandDefinitions,
    metadata: { seed: "part05" },
    approved_at: activateForTest ? new Date().toISOString() : null,
    updated_at: new Date().toISOString()
  };

  if (!scoringVersionId) {
    const { data: createdScore, error: scErr } = await db
      .from("scoring_versions")
      .insert(scoringPayload)
      .select("id")
      .single();
    if (scErr) throw scErr;
    scoringVersionId = createdScore.id;
  } else {
    const { error: scUpd } = await db
      .from("scoring_versions")
      .update(scoringPayload)
      .eq("id", scoringVersionId);
    if (scUpd) throw scUpd;
  }

  const enBody = (text) => ({
    en: { text, is_approved: true },
    hi: { text: null, is_approved: false }
  });

  const bandMeanings = [
    ["low", "These experiences were reported less often in the last 14 days."],
    ["mid", "Some recurring experiences were reported in this area."],
    ["high", "These experiences were reported more often in the last 14 days."],
    ["insufficient", "Not enough answers were given in this area to show a score."]
  ];
  const domainsForMeaning = [
    "thinking",
    "emotional",
    "rest",
    "relationships",
    "intention",
    "decisions"
  ];

  for (const domainKey of domainsForMeaning) {
    for (const [bandKey, text] of bandMeanings) {
      const templateKey = domainKey + "_" + bandKey;
      const row = {
        assessment_key: ASSESSMENT_KEY,
        template_key: templateKey,
        domain_key: domainKey,
        band_key: bandKey,
        status: activateForTest ? "approved" : "draft",
        body_i18n: enBody(text),
        metadata: { seed: "part05" },
        updated_at: new Date().toISOString()
      };
      const { data: existingTpl } = await db
        .from("interpretation_templates")
        .select("id")
        .eq("assessment_key", ASSESSMENT_KEY)
        .eq("template_key", templateKey)
        .maybeSingle();
      if (existingTpl) {
        await db.from("interpretation_templates").update(row).eq("id", existingTpl.id);
      } else {
        await db.from("interpretation_templates").insert(row);
      }
    }
  }

  const observationSeeds = [
    {
      rule_key: "high_area_attention",
      sort_order: 1,
      match_json: { any_domain_band: ["high"] },
      text: "One or more areas show experiences reported more often. A gentle next step is to notice when those patterns appear in daily life."
    },
    {
      rule_key: "recurring_patterns",
      sort_order: 2,
      match_json: { any_domain_band: ["mid", "high"] },
      text: "Some recurring patterns were noted. Small, regular practices can help you observe them without judgment."
    },
    {
      rule_key: "priority_follow_through",
      sort_order: 3,
      match_json: { always: true },
      text: "Your preferred starting area can guide which free practices you try first. You can change direction anytime."
    }
  ];

  for (const obs of observationSeeds) {
    const row = {
      assessment_key: ASSESSMENT_KEY,
      rule_key: obs.rule_key,
      status: activateForTest ? "approved" : "draft",
      match_json: obs.match_json,
      body_i18n: enBody(obs.text),
      sort_order: obs.sort_order,
      metadata: { seed: "part05" },
      updated_at: new Date().toISOString()
    };
    const { data: existingObs } = await db
      .from("observation_rules")
      .select("id")
      .eq("assessment_key", ASSESSMENT_KEY)
      .eq("rule_key", obs.rule_key)
      .maybeSingle();
    if (existingObs) {
      await db.from("observation_rules").update(row).eq("id", existingObs.id);
    } else {
      await db.from("observation_rules").insert(row);
    }
  }

  // ---- Step 6 report section templates (approved EN when activate-for-test) ----
  const reportSectionTemplates = [
    [
      "report_intro",
      "This report reflects how often certain experiences appeared in your answers about the last 14 days. It is a personal reflection tool, not a rating of health."
    ],
    [
      "report_method",
      "Scores use only frequency answers that counted. Preference questions (31–33) are not scored. Answers of “Not applicable / Cannot remember”, and skipped items, are left out of the score."
    ],
    [
      "report_limits",
      "A higher number means experiences were reported on more days. It is not a rating of health, character, or ability, and it does not diagnose or treat any condition."
    ],
    [
      "report_disclaimer",
      "This Life Reset Check-in report is for personal reflection only. It is not a medical, psychological, or diagnostic assessment, and it does not provide treatment advice. If you have concerns about your health, speak with a qualified professional."
    ],
    [
      "report_next_steps",
      "Continue with free practices that fit the time you chose. Buying a report or membership is never required to use the free result or the first free guided practices."
    ],
    [
      "report_cover_subtitle",
      "A personal reflection on the last 14 days."
    ],
    [
      "report_pattern_connection",
      "Look across the six areas together. Where answers were more frequent, notice situations in daily life without forcing a conclusion."
    ],
    [
      "report_priorities_intro",
      "Your chosen starting area guides the week’s focus. Scores do not replace that choice."
    ],
    [
      "report_strengths_intro",
      "Areas with lower frequency scores may be steadier places to notice what already works."
    ],
    [
      "report_resources_intro",
      "These free resources are suggestions based on your preferences. None are required."
    ]
  ];

  for (const [templateKey, text] of reportSectionTemplates) {
    const row = {
      assessment_key: ASSESSMENT_KEY,
      template_key: templateKey,
      domain_key: null,
      band_key: null,
      status: activateForTest ? "approved" : "draft",
      body_i18n: enBody(text),
      metadata: { seed: "part05", section: "report" },
      updated_at: new Date().toISOString()
    };
    const { data: existingTpl } = await db
      .from("interpretation_templates")
      .select("id")
      .eq("assessment_key", ASSESSMENT_KEY)
      .eq("template_key", templateKey)
      .maybeSingle();
    if (existingTpl) {
      await db.from("interpretation_templates").update(row).eq("id", existingTpl.id);
    } else {
      await db.from("interpretation_templates").insert(row);
    }
  }

  const domainExplanations = [
    ["thinking", "Thinking Patterns covers how often certain thought experiences showed up in the last 14 days."],
    ["emotional", "Emotional Patterns covers how often certain feeling experiences showed up in the last 14 days."],
    ["rest", "Rest and Energy covers sleep, tiredness, and recovery experiences in the last 14 days."],
    ["relationships", "Relationships and Personal Boundaries covers connection and boundary experiences in the last 14 days."],
    ["intention", "Intention to Action covers follow-through and starting experiences in the last 14 days."],
    ["decisions", "Decisions and Direction covers clarity and direction experiences in the last 14 days."]
  ];
  for (const [domainKey, text] of domainExplanations) {
    const templateKey = "domain_expl_" + domainKey;
    const row = {
      assessment_key: ASSESSMENT_KEY,
      template_key: templateKey,
      domain_key: domainKey,
      band_key: null,
      status: activateForTest ? "approved" : "draft",
      body_i18n: enBody(text),
      metadata: { seed: "part05", section: "domain_explanation" },
      updated_at: new Date().toISOString()
    };
    const { data: existingTpl } = await db
      .from("interpretation_templates")
      .select("id")
      .eq("assessment_key", ASSESSMENT_KEY)
      .eq("template_key", templateKey)
      .maybeSingle();
    if (existingTpl) {
      await db.from("interpretation_templates").update(row).eq("id", existingTpl.id);
    } else {
      await db.from("interpretation_templates").insert(row);
    }
  }

  const titleI18n = (title) => ({
    en: { title, text: title, is_approved: true },
    hi: { title: null, text: null, is_approved: false }
  });

  const reflectionSeeds = [
    ["thinking", "thinking_notice", "Notice one thought loop", "Once today, write the thought in one line and what was happening just before it."],
    ["emotional", "emotional_notice", "Name one feeling", "Once today, name a feeling in one word and note where you felt it in the body, without fixing it."],
    ["rest", "rest_notice", "Evening wind-down check", "Before sleep, note whether you had a short wind-down or went straight to screens. One sentence is enough."],
    ["relationships", "relationships_notice", "Boundary moment", "Notice one moment you said yes or no. Write what you wanted to say, in one line."],
    ["intention", "intention_notice", "Start small", "Choose one task under five minutes. Start it once. Write whether you started, not whether you finished."],
    ["decisions", "decisions_notice", "One clear choice", "Make one small decision today and write the reason in a single sentence."]
  ];

  for (const [domainKey, exerciseKey, title, body] of reflectionSeeds) {
    const row = {
      assessment_key: ASSESSMENT_KEY,
      exercise_key: exerciseKey,
      status: activateForTest ? "approved" : "draft",
      domain_key: domainKey,
      title_i18n: titleI18n(title),
      body_i18n: enBody(body),
      sort_order: 10,
      metadata: { seed: "part05" },
      updated_at: new Date().toISOString()
    };
    const { data: existingEx } = await db
      .from("reflection_exercises")
      .select("id")
      .eq("assessment_key", ASSESSMENT_KEY)
      .eq("exercise_key", exerciseKey)
      .maybeSingle();
    if (existingEx) {
      await db.from("reflection_exercises").update(row).eq("id", existingEx.id);
    } else {
      await db.from("reflection_exercises").insert(row);
    }
  }

  const timeKeys = ["m5", "m10", "m15_20", "m30_plus", "undecided"];
  const timeMinutes = { m5: 5, m10: 10, m15_20: 20, m30_plus: 30, undecided: 10 };
  const dayTitles = [
    "Observe",
    "Understand",
    "Small action",
    "If–then planning",
    "Practice",
    "Review",
    "Reflect"
  ];

  for (const timeKey of timeKeys) {
    const minutes = timeMinutes[timeKey];
    const planKey = "time_" + timeKey;
    const daysJson = dayTitles.map((title, idx) => ({
      day: idx + 1,
      title,
      body:
        "Spend about " +
        minutes +
        " minutes on Day " +
        (idx + 1) +
        " (“" +
        title +
        "”). Stay with what actually happened today; do not invent an example."
    }));
    const row = {
      assessment_key: ASSESSMENT_KEY,
      plan_key: planKey,
      status: activateForTest ? "approved" : "draft",
      priority_key: null,
      days_json: daysJson,
      body_i18n: enBody(
        "A seven-day plan sized for about " +
          minutes +
          " minutes a day, guided by the priority you chose."
      ),
      metadata: { seed: "part05", time_key: timeKey, time_minutes: minutes },
      updated_at: new Date().toISOString()
    };
    const { data: existingPlan } = await db
      .from("plan_templates")
      .select("id")
      .eq("assessment_key", ASSESSMENT_KEY)
      .eq("plan_key", planKey)
      .maybeSingle();
    if (existingPlan) {
      await db.from("plan_templates").update(row).eq("id", existingPlan.id);
    } else {
      await db.from("plan_templates").insert(row);
    }
  }

  // Retake: default 30 days; TEST activate sets 0 for immediate retest (APP_ENV=test only).
  const retakeDays = activateForTest ? 0 : 30;
  const { error: retakeErr } = await db
    .from("report_pricing")
    .update({
      retake_interval_days: retakeDays,
      updated_at: new Date().toISOString()
    })
    .eq("assessment_key", ASSESSMENT_KEY);
  if (retakeErr) {
    // Column may not exist until migration 20261211173000 is applied.
    console.warn("retake_interval_days update skipped:", retakeErr.message || retakeErr);
  }

  console.log(
    JSON.stringify(
      {
        ok: true,
        version_id: versionId,
        version_code: VERSION_CODE,
        status,
        questions: questionRows.length,
        options: optionRows.length,
        scoring_version_id: scoringVersionId,
        scoring_version_code: scoringCode,
        scoring_status: scoringPayload.status,
        activate_for_test: activateForTest,
        retake_interval_days: retakeDays,
        note: "Hindi is_approved=false. Server must not return unapproved locales."
      },
      null,
      2
    )
  );
}

main().catch((err) => {
  console.error(err && err.message ? err.message : err);
  process.exit(1);
});
