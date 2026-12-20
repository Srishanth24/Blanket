import http from "node:http";
import { createApi } from "../app.js";
import { createStoreFromEnv } from "../repositories/index.js";
import { seedDemo } from "../services/demo.js";
import { ensureDemoUsers } from "../services/users.js";

const port = Number(process.env.PORT || 8787);
const store = await createStoreFromEnv();
await ensureDemoUsers(store);
await seedDemo(store, await store.get("users", "usr_admin"));
const api = createApi(store);

const server = http.createServer(async (req, res) => {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const url = new URL(req.url || "/", "http://127.0.0.1");
  const query = Object.fromEntries(url.searchParams.entries());
  const result = await api.handle({
    method: req.method,
    path: url.pathname,
    headers: req.headers,
    query,
    body: Buffer.concat(chunks).toString("utf8"),
  });
  const origin = process.env.ALLOWED_ORIGIN || "*";
  res.writeHead(result.statusCode, {
    "content-type": "application/json",
    "access-control-allow-origin": origin,
    "access-control-allow-headers": "content-type,x-demo-user-id,idempotency-key",
    "access-control-allow-methods": "GET,POST,PATCH,OPTIONS",
  });
  res.end(result.statusCode === 204 ? "" : JSON.stringify(result.body ?? {}));
});

server.listen(port, "127.0.0.1", () => {
  const mode = process.env.DATA_STORE === "dynamodb" ? "DynamoDB" : "local file store";
  console.log(`Blanket Run API listening on http://127.0.0.1:${port} (${mode}, demo identity)`);
});
