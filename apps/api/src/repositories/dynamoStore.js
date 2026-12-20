import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, GetCommand, QueryCommand, ScanCommand, TransactWriteCommand } from "@aws-sdk/lib-dynamodb";
import { ConditionFailed } from "./errors.js";
import { compileOp } from "./expressions.js";
import { INDEXES, PRIMARY_KEYS, TABLE_ENV } from "./keys.js";

export function createDynamoStore() {
  const tables = {};
  for (const [table, envName] of Object.entries(TABLE_ENV)) {
    const name = process.env[envName];
    if (!name) throw new Error(`Missing ${envName} for DynamoDB table '${table}'.`);
    tables[table] = name;
  }

  const doc = DynamoDBDocumentClient.from(
    new DynamoDBClient({ region: process.env.AWS_REGION || "ap-south-1" }),
    { marshallOptions: { removeUndefinedValues: true } },
  );

  return {
    async list(table) {
      const items = [];
      let startKey;
      do {
        const result = await doc.send(new ScanCommand({ TableName: tables[table], ExclusiveStartKey: startKey }));
        items.push(...(result.Items || []));
        startKey = result.LastEvaluatedKey;
      } while (startKey && items.length < 1000);
      return items;
    },
    async get(table, id) {
      const pk = PRIMARY_KEYS[table];
      const result = await doc.send(new GetCommand({ TableName: tables[table], Key: { [pk]: id } }));
      return result.Item || null;
    },
    async query({ table, index, pkAttr, pkValue }) {
      const expected = INDEXES[table]?.[index];
      if (!expected || expected !== pkAttr) {
        throw new Error(`Unknown index ${table}.${index} for ${pkAttr}.`);
      }
      const items = [];
      let startKey;
      do {
        const result = await doc.send(
          new QueryCommand({
            TableName: tables[table],
            IndexName: index,
            KeyConditionExpression: "#pk = :pk",
            ExpressionAttributeNames: { "#pk": pkAttr },
            ExpressionAttributeValues: { ":pk": pkValue },
            ExclusiveStartKey: startKey,
          }),
        );
        items.push(...(result.Items || []));
        startKey = result.LastEvaluatedKey;
      } while (startKey && items.length < 1000);
      return items;
    },
    async transact(ops) {
      if (!ops.length) return [];
      const items = ops.map((op) => compileOp(op, tables[op.table], PRIMARY_KEYS[op.table]));
      try {
        await doc.send(new TransactWriteCommand({ TransactItems: items }));
      } catch (error) {
        if (error.name === "TransactionCanceledException") {
          const reasons = error.CancellationReasons || [];
          const index = reasons.findIndex((reason) => reason.Code === "ConditionalCheckFailed");
          const op = ops[index] || ops[0];
          throw new ConditionFailed(op.failCode || "CONFLICT", op.failMessage || "The record changed.");
        }
        throw error;
      }
      return ops.map(() => null);
    },
  };
}
