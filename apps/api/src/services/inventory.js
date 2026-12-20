import { randomUUID } from "node:crypto";
import { categoryAreaKey } from "../lib/constants.js";
import { assertRole, HttpError } from "../lib/http.js";
import { presentInventory } from "../lib/present.js";
import { nowIso } from "../lib/time.js";
import { requireArea, requireCategory, requireNonNegativeInt, requirePositiveInt } from "../lib/validate.js";
import { LIST_PK } from "../repositories/keys.js";
import { commit } from "./commit.js";

export async function createInventory(store, user, body) {
  assertRole(user, ["DONOR", "ADMIN"]);
  requireCategory(body.category);
  requireArea(body.area);
  requirePositiveInt(body.quantity, "Quantity");
  const now = nowIso();
  const item = {
    itemId: `inv_${randomUUID()}`,
    centerId: user.userId,
    centerName: user.org,
    category: body.category,
    availableQty: body.quantity,
    reservedQty: 0,
    deliveredQty: 0,
    area: body.area,
    categoryArea: categoryAreaKey(body.category, body.area),
    listPk: LIST_PK.inventory,
    createdAt: now,
    updatedAt: now,
  };
  await commit(store, [
    {
      action: "put",
      table: "inventory",
      item,
      condition: [{ attr: "itemId", op: "not_exists" }],
      failCode: "CONFLICT",
      failMessage: "Could not save this stock record.",
    },
  ]);
  return presentInventory(item);
}

export async function updateInventory(store, user, itemId, body) {
  assertRole(user, ["DONOR", "ADMIN"]);
  const current = await store.get("inventory", itemId);
  if (!current) throw new HttpError(404, "NOT_FOUND", "Stock record not found.");
  if (user.role !== "ADMIN" && current.centerId !== user.userId) {
    throw new HttpError(403, "FORBIDDEN", "You can only correct stock at your own centre.");
  }
  requireNonNegativeInt(body.availableQty, "Available quantity");
  const now = nowIso();
  await commit(store, [
    {
      action: "update",
      table: "inventory",
      key: itemId,
      condition: [{ attr: "itemId", op: "exists" }],
      set: { availableQty: body.availableQty, updatedAt: now },
      failCode: "CONFLICT",
      failMessage: "Stock changed before the correction was saved.",
    },
  ]);
  return presentInventory({ ...current, availableQty: body.availableQty, updatedAt: now });
}

export async function listInventory(store, user, query) {
  let items;
  if (user.role === "DONOR") {
    items = await store.query({
      table: "inventory",
      index: "ByCenter",
      pkAttr: "centerId",
      pkValue: user.userId,
    });
  } else if (query.category && query.area) {
    items = await store.query({
      table: "inventory",
      index: "ByCategoryArea",
      pkAttr: "categoryArea",
      pkValue: categoryAreaKey(query.category, query.area),
    });
  } else if (query.centerId) {
    items = await store.query({
      table: "inventory",
      index: "ByCenter",
      pkAttr: "centerId",
      pkValue: query.centerId,
    });
  } else {
    items = await store.query({
      table: "inventory",
      index: "ByList",
      pkAttr: "listPk",
      pkValue: LIST_PK.inventory,
    });
  }
  if (query.category) items = items.filter((item) => item.category === query.category);
  if (query.area) items = items.filter((item) => item.area === query.area);
  return items
    .map(presentInventory)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export async function getInventoryOrThrow(store, itemId) {
  const item = await store.get("inventory", itemId);
  if (!item) throw new HttpError(404, "NOT_FOUND", "Stock record not found.");
  return item;
}
