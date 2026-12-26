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

export function validateSchema(schema, data, options = {}) {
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
