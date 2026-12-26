# specguard

Zero-dependency JSON Schema validator and breaking-change diff checker for Node.js 22 and Cloudflare Workers.

## Features
- **Validator (`validateSchema`)**: Supports `type`, `required`, `properties`, `additionalProperties`, `items`, `enum`, `const`, `minimum`/`maximum`, `minLength`/`maxLength`, `pattern` (with ReDoS guard), `format` (`email`, `uri`, `uuid`, `date-time`), `allOf`, `anyOf`, `oneOf`, and local `$ref`.
- **Breaking-Change Diff (`diffSchemas`)**: Detects removed properties, newly required fields, narrowed types, removed enum values, and tightened numeric/string bounds.
- **CLI**: `specguard validate <schema.json> <data.json>` and `specguard diff <old.json> <new.json>`.
- **Cloudflare Worker**: `GET /health`, `POST /validate`, `POST /diff`.

## Quickstart
```bash
npm test
node ./bin/specguard.mjs validate schema.json data.json
node ./bin/specguard.mjs diff old-schema.json new-schema.json
```
