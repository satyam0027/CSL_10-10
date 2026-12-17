"use strict";

/**
 * Yoga / Ayurveda / guided-audio extras stored in practices.metadata.
 * Allow-list only. No seeded instructors or template content.
 */

const TEMPLATES = {
  guided_audio: true,
  yoga: true,
  ayurveda: true
};

const TEMPLATE_KEYS = ["template", "instructor", "equipment", "modifications", "evidence_note"];

const MAX = {
  instructor: 120,
  equipment: 300,
  modifications: 1000,
  evidence_note: 600
};

const AYURVEDA_CATEGORIES = [
  "Dinacharya",
  "Ritucharya",
  "Food Awareness",
  "Rest & Routine",
  "Ayurveda Foundations",
  "Understanding Doshas",
  "Conscious Living",
  "Myths & Facts"
];

const AYURVEDA_LINE = "Education only. Not treatment or a personal plan.";

const KEEP_META_KEYS = [
  "tags",
  "content_type",
  "description",
  "product_sku",
  "content_tags",
  "seed",
  "synthetic",
  "catalog_id",
  "catalog_category",
  "catalog_minutes"
];

function asMeta(value) {
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}

function clip(value, max) {
  const text = String(value == null ? "" : value).trim();
  if (!text) return "";
  return text.slice(0, max);
}

function normalizeTemplate(value) {
  const raw = String(value || "")
    .trim()
    .toLowerCase();
  if (TEMPLATES[raw]) return raw;
  return "guided_audio";
}

function templateFromPractice(practice) {
  const meta = asMeta(practice && practice.metadata);
  return normalizeTemplate(meta.template);
}

function pickTemplateExtras(source) {
  const meta = asMeta(source && source.metadata ? source.metadata : source);
  const template = normalizeTemplate(meta.template);
  const out = {
    template: template,
    instructor: "",
    equipment: "",
    modifications: "",
    evidence_note: ""
  };
  if (template === "yoga") {
    out.instructor = clip(meta.instructor, MAX.instructor);
    out.equipment = clip(meta.equipment, MAX.equipment);
    out.modifications = clip(meta.modifications, MAX.modifications);
  }
  if (template === "ayurveda") {
    out.evidence_note = clip(meta.evidence_note, MAX.evidence_note);
  }
  return out;
}

function publicTemplateFields(practice) {
  const extras = pickTemplateExtras(practice);
  const fields = {
    template: extras.template
  };
  if (extras.template === "yoga") {
    fields.instructor = extras.instructor;
    fields.equipment = extras.equipment;
    fields.modifications = extras.modifications;
  }
  if (extras.template === "ayurveda") {
    fields.evidence_note = extras.evidence_note;
    fields.ayurveda_line = AYURVEDA_LINE;
  }
  return fields;
}

function mergeTemplateMetadata(existingMeta, input) {
  const existing = asMeta(existingMeta);
  const src = input && typeof input === "object" ? input : {};
  const next = {};
  KEEP_META_KEYS.forEach(function (key) {
    if (Object.prototype.hasOwnProperty.call(existing, key)) next[key] = existing[key];
  });

  const template = Object.prototype.hasOwnProperty.call(src, "template")
    ? normalizeTemplate(src.template)
    : normalizeTemplate(existing.template);
  next.template = template;

  function take(key, max) {
    if (Object.prototype.hasOwnProperty.call(src, key)) return clip(src[key], max);
    return clip(existing[key], max);
  }

  if (template === "yoga") {
    const instructor = take("instructor", MAX.instructor);
    const equipment = take("equipment", MAX.equipment);
    const modifications = take("modifications", MAX.modifications);
    if (instructor) next.instructor = instructor;
    if (equipment) next.equipment = equipment;
    if (modifications) next.modifications = modifications;
  }
  if (template === "ayurveda") {
    const evidence = take("evidence_note", MAX.evidence_note);
    if (evidence) next.evidence_note = evidence;
  }
  return next;
}

function categoryAllowed(template, category) {
  if (template !== "ayurveda") return true;
  if (category == null || category === "") return true;
  return AYURVEDA_CATEGORIES.indexOf(String(category)) !== -1;
}

function needsPrecautions(practice) {
  const template = templateFromPractice(practice);
  return template === "yoga" || template === "ayurveda";
}

function precautionsMissing(practice) {
  if (!needsPrecautions(practice)) return false;
  return !String((practice && practice.precautions) || "").trim();
}

module.exports = {
  TEMPLATES,
  TEMPLATE_KEYS,
  MAX,
  AYURVEDA_CATEGORIES,
  AYURVEDA_LINE,
  normalizeTemplate,
  templateFromPractice,
  pickTemplateExtras,
  publicTemplateFields,
  mergeTemplateMetadata,
  categoryAllowed,
  needsPrecautions,
  precautionsMissing
};
