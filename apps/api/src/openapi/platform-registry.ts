import { OpenAPIRegistry, OpenApiGeneratorV31 } from '@asteasolutions/zod-to-openapi';

/** OpenAPI document of the platform (operator) API. Kept apart from the workspace API's. */
export const platformRegistry = new OpenAPIRegistry();

platformRegistry.registerComponent('securitySchemes', 'bearerAuth', {
  type: 'http',
  scheme: 'bearer',
  bearerFormat: 'JWT',
  description:
    'Operator access token from POST /auth/login/verify or POST /auth/refresh of the platform API.',
});

export function generatePlatformOpenApiDocument() {
  const generator = new OpenApiGeneratorV31(platformRegistry.definitions);
  return generator.generateDocument({
    openapi: '3.1.0',
    info: {
      title: 'LinenFlow platform API',
      version: '1.0.0',
      description:
        'Operator API of the LinenFlow platform console: workspaces, subscriptions, plans, ' +
        'support and platform health. Every call is authorised by operator role and audited.',
    },
    servers: [{ url: '/api/platform/v1' }],
  });
}
