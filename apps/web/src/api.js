const STORAGE_KEY = "blanket-run-user";
const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL || "/api").replace(/\/$/, "");
const AUTH_MODE = import.meta.env.VITE_AUTH_MODE || "demo";

export function storedUserId() {
  return localStorage.getItem(STORAGE_KEY) || "";
}

export function storeUserId(userId) {
  if (userId) localStorage.setItem(STORAGE_KEY, userId);
  else localStorage.removeItem(STORAGE_KEY);
}

export async function api(path, { method = "GET", body, userId } = {}) {
  const headers = { "content-type": "application/json" };
  if (AUTH_MODE === "cognito") {
    const { fetchAuthSession } = await import("aws-amplify/auth");
    const token = (await fetchAuthSession()).tokens?.accessToken?.toString();
    if (token) headers.authorization = `Bearer ${token}`;
  } else {
    headers["x-demo-user-id"] = userId ?? storedUserId();
  }
  const response = await fetch(`${API_BASE_URL}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(data?.error?.message || "Request failed.");
    error.code = data?.error?.code || "REQUEST_FAILED";
    error.status = response.status;
    throw error;
  }
  return data;
}
