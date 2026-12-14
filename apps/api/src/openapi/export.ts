/**
 * Writes the OpenAPI documents to docs/openapi.json (workspace API) and docs/platform-openapi.json
 * (platform console API). Run: pnpm --filter @linenflow/api openapi:export
 */
import { writeFileSync } from 'node:fs';

// Generating the document never touches the database; a placeholder URL satisfies config parsing.
process.env.DATABASE_URL ??= 'postgresql://openapi-export@127.0.0.1:5432/unused';

const { createApp } = await import('../app.js');
const { generateOpenApiDocument } = await import('./registry.js');
const { generatePlatformOpenApiDocument } = await import('./platform-registry.js');

createApp(); // registers all routes in the OpenAPI registry
const target = new URL('../../../../docs/openapi.json', import.meta.url);
writeFileSync(target, JSON.stringify(generateOpenApiDocument(), null, 2) + '\n');
console.log(`OpenAPI document written to ${target.pathname}`);
const platformTarget = new URL('../../../../docs/platform-openapi.json', import.meta.url);
writeFileSync(platformTarget, JSON.stringify(generatePlatformOpenApiDocument(), null, 2) + '\n');
console.log(`Platform OpenAPI document written to ${platformTarget.pathname}`);
process.exit(0);
