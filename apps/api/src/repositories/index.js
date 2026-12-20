import path from "node:path";
import { fileURLToPath } from "node:url";
import { createFileStore } from "./fileStore.js";

const defaultFile = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../data/portfolio-demo.json");

export async function createStoreFromEnv() {
  if (process.env.DATA_STORE === "dynamodb") {
    const { createDynamoStore } = await import("./dynamoStore.js");
    return createDynamoStore();
  }
  return createFileStore(process.env.FILE_STORE_PATH || defaultFile);
}
