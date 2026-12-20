import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { createApi } from "../src/app.js";
import { compileOp } from "../src/repositories/expressions.js";
import { createFileStore } from "../src/repositories/fileStore.js";
import { ensureDemoUsers } from "../src/services/users.js";

let directory;
let api;

before(async () => {
  directory = await mkdtemp(path.join(os.tmpdir(), "blanket-run-"));
  const store = createFileStore(path.join(directory, "store.json"));
  await ensureDemoUsers(store);
  api = createApi(store);
});

after(async () => {
  await rm(directory, { recursive: true, force: true });
});

function call(method, pathname, { body, user = "usr_admin", query } = {}) {
  return api.handle({
    method,
    path: pathname,
    body,
    query,
    headers: user ? { "x-demo-user-id": user } : {},
  });
}

async function stock(quantity = 10, user = "usr_asha") {
  const response = await call("POST", "/inventory", {
    user,
    body: { category: "BLANKET", quantity, area: "Gachibowli" },
  });
  assert.equal(response.statusCode, 201);
  return response.body.inventory;
}

async function requestBlankets(quantity = 8, user = "usr_imran") {
  const response = await call("POST", "/requests", {
    user,
    body: { category: "BLANKET", quantity, area: "Hitech City", urgency: "CRITICAL", notes: "Covers for the night hall." },
  });
  assert.equal(response.statusCode, 201);
  return response.body.request;
}

test("AT-01 and AT-02 inventory validation", async () => {
  const created = await stock(6);
  assert.equal(created.availableQty, 6);
  assert.equal(created.reservedQty, 0);
  const listed = await call("GET", "/inventory", { user: "usr_asha" });
  assert.ok(listed.body.items.some((item) => item.itemId === created.itemId));
  const rejected = await call("POST", "/inventory", {
    user: "usr_asha",
    body: { category: "BLANKET", quantity: 0, area: "Gachibowli" },
  });
  assert.equal(rejected.statusCode, 400);
  assert.equal(rejected.body.error.code, "VALIDATION_ERROR");
});

test("AT-03 request keeps remaining quantity", async () => {
  const request = await requestBlankets(5);
  assert.equal(request.remainingQty, 5);
  assert.equal(request.requestedQty, 5);
  assert.equal(request.status, "OPEN");
});

test("AT-04 allocation is atomic and AT-05 rejects shortages", async () => {
  const item = await stock(10);
  const request = await requestBlankets(8);
  const tooMuch = await call("POST", `/requests/${request.requestId}/allocate`, {
    user: "usr_asha",
    body: { itemId: item.itemId, quantity: 11, idempotencyKey: "too-much-stock" },
  });
  assert.equal(tooMuch.statusCode, 409);
  assert.equal(tooMuch.body.error.code, "INSUFFICIENT_STOCK");
  const unchanged = await call("GET", "/inventory", { user: "usr_asha" });
  const still = unchanged.body.items.find((row) => row.itemId === item.itemId);
  assert.equal(still.availableQty, 10);
  assert.equal(still.reservedQty, 0);

  const allocated = await call("POST", `/requests/${request.requestId}/allocate`, {
    user: "usr_asha",
    body: { itemId: item.itemId, quantity: 4, idempotencyKey: "alloc-four-blankets" },
  });
  assert.equal(allocated.statusCode, 201);
  assert.equal(allocated.body.inventory.availableQty, 6);
  assert.equal(allocated.body.inventory.reservedQty, 4);
  assert.equal(allocated.body.request.remainingQty, 4);
  assert.equal(allocated.body.request.allocatedQty, 4);
  assert.equal(allocated.body.request.status, "PARTIALLY_ALLOCATED");
  assert.equal(allocated.body.delivery.status, "PENDING");

  const replay = await call("POST", `/requests/${request.requestId}/allocate`, {
    user: "usr_asha",
    body: { itemId: item.itemId, quantity: 4, idempotencyKey: "alloc-four-blankets" },
  });
  assert.equal(replay.statusCode, 200);
  assert.equal(replay.body.replayed, true);
  const afterReplay = await call("GET", "/inventory", { user: "usr_asha" });
  assert.equal(afterReplay.body.items.find((row) => row.itemId === item.itemId).reservedQty, 4);
});

test("concurrent allocations cannot overdraw stock", async () => {
  const item = await stock(10);
  const request = await requestBlankets(10);
  const attempts = await Promise.allSettled([
    call("POST", `/requests/${request.requestId}/allocate`, {
      user: "usr_asha",
      body: { itemId: item.itemId, quantity: 8, idempotencyKey: "race-alloc-a" },
    }),
    call("POST", `/requests/${request.requestId}/allocate`, {
      user: "usr_asha",
      body: { itemId: item.itemId, quantity: 8, idempotencyKey: "race-alloc-b" },
    }),
  ]);
  const succeeded = attempts.filter((attempt) => attempt.status === "fulfilled" && attempt.value.statusCode === 201);
  const rejected = attempts.filter((attempt) => attempt.status === "fulfilled" && attempt.value.statusCode === 409);
  assert.equal(succeeded.length, 1);
  assert.equal(rejected.length, 1);
  const listed = await call("GET", "/inventory", { user: "usr_asha" });
  const row = listed.body.items.find((entry) => entry.itemId === item.itemId);
  assert.equal(row.availableQty + row.reservedQty + row.deliveredQty, 10);
  assert.equal(row.reservedQty, 8);
});

test("AT-06 only one volunteer claims a delivery", async () => {
  const item = await stock(3);
  const request = await requestBlankets(3);
  const allocated = await call("POST", `/requests/${request.requestId}/allocate`, {
    user: "usr_asha",
    body: { itemId: item.itemId, quantity: 3, idempotencyKey: "claim-race-delivery" },
  });
  const deliveryId = allocated.body.delivery.deliveryId;
  const attempts = await Promise.all([
    call("POST", `/deliveries/${deliveryId}/claim`, { user: "usr_meera" }),
    call("POST", `/deliveries/${deliveryId}/claim`, { user: "usr_kabir" }),
  ]);
  const winners = attempts.filter((response) => response.statusCode === 200);
  const losers = attempts.filter((response) => response.statusCode === 409);
  assert.equal(winners.length, 1);
  assert.equal(losers.length, 1);
  assert.equal(losers[0].body.error.code, "ALREADY_CLAIMED");
});

test("AT-07 AT-08 and AT-09 delivery completion is exclusive and idempotent", async () => {
  const item = await stock(4);
  const request = await requestBlankets(4);
  const allocated = await call("POST", `/requests/${request.requestId}/allocate`, {
    user: "usr_asha",
    body: { itemId: item.itemId, quantity: 4, idempotencyKey: "complete-flow" },
  });
  const deliveryId = allocated.body.delivery.deliveryId;
  const claimed = await call("POST", `/deliveries/${deliveryId}/claim`, { user: "usr_meera" });
  assert.equal(claimed.statusCode, 200);
  const intruder = await call("POST", `/deliveries/${deliveryId}/pickup`, { user: "usr_kabir" });
  assert.equal(intruder.statusCode, 403);
  const early = await call("POST", `/deliveries/${deliveryId}/complete`, { user: "usr_meera" });
  assert.equal(early.statusCode, 409);
  const pickup = await call("POST", `/deliveries/${deliveryId}/pickup`, { user: "usr_meera" });
  assert.equal(pickup.body.delivery.status, "IN_TRANSIT");
  const done = await call("POST", `/deliveries/${deliveryId}/complete`, { user: "usr_meera" });
  assert.equal(done.statusCode, 200);
  assert.equal(done.body.delivery.status, "DELIVERED");
  assert.equal(done.body.inventory, undefined);
  assert.equal(done.body.request, undefined);
  const adminDetail = await call("GET", `/deliveries/${deliveryId}`, { user: "usr_admin" });
  assert.equal(adminDetail.body.inventory.reservedQty, 0);
  assert.equal(adminDetail.body.inventory.deliveredQty, 4);
  assert.equal(adminDetail.body.request.deliveredQty, 4);
  assert.equal(adminDetail.body.request.allocatedQty, 0);
  assert.equal(adminDetail.body.request.status, "FULFILLED");
  const again = await call("POST", `/deliveries/${deliveryId}/complete`, { user: "usr_meera" });
  assert.equal(again.statusCode, 200);
  assert.equal(again.body.inventory, undefined);
  assert.equal(again.body.request, undefined);
});

test("cancelling a delivery releases reserved stock", async () => {
  const item = await stock(9);
  const request = await requestBlankets(5);
  const allocated = await call("POST", `/requests/${request.requestId}/allocate`, {
    user: "usr_asha",
    body: { itemId: item.itemId, quantity: 5, idempotencyKey: "cancel-one-delivery" },
  });
  const cancelled = await call("POST", `/deliveries/${allocated.body.delivery.deliveryId}/cancel`, { user: "usr_asha" });
  assert.equal(cancelled.statusCode, 200);
  assert.equal(cancelled.body.delivery.status, "CANCELLED");
  assert.equal(cancelled.body.inventory.availableQty, 9);
  assert.equal(cancelled.body.inventory.reservedQty, 0);
  assert.equal(cancelled.body.request.remainingQty, 5);
  assert.equal(cancelled.body.request.status, "OPEN");
});

test("unauthenticated and wrong-role calls are rejected", async () => {
  const missing = await call("GET", "/inventory", { user: "" });
  assert.equal(missing.statusCode, 401);
  const volunteerRead = await call("GET", "/inventory", { user: "usr_meera" });
  assert.equal(volunteerRead.statusCode, 403);
  const forbidden = await call("POST", "/inventory", {
    user: "usr_meera",
    body: { category: "JACKET", quantity: 2, area: "Madhapur" },
  });
  assert.equal(forbidden.statusCode, 403);
});

test("Cognito subjects get a least-privilege profile and groups grant approved roles", async () => {
  const volunteer = await api.handle({
    method: "GET", path: "/me", auth: { sub: "cognito-volunteer-1", email: "new.volunteer@example.test", name: "New Volunteer" },
  });
  assert.equal(volunteer.statusCode, 200);
  assert.equal(volunteer.body.role, "VOLUNTEER");
  assert.equal(volunteer.body.userId, "cognito-volunteer-1");

  const hiddenInventory = await api.handle({
    method: "GET", path: "/inventory", auth: { sub: "cognito-volunteer-1", email: "new.volunteer@example.test" },
  });
  assert.equal(hiddenInventory.statusCode, 403);

  const blocked = await api.handle({
    method: "POST", path: "/inventory", auth: { sub: "cognito-volunteer-1", email: "new.volunteer@example.test" },
    body: { category: "BLANKET", quantity: 3, area: "Gachibowli" },
  });
  assert.equal(blocked.statusCode, 403);

  const donor = await api.handle({
    method: "POST", path: "/inventory", auth: { sub: "cognito-donor-1", email: "donor@example.test", "cognito:groups": JSON.stringify(["DONOR"]) },
    body: { category: "BLANKET", quantity: 3, area: "Gachibowli" },
  });
  assert.equal(donor.statusCode, 201);
  assert.equal(donor.body.inventory.centerId, "cognito-donor-1");

  const quotedGroupClaim = await api.handle({
    method: "GET", path: "/me", auth: { sub: "cognito-admin-1", email: "admin@example.test", "cognito:groups": "\"ADMIN\"" },
  });
  assert.equal(quotedGroupClaim.statusCode, 200);
  assert.equal(quotedGroupClaim.body.role, "ADMIN");

  const cannotPromote = await api.handle({
    method: "PATCH", path: "/me", auth: { sub: "cognito-volunteer-1", email: "new.volunteer@example.test" },
    body: { role: "ADMIN", name: "New Volunteer" },
  });
  assert.equal(cannotPromote.statusCode, 200);
  assert.equal(cannotPromote.body.role, "VOLUNTEER");
});

test("DynamoDB update expressions encode conditional allocation", () => {
  const compiled = compileOp(
    {
      action: "update",
      table: "inventory",
      key: "inv_1",
      condition: [{ attr: "availableQty", op: ">=", value: 2 }],
      add: { availableQty: -2, reservedQty: 2 },
      set: { updatedAt: "2026-12-20T00:00:00.000Z" },
      failCode: "INSUFFICIENT_STOCK",
      failMessage: "Not enough available stock.",
    },
    "InventoryTable",
    "itemId",
  );
  assert.equal(compiled.Update.TableName, "InventoryTable");
  assert.equal(compiled.Update.Key.itemId, "inv_1");
  assert.match(compiled.Update.ConditionExpression, />=/);
  assert.match(compiled.Update.UpdateExpression, /^SET /);
  assert.ok(Object.values(compiled.Update.ExpressionAttributeValues).includes(-2));
});

test("admin can manage registered roles while volunteers cannot use role management", async () => {
  const volunteer = await api.handle({
    method: "GET", path: "/admin/users", headers: { "x-demo-user-id": "usr_meera" },
  });
  assert.equal(volunteer.statusCode, 403);

  const created = await api.handle({
    method: "GET", path: "/me", auth: { sub: "role-management-user", email: "shelter@example.test", name: "Shelter Account" },
  });
  assert.equal(created.statusCode, 200);

  const directory = await api.handle({
    method: "GET", path: "/admin/users", headers: { "x-demo-user-id": "usr_admin" },
  });
  assert.equal(directory.statusCode, 200);
  assert.ok(directory.body.users.some((user) => user.userId === "role-management-user"));

  const changed = await api.handle({
    method: "PATCH", path: "/admin/users/role-management-user/role",
    headers: { "x-demo-user-id": "usr_admin" }, body: { role: "SHELTER" },
  });
  assert.equal(changed.statusCode, 200);
  assert.equal(changed.body.user.role, "SHELTER");
  const staleAdminToken = await api.handle({
    method: "GET", path: "/me",
    auth: { sub: "role-management-user", email: "shelter@example.test", "cognito:groups": JSON.stringify(["ADMIN"]) },
  });
  assert.equal(staleAdminToken.body.role, "SHELTER");
  assert.equal(staleAdminToken.body.roleManaged, undefined);
  const staleAdminAction = await api.handle({
    method: "POST", path: "/inventory",
    auth: { sub: "role-management-user", email: "shelter@example.test", "cognito:groups": JSON.stringify(["ADMIN"]) },
    body: { category: "BLANKET", quantity: 1, area: "Gachibowli" },
  });
  assert.equal(staleAdminAction.statusCode, 403);

  const cannotMakeAdmin = await api.handle({
    method: "PATCH", path: "/admin/users/role-management-user/role",
    headers: { "x-demo-user-id": "usr_admin" }, body: { role: "ADMIN" },
  });
  assert.equal(cannotMakeAdmin.statusCode, 400);
});

test("Cognito role access matrix isolates donor, shelter, volunteer, and admin data", async () => {
  const claims = (id, role) => ({
    sub: `security-${id}`,
    email: `${id}@security.example.test`,
    name: id,
    "cognito:groups": JSON.stringify([role]),
  });
  const actor = (method, path, role, { body = {}, query = {} } = {}) => api.handle({
    method, path, body, query, auth: claims(role.id, role.name),
  });
  const donorA = { id: "donor-a", name: "DONOR" };
  const donorB = { id: "donor-b", name: "DONOR" };
  const shelterA = { id: "shelter-a", name: "SHELTER" };
  const shelterB = { id: "shelter-b", name: "SHELTER" };
  const volunteerA = { id: "volunteer-a", name: "VOLUNTEER" };
  const volunteerB = { id: "volunteer-b", name: "VOLUNTEER" };
  const admin = { id: "network-admin", name: "ADMIN" };

  const stockA = await actor("POST", "/inventory", donorA, {
    body: { category: "BLANKET", quantity: 5, area: "Gachibowli" },
  });
  const stockB = await actor("POST", "/inventory", donorB, {
    body: { category: "BLANKET", quantity: 7, area: "Gachibowli" },
  });
  const reqA = await actor("POST", "/requests", shelterA, {
    body: { category: "BLANKET", quantity: 2, area: "Gachibowli", urgency: "HIGH", notes: "Shelter-only planning note." },
  });
  const reqB = await actor("POST", "/requests", shelterB, {
    body: { category: "JACKET", quantity: 1, area: "Madhapur", urgency: "LOW" },
  });
  const reqAOpen = await actor("POST", "/requests", shelterA, {
    body: { category: "SWEATER", quantity: 3, area: "Gachibowli", urgency: "MEDIUM" },
  });
  assert.equal(stockA.statusCode, 201);
  assert.equal(stockB.statusCode, 201);
  assert.equal(reqA.statusCode, 201);
  assert.equal(reqB.statusCode, 201);
  assert.equal(reqAOpen.statusCode, 201);

  const donorStock = await actor("GET", "/inventory", donorA, { query: { centerId: `security-${donorB.id}` } });
  assert.equal(donorStock.statusCode, 200);
  assert.deepEqual(donorStock.body.items.map((item) => item.itemId), [stockA.body.inventory.itemId]);
  assert.equal((await actor("GET", "/inventory", shelterA)).statusCode, 403);
  assert.equal((await actor("GET", "/inventory", volunteerA)).statusCode, 403);
  assert.equal((await actor("PATCH", `/inventory/${stockA.body.inventory.itemId}`, volunteerA, {
    body: { availableQty: 999 },
  })).statusCode, 403);
  assert.equal((await actor("PATCH", `/inventory/${stockA.body.inventory.itemId}`, donorB, {
    body: { availableQty: 999 },
  })).statusCode, 403);

  const shelterRequests = await actor("GET", "/requests", shelterA);
  assert.deepEqual(new Set(shelterRequests.body.items.map((item) => item.requestId)), new Set([reqA.body.request.requestId, reqAOpen.body.request.requestId]));
  const donorRequests = await actor("GET", "/requests", donorA);
  const donorRequest = donorRequests.body.items.find((item) => item.requestId === reqA.body.request.requestId);
  assert.ok(donorRequest);
  assert.equal(donorRequest.shelterId, undefined);
  assert.equal(donorRequest.notes, undefined);
  assert.equal((await actor("GET", "/requests", volunteerA)).statusCode, 403);
  assert.equal((await actor("POST", "/requests", donorA, {
    body: { category: "BLANKET", quantity: 1, area: "Gachibowli", urgency: "LOW" },
  })).statusCode, 403);
  assert.equal((await actor("POST", "/inventory", shelterA, {
    body: { category: "BLANKET", quantity: 1, area: "Gachibowli" },
  })).statusCode, 403);
  assert.equal((await actor("GET", `/requests/${reqA.body.request.requestId}/matches`, volunteerA)).statusCode, 403);
  assert.equal((await actor("GET", `/requests/${reqA.body.request.requestId}/matches`, shelterA)).statusCode, 403);

  const ownMatches = await actor("GET", `/requests/${reqA.body.request.requestId}/matches`, donorA);
  assert.equal(ownMatches.statusCode, 200);
  assert.equal(ownMatches.body.request.shelterId, undefined);
  assert.equal(ownMatches.body.request.notes, undefined);
  assert.deepEqual(ownMatches.body.matches.map((item) => item.item.centerId), [`security-${donorA.id}`]);
  const allMatches = await actor("GET", `/requests/${reqA.body.request.requestId}/matches`, admin);
  assert.ok(allMatches.body.matches.some((item) => item.item.centerId === `security-${donorB.id}`));

  const crossAllocation = await actor("POST", `/requests/${reqA.body.request.requestId}/allocate`, donorB, {
    body: { itemId: stockA.body.inventory.itemId, quantity: 1 },
  });
  assert.equal(crossAllocation.statusCode, 403);
  const allocation = await actor("POST", `/requests/${reqA.body.request.requestId}/allocate`, donorA, {
    body: { itemId: stockA.body.inventory.itemId, quantity: 2 },
  });
  assert.equal(allocation.statusCode, 201);
  const deliveryId = allocation.body.delivery.deliveryId;

  assert.equal((await actor("GET", `/deliveries/${deliveryId}`, donorB)).statusCode, 403);
  assert.equal((await actor("GET", `/deliveries/${deliveryId}`, shelterB)).statusCode, 403);
  assert.equal((await actor("POST", `/requests/${reqA.body.request.requestId}/cancel`, shelterB)).statusCode, 403);
  assert.equal((await actor("POST", `/requests/${reqA.body.request.requestId}/cancel`, donorA)).statusCode, 403);
  const shelterDetail = await actor("GET", `/deliveries/${deliveryId}`, shelterA);
  assert.equal(shelterDetail.statusCode, 200);
  assert.equal(shelterDetail.body.inventory, undefined);
  const publicTask = await actor("GET", `/deliveries/${deliveryId}`, volunteerA);
  assert.equal(publicTask.statusCode, 200);
  assert.equal(publicTask.body.request, undefined);
  assert.equal(publicTask.body.inventory, undefined);
  assert.equal(publicTask.body.delivery.shelterId, undefined);
  assert.equal(publicTask.body.delivery.itemId, undefined);

  const claimed = await actor("POST", `/deliveries/${deliveryId}/claim`, volunteerA);
  assert.equal(claimed.statusCode, 200);
  assert.equal(claimed.body.request, undefined);
  assert.equal(claimed.body.inventory, undefined);
  assert.equal((await actor("GET", `/deliveries/${deliveryId}`, volunteerB)).statusCode, 403);
  assert.equal((await actor("POST", `/deliveries/${deliveryId}/claim`, volunteerB)).statusCode, 403);
  assert.equal((await actor("POST", `/deliveries/${deliveryId}/pickup`, donorA)).statusCode, 403);
  assert.equal((await actor("POST", `/deliveries/${deliveryId}/complete`, shelterA)).statusCode, 403);
  assert.equal((await actor("POST", `/deliveries/${deliveryId}/cancel`, volunteerB)).statusCode, 403);

  const volunteerSummary = await actor("GET", "/dashboard/summary", volunteerA);
  assert.equal(volunteerSummary.body.availableUnits, 0);
  assert.equal(volunteerSummary.body.openRequests, 0);
  const shelterSummary = await actor("GET", "/dashboard/summary", shelterA);
  assert.equal(shelterSummary.body.openRequests, 1);
  assert.equal(shelterSummary.body.availableUnits, 0);
  const donorSummary = await actor("GET", "/dashboard/summary", donorA);
  assert.equal(donorSummary.body.availableUnits, 3);
  const adminSummary = await actor("GET", "/dashboard/summary", admin);
  assert.ok(adminSummary.body.availableUnits > donorSummary.body.availableUnits);

  assert.equal((await actor("GET", "/admin/users", donorA)).statusCode, 403);
  assert.equal((await actor("PATCH", "/me", volunteerA, { body: { role: "ADMIN" } })).statusCode, 200);
  assert.equal((await actor("GET", "/admin/users", volunteerA)).statusCode, 403);
});
