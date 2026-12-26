#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { validateSchema } from "../src/validator.mjs";
import { diffSchemas } from "../src/diff.mjs";

const [, , cmd, fileA, fileB] = process.argv;

function loadJson(path) {
  return JSON.parse(readFileSync(path, "utf8"));
}

if (!cmd || !fileA || !fileB || !["validate", "diff"].includes(cmd)) {
  console.error("Usage: specguard <validate|diff> <fileA.json> <fileB.json>");
  process.exit(2);
}

try {
  const a = loadJson(fileA);
  const b = loadJson(fileB);
  if (cmd === "validate") {
    const res = validateSchema(a, b);
    console.log(JSON.stringify(res, null, 2));
    process.exit(res.valid ? 0 : 1);
  } else {
    const res = diffSchemas(a, b);
    console.log(JSON.stringify(res, null, 2));
    process.exit(res.compatible ? 0 : 1);
  }
} catch (err) {
  console.error(`Error: ${err.message}`);
  process.exit(2);
}
