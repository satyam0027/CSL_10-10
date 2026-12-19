"use strict";

/**
 * Who may see a learning module (Part 7). Same style as practice-visibility.js.
 * publication_status is the source of truth; is_published must not disagree.
 * Unknown access levels fail closed.
 */

const MODULE_ACCESS_LEVELS = ["open", "free_member"];

function isPublishedModule(item) {
  return !!(
    item &&
    String(item.item_kind || "") === "module" &&
    String(item.publication_status || "") === "published" &&
    item.is_published !== false
  );
}

/** For a signed-in member. Modules are open or free_member only in V1. */
function memberMayOpenModule(item) {
  if (!isPublishedModule(item)) return false;
  return MODULE_ACCESS_LEVELS.indexOf(String(item.access_level || "")) !== -1;
}

function filterPublishedModules(list) {
  return (list || []).filter(isPublishedModule);
}

module.exports = {
  MODULE_ACCESS_LEVELS,
  isPublishedModule,
  memberMayOpenModule,
  filterPublishedModules
};
