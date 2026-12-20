export function compileOp(op, tableName, pkName) {
  const names = {};
  const values = {};
  const cache = new Map();
  let i = 0;
  const nameOf = (attr) => {
    if (!cache.has(attr)) {
      const key = `#a${i++}`;
      cache.set(attr, key);
      names[key] = attr;
    }
    return cache.get(attr);
  };
  const valueOf = (value) => {
    const key = `:v${i++}`;
    values[key] = value;
    return key;
  };

  const conditions = (op.condition || []).map((condition) => {
    const name = nameOf(condition.attr);
    if (condition.op === "exists") return `attribute_exists(${name})`;
    if (condition.op === "not_exists") return `attribute_not_exists(${name})`;
    return `${name} ${condition.op} ${valueOf(condition.value)}`;
  });

  const base = { TableName: tableName };
  if (conditions.length) base.ConditionExpression = conditions.join(" AND ");

  if (op.action === "put") {
    const item = { Put: { ...base, Item: op.item } };
    attach(item.Put, names, values);
    return item;
  }
  if (op.action === "delete") {
    const item = { Delete: { ...base, Key: { [pkName]: op.key } } };
    attach(item.Delete, names, values);
    return item;
  }

  const sets = [];
  for (const [attr, value] of Object.entries(op.set || {})) {
    sets.push(`${nameOf(attr)} = ${valueOf(value)}`);
  }
  for (const [attr, delta] of Object.entries(op.add || {})) {
    const name = nameOf(attr);
    sets.push(`${name} = ${name} + ${valueOf(delta)}`);
  }
  if (!sets.length) throw new Error("Update requires set or add.");
  const item = {
    Update: {
      ...base,
      Key: { [pkName]: op.key },
      UpdateExpression: `SET ${sets.join(", ")}`,
    },
  };
  attach(item.Update, names, values);
  return item;
}

function attach(target, names, values) {
  if (Object.keys(names).length) target.ExpressionAttributeNames = names;
  if (Object.keys(values).length) target.ExpressionAttributeValues = values;
}
