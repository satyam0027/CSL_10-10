"use strict";

const { createCatchAllDispatcher } = require("../_lib/dispatch-route");

const routeMap = {
  members: require("../_routes/admin/members"),
  roles: require("../_routes/admin/roles"),
  settings: require("../_routes/admin/settings")
};

module.exports = createCatchAllDispatcher(routeMap, {
  group: "admin",
  paramName: "path"
});
