import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import path from "node:path";
import { ConditionFailed } from "./errors.js";
import { PRIMARY_KEYS } from "./keys.js";

function emptyState() {
  return { users: {}, inventory: {}, requests: {}, deliveries: {} };
}

function passes(item, conditions = []) {
  return conditions.every((condition) => {
    if (condition.op === "exists") return item != null && item[condition.attr] != null;
    if (condition.op === "not_exists") return item == null || item[condition.attr] == null;
    if (item == null) return false;
    if (condition.op === ">=") return item[condition.attr] >= condition.value;
    if (condition.op === ">") return item[condition.attr] > condition.value;
    if (condition.op === "=") return item[condition.attr] === condition.value;
    if (condition.op === "<>") return item[condition.attr] !== condition.value;
    return false;
  });
}

export function createFileStore(filePath) {
  let state = emptyState();
  if (existsSync(filePath)) {
    const saved = JSON.parse(readFileSync(filePath, "utf8"));
    state = { ...emptyState(), ...saved };
  }

  let tail = Promise.resolve();
  function exclusive(fn) {
    const run = tail.then(() => fn());
    tail = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  function persist() {
    mkdirSync(path.dirname(filePath), { recursive: true });
    writeFileSync(filePath, JSON.stringify(state, null, 2));
  }

  function apply(op) {
    const pk = PRIMARY_KEYS[op.table];
    const id = op.action === "put" ? op.item[pk] : op.key;
    const table = state[op.table];
    const existing = table[id] ? structuredClone(table[id]) : null;
    const fail = () => new ConditionFailed(op.failCode || "CONFLICT", op.failMessage || "The record changed.");

    if (op.action === "put") {
      if (op.condition?.length && !passes(existing, op.condition)) throw fail();
      table[id] = structuredClone(op.item);
      return structuredClone(table[id]);
    }
    if (op.action === "delete") {
      if (!existing || (op.condition?.length && !passes(existing, op.condition))) throw fail();
      delete table[id];
      return null;
    }
    if (!existing || !passes(existing, op.condition)) throw fail();
    const next = { ...existing };
    for (const [key, value] of Object.entries(op.set || {})) next[key] = value;
    for (const [key, delta] of Object.entries(op.add || {})) next[key] = (next[key] ?? 0) + delta;
    table[id] = next;
    return structuredClone(next);
  }

  return {
    async list(table) {
      return exclusive(() => Object.values(state[table]).map((item) => structuredClone(item)));
    },
    async get(table, id) {
      return exclusive(() => (state[table][id] ? structuredClone(state[table][id]) : null));
    },
    async query({ table, pkAttr, pkValue }) {
      return exclusive(() =>
        Object.values(state[table])
          .filter((item) => item[pkAttr] === pkValue)
          .map((item) => structuredClone(item)),
      );
    },
    async transact(ops) {
      return exclusive(() => {
        const snapshot = structuredClone(state);
        try {
          const results = ops.map((op) => apply(op));
          persist();
          return results;
        } catch (error) {
          state = snapshot;
          throw error;
        }
      });
    },
  };
}
