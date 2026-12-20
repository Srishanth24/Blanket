import { HttpError } from "../lib/http.js";
import { ConditionFailed } from "../repositories/errors.js";

export async function commit(store, ops) {
  try {
    return await store.transact(ops);
  } catch (error) {
    if (error instanceof ConditionFailed) {
      throw new HttpError(409, error.code, error.message);
    }
    throw error;
  }
}
