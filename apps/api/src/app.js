import { AREAS, CATEGORIES, URGENCIES } from "./lib/constants.js";
import { assertRole, HttpError } from "./lib/http.js";
import { presentUser } from "./lib/present.js";
import { dashboardSummary } from "./services/dashboard.js";
import { allocate, cancelDelivery, claimDelivery, getDelivery, listDeliveries, transitionDelivery } from "./services/deliveries.js";
import { resetDemo, seedDemo } from "./services/demo.js";
import { createInventory, listInventory, updateInventory } from "./services/inventory.js";
import { cancelRequest, createRequest, listRequests, matchesForRequest } from "./services/requests.js";
import { changeManagedUserRole, listManagedUsers } from "./services/adminUsers.js";
import { listDemoIdentities } from "./services/users.js";
import { ensureCognitoUser } from "./services/users.js";
import { commit } from "./services/commit.js";
import { nowIso } from "./lib/time.js";
import { requireArea } from "./lib/validate.js";

const PUBLIC = new Set(["GET /health", "GET /meta", "GET /demo/identities"]);

export function createApi(store, { allowDemoAuth = process.env.DATA_STORE !== "dynamodb" } = {}) {
  return {
    async handle(input) {
      try {
        const request = normalize(input);
        if (request.method === "OPTIONS") return { statusCode: 204, body: {} };
        const matched = matchRoute(request.method, request.path);
        if (!matched) throw new HttpError(404, "NOT_FOUND", "That path does not exist.");
        const key = `${request.method} ${matched.route.path}`;
        let user = null;
        if (!PUBLIC.has(key)) {
          if (request.auth?.sub) {
            user = await ensureCognitoUser(store, request.auth);
          } else if (allowDemoAuth) {
            const userId = request.headers["x-demo-user-id"];
            if (!userId) throw new HttpError(401, "UNAUTHENTICATED", "Choose a demo identity to continue.");
            user = await store.get("users", userId);
            if (!user) throw new HttpError(401, "UNAUTHENTICATED", "Unknown demo identity.");
          } else {
            throw new HttpError(401, "UNAUTHENTICATED", "Sign in to continue.");
          }
        }
        const result = await matched.route.handler({
          store,
          user,
          body: request.body,
          query: request.query,
          params: matched.params,
          demoMode: allowDemoAuth,
        });
        if (result && result.statusCode && result.body !== undefined) {
          return { statusCode: result.statusCode, body: result.body };
        }
        return { statusCode: matched.route.status || 200, body: result };
      } catch (error) {
        if (error instanceof HttpError) {
          return { statusCode: error.status, body: { error: { code: error.code, message: error.message } } };
        }
        if (error instanceof SyntaxError) {
          return { statusCode: 400, body: { error: { code: "VALIDATION_ERROR", message: "Request body must be valid JSON." } } };
        }
        console.error(error);
        return { statusCode: 500, body: { error: { code: "INTERNAL", message: "Unexpected server error." } } };
      }
    },
  };
}

function normalize(input) {
  const headers = {};
  for (const [key, value] of Object.entries(input.headers || {})) headers[key.toLowerCase()] = value;
  let body = input.body ?? {};
  if (typeof body === "string") body = body ? JSON.parse(body) : {};
  const path = String(input.path || "/").split("?")[0].replace(/\/+$/, "") || "/";
  return {
    method: String(input.method || "GET").toUpperCase(),
    path,
    headers,
    auth: input.auth || null,
    query: input.query || {},
    body,
  };
}

function matchRoute(method, path) {
  for (const route of routes) {
    if (route.method !== method) continue;
    if (typeof route.path === "string") {
      if (route.path === path) return { route, params: {} };
      continue;
    }
    const match = path.match(route.path);
    if (match) return { route, params: route.params(match) };
  }
  return null;
}

const routes = [
  { method: "GET", path: "/health", handler: async () => ({ ok: true, service: "blanket-run", demoMode: true }) },
  {
    method: "GET",
    path: "/meta",
    handler: async () => ({
      demoMode: process.env.DATA_STORE !== "dynamodb",
      categories: CATEGORIES,
      urgencies: URGENCIES,
      areas: AREAS,
      auth: process.env.DATA_STORE === "dynamodb" ? "Amazon Cognito JWT" : "Local demo identity; not production authentication.",
    }),
  },
  { method: "GET", path: "/demo/identities", handler: async ({ demoMode }) => {
    if (!demoMode) throw new HttpError(404, "NOT_FOUND", "That path does not exist.");
    return { identities: listDemoIdentities() };
  } },
  { method: "GET", path: "/me", handler: async ({ user }) => presentUser(user, { includeEmail: true }) },
  {
    method: "GET",
    path: "/admin/users",
    handler: async ({ store, user, demoMode }) => {
      assertRole(user, ["ADMIN"]);
      return { users: await listManagedUsers(store, { demoMode }) };
    },
  },
  {
    method: "PATCH",
    path: /^\/admin\/users\/([^/]+)\/role$/,
    params: (match) => ({ userId: decodeURIComponent(match[1]) }),
    handler: async ({ store, user, body, params, demoMode }) => {
      assertRole(user, ["ADMIN"]);
      return { user: await changeManagedUserRole(store, params.userId, body.role, { demoMode }) };
    },
  },
  {
    method: "PATCH",
    path: "/me",
    handler: async ({ store, user, body }) => {
      if (body.name !== undefined && (typeof body.name !== "string" || !body.name.trim() || body.name.trim().length > 100)) {
        throw new HttpError(400, "VALIDATION_ERROR", "Name must be 1–100 characters.");
      }
      if (body.org !== undefined && (typeof body.org !== "string" || !body.org.trim() || body.org.trim().length > 120)) {
        throw new HttpError(400, "VALIDATION_ERROR", "Organisation must be 1–120 characters.");
      }
      if (body.area !== undefined) requireArea(body.area);
      const current = await store.get("users", user.userId);
      if (!current) throw new HttpError(404, "NOT_FOUND", "User profile not found.");
      const updated = {
        ...current,
        ...(body.name === undefined ? {} : { name: body.name.trim() }),
        ...(body.org === undefined ? {} : { org: body.org.trim() }),
        ...(body.area === undefined ? {} : { area: body.area }),
        updatedAt: nowIso(),
      };
      await commit(store, [{ action: "put", table: "users", item: updated,
        condition: [{ attr: "userId", op: "exists" }], failCode: "CONFLICT",
        failMessage: "The profile changed before it could be saved." }]);
      return presentUser({ ...updated, role: user.role }, { includeEmail: true });
    },
  },
  {
    method: "POST",
    path: "/inventory",
    status: 201,
    handler: async ({ store, user, body }) => ({ inventory: await createInventory(store, user, body) }),
  },
  {
    method: "GET",
    path: "/inventory",
    handler: async ({ store, user, query }) => {
      assertRole(user, ["DONOR", "ADMIN"]);
      return { items: await listInventory(store, user, query) };
    },
  },
  {
    method: "PATCH",
    path: /^\/inventory\/([^/]+)$/,
    params: (match) => ({ itemId: match[1] }),
    handler: async ({ store, user, body, params }) => ({
      inventory: await updateInventory(store, user, params.itemId, body),
    }),
  },
  {
    method: "POST",
    path: "/requests",
    status: 201,
    handler: async ({ store, user, body }) => ({ request: await createRequest(store, user, body) }),
  },
  {
    method: "GET",
    path: "/requests",
    handler: async ({ store, user, query }) => ({ items: await listRequests(store, user, query) }),
  },
  {
    method: "GET",
    path: /^\/requests\/([^/]+)\/matches$/,
    params: (match) => ({ requestId: match[1] }),
    handler: async ({ store, user, params }) => {
      assertRole(user, ["DONOR", "ADMIN"]);
      return matchesForRequest(store, params.requestId, user);
    },
  },
  {
    method: "POST",
    path: /^\/requests\/([^/]+)\/allocate$/,
    params: (match) => ({ requestId: match[1] }),
    handler: async ({ store, user, body, params }) => {
        const result = await allocate(store, user, params.requestId, body);
        return { statusCode: result.replayed ? 200 : 201, body: result };
      },
  },
  {
    method: "POST",
    path: /^\/requests\/([^/]+)\/cancel$/,
    params: (match) => ({ requestId: match[1] }),
    handler: async ({ store, user, params }) => ({ request: await cancelRequest(store, user, params.requestId) }),
  },
  {
    method: "GET",
    path: "/deliveries",
    handler: async ({ store, user, query }) => ({ items: await listDeliveries(store, user, query) }),
  },
  {
    method: "GET",
    path: /^\/deliveries\/([^/]+)$/,
    params: (match) => ({ deliveryId: match[1] }),
    handler: async ({ store, user, params }) => getDelivery(store, user, params.deliveryId),
  },
  {
    method: "POST",
    path: /^\/deliveries\/([^/]+)\/claim$/,
    params: (match) => ({ deliveryId: match[1] }),
    handler: async ({ store, user, params }) => claimDelivery(store, user, params.deliveryId),
  },
  {
    method: "POST",
    path: /^\/deliveries\/([^/]+)\/pickup$/,
    params: (match) => ({ deliveryId: match[1] }),
    handler: async ({ store, user, params }) => transitionDelivery(store, user, params.deliveryId, "IN_TRANSIT"),
  },
  {
    method: "POST",
    path: /^\/deliveries\/([^/]+)\/complete$/,
    params: (match) => ({ deliveryId: match[1] }),
    handler: async ({ store, user, params }) => transitionDelivery(store, user, params.deliveryId, "DELIVERED"),
  },
  {
    method: "POST",
    path: /^\/deliveries\/([^/]+)\/cancel$/,
    params: (match) => ({ deliveryId: match[1] }),
    handler: async ({ store, user, params }) => cancelDelivery(store, user, params.deliveryId),
  },
  {
    method: "GET",
    path: "/dashboard/summary",
    handler: async ({ store, user }) => dashboardSummary(store, user),
  },
  {
    method: "POST",
    path: "/demo/seed",
    handler: async ({ store, user, demoMode }) => {
      if (!demoMode) throw new HttpError(404, "NOT_FOUND", "That path does not exist.");
      return seedDemo(store, user);
    },
  },
  {
    method: "POST",
    path: "/demo/reset",
    handler: async ({ store, user, demoMode }) => {
      if (!demoMode) throw new HttpError(404, "NOT_FOUND", "That path does not exist.");
      return resetDemo(store, user);
    },
  },
];
