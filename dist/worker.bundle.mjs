const FORMAT_CHECKS = {
  email: (v) => {
    if (v.length > 254) return false;
    const at = v.indexOf("@");
    if (at <= 0 || at !== v.lastIndexOf("@")) return false;
    const local = v.slice(0, at);
    const domain = v.slice(at + 1);
    if (!local || !domain || /\s/.test(local) || /\s/.test(domain)) return false;
    const dot = domain.lastIndexOf(".");
    return dot > 0 && dot < domain.length - 1;
  },
  uri: (v) => {
    try {
      const u = new URL(v);
      return Boolean(u.protocol);
    } catch {
      return false;
    }
  },
  uuid: (v) => /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(v),
  "date-time": (v) => !Number.isNaN(Date.parse(v)) && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/.test(v),
};

function getType(val) {
  if (val === null) return "null";
  if (Array.isArray(val)) return "array";
  if (typeof val === "number") return Number.isInteger(val) ? "integer" : "number";
  return typeof val;
}

function resolveRef(rootSchema, ref) {
  if (typeof ref !== "string" || !ref.startsWith("#/")) return null;
  const parts = ref.slice(2).split("/").map((p) => p.replace(/~1/g, "/").replace(/~0/g, "~"));
  let cur = rootSchema;
  for (const part of parts) {
    if (cur && typeof cur === "object" && part in cur) {
      cur = cur[part];
    } else {
      return null;
    }
  }
  return cur;
}

function deepEqual(a, b) {
  if (Object.is(a, b)) return true;
  if (typeof a !== typeof b || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) {
    return a.length === b.length && a.every((v, i) => deepEqual(v, b[i]));
  }
  if (typeof a === "object") {
    const ka = Object.keys(a);
    const kb = Object.keys(b);
    return ka.length === kb.length && ka.every((k) => Object.hasOwn(b, k) && deepEqual(a[k], b[k]));
  }
  return false;
}

function validateSchema(schema, data, options = {}) {
  const errors = [];
  const root = options.rootSchema || schema;
  const maxDepth = options.maxDepth ?? 32;

  function check(node, val, path, depth) {
    if (depth > maxDepth) {
      errors.push({ path, keyword: "maxDepth", message: `Exceeded max validation depth (${maxDepth})` });
      return;
    }
    if (!node || typeof node !== "object") return;

    if (node.$ref) {
      const target = resolveRef(root, node.$ref);
      if (!target) {
        errors.push({ path, keyword: "$ref", message: `Unresolved $ref: ${node.$ref}` });
        return;
      }
      check(target, val, path, depth + 1);
      return;
    }

    if (node.const !== undefined && !deepEqual(val, node.const)) {
      errors.push({ path, keyword: "const", message: `Expected constant value ${JSON.stringify(node.const)}` });
    }

    if (Array.isArray(node.enum) && !node.enum.some((item) => deepEqual(val, item))) {
      errors.push({ path, keyword: "enum", message: `Value must be one of ${JSON.stringify(node.enum)}` });
    }

    if (node.type !== undefined) {
      const allowed = Array.isArray(node.type) ? node.type : [node.type];
      const actual = getType(val);
      const matches = allowed.some((t) => t === actual || (t === "number" && actual === "integer"));
      if (!matches) {
        errors.push({ path, keyword: "type", message: `Expected ${allowed.join(" | ")}, got ${actual}` });
        return;
      }
    }

    if (typeof val === "string") {
      if (node.minLength !== undefined && val.length < node.minLength) {
        errors.push({ path, keyword: "minLength", message: `Length ${val.length} < minLength ${node.minLength}` });
      }
      if (node.maxLength !== undefined && val.length > node.maxLength) {
        errors.push({ path, keyword: "maxLength", message: `Length ${val.length} > maxLength ${node.maxLength}` });
      }
      if (typeof node.pattern === "string") {
        if (/(\+|\*|\{[^}]+\})\s*(\+|\*|\?|\{[^}]+\})/.test(node.pattern)) {
          errors.push({ path, keyword: "pattern", message: `Unsafe nested quantifier in pattern` });
        } else {
          try {
            const re = new RegExp(node.pattern);
            if (!re.test(val)) {
              errors.push({ path, keyword: "pattern", message: `String does not match pattern ${node.pattern}` });
            }
          } catch {
            errors.push({ path, keyword: "pattern", message: `Invalid regex pattern: ${node.pattern}` });
          }
        }
      }
      if (node.format && FORMAT_CHECKS[node.format] && !FORMAT_CHECKS[node.format](val)) {
        errors.push({ path, keyword: "format", message: `Invalid ${node.format} format` });
      }
    }

    if (typeof val === "number") {
      if (node.minimum !== undefined && val < node.minimum) {
        errors.push({ path, keyword: "minimum", message: `Value ${val} < minimum ${node.minimum}` });
      }
      if (node.maximum !== undefined && val > node.maximum) {
        errors.push({ path, keyword: "maximum", message: `Value ${val} > maximum ${node.maximum}` });
      }
    }

    if (Array.isArray(val)) {
      if (node.minItems !== undefined && val.length < node.minItems) {
        errors.push({ path, keyword: "minItems", message: `Array length ${val.length} < minItems ${node.minItems}` });
      }
      if (node.maxItems !== undefined && val.length > node.maxItems) {
        errors.push({ path, keyword: "maxItems", message: `Array length ${val.length} > maxItems ${node.maxItems}` });
      }
      if (node.items && typeof node.items === "object") {
        for (let i = 0; i < val.length; i++) {
          check(node.items, val[i], `${path}[${i}]`, depth + 1);
        }
      }
    }

    if (val && typeof val === "object" && !Array.isArray(val)) {
      if (Array.isArray(node.required)) {
        for (const reqKey of node.required) {
          if (!Object.hasOwn(val, reqKey)) {
            errors.push({ path: `${path}.${reqKey}`, keyword: "required", message: `Missing required property '${reqKey}'` });
          }
        }
      }
      const props = node.properties || {};
      for (const [k, v] of Object.entries(val)) {
        if (Object.hasOwn(props, k)) {
          check(props[k], v, `${path}.${k}`, depth + 1);
        } else if (node.additionalProperties === false) {
          errors.push({ path: `${path}.${k}`, keyword: "additionalProperties", message: `Unexpected property '${k}'` });
        } else if (node.additionalProperties && typeof node.additionalProperties === "object") {
          check(node.additionalProperties, v, `${path}.${k}`, depth + 1);
        }
      }
    }

    if (Array.isArray(node.allOf)) {
      for (const sub of node.allOf) {
        check(sub, val, path, depth + 1);
      }
    }

    if (Array.isArray(node.anyOf)) {
      const anyMatch = node.anyOf.some((sub) => validateSchema(sub, val, { rootSchema: root, maxDepth: maxDepth - depth }).valid);
      if (!anyMatch) {
        errors.push({ path, keyword: "anyOf", message: "Value did not match any schema in anyOf" });
      }
    }

    if (Array.isArray(node.oneOf)) {
      const matches = node.oneOf.filter((sub) => validateSchema(sub, val, { rootSchema: root, maxDepth: maxDepth - depth }).valid).length;
      if (matches !== 1) {
        errors.push({ path, keyword: "oneOf", message: `Expected exactly 1 match in oneOf, got ${matches}` });
      }
    }
  }

  check(schema, data, "$", 0);
  return { valid: errors.length === 0, errors };
}

function normalizeTypes(typeField) {
  if (!typeField) return [];
  return Array.isArray(typeField) ? typeField : [typeField];
}

function diffSchemas(oldSchema, newSchema, path = "$") {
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

const MAX_BODY_BYTES = 64 * 1024;
const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

function json(data, status = 200) {
  return new Response(JSON.stringify(data, null, 2), {
    status,
    headers: { "Content-Type": "application/json", ...CORS_HEADERS },
  });
}

async function readJsonBody(request) {
  const text = await request.text();
  if (new TextEncoder().encode(text).length > MAX_BODY_BYTES) {
    throw Object.assign(new Error("Payload exceeds 64KB limit"), { status: 413 });
  }
  try {
    return JSON.parse(text);
  } catch {
    throw Object.assign(new Error("Invalid JSON body"), { status: 400 });
  }
}

export default {
  async fetch(request) {
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    const url = new URL(request.url);
    const path = url.pathname;

    if (request.method === "GET" && (path === "/" || path === "/health")) {
      return json({
        service: "specguard",
        version: "0.1.0",
        status: "ok",
        endpoints: ["GET /health", "POST /validate", "POST /diff"],
      });
    }

    if (request.method === "POST" && path === "/validate") {
      try {
        const body = await readJsonBody(request);
        if (!body || typeof body !== "object" || !body.schema || !("data" in body)) {
          return json({ error: "Body must include 'schema' and 'data'" }, 400);
        }
        return json(validateSchema(body.schema, body.data));
      } catch (err) {
        return json({ error: err.message }, err.status || 400);
      }
    }

    if (request.method === "POST" && path === "/diff") {
      try {
        const body = await readJsonBody(request);
        if (!body || typeof body !== "object" || !body.oldSchema || !body.newSchema) {
          return json({ error: "Body must include 'oldSchema' and 'newSchema'" }, 400);
        }
        return json(diffSchemas(body.oldSchema, body.newSchema));
      } catch (err) {
        return json({ error: err.message }, err.status || 400);
      }
    }

    return json({ error: "Not found" }, 404);
  },
};
