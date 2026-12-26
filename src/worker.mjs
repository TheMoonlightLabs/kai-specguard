import { validateSchema } from "./validator.mjs";
import { diffSchemas } from "./diff.mjs";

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
