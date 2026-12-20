import { withDerivedStatus } from "./status.js";

function omit(item, keys) {
  const copy = { ...item };
  for (const key of keys) delete copy[key];
  return copy;
}

export function presentUser(user, { includeEmail = false } = {}) {
  if (!user) return null;
  const safe = omit(user, includeEmail ? ["roleManaged"] : ["email", "roleManaged"]);
  return safe;
}

export function presentInventory(item) {
  if (!item) return null;
  return omit(item, ["listPk", "categoryArea"]);
}

export function presentRequest(request, { role = "ADMIN" } = {}) {
  if (!request) return null;
  const hidden = ["listPk", "categoryArea"];
  if (role === "DONOR") hidden.push("shelterId", "notes");
  return omit(withDerivedStatus(request), hidden);
}

export function presentDelivery(delivery, { role = "VOLUNTEER" } = {}) {
  if (!delivery) return null;
  const hidden = ["listPk", "idempotencyKey"];
  if (role !== "ADMIN") hidden.push("requestId", "itemId", "centerId", "shelterId");
  if (!["ADMIN", "VOLUNTEER"].includes(role)) hidden.push("volunteerId");
  return omit(delivery, hidden);
}
