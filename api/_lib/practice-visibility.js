"use strict";

const { access } = require("./access");
const { buildMemberAccessContext } = require("./member-access-context");
const { createSupabaseAuthStore } = require("./auth-store-supabase");

function isPublishedPractice(row) {
  return !!(row && String(row.publication_status || "") === "published");
}

function practiceAccessContent(row) {
  return {
    id: row.id,
    slug: row.slug,
    access_level: row.access_level || "open"
  };
}

function memberMayOpenPractice(member, row) {
  if (!isPublishedPractice(row) || !row.id) return false;
  return !!access(member, practiceAccessContent(row)).allowed;
}

function filterPublishedOpenPractices(rows, member) {
  return (rows || []).filter(function (row) {
    return memberMayOpenPractice(member, row);
  });
}

function playerHref(slug) {
  return "/app/practices/player/?slug=" + encodeURIComponent(String(slug || ""));
}

function landingHref(slug) {
  return "/guided-practices/" + encodeURIComponent(String(slug || "")) + "/";
}

function practiceHref(slug, signedIn) {
  return signedIn ? playerHref(slug) : landingHref(slug);
}

async function loadPracticeAccessMember(db, userId) {
  if (!db || !userId) return null;
  try {
    const store = createSupabaseAuthStore(db);
    const user = await store.findUserById(userId);
    if (!user) return null;
    return await buildMemberAccessContext(store, user);
  } catch (_err) {
    return null;
  }
}

module.exports = {
  isPublishedPractice,
  memberMayOpenPractice,
  filterPublishedOpenPractices,
  playerHref,
  landingHref,
  practiceHref,
  loadPracticeAccessMember
};
