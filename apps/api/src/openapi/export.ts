/** Writes the OpenAPI document to docs/openapi.json (run: pnpm --filter @linenflow/api openapi:export). */
import { writeFileSync } from 'node:fs';

// Generating the document never touches the database; a placeholder URL satisfies config parsing.
process.env.DATABASE_URL ??= 'postgresql://openapi-export@127.0.0.1:5432/unused';

const { createApp } = await import('../app.js');
const { generateOpenApiDocument } = await import('./registry.js');

createApp(); // registers all routes in the OpenAPI registry
const target = new URL('../../../../docs/openapi.json', import.meta.url);
writeFileSync(target, JSON.stringify(generateOpenApiDocument(), null, 2) + '\n');
console.log(`OpenAPI document written to ${target.pathname}`);
process.exit(0);
