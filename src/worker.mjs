import { validateSchema } from "./validator.mjs";
import { diffSchemas } from "./diff.mjs";
import { build402Response, verifySignedApiKey, verifyX402Payment } from "./paygate.mjs";

const MAX_BODY_BYTES = 64 * 1024;
const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-API-Key, PAYMENT-SIGNATURE, X-PAYMENT",
};

const DEFAULT_PAY_TO = "0x000000000000000000000000000000000000dEaD";
const DEFAULT_NETWORK = "eip155:84532";
const BASE_SEPOLIA_USDC = "0x036CbD53842c5426634e7929541eC2318f3dCF7e";
const BATCH_DIFF_PRICE_ATOMIC = "2000"; // $0.002 USDC

function json(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data, null, 2), {
    status,
    headers: { "Content-Type": "application/json", ...CORS_HEADERS, ...extraHeaders },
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
  async fetch(request, env = {}) {
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    const url = new URL(request.url);
    const path = url.pathname;

    if (request.method === "GET" && path === "/.well-known/x402") {
      return json({
        x402Version: 2,
        service: "specguard",
        version: "0.2.0",
        facilitator: env.X402_FACILITATOR_URL || "https://x402.org/facilitator",
        network: env.X402_NETWORK || DEFAULT_NETWORK,
        payTo: env.X402_PAY_TO || DEFAULT_PAY_TO,
        endpoints: [
          {
            method: "POST",
            path: "/v1/batch-diff",
            priceUsd: "0.002",
            usdcAtomic: BATCH_DIFF_PRICE_ATOMIC,
            description: "Batch JSON-Schema breaking-change diff (1..10 schema pairs)",
          },
        ],
      });
    }

    if (request.method === "GET" && (path === "/" || path === "/health")) {
      return json({
        service: "specguard",
        version: "0.2.0",
        status: "ok",
        endpoints: [
          "GET /health",
          "POST /validate (free)",
          "POST /diff (free)",
          "GET /.well-known/x402",
          "POST /v1/batch-diff ($0.002 USDC via x402 or Stripe Bearer API key)",
        ],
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

    if (request.method === "POST" && path === "/v1/batch-diff") {
      const payTo = env.X402_PAY_TO || DEFAULT_PAY_TO;
      const network = env.X402_NETWORK || DEFAULT_NETWORK;
      const asset = env.X402_ASSET || BASE_SEPOLIA_USDC;
      const requirements = {
        scheme: "exact",
        network,
        amount: BATCH_DIFF_PRICE_ATOMIC,
        asset,
        payTo,
        maxTimeoutSeconds: 60,
        resource: url.toString(),
        description: "Batch JSON-Schema breaking-change diff (1..10 schema pairs)",
      };

      let rail = null;
      const auth = request.headers.get("Authorization");
      const apiKey = auth?.toLowerCase().startsWith("bearer ") ? auth.slice(7).trim() : request.headers.get("X-API-Key");
      if (apiKey && env.PAYGATE_API_KEY_SECRET) {
        const verified = await verifySignedApiKey(apiKey, env.PAYGATE_API_KEY_SECRET);
        if (verified.ok) rail = "stripe";
      }
      if (!rail) {
        const x402 = await verifyX402Payment({ request, env, requirements });
        if (!x402.present) {
          return build402Response({ resource: url.toString(), description: requirements.description, payTo, network, amountAtomic: BATCH_DIFF_PRICE_ATOMIC, asset });
        }
        if (!x402.ok) {
          return build402Response({ resource: url.toString(), description: requirements.description, payTo, network, amountAtomic: BATCH_DIFF_PRICE_ATOMIC, asset, error: x402.error });
        }
        rail = "x402";
      }

      try {
        const body = await readJsonBody(request);
        const pairs = body?.pairs;
        if (!Array.isArray(pairs) || pairs.length === 0 || pairs.length > 10) {
          return json({ error: "Provide 1..10 schema pairs in { pairs: [{ name?, oldSchema, newSchema }] }" }, 400);
        }
        const results = pairs.map((p, idx) => {
          if (!p || typeof p !== "object" || !p.oldSchema || !p.newSchema) {
            return { name: String(p?.name || `pair_${idx}`), ok: false, error: "Missing oldSchema or newSchema" };
          }
          return { name: String(p.name || `pair_${idx}`).slice(0, 64), ok: true, ...diffSchemas(p.oldSchema, p.newSchema) };
        });
        return json({ ok: true, count: results.length, results }, 200, { "X-Paygate-Rail": rail });
      } catch (err) {
        return json({ error: err.message }, err.status || 400);
      }
    }

    return json({ error: "Not found" }, 404);
  },
};
