import { CATEGORIES, ROLES } from "../lib/constants.js";
import { assertRole } from "../lib/http.js";
import { presentRequest } from "../lib/present.js";
import { LIST_PK } from "../repositories/keys.js";

export async function dashboardSummary(store, user) {
  assertRole(user, ROLES);
  let inventory;
  let requests;
  let deliveries;
  if (user.role === "ADMIN") {
    [inventory, requests, deliveries] = await Promise.all([
      store.query({ table: "inventory", index: "ByList", pkAttr: "listPk", pkValue: LIST_PK.inventory }),
      store.query({ table: "requests", index: "ByList", pkAttr: "listPk", pkValue: LIST_PK.requests }),
      store.query({ table: "deliveries", index: "ByList", pkAttr: "listPk", pkValue: LIST_PK.deliveries }),
    ]);
  } else if (user.role === "DONOR") {
    [inventory, requests, deliveries] = await Promise.all([
      store.query({ table: "inventory", index: "ByCenter", pkAttr: "centerId", pkValue: user.userId }),
      store.query({ table: "requests", index: "ByList", pkAttr: "listPk", pkValue: LIST_PK.requests }),
      store.query({ table: "deliveries", index: "ByCenter", pkAttr: "centerId", pkValue: user.userId }),
    ]);
  } else if (user.role === "SHELTER") {
    requests = await store.query({ table: "requests", index: "ByShelter", pkAttr: "shelterId", pkValue: user.userId });
    const groups = await Promise.all(requests.map((request) => store.query({
      table: "deliveries", index: "ByRequest", pkAttr: "requestId", pkValue: request.requestId,
    })));
    inventory = [];
    deliveries = groups.flat();
  } else {
    const [pending, mine] = await Promise.all([
      store.query({ table: "deliveries", index: "ByStatus", pkAttr: "status", pkValue: "PENDING" }),
      store.query({ table: "deliveries", index: "ByVolunteer", pkAttr: "volunteerId", pkValue: user.userId }),
    ]);
    inventory = [];
    requests = [];
    deliveries = [...new Map([...pending, ...mine].map((delivery) => [delivery.deliveryId, delivery])).values()];
  }
  const byCategory = Object.fromEntries(CATEGORIES.map((category) => [category, { available: 0, reserved: 0, delivered: 0 }]));
  let availableUnits = 0;
  let reservedUnits = 0;
  let deliveredUnits = 0;
  for (const item of inventory) {
    availableUnits += item.availableQty;
    reservedUnits += item.reservedQty;
    deliveredUnits += item.deliveredQty;
    if (byCategory[item.category]) {
      byCategory[item.category].available += item.availableQty;
      byCategory[item.category].reserved += item.reservedQty;
      byCategory[item.category].delivered += item.deliveredQty;
    }
  }
  const visibleRequests = requests.map((request) => presentRequest(request));
  return {
    availableUnits,
    reservedUnits,
    deliveredUnits,
    openRequests: visibleRequests.filter((request) => request.remainingQty > 0 && request.status !== "CANCELLED").length,
    pendingDeliveries: deliveries.filter((delivery) => delivery.status === "PENDING").length,
    activeDeliveries: deliveries.filter((delivery) => delivery.status === "CLAIMED" || delivery.status === "IN_TRANSIT").length,
    completedDeliveries: deliveries.filter((delivery) => delivery.status === "DELIVERED").length,
    byCategory,
  };
}
