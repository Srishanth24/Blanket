import { createApi } from "./app.js";
import { createStoreFromEnv } from "./repositories/index.js";
import { ensureDemoUsers } from "./services/users.js";

let ready = null;

function getApi() {
  if (!ready) {
    ready = (async () => {
      try {
        const store = await createStoreFromEnv();
        if (process.env.DATA_STORE !== "dynamodb") await ensureDemoUsers(store);
        return createApi(store);
      } catch (error) {
        ready = null;
        throw error;
      }
    })();
  }
  return ready;
}

export const handler = async (event) => {
  let raw = event.body || "";
  if (event.isBase64Encoded && raw) raw = Buffer.from(raw, "base64").toString("utf8");
  const api = await getApi();
  const result = await api.handle({
    method: event.requestContext?.http?.method || "GET",
    path: event.rawPath || "/",
    headers: event.headers || {},
    query: event.queryStringParameters || {},
    body: raw,
    auth: event.requestContext?.authorizer?.jwt?.claims || null,
  });
  const origin = process.env.ALLOWED_ORIGIN || "*";
  return {
    statusCode: result.statusCode,
    headers: {
      "content-type": "application/json",
      "access-control-allow-origin": origin,
      "access-control-allow-headers": "content-type,x-demo-user-id,idempotency-key",
      "access-control-allow-methods": "GET,POST,PATCH,OPTIONS",
    },
    body: JSON.stringify(result.body ?? {}),
  };
};
