import test from "node:test";
import assert from "node:assert/strict";
import { diffSchemas } from "../src/diff.mjs";

test("detects compatible non-breaking additions", () => {
  const oldS = {
    type: "object",
    required: ["id"],
    properties: {
      id: { type: "string" },
      status: { enum: ["open"] },
    },
  };
  const newS = {
    type: "object",
    required: ["id"],
    properties: {
      id: { type: "string" },
      status: { enum: ["open", "closed"] },
      note: { type: "string" },
    },
  };
  const res = diffSchemas(oldS, newS);
  assert.equal(res.compatible, true);
  assert.equal(res.breaking.length, 0);
  assert.equal(res.nonBreaking.length, 2);
});

test("detects breaking removals, newly required fields, and tightened bounds", () => {
  const oldS = {
    type: "object",
    required: ["id"],
    properties: {
      id: { type: ["string", "integer"] },
      legacy: { type: "string" },
      count: { type: "integer", minimum: 0 },
    },
  };
  const newS = {
    type: "object",
    required: ["id", "count"],
    properties: {
      id: { type: "string" },
      count: { type: "integer", minimum: 1 },
    },
  };
  const res = diffSchemas(oldS, newS);
  assert.equal(res.compatible, false);
  const kinds = res.breaking.map((b) => b.kind);
  assert.ok(kinds.includes("type_narrowed"));
  assert.ok(kinds.includes("property_removed"));
  assert.ok(kinds.includes("required_added"));
  assert.ok(kinds.includes("minimum_tightened"));
});
