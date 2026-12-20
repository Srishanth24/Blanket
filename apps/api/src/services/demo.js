import { categoryAreaKey } from "../lib/constants.js";
import { assertRole } from "../lib/http.js";
import { LIST_PK } from "../repositories/keys.js";
import { commit } from "./commit.js";

const SEEDED_AT = "2026-12-20T04:30:00.000Z";

const INVENTORY = [
  ["inv_blankets_gachibowli", "usr_asha", "Gachibowli Collection Centre", "BLANKET", 40, "Gachibowli"],
  ["inv_sweaters_gachibowli", "usr_asha", "Gachibowli Collection Centre", "SWEATER", 12, "Gachibowli"],
  ["inv_jackets_madhapur", "usr_priya", "Madhapur Donation Point", "JACKET", 20, "Madhapur"],
];

const REQUESTS = [
  ["req_blankets_hitec", "usr_imran", "Hitech Night Shelter", "BLANKET", 15, "CRITICAL", "Hitech City", "Night shift is short of covers."],
];

export async function seedDemo(store, user) {
  assertRole(user, ["ADMIN"]);
  const created = { inventory: [], requests: [] };
  for (const [itemId, centerId, centerName, category, quantity, area] of INVENTORY) {
    const existing = await store.get("inventory", itemId);
    if (existing) continue;
    await commit(store, [
      {
        action: "put",
        table: "inventory",
        item: {
          itemId,
          centerId,
          centerName,
          category,
          availableQty: quantity,
          reservedQty: 0,
          deliveredQty: 0,
          area,
          categoryArea: categoryAreaKey(category, area),
          listPk: LIST_PK.inventory,
          createdAt: SEEDED_AT,
          updatedAt: SEEDED_AT,
        },
        condition: [{ attr: "itemId", op: "not_exists" }],
        failCode: "CONFLICT",
        failMessage: "Sample stock already exists.",
      },
    ]);
    created.inventory.push(itemId);
  }
  for (const [requestId, shelterId, shelterName, category, quantity, urgency, area, notes] of REQUESTS) {
    const existing = await store.get("requests", requestId);
    if (existing) continue;
    await commit(store, [
      {
        action: "put",
        table: "requests",
        item: {
          requestId,
          shelterId,
          shelterName,
          category,
          requestedQty: quantity,
          remainingQty: quantity,
          allocatedQty: 0,
          deliveredQty: 0,
          urgency,
          area,
          categoryArea: categoryAreaKey(category, area),
          notes,
          status: "OPEN",
          listPk: LIST_PK.requests,
          createdAt: SEEDED_AT,
          updatedAt: SEEDED_AT,
        },
        condition: [{ attr: "requestId", op: "not_exists" }],
        failCode: "CONFLICT",
        failMessage: "Sample request already exists.",
      },
    ]);
    created.requests.push(requestId);
  }
  return { created, sample: true };
}

export async function resetDemo(store, user) {
  assertRole(user, ["ADMIN"]);
  for (const table of ["inventory", "requests", "deliveries"]) {
    const items = await store.query({
      table,
      index: "ByList",
      pkAttr: "listPk",
      pkValue: LIST_PK[table],
    });
    for (let index = 0; index < items.length; index += 25) {
      const slice = items.slice(index, index + 25);
      await commit(
        store,
        slice.map((item) => ({
          action: "delete",
          table,
          key: item[table === "inventory" ? "itemId" : table === "requests" ? "requestId" : "deliveryId"],
          failCode: "CONFLICT",
          failMessage: "Could not clear sample data.",
        })),
      );
    }
  }
  return { cleared: true };
}
