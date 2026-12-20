import {
  AdminAddUserToGroupCommand,
  AdminListGroupsForUserCommand,
  AdminRemoveUserFromGroupCommand,
  CognitoIdentityProviderClient,
  ListUsersInGroupCommand,
} from "@aws-sdk/client-cognito-identity-provider";
import { HttpError } from "../lib/http.js";
import { nowIso } from "../lib/time.js";
import { commit } from "./commit.js";

const ASSIGNABLE_ROLES = ["VOLUNTEER", "DONOR", "SHELTER"];
let cognitoClient;

export async function listManagedUsers(store, { demoMode = false } = {}) {
  const users = await store.list("users");
  const currentRoles = demoMode ? null : await getCurrentRoles();
  return users
    .map(({ userId, name, email, role, org, createdAt }) => ({
      userId, name, email, role: currentRoles ? currentRoles.get(email?.toLowerCase()) || "VOLUNTEER" : role,
      org, createdAt,
    }))
    .sort((a, b) => (a.name || a.email || "").localeCompare(b.name || b.email || ""));
}

export async function changeManagedUserRole(store, userId, role, { demoMode = false } = {}) {
  if (!ASSIGNABLE_ROLES.includes(role)) {
    throw new HttpError(400, "VALIDATION_ERROR", "Choose Volunteer, Donor, or Shelter. Admin roles cannot be assigned here.");
  }
  const target = await store.get("users", userId);
  if (!target) throw new HttpError(404, "NOT_FOUND", "User account not found. Ask the user to sign in once first.");

  if (!demoMode) {
    if (!target.email) throw new HttpError(400, "VALIDATION_ERROR", "This user profile has no email address for Cognito.");
    const client = getCognitoClient();
    const userPoolId = process.env.COGNITO_USER_POOL_ID;
    const result = await client.send(new AdminListGroupsForUserCommand({ UserPoolId: userPoolId, Username: target.email }));
    const currentGroups = (result.Groups || []).map((group) => group.GroupName).filter(Boolean);
    if (currentGroups.includes("ADMIN")) {
      throw new HttpError(403, "FORBIDDEN", "Admin accounts cannot be changed from this screen.");
    }
    for (const groupName of currentGroups.filter((name) => ASSIGNABLE_ROLES.includes(name) && name !== role)) {
      await client.send(new AdminRemoveUserFromGroupCommand({ UserPoolId: userPoolId, Username: target.email, GroupName: groupName }));
    }
    if (!currentGroups.includes(role)) {
      await client.send(new AdminAddUserToGroupCommand({ UserPoolId: userPoolId, Username: target.email, GroupName: role }));
    }
  }

  const updated = { ...target, role, roleManaged: true, updatedAt: nowIso() };
  await commit(store, [{
    action: "put", table: "users", item: updated,
    condition: [{ attr: "userId", op: "exists" }], failCode: "CONFLICT",
    failMessage: "The user profile changed before the role could be saved.",
  }]);
  return { userId: updated.userId, name: updated.name, email: updated.email, role: updated.role, org: updated.org };
}

function getCognitoClient() {
  if (!process.env.COGNITO_USER_POOL_ID) {
    throw new HttpError(500, "CONFIGURATION_ERROR", "Cognito user management is not configured.");
  }
  cognitoClient ||= new CognitoIdentityProviderClient({ region: process.env.AWS_REGION || "ap-south-1" });
  return cognitoClient;
}

async function getCurrentRoles() {
  const client = getCognitoClient();
  const userPoolId = process.env.COGNITO_USER_POOL_ID;
  const roles = new Map();
  for (const groupName of ["ADMIN", "DONOR", "SHELTER", "VOLUNTEER"]) {
    let nextToken;
    do {
      const page = await client.send(new ListUsersInGroupCommand({ UserPoolId: userPoolId, GroupName: groupName, Limit: 60, NextToken: nextToken }));
      for (const user of page.Users || []) {
        const email = user.Attributes?.find((attribute) => attribute.Name === "email")?.Value || user.Username;
        const key = email?.toLowerCase();
        if (key && !roles.has(key)) roles.set(key, groupName);
      }
      nextToken = page.NextToken;
    } while (nextToken);
  }
  return roles;
}
