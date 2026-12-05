/** Writes the OpenAPI document to docs/openapi.json (run: pnpm --filter @linenflow/api openapi:export). */
import { writeFileSync } from 'node:fs';
import { createApp } from '../app.js';
import { generateOpenApiDocument } from './registry.js';

createApp(); // registers all routes in the OpenAPI registry
const target = new URL('../../../../docs/openapi.json', import.meta.url);
writeFileSync(target, JSON.stringify(generateOpenApiDocument(), null, 2) + '\n');
console.log(`OpenAPI document written to ${target.pathname}`);
process.exit(0);
