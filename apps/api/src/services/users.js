import { DEMO_USERS } from "../lib/constants.js";
import { AREAS } from "../lib/constants.js";
import { HttpError } from "../lib/http.js";
import { nowIso } from "../lib/time.js";
import { commit } from "./commit.js";

export async function ensureDemoUsers(store) {
  const now = nowIso();
  for (const user of DEMO_USERS) {
    const existing = await store.get("users", user.userId);
    await commit(store, [
      {
        action: "put",
        table: "users",
        item: {
          ...user,
          createdAt: existing?.createdAt || now,
          updatedAt: now,
        },
        failCode: "CONFLICT",
        failMessage: "Could not save the demo user.",
      },
    ]);
  }
}

export function listDemoIdentities() {
  return DEMO_USERS.map(({ userId, name, role, area, org }) => ({ userId, name, role, area, org }));
}

export async function ensureCognitoUser(store, claims) {
  const userId = claims.sub;
  if (typeof userId !== "string" || !userId) {
    throw new HttpError(401, "UNAUTHENTICATED", "The sign-in token has no user identity.");
  }
  const groupsClaim = claims["cognito:groups"];
  let groups = Array.isArray(groupsClaim) ? groupsClaim : [];
  if (typeof groupsClaim === "string") {
    try {
      const parsed = JSON.parse(groupsClaim);
      groups = Array.isArray(parsed) ? parsed : typeof parsed === "string" ? [parsed] : [];
    } catch {
      groups = groupsClaim.replace(/[\[\]"]/g, "").split(/[\s,]+/).filter(Boolean);
    }
  }
  const role = ["ADMIN", "DONOR", "SHELTER", "VOLUNTEER"].find((candidate) => groups.includes(candidate)) || "VOLUNTEER";
  const existing = await store.get("users", userId);
  if (existing) {
    const managedRole = ["ADMIN", "DONOR", "SHELTER", "VOLUNTEER"].includes(existing.role) ? existing.role : role;
    return { ...existing, role: existing.roleManaged === true ? managedRole : role };
  }

  const email = typeof claims.email === "string" ? claims.email : "";
  const displayName = typeof claims.name === "string" ? claims.name : email.split("@")[0] || "Volunteer";
  const defaults = {
    VOLUNTEER: "Independent volunteer",
    DONOR: "Collection centre · update profile",
    SHELTER: "Shelter · update profile",
    ADMIN: "Blanket Run",
  };
  const now = nowIso();
  const profile = {
    userId,
    name: displayName.slice(0, 100),
    email,
    role,
    area: AREAS.includes(claims["custom:area"]) ? claims["custom:area"] : AREAS[0],
    org: typeof claims["custom:org"] === "string" ? claims["custom:org"].slice(0, 120) : defaults[role],
    createdAt: now,
    updatedAt: now,
  };
  try {
    await commit(store, [{
      action: "put", table: "users", item: profile,
      condition: [{ attr: "userId", op: "not_exists" }],
      failCode: "CONFLICT", failMessage: "The user profile was created concurrently.",
    }]);
    return profile;
  } catch (error) {
    if (!(error instanceof HttpError) || error.status !== 409) throw error;
    const raced = await store.get("users", userId);
    if (!raced) throw error;
    const managedRole = ["ADMIN", "DONOR", "SHELTER", "VOLUNTEER"].includes(raced.role) ? raced.role : role;
    return { ...raced, role: raced.roleManaged === true ? managedRole : role };
  }
}
