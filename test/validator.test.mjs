import test from "node:test";
import assert from "node:assert/strict";
import { validateSchema } from "../src/validator.mjs";

test("validates object with required properties and formats", () => {
  const schema = {
    type: "object",
    required: ["id", "email"],
    additionalProperties: false,
    properties: {
      id: { type: "string", format: "uuid" },
      email: { type: "string", format: "email" },
      age: { type: "integer", minimum: 0, maximum: 150 },
    },
  };
  const ok = validateSchema(schema, {
    id: "550e8400-e29b-41d4-a716-446655440000",
    email: "kai@moonlightlabs.dev",
    age: 30,
  });
  assert.equal(ok.valid, true);
  assert.equal(ok.errors.length, 0);

  const bad = validateSchema(schema, {
    id: "not-a-uuid",
    email: "bad-email",
    extra: true,
  });
  assert.equal(bad.valid, false);
  assert.equal(bad.errors.length, 3);
});

test("supports $ref, enum, oneOf, and arrays", () => {
  const schema = {
    $defs: {
      tag: { type: "string", minLength: 2, maxLength: 10 },
    },
    type: "object",
    properties: {
      role: { enum: ["admin", "member"] },
      tags: { type: "array", minItems: 1, items: { $ref: "#/$defs/tag" } },
      mode: { oneOf: [{ type: "integer" }, { type: "string" }] },
    },
  };
  assert.equal(
    validateSchema(schema, { role: "member", tags: ["oss"], mode: 1 }).valid,
    true
  );
  assert.equal(
    validateSchema(schema, { role: "guest", tags: ["x"], mode: true }).valid,
    false
  );
});
