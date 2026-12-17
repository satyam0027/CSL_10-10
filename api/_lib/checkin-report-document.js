"use strict";

/**
 * Rule-based Life Reset detailed report document (no AI).
 * Text from approved DB rows only; otherwise [[PLACEHOLDER:...]].
 */

const {
  DOMAIN_ORDER,
  approvedText,
  meaningForDomain,
  selectObservations,
  recommendResources
} = require("./checkin-result");
const { placeholder, collectPlaceholders } = require("./checkin-report-placeholders");

const DOMAIN_FALLBACK_NAMES = {
  thinking: "Thinking Patterns",
  emotional: "Emotional Patterns",
  rest: "Rest and Energy",
  relationships: "Relationships and Personal Boundaries",
  intention: "Intention to Action",
  decisions: "Decisions and Direction"
};

const Q31_TO_DOMAIN = {
  thinking: "thinking",
  emotions: "emotional",
  sleep_energy: "rest",
  relationships: "relationships",
  habits: "intention",
  direction: "decisions"
};

const Q31_LABELS = {
  thinking: "Thinking",
  emotions: "Emotions",
  sleep_energy: "Sleep and energy",
  relationships: "Relationships",
  habits: "Habits",
  direction: "Life direction",
  undecided: "Not decided yet"
};

const Q32_LABELS = {
  m5: "5 minutes",
  m10: "10 minutes",
  m15_20: "15–20 minutes",
  m30_plus: "30 minutes or more",
  undecided: "Not decided yet"
};

const Q32_MINUTES = {
  m5: 5,
  m10: 10,
  m15_20: 20,
  m30_plus: 30,
  undecided: 10
};

const Q33_LABELS = {
  guided_audio: "Guided Audio",
  yoga_movement: "Yoga & Movement",
  learning_videos: "Learning Videos",
  reading: "Reading",
  expert_guidance: "Expert Guidance",
  self_paced: "Self-paced Learning",
  undecided: "Not decided yet"
};

const DEFAULT_CAPTION =
  "A higher number means these experiences were reported on more days in the last 14 days. It is not a rating of health.";

const DISCLAIMER_FALLBACK = placeholder(
  "report.disclaimer",
  "This Life Reset Check-in report is for personal reflection only. It is not a medical, psychological, or diagnostic assessment, and it does not provide treatment advice. If you have concerns about your health, speak with a qualified professional."
);

function pickApprovedTitle(i18nObj) {
  if (!i18nObj || typeof i18nObj !== "object") return null;
  const en = i18nObj.en;
  if (!en || !en.is_approved) return null;
  if (en.title != null && String(en.title).trim()) return String(en.title);
  if (en.text != null && String(en.text).trim()) return String(en.text);
  if (en.name != null && String(en.name).trim()) return String(en.name);
  return null;
}

function pickDomainLabel(domainLabels, domainKey) {
  const block = domainLabels && domainLabels[domainKey];
  if (block && block.en && block.en.is_approved && block.en.name) {
    return String(block.en.name);
  }
  return DOMAIN_FALLBACK_NAMES[domainKey] || domainKey;
}

function templateByKey(templates, key) {
  const list = templates || [];
  for (let i = 0; i < list.length; i += 1) {
    if (list[i].template_key === key) {
      const text = approvedText(list[i].body_i18n);
      if (text) return text;
    }
  }
  return null;
}

function responseMap(responses) {
  const map = {};
  (responses || []).forEach(function (r) {
    map[r.question_number] = r;
  });
  return map;
}

function optionLabel(optionsByGroup, group, value) {
  const opts = (optionsByGroup && optionsByGroup[group]) || [];
  for (let i = 0; i < opts.length; i += 1) {
    if (opts[i].value === value) {
      return approvedText(opts[i].label_i18n) || String(value);
    }
  }
  return String(value || "");
}

function formatDateLabel(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toLocaleDateString("en-IN", {
    year: "numeric",
    month: "long",
    day: "numeric"
  });
}

function findPlanTemplate(plans, priorityKey, timeKey) {
  const list = plans || [];
  let byBoth = null;
  let byTime = null;
  let byPriority = null;
  let generic = null;
  for (let i = 0; i < list.length; i += 1) {
    const p = list[i];
    if (p.status !== "approved") continue;
    const meta = p.metadata || {};
    const pk = p.priority_key || meta.priority_key || null;
    const tk = meta.time_key || null;
    if (pk === priorityKey && tk === timeKey) byBoth = p;
    else if (!pk && tk === timeKey) byTime = byTime || p;
    else if (pk === priorityKey && !tk) byPriority = byPriority || p;
    else if ((!pk || pk === "any") && (!tk || tk === "any")) generic = generic || p;
  }
  return byBoth || byTime || byPriority || generic || null;
}

function buildPlanDaysFromTemplate(planRow, minutes) {
  const days = Array.isArray(planRow.days_json) ? planRow.days_json : [];
  const out = [];
  for (let i = 0; i < days.length; i += 1) {
    const d = days[i] || {};
    const title =
      (d.title_i18n && pickApprovedTitle(d.title_i18n)) ||
      (d.title && String(d.title)) ||
      "Day " + (d.day || i + 1);
    let body =
      (d.body_i18n && approvedText(d.body_i18n)) ||
      (d.body && String(d.body)) ||
      null;
    if (!body) {
      body = placeholder("plan.day" + (d.day || i + 1), "About " + minutes + " minutes.");
    }
    out.push({
      day: Number(d.day) || i + 1,
      title: title,
      body: body
    });
  }
  return out;
}

function fallbackPlanDays(minutes, priorityLabel) {
  const titles = [
    "Observe",
    "Understand",
    "Small action",
    "If–then planning",
    "Practice",
    "Review",
    "Reflect"
  ];
  return titles.map(function (title, idx) {
    const day = idx + 1;
    return {
      day: day,
      title: title,
      body: placeholder(
        "plan.day" + day,
        "Fit into about " +
          minutes +
          " minutes. Priority noted: " +
          priorityLabel +
          "."
      )
    };
  });
}

function buildExercises(exerciseRows, domainKey) {
  const list = (exerciseRows || []).filter(function (e) {
    return e.status === "approved" && (!e.domain_key || e.domain_key === domainKey);
  });
  list.sort(function (a, b) {
    return Number(a.sort_order || 0) - Number(b.sort_order || 0);
  });
  const out = [];
  list.forEach(function (e) {
    const title = pickApprovedTitle(e.title_i18n) || "Reflection exercise";
    const body = approvedText(e.body_i18n);
    if (!body) return;
    out.push({ key: e.exercise_key, title: title, text: body, domain_key: e.domain_key });
  });
  return out;
}

function domainResponses(questions, responsesByNumber, optionsByGroup, domainKey) {
  const qs = (questions || []).filter(function (q) {
    return q.domain_key === domainKey && Number(q.question_number) >= 1 && Number(q.question_number) <= 30;
  });
  qs.sort(function (a, b) {
    return Number(a.question_number) - Number(b.question_number);
  });
  return qs.map(function (q) {
    const r = responsesByNumber[q.question_number];
    const prompt = approvedText(q.prompt_i18n) || "Question " + q.question_number;
    let answerLabel = "No answer recorded";
    let usedInScore = false;
    if (r) {
      if (r.is_skipped) {
        answerLabel = "Skipped";
      } else if (r.option_value) {
        answerLabel = optionLabel(optionsByGroup, q.option_group, r.option_value);
        usedInScore = r.option_value !== "na";
      }
    }
    return {
      number: q.question_number,
      text: prompt,
      answerLabel: answerLabel,
      usedInScore: usedInScore
    };
  });
}

function highestDomains(domainScores) {
  const scored = DOMAIN_ORDER.filter(function (k) {
    const row = domainScores[k];
    return row && row.status === "scored";
  }).sort(function (a, b) {
    return Number(domainScores[b].score_display) - Number(domainScores[a].score_display);
  });
  return scored.slice(0, 2);
}

function lowestScoredDomains(domainScores) {
  const scored = DOMAIN_ORDER.filter(function (k) {
    const row = domainScores[k];
    return row && row.status === "scored";
  }).sort(function (a, b) {
    return Number(domainScores[a].score_display) - Number(domainScores[b].score_display);
  });
  return scored.slice(0, 2);
}

/**
 * @param {object} input
 * @returns {{ document: object, placeholders: string[] }}
 */
function buildReportDocument(input) {
  const attempt = input.attempt;
  const scoreRow = input.scoreRow;
  const domainLabels = input.domainLabels || {};
  const templates = input.interpretationTemplates || [];
  const observationRules = input.observationRules || [];
  const reflectionExercises = input.reflectionExercises || [];
  const planTemplates = input.planTemplates || [];
  const questions = input.questions || [];
  const optionsByGroup = input.optionsByGroup || {};
  const responses = input.responses || [];
  const practices = input.practices || [];
  const lessons = input.lessons || [];
  const synthetic = !!input.syntheticMember;

  const byQ = responseMap(responses);
  const q31 = byQ[31] && !byQ[31].is_skipped ? byQ[31].option_value : null;
  const q32 = byQ[32] && !byQ[32].is_skipped ? byQ[32].option_value : null;
  const q33 = byQ[33] && !byQ[33].is_skipped ? byQ[33].option_value : null;

  const domain_scores = (scoreRow && scoreRow.domain_scores) || {};
  const caption =
    (scoreRow && scoreRow.metadata && scoreRow.metadata.caption) || DEFAULT_CAPTION;

  const memberName = synthetic
    ? "TEST Member"
    : input.memberName && String(input.memberName).trim()
      ? String(input.memberName).trim()
      : "Member";

  const reportId = input.reportId || "pending";
  const createdAt = input.createdAt || attempt.completed_at || new Date().toISOString();

  const priorityLabel = (q31 && Q31_LABELS[q31]) || Q31_LABELS.undecided;
  const timeLabel = (q32 && Q32_LABELS[q32]) || Q32_LABELS.undecided;
  const helpLabel = (q33 && Q33_LABELS[q33]) || Q33_LABELS.undecided;
  const minutes = (q32 && Q32_MINUTES[q32]) || Q32_MINUTES.undecided;
  const priorityDomain = (q31 && Q31_TO_DOMAIN[q31]) || null;

  const intro =
    templateByKey(templates, "report_intro") ||
    placeholder(
      "report.intro",
      "This report reflects how often certain experiences appeared in your answers about the last 14 days."
    );
  const method =
    templateByKey(templates, "report_method") ||
    placeholder(
      "report.method",
      "Scores use only frequency answers that counted. Preference questions (31–33) are not scored. “Not applicable / Cannot remember” and skipped items are left out."
    );
  const limits =
    templateByKey(templates, "report_limits") ||
    placeholder(
      "report.limits",
      "A higher number means experiences were reported on more days. It is not a rating of health, character, or ability."
    );
  const disclaimer = templateByKey(templates, "report_disclaimer") || DISCLAIMER_FALLBACK;
  const nextSteps =
    templateByKey(templates, "report_next_steps") ||
    placeholder(
      "report.next_steps",
      "Continue with free practices that fit your time. Buying a report or membership is never required to use the free result."
    );
  const coverSubtitle =
    templateByKey(templates, "report_cover_subtitle") ||
    placeholder("report.cover_subtitle", "A personal reflection on the last 14 days.");

  const observations = selectObservations(
    observationRules,
    { domain_scores: domain_scores, q31: q31, q32: q32, q33: q33 },
    4
  );

  const highs = highestDomains(domain_scores);
  const lows = lowestScoredDomains(domain_scores);

  const patternText =
    templateByKey(templates, "report_pattern_connection") ||
    placeholder(
      "report.pattern_connection",
      highs.length >= 2
        ? "Your answers were more frequent in " +
            pickDomainLabel(domainLabels, highs[0]) +
            " and " +
            pickDomainLabel(domainLabels, highs[1]) +
            "."
        : "Look across the six areas together. Patterns are suggestions for notice, not conclusions."
    );

  const prioritiesIntro =
    templateByKey(templates, "report_priorities_intro") ||
    placeholder(
      "report.priorities_intro",
      "Your chosen starting area guides the week’s focus. Scores do not replace that choice."
    );
  const strengthsIntro =
    templateByKey(templates, "report_strengths_intro") ||
    placeholder(
      "report.strengths_intro",
      "Areas with lower frequency scores may be steadier places to notice what already works."
    );

  const categories = DOMAIN_ORDER.map(function (domainKey) {
    const raw = domain_scores[domainKey] || null;
    const name = pickDomainLabel(domainLabels, domainKey);
    const explanation =
      templateByKey(templates, "domain_expl_" + domainKey) ||
      placeholder("domain." + domainKey + ".explanation", "What this area covers in the check-in.");

    const responsesView = domainResponses(questions, byQ, optionsByGroup, domainKey);
    const meaning =
      raw && raw.status === "scored"
        ? meaningForDomain(templates, domainKey, raw.band_key)
        : meaningForDomain(templates, domainKey, "insufficient");

    const domainExercises = buildExercises(reflectionExercises, domainKey);
    let exercise = domainExercises[0] || null;
    if (!exercise) {
      exercise = {
        key: "placeholder_" + domainKey,
        title: "Reflection exercise",
        text: placeholder("exercise." + domainKey, "A short noticing exercise for this area."),
        domain_key: domainKey
      };
    }

    const domainObs = observations.find(function (o) {
      return o.key && String(o.key).indexOf(domainKey) !== -1;
    });
    const keyObservation =
      (domainObs && domainObs.text) ||
      (observations[0] && observations[0].text) ||
      meaning ||
      "No additional observation for this area.";

    if (!raw || raw.status !== "scored") {
      return {
        id: domainKey,
        name: name,
        status: "insufficient",
        score: null,
        scoreLabel: null,
        validCount: raw && raw.valid_count != null ? raw.valid_count : null,
        explanation: explanation,
        responses: responsesView,
        interpretationParagraphs: [
          meaning || "Not enough answers were given in this area to show a score."
        ],
        keyObservation: meaning || "Not enough answers were given in this area to show a score.",
        exercise: exercise,
        message: "Insufficient responses"
      };
    }

    return {
      id: domainKey,
      name: name,
      status: "scored",
      score: Number(raw.score_display),
      scoreLabel: String(raw.score_display),
      validCount: raw.valid_count != null ? raw.valid_count : null,
      band_key: raw.band_key,
      band_label: raw.band_label,
      explanation: explanation,
      responses: responsesView,
      interpretationParagraphs: [meaning || explanation].filter(Boolean),
      keyObservation: keyObservation,
      exercise: exercise,
      message: null
    };
  });

  const scores = categories.map(function (c) {
    return {
      name: c.name,
      status: c.status,
      score: c.score,
      scoreLabel: c.scoreLabel,
      message: c.message
    };
  });

  const planRow = findPlanTemplate(planTemplates, q31 || "undecided", q32 || "undecided");
  let planIntro =
    (planRow && approvedText(planRow.body_i18n)) ||
    placeholder(
      "plan.intro",
      "A seven-day plan sized for about " + minutes + " minutes a day, using the priority you chose."
    );
  let planDays =
    planRow && Array.isArray(planRow.days_json) && planRow.days_json.length
      ? buildPlanDaysFromTemplate(planRow, minutes)
      : fallbackPlanDays(minutes, priorityLabel);
  if (planDays.length < 7) {
    const extra = fallbackPlanDays(minutes, priorityLabel).slice(planDays.length);
    planDays = planDays.concat(extra);
  }
  planDays = planDays.slice(0, 7);

  const allExercises = [];
  const seenEx = {};
  categories.forEach(function (c) {
    if (c.exercise && !seenEx[c.exercise.key]) {
      seenEx[c.exercise.key] = true;
      allExercises.push(c.exercise);
    }
  });
  buildExercises(reflectionExercises, null).forEach(function (e) {
    if (!seenEx[e.key]) {
      seenEx[e.key] = true;
      allExercises.push(e);
    }
  });

  const resources = Array.isArray(input.resourceItems)
    ? input.resourceItems
    : recommendResources({
        practices: practices,
        lessons: lessons,
        domain_scores: domain_scores,
        q31: q31,
        q32: q32,
        q33: q33,
        member: input.member || null
      });

  const resourcesIntro =
    templateByKey(templates, "report_resources_intro") ||
    placeholder(
      "report.resources_intro",
      "These free resources are suggestions based on your preferences. None are required."
    );

  let priorityNote =
    "You chose “" +
    priorityLabel +
    "”. Daily time: " +
    timeLabel +
    ". Preferred support: " +
    helpLabel +
    ".";
  if (priorityDomain && domain_scores[priorityDomain] && domain_scores[priorityDomain].status === "scored") {
    priorityNote +=
      " In that area your score is " +
      domain_scores[priorityDomain].score_display +
      " / 15, based only on the answers you gave.";
  }

  const strengthNames = lows.map(function (k) {
    return pickDomainLabel(domainLabels, k);
  });
  const priorityNames = highs.map(function (k) {
    return pickDomainLabel(domainLabels, k);
  });

  const document = {
    version: "part05-1",
    assessmentId: attempt.id,
    reportId: reportId,
    memberName: memberName,
    createdAtLabel: formatDateLabel(createdAt),
    coverSubtitle: coverSubtitle,
    scoreCaption: caption,
    intro: { paragraphs: [intro] },
    method: { paragraphs: [method] },
    limits: { paragraphs: [limits] },
    overview: {
      paragraphs: [intro]
    },
    priority: {
      value: q31 || "undecided",
      label: priorityLabel,
      time_value: q32 || "undecided",
      time_label: timeLabel,
      time_minutes: minutes,
      help_value: q33 || "undecided",
      help_label: helpLabel,
      note: priorityNote
    },
    scores: scores,
    categories: categories,
    patternConnection: {
      paragraphs: [patternText],
      basis: []
    },
    prioritiesAndStrengths: {
      intro: prioritiesIntro,
      priorityAreas: priorityNames,
      strengthsIntro: strengthsIntro,
      strengthAreas: strengthNames,
      observations: observations
    },
    plan: {
      intro: planIntro,
      days: planDays,
      time_minutes: minutes
    },
    reflectionExercises: allExercises.slice(0, 8),
    resources: {
      intro: resourcesIntro,
      items: resources
    },
    recommendation: {
      title: "Your next step with CureSoulLife",
      paragraphs: [nextSteps],
      exercises: allExercises.slice(0, 3).map(function (e) {
        return { name: e.title, text: e.text };
      }),
      recordedPreference:
        "Recorded preferences — priority: " +
        priorityLabel +
        "; time: " +
        timeLabel +
        "; support: " +
        helpLabel +
        "."
    },
    disclaimer: disclaimer,
    // Intentionally no phone number or postal address.
    hindiSmokeLine: input.includeHindiSmoke
      ? "हिंदी जाँच: यह पंक्ति देवनागरी में सही दिखनी चाहिए।"
      : null
  };

  const placeholders = Array.from(collectPlaceholders(document)).sort();
  return { document: document, placeholders: placeholders };
}

module.exports = {
  buildReportDocument,
  Q31_LABELS,
  Q32_LABELS,
  Q32_MINUTES,
  Q33_LABELS,
  formatDateLabel
};
