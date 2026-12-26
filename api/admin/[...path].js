"use strict";

const { createCatchAllDispatcher } = require("../_lib/dispatch-route");

const routeMap = {
  members: require("../_routes/admin/members"),
  roles: require("../_routes/admin/roles"),
  settings: require("../_routes/admin/settings"),
  checkin: require("../_routes/admin/checkin"),
  practices: require("../_routes/admin/practices"),
  modules: require("../_routes/admin/modules"),
  ip: require("../_routes/admin/ip"),
  experts: require("../_routes/admin/experts")
};

module.exports = createCatchAllDispatcher(routeMap, {
  group: "admin",
  paramName: "path"
});
