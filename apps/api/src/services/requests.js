import { randomUUID } from "node:crypto";
import { categoryAreaKey, compatibleAreas } from "../lib/constants.js";
import { assertRole, HttpError } from "../lib/http.js";
import { presentInventory, presentRequest } from "../lib/present.js";
import { withDerivedStatus } from "../lib/status.js";
import { nowIso } from "../lib/time.js";
import { optionalNotes, requireArea, requireCategory, requirePositiveInt, requireUrgency } from "../lib/validate.js";
import { LIST_PK } from "../repositories/keys.js";
import { commit } from "./commit.js";
import { compareRequests, rankInventoryForRequest } from "./match.js";

async function loadRequest(store, requestId) {
  const request = await store.get("requests", requestId);
  if (!request) throw new HttpError(404, "NOT_FOUND", "Shelter request not found.");
  return request;
}

export async function createRequest(store, user, body) {
  assertRole(user, ["SHELTER", "ADMIN"]);
  requireCategory(body.category);
  requireArea(body.area);
  requireUrgency(body.urgency);
  requirePositiveInt(body.quantity, "Quantity");
  const notes = optionalNotes(body.notes);
  const now = nowIso();
  const request = {
    requestId: `req_${randomUUID()}`,
    shelterId: user.role === "ADMIN" && body.shelterId ? body.shelterId : user.userId,
    shelterName: user.org,
    category: body.category,
    requestedQty: body.quantity,
    remainingQty: body.quantity,
    allocatedQty: 0,
    deliveredQty: 0,
    urgency: body.urgency,
    area: body.area,
    categoryArea: categoryAreaKey(body.category, body.area),
    notes,
    status: "OPEN",
    listPk: LIST_PK.requests,
    createdAt: now,
    updatedAt: now,
  };
  if (user.role === "ADMIN" && body.shelterId) {
    const shelter = await store.get("users", body.shelterId);
    if (!shelter || shelter.role !== "SHELTER") {
      throw new HttpError(400, "VALIDATION_ERROR", "shelterId must be a shelter user.");
    }
    request.shelterName = shelter.org;
  }
  await commit(store, [
    {
      action: "put",
      table: "requests",
      item: request,
      condition: [{ attr: "requestId", op: "not_exists" }],
      failCode: "CONFLICT",
      failMessage: "Could not save this request.",
    },
  ]);
  return presentRequest(request, { role: user.role });
}

export async function listRequests(store, user, query) {
  assertRole(user, ["SHELTER", "DONOR", "ADMIN"]);
  const items =
    user.role === "SHELTER"
      ? await store.query({
          table: "requests",
          index: "ByShelter",
          pkAttr: "shelterId",
          pkValue: user.userId,
        })
      : await store.query({
          table: "requests",
          index: "ByList",
          pkAttr: "listPk",
          pkValue: LIST_PK.requests,
        });
  let presented = items.map((item) => presentRequest(item, { role: user.role }));
  if (query.open === "1") {
    presented = presented.filter((item) => item.status !== "CANCELLED" && item.status !== "FULFILLED" && item.remainingQty > 0);
  }
  if (query.status) presented = presented.filter((item) => item.status === query.status);
  return presented.sort(compareRequests);
}

export async function matchesForRequest(store, requestId, user) {
  const request = presentRequest(await loadRequest(store, requestId), { role: user.role });
  if (request.status === "CANCELLED" || request.remainingQty < 1) {
    return { request, matches: [] };
  }
  const groups = await Promise.all(
    compatibleAreas(request.area).map((area) =>
      store.query({
        table: "inventory",
        index: "ByCategoryArea",
        pkAttr: "categoryArea",
        pkValue: categoryAreaKey(request.category, area),
      }),
    ),
  );
  const visibleInventory = user.role === "ADMIN"
    ? groups.flat()
    : groups.flat().filter((item) => item.centerId === user.userId);
  const matches = rankInventoryForRequest(request, visibleInventory).map((match) => ({
    ...match,
    item: presentInventory(match.item),
    score: Math.round(match.score),
  }));
  return { request, matches };
}

export async function cancelRequest(store, user, requestId) {
  assertRole(user, ["SHELTER", "ADMIN"]);
  const request = await loadRequest(store, requestId);
  if (user.role !== "ADMIN" && request.shelterId !== user.userId) {
    throw new HttpError(403, "FORBIDDEN", "Only the shelter or an admin can cancel this request.");
  }
  if (request.status === "CANCELLED") return presentRequest(request, { role: user.role });
  if (withDerivedStatus(request).status === "FULFILLED") {
    throw new HttpError(409, "INVALID_STATE", "A fulfilled request cannot be cancelled.");
  }

  const deliveries = await store.query({
    table: "deliveries",
    index: "ByRequest",
    pkAttr: "requestId",
    pkValue: requestId,
  });
  const active = deliveries.filter((delivery) => delivery.status !== "DELIVERED" && delivery.status !== "CANCELLED");
  const reserved = active.reduce((sum, delivery) => sum + delivery.quantity, 0);
  if (reserved !== request.allocatedQty) {
    throw new HttpError(409, "CONFLICT", "Allocation records do not match this request. Refresh and try again.");
  }

  const now = nowIso();
  const byItem = new Map();
  for (const delivery of active) byItem.set(delivery.itemId, (byItem.get(delivery.itemId) || 0) + delivery.quantity);
  const ops = [];
  for (const [itemId, quantity] of byItem) {
    ops.push({
      action: "update",
      table: "inventory",
      key: itemId,
      condition: [{ attr: "reservedQty", op: ">=", value: quantity }],
      add: { reservedQty: -quantity, availableQty: quantity },
      set: { updatedAt: now },
      failCode: "CONFLICT",
      failMessage: "Reserved stock could not be released.",
    });
  }
  for (const delivery of active) {
    ops.push({
      action: "update",
      table: "deliveries",
      key: delivery.deliveryId,
      condition: [
        { attr: "status", op: "<>", value: "DELIVERED" },
        { attr: "status", op: "<>", value: "CANCELLED" },
      ],
      set: { status: "CANCELLED", updatedAt: now },
      failCode: "CONFLICT",
      failMessage: "A delivery changed before the request could be cancelled.",
    });
  }
  ops.push({
    action: "update",
    table: "requests",
    key: requestId,
    condition: [
      { attr: "status", op: "<>", value: "CANCELLED" },
      { attr: "allocatedQty", op: "=", value: request.allocatedQty },
    ],
    set: {
      status: "CANCELLED",
      remainingQty: request.remainingQty + request.allocatedQty,
      allocatedQty: 0,
      updatedAt: now,
    },
    failCode: "CONFLICT",
    failMessage: "The request changed before it could be cancelled.",
  });
  await commit(store, ops);
  return presentRequest({
    ...request,
    status: "CANCELLED",
    remainingQty: request.remainingQty + request.allocatedQty,
    allocatedQty: 0,
    updatedAt: now,
  }, { role: user.role });
}

export { loadRequest };
