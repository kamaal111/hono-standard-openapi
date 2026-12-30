# hono-standard-openapi

Generate OpenAPI 3.1 documents from Hono routes written with any Standard Schema-compatible
validator. Routes validate requests, infer handler types, and generate a matching OpenAPI document.

## Index

- [Installation](#installation)
- [Schema-library support](#schema-library-support)
- [Set up a route](#set-up-a-route)
- [Mount routers under a prefix](#mount-routers-under-a-prefix)
- [Define a reusable route](#define-a-reusable-route)
- [Add middleware to a route](#add-middleware-to-a-route)
- [Add response examples](#add-response-examples)
- [Handle validation errors](#handle-validation-errors)
- [Read the OpenAPI document](#read-the-openapi-document)
- [Plugins](#plugins)
- [Composing schemas](./docs/composing-schemas.md)
- [Using ArkType](./docs/arktype.md)
- [Using Zod](./docs/zod.md)
- [Using Valibot](./docs/valibot.md)
- [Using Sury](./docs/sury.md)
- [Using VineJS](./docs/vinejs.md)

## Installation

```sh
pnpm add hono @kamaalio/hono-standard-openapi
```

The package supports Hono 4.11.2 and later in the 4.x line, as well as Hono 5.
Hono 5 ships as ESM and requires Node.js 22.12 or later when running on Node.js.

Install one supported schema library as well. The examples below use Zod:

```sh
pnpm add zod
```

## Schema-library support

The libraries below are supported for request validation and OpenAPI generation.

| Library                                          | Request validation | OpenAPI schemas | Named components                | `openapi-3.0` documents | Responses show transforms              |
| ------------------------------------------------ | ------------------ | --------------- | ------------------------------- | ----------------------- | -------------------------------------- |
| [ArkType](./docs/arktype.md)                     | ✅                 | ✅              | ✅                              | ✅ in ArkType 3         | ✅                                     |
| [Zod](./docs/zod.md)                             | ✅                 | ✅              | ✅                              | ✅                      | ✅                                     |
| [Zod Mini](./docs/zod.md#zod-mini)               | ✅                 | ✅              | ✅                              | ✅                      | ✅                                     |
| [Zod (compiled)](./docs/zod.md#compiled-schemas) | ✅                 | ✅              | ✅                              | ✅                      | ✅                                     |
| [Valibot](./docs/valibot.md)                     | ✅                 | ✅              | ✅                              | ✅                      | ❌ — shows the value before validation |
| [Sury](./docs/sury.md)                           | ✅                 | ✅              | ❌ — schemas are emitted inline | ✅                      | ❌ — shows the value before validation |
| [VineJS](./docs/vinejs.md)                       | ✅                 | ✅              | ❌ — schemas are emitted inline | ✅                      | ❌ — shows the value before validation |

`openapi-3.0` documents: can the library generate a `version: '3.0'` document, or only the default
`version: '3.1'`?

Responses show transforms: some schemas change a value during validation — coercing a string to a
number, applying a default. This says whether the response schema in the generated document
matches what your handler actually returns (✅), or still describes the value as it looked before
validation (❌).

## Set up a route

Define the request and response schemas, describe the route with `createRoute`, then register it
with `app.openapi()`. The handler receives validated values through `c.req.valid()`.

```ts
import { createRoute, StandardOpenAPIHono } from '@kamaalio/hono-standard-openapi';
import { z } from 'zod';

const Card = z.object({ id: z.string(), name: z.string() }).meta({ $id: 'Card' });

const getCard = createRoute({
  method: 'get',
  path: '/cards/{cardId}',
  request: { params: z.object({ cardId: z.string() }) },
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
```

Use `$id` once to make a schema a reusable OpenAPI component. The generated response then refers
to `#/components/schemas/Card`. See the guides for nested components, multiple responses, errors,
ArkType metadata, and the Valibot converter setup.

## Mount routers under a prefix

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

## Define a reusable route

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

## Add middleware to a route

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

## Add response examples

Put an OpenAPI `example` next to a response media type. This is independent of the schema library,
so it works with ArkType, Zod, Valibot, Sury, and every other supported Standard Schema library:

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

## Pass options to Standard Schema validation

Use `validationOptions` to supply request-specific options after middleware runs. The callback runs for each validation target. Mounted routers inherit the nearest callback unless they define their own.

```ts
const app = new StandardOpenAPIHono<{ Variables: { locale: string } }>({
  validationOptions: c => ({ libraryOptions: { locale: c.get('locale') } }),
});
```

Your schema decides how to interpret these values. Returning `undefined` passes no options to the schema. Document generation has its own `libraryOptions` in the second argument to `getOpenAPIDocument`.

## Handle validation errors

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

## Read the OpenAPI document

Add `app.doc()` after registering routes. It serves the generated OpenAPI 3.1 JSON at the path you
choose:

```ts
app.doc('/openapi.json', {
  openapi: '3.1.1',
  info: { title: 'Cards API', version: '1.0.0' },
});

export default app;
```

With the app running, retrieve the specification from `GET /openapi.json`:

```sh
curl http://localhost:3000/openapi.json
```

Use that JSON endpoint as the input to Swagger UI, Scalar, or an OpenAPI code generator. For code
that needs the document directly, call `app.getOpenAPIDocument(config)` with the same configuration.

### Publish JSON and YAML

Install `js-yaml` for YAML output. JSON works without it.

```ts
const documents = app.documents(
  { openapi: '3.1.1', info: { title: 'Users', version: '1' } },
  {
    formats: ['json', 'yaml'],
    schemaMetadata: { User: { description: 'A registered user.' } },
  },
);

documents.mount(app, '/openapi', { aliases: ['/spec'] });
const yaml = await documents.render('yaml');
```

Both `/openapi.yaml` and `/spec.yaml` serve the same YAML as the static export.
Omit `formats` to serve JSON only.

### Stream JSON

```ts
import { jsonStream } from '@kamaalio/hono-standard-openapi';

const users = jsonStream(UsersSchema);
const content = { 'application/json': { schema: users.schema } };

app.openapi({ method: 'get', path: '/users', responses: { 200: { description: 'Users', content } } }, () =>
  users.send(encodeUsers(), 200),
);
```

The producer returns a `ReadableStream<Uint8Array>` of complete UTF-8 JSON. The router documents the schema and sends the bytes without buffering.

## Plugins

Use `transformSchema` for individual request inputs and successful JSON responses. It runs after `transformRoute` on each plugin. The context includes the route method, path, direction and target. Responses also include the status and `streaming` flag.

```ts
const plugin: OpenAPIPlugin = {
  name: 'public-users',
  transformSchema(schema, context) {
    return context.direction === 'response' && schema === User ? PublicUser : schema;
  },
  transformResponse(schema) {
    if (schema === PublicUser) return value => PublicUser.parse(value);
  },
};
```

Return a converter only when needed. Other responses keep their original bytes. Streams, errors and non-JSON bodies bypass conversion. A converter may return a replacement `Response`.

Use `transformRoute` to replace request or response schemas before validation and documentation.
Return a copy so a shared child keeps its original contract on other mounts.

```ts
const app = new StandardOpenAPIHono({
  plugins: [
    {
      name: 'search',
      transformRoute(route) {
        if (route.request?.query !== searchQuery) return route;
        return { ...route, request: { ...route.request, query: localizedSearchQuery } };
      },
    },
  ],
});
```

Keep the types used by the handler compatible with the original route.

Use `middleware` for every request, `routeMiddleware` to select handlers at registration, and `validationOptions` to pass request data to Standard Schema.

```ts
import { StandardOpenAPIHono, type OpenAPIPlugin } from '@kamaalio/hono-standard-openapi';

const locale: OpenAPIPlugin = {
  name: 'locale',
  validationOptions: c => ({
    libraryOptions: { locale: c.req.header('Accept-Language') },
  }),
};

const app = new StandardOpenAPIHono({ plugins: [locale] });
```

Plugins run in declaration order. Use unique names across each mounted route. Route middleware runs after the route's own middleware and before validation. Later plugins override earlier validation keys, and explicit app options take precedence.

## Guides

- [Version an API with `@kamaalio/api-versioning`](https://github.com/kamaal111/api-versioning#hono-standard-openapi)
  to validate requests, adapt responses, and generate an OpenAPI document for each version.
- [Compose schemas](./docs/composing-schemas.md): combine several schemas — possibly from different
  libraries — into one response with `allOf` and `objectSchema`.
- [Use ArkType](./docs/arktype.md): native JSON Schema, components, multiple responses, and errors.
- [Use Zod](./docs/zod.md): components, multiple responses, and validation errors.
- [Use Valibot](./docs/valibot.md): converter setup, components, multiple responses, and errors.
- [Use Sury](./docs/sury.md): native JSON Schema and request validation.
- [Use VineJS](./docs/vinejs.md): native Standard JSON Schema and request validation.

### Stream object fields

Use `sendFields` for JSON objects with iterable or async iterable arrays. Plugins select a
`transformStream` converter once per request. It receives each array field name and item before encoding.

```ts
const backup = jsonStream(BackupSchema);
// Declare backup.schema on the route and return this from the handler.
return backup.sendFields(c, { version: 1, cards: readCards() }, 200);
```

Await setup before calling the sender. An optional fourth callback runs before the closing brace.
A failed callback or item interrupts the stream. Use `send` for already encoded bytes.

### Nested records and cancellation

Use `objectSchema({ users: arraySchema(User) })` to validate nested records. Plugins can inspect members with `composition(schema)`. For cancellable streams, supply a producer that forwards the signal to its data source.

```ts
const users = jsonStream(objectSchema({ users: arraySchema(User) }));
return users.sendFields(c, { users: signal => readUsers(signal) }, 200);
```

### Preserve a named response

Pass an existing object first to retain its component name, examples, field descriptions and optional fields.

```ts
const Page = z.object({ users: z.array(User), cursor: z.string().optional() }).meta({ $id: 'Page' });
const response = objectSchema(Page, {
  users: arraySchema(User),
  cursor: Page.shape.cursor,
});
```

Declare every field. The base supplies the document and field presence rules. Each member validates its own value once. Keep whole-object refinements in the producer or input schema.
