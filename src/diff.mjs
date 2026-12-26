function normalizeTypes(typeField) {
  if (!typeField) return [];
  return Array.isArray(typeField) ? typeField : [typeField];
}

export function diffSchemas(oldSchema, newSchema, path = "$") {
  const breaking = [];
  const nonBreaking = [];

  if (!oldSchema || !newSchema || typeof oldSchema !== "object" || typeof newSchema !== "object") {
    return { compatible: true, breaking, nonBreaking };
  }

  const oldTypes = normalizeTypes(oldSchema.type);
  const newTypes = normalizeTypes(newSchema.type);
  if (oldTypes.length > 0 && newTypes.length > 0) {
    const removedTypes = oldTypes.filter((t) => !newTypes.includes(t));
    if (removedTypes.length > 0) {
      breaking.push({ path, kind: "type_narrowed", message: `Removed allowed type(s): ${removedTypes.join(", ")}` });
    }
    const addedTypes = newTypes.filter((t) => !oldTypes.includes(t));
    if (addedTypes.length > 0) {
      nonBreaking.push({ path, kind: "type_widened", message: `Added allowed type(s): ${addedTypes.join(", ")}` });
    }
  }

  if (Array.isArray(oldSchema.enum) && Array.isArray(newSchema.enum)) {
    const removed = oldSchema.enum.filter((v) => !newSchema.enum.includes(v));
    if (removed.length > 0) {
      breaking.push({ path, kind: "enum_removed", message: `Removed enum value(s): ${JSON.stringify(removed)}` });
    }
    const added = newSchema.enum.filter((v) => !oldSchema.enum.includes(v));
    if (added.length > 0) {
      nonBreaking.push({ path, kind: "enum_added", message: `Added enum value(s): ${JSON.stringify(added)}` });
    }
  }

  if (newSchema.minimum !== undefined && (oldSchema.minimum === undefined || newSchema.minimum > oldSchema.minimum)) {
    breaking.push({ path, kind: "minimum_tightened", message: `minimum tightened to ${newSchema.minimum}` });
  }
  if (newSchema.maximum !== undefined && (oldSchema.maximum === undefined || newSchema.maximum < oldSchema.maximum)) {
    breaking.push({ path, kind: "maximum_tightened", message: `maximum tightened to ${newSchema.maximum}` });
  }
  if (newSchema.minLength !== undefined && (oldSchema.minLength === undefined || newSchema.minLength > oldSchema.minLength)) {
    breaking.push({ path, kind: "minLength_tightened", message: `minLength tightened to ${newSchema.minLength}` });
  }
  if (newSchema.maxLength !== undefined && (oldSchema.maxLength === undefined || newSchema.maxLength < oldSchema.maxLength)) {
    breaking.push({ path, kind: "maxLength_tightened", message: `maxLength tightened to ${newSchema.maxLength}` });
  }

  const oldReq = new Set(Array.isArray(oldSchema.required) ? oldSchema.required : []);
  const newReq = new Set(Array.isArray(newSchema.required) ? newSchema.required : []);
  for (const r of newReq) {
    if (!oldReq.has(r)) {
      breaking.push({ path: `${path}.${r}`, kind: "required_added", message: `Property '${r}' became required` });
    }
  }
  for (const r of oldReq) {
    if (!newReq.has(r)) {
      nonBreaking.push({ path: `${path}.${r}`, kind: "required_removed", message: `Property '${r}' is no longer required` });
    }
  }

  const oldProps = oldSchema.properties || {};
  const newProps = newSchema.properties || {};
  for (const [k, oldProp] of Object.entries(oldProps)) {
    if (!Object.hasOwn(newProps, k)) {
      breaking.push({ path: `${path}.${k}`, kind: "property_removed", message: `Property '${k}' was removed` });
    } else {
      const sub = diffSchemas(oldProp, newProps[k], `${path}.${k}`);
      breaking.push(...sub.breaking);
      nonBreaking.push(...sub.nonBreaking);
    }
  }
  for (const k of Object.keys(newProps)) {
    if (!Object.hasOwn(oldProps, k)) {
      nonBreaking.push({ path: `${path}.${k}`, kind: "property_added", message: `Optional/new property '${k}' added` });
    }
  }

  if (oldSchema.items && newSchema.items) {
    const sub = diffSchemas(oldSchema.items, newSchema.items, `${path}[]`);
    breaking.push(...sub.breaking);
    nonBreaking.push(...sub.nonBreaking);
  }

  return {
    compatible: breaking.length === 0,
    breaking,
    nonBreaking,
  };
}
