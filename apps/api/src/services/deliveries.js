import { randomUUID } from "node:crypto";
import { assertRole, HttpError } from "../lib/http.js";
import { presentDelivery, presentInventory, presentRequest } from "../lib/present.js";
import { deriveRequestStatus } from "../lib/status.js";
import { nowIso } from "../lib/time.js";
import { optionalIdempotencyKey, requirePositiveInt } from "../lib/validate.js";
import { ConditionFailed } from "../repositories/errors.js";
import { LIST_PK } from "../repositories/keys.js";
import { commit } from "./commit.js";
import { getInventoryOrThrow } from "./inventory.js";
import { loadRequest } from "./requests.js";

function bundle(delivery, request, inventory, user) {
  return {
    delivery: presentDelivery(delivery, { role: user.role }),
    request: request && ["ADMIN", "DONOR", "SHELTER"].includes(user.role) ? presentRequest(request, { role: user.role }) : undefined,
    inventory: inventory && ["ADMIN", "DONOR"].includes(user.role) ? presentInventory(inventory) : undefined,
  };
}

async function reconcileRequest(store, requestId) {
  const current = await store.get("requests", requestId);
  if (!current || current.status === "CANCELLED") return current;
  const status = deriveRequestStatus({ ...current, status: "OPEN" });
  if (status === current.status) return { ...current, status };
  const now = nowIso();
  try {
    await commit(store, [
      {
        action: "update",
        table: "requests",
        key: requestId,
        condition: [{ attr: "status", op: "<>", value: "CANCELLED" }],
        set: { status, updatedAt: now },
        failCode: "CONFLICT",
        failMessage: "Request status changed.",
      },
    ]);
  } catch (error) {
    if (!(error instanceof HttpError) || error.status !== 409) throw error;
  }
  const latest = await store.get("requests", requestId);
  return latest;
}

export async function allocate(store, user, requestId, body) {
  assertRole(user, ["DONOR", "ADMIN"]);
  requirePositiveInt(body.quantity, "Quantity");
  if (!body.itemId || typeof body.itemId !== "string") {
    throw new HttpError(400, "VALIDATION_ERROR", "Choose a stock record to allocate.");
  }
  const idempotencyKey = optionalIdempotencyKey(body.idempotencyKey || null) || randomUUID();
  const deliveryId = `del_${idempotencyKey}`;

  const existing = await store.get("deliveries", deliveryId);
  if (existing) {
    if (existing.requestId === requestId && existing.itemId === body.itemId && existing.quantity === body.quantity) {
      if (user.role === "DONOR" && existing.centerId !== user.userId) {
        throw new HttpError(403, "FORBIDDEN", "You cannot access that allocation.");
      }
      const [request, inventory] = await Promise.all([
        store.get("requests", existing.requestId),
        store.get("inventory", existing.itemId),
      ]);
      return { ...bundle(existing, request, inventory, user), replayed: true };
    }
    throw new HttpError(409, "IDEMPOTENCY_CONFLICT", "This idempotency key was already used for a different allocation.");
  }

  const [inventory, request] = await Promise.all([
    getInventoryOrThrow(store, body.itemId),
    loadRequest(store, requestId),
  ]);
  if (user.role === "DONOR" && inventory.centerId !== user.userId) {
    throw new HttpError(403, "FORBIDDEN", "You can only allocate stock from your own centre.");
  }
  if (inventory.category !== request.category) {
    throw new HttpError(400, "VALIDATION_ERROR", "Stock category does not match the request.");
  }
  if (request.status === "CANCELLED") {
    throw new HttpError(409, "INVALID_STATE", "This request was cancelled.");
  }
  if (body.quantity > inventory.availableQty) {
    throw new HttpError(409, "INSUFFICIENT_STOCK", "Not enough available stock.");
  }
  if (body.quantity > request.remainingQty) {
    throw new HttpError(409, "REQUEST_EXCEEDS_REMAINING", "That quantity is more than the shelter still needs.");
  }

  const now = nowIso();
  const delivery = {
    deliveryId,
    requestId,
    itemId: inventory.itemId,
    centerId: inventory.centerId,
    shelterId: request.shelterId,
    quantity: body.quantity,
    category: inventory.category,
    fromArea: inventory.area,
    toArea: request.area,
    centerName: inventory.centerName,
    shelterName: request.shelterName,
    urgency: request.urgency,
    status: "PENDING",
    idempotencyKey,
    listPk: LIST_PK.deliveries,
    createdAt: now,
    updatedAt: now,
  };

  try {
    await store.transact([
      {
        action: "update",
        table: "inventory",
        key: inventory.itemId,
        condition: [{ attr: "availableQty", op: ">=", value: body.quantity }],
        add: { availableQty: -body.quantity, reservedQty: body.quantity },
        set: { updatedAt: now },
        failCode: "INSUFFICIENT_STOCK",
        failMessage: "Not enough available stock.",
      },
      {
        action: "update",
        table: "requests",
        key: requestId,
        condition: [
          { attr: "remainingQty", op: ">=", value: body.quantity },
          { attr: "status", op: "<>", value: "CANCELLED" },
        ],
        add: { remainingQty: -body.quantity, allocatedQty: body.quantity },
        set: { updatedAt: now },
        failCode: "REQUEST_EXCEEDS_REMAINING",
        failMessage: "The request does not have that much unmet demand.",
      },
      {
        action: "put",
        table: "deliveries",
        item: delivery,
        condition: [{ attr: "deliveryId", op: "not_exists" }],
        failCode: "IDEMPOTENCY_CONFLICT",
        failMessage: "This allocation was already recorded.",
      },
    ]);
  } catch (error) {
    if (error instanceof ConditionFailed && error.code === "IDEMPOTENCY_CONFLICT") {
      const raced = await store.get("deliveries", deliveryId);
      if (raced && raced.itemId === body.itemId && raced.quantity === body.quantity) {
        return { ...bundle(raced, await store.get("requests", requestId), await store.get("inventory", inventory.itemId), user), replayed: true };
      }
    }
    if (error instanceof ConditionFailed) throw new HttpError(409, error.code, error.message);
    throw error;
  }

  const reconciled = await reconcileRequest(store, requestId);
  const updatedInventory = await store.get("inventory", inventory.itemId);
  return { ...bundle(delivery, reconciled, updatedInventory, user), replayed: false };
}

async function loadVisibleDelivery(store, user, deliveryId) {
  const delivery = await store.get("deliveries", deliveryId);
  if (!delivery) throw new HttpError(404, "NOT_FOUND", "Delivery not found.");
  if (user.role === "ADMIN") return delivery;
  if (user.role === "VOLUNTEER" && (delivery.status === "PENDING" || delivery.volunteerId === user.userId)) return delivery;
  if (user.role === "SHELTER" && delivery.shelterId === user.userId) return delivery;
  if (user.role === "DONOR" && delivery.centerId === user.userId) return delivery;
  throw new HttpError(403, "FORBIDDEN", "You cannot view this delivery.");
}

export async function getDelivery(store, user, deliveryId) {
  const delivery = await loadVisibleDelivery(store, user, deliveryId);
  const [request, inventory] = await Promise.all([
    store.get("requests", delivery.requestId),
    store.get("inventory", delivery.itemId),
  ]);
  return bundle(delivery, request, inventory, user);
}

export async function listDeliveries(store, user, query) {
  assertRole(user, ["ADMIN", "DONOR", "SHELTER", "VOLUNTEER"]);
  let items;
  if (user.role === "VOLUNTEER") {
    const [pending, mine] = await Promise.all([
      store.query({ table: "deliveries", index: "ByStatus", pkAttr: "status", pkValue: "PENDING" }),
      store.query({ table: "deliveries", index: "ByVolunteer", pkAttr: "volunteerId", pkValue: user.userId }),
    ]);
    const merged = new Map([...pending, ...mine].map((item) => [item.deliveryId, item]));
    items = [...merged.values()];
  } else if (user.role === "SHELTER") {
    const ownRequests = await store.query({ table: "requests", index: "ByShelter", pkAttr: "shelterId", pkValue: user.userId });
    const groups = await Promise.all(
      ownRequests.map((request) =>
        store.query({ table: "deliveries", index: "ByRequest", pkAttr: "requestId", pkValue: request.requestId }),
      ),
    );
    items = groups.flat();
  } else if (user.role === "DONOR") {
    items = await store.query({ table: "deliveries", index: "ByCenter", pkAttr: "centerId", pkValue: user.userId });
  } else {
    items = await store.query({ table: "deliveries", index: "ByList", pkAttr: "listPk", pkValue: LIST_PK.deliveries });
  }
  if (query.status) items = items.filter((item) => item.status === query.status);
  if (query.mine === "1" && user.role === "VOLUNTEER") {
    items = items.filter((item) => item.volunteerId === user.userId);
  }
  const sameAreaFirst = user.role === "VOLUNTEER" ? user.area : null;
  return items
    .map((delivery) => presentDelivery(delivery, { role: user.role }))
    .sort((a, b) => {
      if (sameAreaFirst) {
        const areaScore = Number(b.fromArea === sameAreaFirst) - Number(a.fromArea === sameAreaFirst);
        if (areaScore !== 0) return areaScore;
      }
      return a.createdAt.localeCompare(b.createdAt);
    });
}

export async function claimDelivery(store, user, deliveryId) {
  assertRole(user, ["VOLUNTEER"]);
  const current = await loadVisibleDelivery(store, user, deliveryId);
  if (current.volunteerId === user.userId && current.status !== "PENDING" && current.status !== "CANCELLED") {
      return bundle(current, await store.get("requests", current.requestId), await store.get("inventory", current.itemId), user);
  }
  if (current.status !== "PENDING" || current.volunteerId) {
    throw new HttpError(409, "ALREADY_CLAIMED", "Another volunteer already claimed this delivery.");
  }
  const now = nowIso();
  try {
    await store.transact([
      {
        action: "update",
        table: "deliveries",
        key: deliveryId,
        condition: [
          { attr: "status", op: "=", value: "PENDING" },
          { attr: "volunteerId", op: "not_exists" },
        ],
        set: { status: "CLAIMED", volunteerId: user.userId, claimedAt: now, updatedAt: now },
        failCode: "ALREADY_CLAIMED",
        failMessage: "Another volunteer already claimed this delivery.",
      },
    ]);
  } catch (error) {
    if (!(error instanceof ConditionFailed)) throw error;
    const latest = await store.get("deliveries", deliveryId);
    if (latest?.volunteerId === user.userId) {
      return bundle(latest, await store.get("requests", latest.requestId), await store.get("inventory", latest.itemId), user);
    }
    throw new HttpError(409, "ALREADY_CLAIMED", "Another volunteer already claimed this delivery.");
  }
  const updated = { ...current, status: "CLAIMED", volunteerId: user.userId, claimedAt: now, updatedAt: now };
  return bundle(updated, await store.get("requests", current.requestId), await store.get("inventory", current.itemId), user);
}

export async function transitionDelivery(store, user, deliveryId, nextStatus) {
  assertRole(user, ["ADMIN", "VOLUNTEER"]);
  const current = await loadVisibleDelivery(store, user, deliveryId);
  const expected = nextStatus === "IN_TRANSIT" ? "CLAIMED" : "IN_TRANSIT";
  if (current.status === nextStatus && (user.role === "ADMIN" || current.volunteerId === user.userId)) {
    return bundle(current, await store.get("requests", current.requestId), await store.get("inventory", current.itemId), user);
  }
  if (current.status === "DELIVERED" && nextStatus === "DELIVERED") {
    return bundle(current, await store.get("requests", current.requestId), await store.get("inventory", current.itemId), user);
  }
  if (user.role === "VOLUNTEER" && current.volunteerId !== user.userId) {
    throw new HttpError(403, "FORBIDDEN", "Only the assigned volunteer can update this delivery.");
  }
  if (!current.volunteerId) {
    throw new HttpError(409, "INVALID_STATE", "Claim the delivery before updating it.");
  }
  if (current.status !== expected) {
    throw new HttpError(
      409,
      "INVALID_STATE",
      nextStatus === "DELIVERED"
        ? "Pick up the delivery before marking it delivered."
        : "Only a claimed delivery can be marked in transit.",
    );
  }

  const now = nowIso();
  const stamp = nextStatus === "IN_TRANSIT" ? { pickedUpAt: now } : { deliveredAt: now };
  const deliveryCondition = [
    { attr: "status", op: "=", value: expected },
    ...(user.role === "ADMIN" ? [] : [{ attr: "volunteerId", op: "=", value: user.userId }]),
  ];
  const ops = [
    {
      action: "update",
      table: "deliveries",
      key: deliveryId,
      condition: deliveryCondition,
      set: { status: nextStatus, updatedAt: now, ...stamp },
      failCode: "INVALID_STATE",
      failMessage: "The delivery changed before it could be updated.",
    },
  ];
  if (nextStatus === "DELIVERED") {
    ops.push(
      {
        action: "update",
        table: "inventory",
        key: current.itemId,
        condition: [{ attr: "reservedQty", op: ">=", value: current.quantity }],
        add: { reservedQty: -current.quantity, deliveredQty: current.quantity },
        set: { updatedAt: now },
        failCode: "CONFLICT",
        failMessage: "Reserved stock could not be reconciled.",
      },
      {
        action: "update",
        table: "requests",
        key: current.requestId,
        condition: [{ attr: "allocatedQty", op: ">=", value: current.quantity }],
        add: { allocatedQty: -current.quantity, deliveredQty: current.quantity },
        set: { updatedAt: now },
        failCode: "CONFLICT",
        failMessage: "Request quantities could not be reconciled.",
      },
    );
  }

  try {
    await store.transact(ops);
  } catch (error) {
    if (!(error instanceof ConditionFailed)) throw error;
    const latest = await store.get("deliveries", deliveryId);
    if (latest?.status === nextStatus) {
      return bundle(latest, await reconcileRequest(store, current.requestId), await store.get("inventory", current.itemId), user);
    }
    throw new HttpError(409, error.code, error.message);
  }

  const updated = { ...current, status: nextStatus, updatedAt: now, ...stamp };
  const request = nextStatus === "DELIVERED" ? await reconcileRequest(store, current.requestId) : await store.get("requests", current.requestId);
  const inventory = await store.get("inventory", current.itemId);
  return bundle(updated, request, inventory, user);
}

export async function cancelDelivery(store, user, deliveryId) {
  const current = await loadVisibleDelivery(store, user, deliveryId);
  const allowed =
    user.role === "ADMIN" ||
    (user.role === "VOLUNTEER" && current.volunteerId === user.userId) ||
    (user.role === "SHELTER" && current.shelterId === user.userId) ||
    (user.role === "DONOR" && current.centerId === user.userId && current.status === "PENDING");
  if (!allowed) throw new HttpError(403, "FORBIDDEN", "You cannot cancel this delivery.");
  if (current.status === "CANCELLED") {
    return bundle(current, await store.get("requests", current.requestId), await store.get("inventory", current.itemId), user);
  }
  if (current.status === "DELIVERED") {
    throw new HttpError(409, "INVALID_STATE", "A delivered task cannot be cancelled.");
  }
  const request = await loadRequest(store, current.requestId);
  if (request.status === "CANCELLED") {
    throw new HttpError(409, "INVALID_STATE", "The shelter request is already cancelled.");
  }
  const now = nowIso();
  await commit(store, [
    {
      action: "update",
      table: "deliveries",
      key: deliveryId,
      condition: [
        { attr: "status", op: "<>", value: "DELIVERED" },
        { attr: "status", op: "<>", value: "CANCELLED" },
      ],
      set: { status: "CANCELLED", updatedAt: now },
      failCode: "INVALID_STATE",
      failMessage: "The delivery changed before it could be cancelled.",
    },
    {
      action: "update",
      table: "inventory",
      key: current.itemId,
      condition: [{ attr: "reservedQty", op: ">=", value: current.quantity }],
      add: { reservedQty: -current.quantity, availableQty: current.quantity },
      set: { updatedAt: now },
      failCode: "CONFLICT",
      failMessage: "Reserved stock could not be released.",
    },
    {
      action: "update",
      table: "requests",
      key: current.requestId,
      condition: [{ attr: "allocatedQty", op: ">=", value: current.quantity }],
      add: { allocatedQty: -current.quantity, remainingQty: current.quantity },
      set: { updatedAt: now },
      failCode: "CONFLICT",
      failMessage: "Request quantities could not be released.",
    },
  ]);
  const reconciled = await reconcileRequest(store, current.requestId);
  return bundle(
    { ...current, status: "CANCELLED", updatedAt: now },
    reconciled,
    await store.get("inventory", current.itemId),
    user,
  );
}
