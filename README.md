# hono-standard-openapi

Define a Hono route once to validate incoming requests, infer handler types, and generate an
OpenAPI document. Use your preferred [schema library](#choose-a-schema-library).

[Quickstart](#quickstart) · [Validation](#request-validation) · [Routes](#organize-routes) · [OpenAPI](#publish-your-openapi-document) · [Guides](#guides)

## Quickstart

Install Hono and the package alongside Zod for this example.

```sh
pnpm add hono @kamaalio/hono-standard-openapi zod
```

The package supports Hono 4.11.2 and later in the 4.x line, as well as Hono 5.
Hono 5 ships as ESM and requires Node.js 22.12 or later when running on Node.js.

Save this as `app.mjs`. It serves a card by ID and publishes the OpenAPI 3.1 document at
`/openapi.json`.

```js
import { createRoute, StandardOpenAPIHono } from '@kamaalio/hono-standard-openapi';
import { z } from 'zod';

const Card = z.object({ id: z.string(), name: z.string() }).meta({ $id: 'Card' });

const getCard = createRoute({
  method: 'get',
  path: '/cards/{cardId}',
  request: { params: z.object({ cardId: z.string().regex(/^card-[0-9]+$/) }) },
  responses: {
    200: {
      description: 'A card',
      content: { 'application/json': { schema: Card } },
    },
  },
});

const app = new StandardOpenAPIHono();

app.openapi(getCard, c => {
  const { cardId } = c.req.valid('param');

  return c.json({ id: cardId, name: 'Luffy' }, 200);
});

const config = {
  openapi: '3.1.1',
  info: { title: 'Cards API', version: '1.0.0' },
};

app.doc('/openapi.json', config);

export default app;
```

### Try it without starting a server

Run this from the same directory with Node.js. Hono's `app.request()` calls the app directly.

```sh
node --input-type=module <<'JS'
import app from './app.mjs';

const card = await app.request('/cards/card-1');
console.log(card.status, await card.json()); // 200 { id: 'card-1', name: 'Luffy' }

const invalid = await app.request('/cards/abc');
console.log(invalid.status); // 400

const spec = await app.request('/openapi.json');
console.log(Object.keys((await spec.json()).paths)); // [ '/cards/{cardId}' ]
JS
```

The `{cardId}` placeholder matches the key in `request.params`. Read it with
`c.req.valid('param')` (singular) after validation. The `$id` on `Card` gives the response a
reusable schema at `#/components/schemas/Card`.

To try the route in a browser, start the [Cards API with Scalar](./examples/cards-api/README.md).

## Choose a schema library

All of these libraries validate requests and generate OpenAPI schemas. Follow the setup link
for your library if you want to swap out Zod.

| Library                      | Setup                                                                                                          | Named components | Response schema describes |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------- | ---------------- | ------------------------- |
| [Zod](./docs/zod.md)         | Use Zod directly, or see [Mini](./docs/zod.md#zod-mini) and [compiled schemas](./docs/zod.md#compiled-schemas) | Yes              | Output                    |
| [ArkType](./docs/arktype.md) | Use native JSON Schema                                                                                         | Yes              | Output                    |
| [Valibot](./docs/valibot.md) | Wrap with `toStandardJsonSchema()`                                                                             | Yes              | Input                     |
| [Sury](./docs/sury.md)       | Call `S.enableStandardJSONSchema()`                                                                            | Inline only      | Input                     |
| [VineJS](./docs/vinejs.md)   | Use a compiled validator                                                                                       | Inline only      | Input                     |

If validation converts a string to a number, an input schema documents a string and an output
schema documents a number. For libraries that describe the input, use a separate response
schema matching the JSON your handler sends.

All listed libraries support OpenAPI 3.0 with `version: '3.0'`. ArkType requires v3 for this option.
The default is `version: '3.1'`.

## Request validation

### Add middleware to a route

Set `middleware` on the route to run one Hono middleware function, or an array of them, before
this route's request validation and handler. It affects serving the route only; it is not included
in the OpenAPI document.

```ts
const getCard = createRoute({
  method: 'get',
  path: '/cards/{cardId}',
  middleware: [
    async (c, next) => {
      if (c.req.header('authorization') == null) return c.json({ message: 'Unauthorized' }, 401);

      await next();
    },
  ],
  request: { params: z.object({ cardId: z.string() }) },
  responses: {
    200: { description: 'A card' },
    401: { description: 'Unauthorized' },
  },
});
```

### Handle validation errors

Request errors follow [`@hono/standard-validator`](https://www.npmjs.com/package/@hono/standard-validator).
Failures return its standard `400` JSON body with `success: false`, the raw `data`, and an `error`
array. With `validationOptions` configured, header failures return empty data and a generic `Invalid headers` error to protect credentials. Hooks still receive the full validation result.

Header schema property names must be lowercase because Hono normalizes request headers. Set
`defaultHook` on the app to return your own error shape consistently across routes:

```ts
const app = new StandardOpenAPIHono({
  defaultHook: (result, c) =>
    result.success ? undefined : c.json({ code: 'INVALID_REQUEST', message: 'Invalid request' }, 400),
});
```

Document that `400` response in each route when it is part of your API contract.

### Pass options to Standard Schema validation

Use `validationOptions` to supply request-specific options after middleware runs. The callback runs for each validation target. Mounted routers inherit the nearest callback unless they define their own.

```ts
const app = new StandardOpenAPIHono<{ Variables: { locale: string } }>({
  validationOptions: c => ({ libraryOptions: { locale: c.get('locale') } }),
});
```

Your schema decides how to interpret these values. Returning `undefined` passes no options to the schema. Document generation has its own `libraryOptions` in the second argument to `getOpenAPIDocument`.

## Organize routes

### Mount routers under a prefix

Register OpenAPI routes on a child app, then mount it with `route()`:

```ts
const cards = new StandardOpenAPIHono();
cards.openapi(getCard, c => c.json({ id: c.req.valid('param').cardId, name: 'Luffy' }, 200));

const app = new StandardOpenAPIHono();
app.route('/api', cards);
```

The parent serves and documents `/api/cards/{cardId}`. Nested `route()` calls combine their prefixes.
`basePath()` uses Hono's inherited behavior and returns a plain Hono app. Replace
`app.basePath('/api').openapi(...)` with a child `StandardOpenAPIHono` mounted through `app.route('/api', child)`.

### Define a reusable route

Use `defineOpenAPIRoute` to keep a route, its typed handler, and an optional validation hook in one
value. This is useful when route definitions live in separate modules. Register one or more
definitions with `app.openapiRoutes()`:

```ts
import { createRoute, defineOpenAPIRoute, StandardOpenAPIHono } from '@kamaalio/hono-standard-openapi';

export const getHealth = defineOpenAPIRoute({
  route: createRoute({
    method: 'get',
    path: '/health',
    responses: { 200: { description: 'The service is healthy' } },
  }),
  handler: c => c.json({ status: 'ok' }, 200),
});

const app = new StandardOpenAPIHono();
app.openapiRoutes([getHealth]);
```

When your handler needs application context variables, create a factory with your environment type.
The factory infers each route's request and response types, so you do not need to supply `typeof route`:

```ts
interface AppEnv {
  Variables: { userId: string };
}

const defineRoute = defineOpenAPIRoute<AppEnv>();

const getCurrentUser = defineRoute({
  route: createRoute({
    method: 'get',
    path: '/me',
    responses: { 200: { description: 'The authenticated user' } },
  }),
  handler: c => c.json({ userId: c.get('userId') }, 200),
});

new StandardOpenAPIHono<AppEnv>().openapiRoutes([getCurrentUser]);
```

Existing direct calls, including `defineOpenAPIRoute<AppEnv, typeof route>({ route, handler })`,
remain supported. Calling the factory returns the supplied definition object unchanged.

## Publish your OpenAPI document

Once your Hono app is running, point Swagger UI, Scalar, or a code generator at
`/openapi.json`. To generate the same document without an HTTP request, use
`app.getOpenAPIDocument(config)` with the configuration from the [quickstart](#quickstart).

### Publish different documents from one router

Attach application metadata to a route and select operations before their schemas are converted.
For example, with a public status route already registered, add an internal diagnostics endpoint.

```ts
const diagnostics = createRoute({
  method: 'get',
  path: '/diagnostics',
  metadata: { audience: 'internal' },
  responses: { 200: { description: 'Diagnostics' } },
});

app.openapi(diagnostics, c => c.json({ healthy: true }));

const publicDocs = app.documents(config, {
  formats: ['json', 'yaml'],
  generatorOptions: {
    includeRoute: ({ metadata = {} }) => !('audience' in metadata) || metadata.audience !== 'internal',
  },
});
const internalDocs = app.documents(config);

publicDocs.mount(app, '/public/openapi');
const internalJson = await internalDocs.render('json');
```

The predicate receives the mounted path and HTTP method. You can also pass it directly in
the options for `app.getOpenAPIDocument(config, options)` or `app.doc(path, config, options)`.
Metadata stays out of both documents. Hidden routes stay hidden, and explicitly registered
components remain available. Filtering only affects documentation. Use middleware to restrict access.

### Add response examples

Replace the quickstart route’s `responses` block with this one to show a sample payload alongside the schema.

```ts
responses: {
  200: {
    description: 'A card',
    content: {
      'application/json': {
        schema: Card,
        example: { id: 'card-1', name: 'Luffy' },
      },
    },
  },
},
```

The generated document puts it at
`paths./cards/{cardId}.get.responses.200.content.application/json.example`.

### Publish JSON and YAML

Install `js-yaml` for YAML output. JSON works without it.

```ts
const documents = app.documents(config, {
  formats: ['json', 'yaml'],
  schemaMetadata: { Card: { description: 'A collectible card.' } },
});

documents.mount(app, '/openapi', { aliases: ['/spec'] });
const yaml = await documents.render('yaml');
```

Both `/openapi.yaml` and `/spec.yaml` serve the same YAML as the static export.
Omit `formats` to serve JSON only.

## Guides

### Common tasks

- [Run the Cards API](./examples/cards-api/README.md) and explore it in Scalar.
- [Troubleshoot validation and OpenAPI generation](./docs/troubleshooting.md).
- [Compose schemas](./docs/composing-schemas.md) to combine validators, describe nested records, or preserve a named response.
- [Stream JSON responses](./docs/streaming.md) from an async iterable or a stream of encoded bytes.
- [Write plugins](./docs/plugins.md) to adapt schemas, transform responses, or customize validation.
- [Version an API with `@kamaalio/api-versioning`](https://github.com/kamaal111/api-versioning#hono-standard-openapi) to publish a document for each version.

### Schema libraries

- [Zod](./docs/zod.md) including Mini and compiled schemas
- [ArkType](./docs/arktype.md) with component metadata
- [Valibot](./docs/valibot.md) with the JSON Schema converter
- [Sury](./docs/sury.md) with the Standard JSON Schema extension
- [VineJS](./docs/vinejs.md) with compiled validators
