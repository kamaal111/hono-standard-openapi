# Using ArkType

## Install

```sh
pnpm add hono arktype @kamaalio/hono-standard-openapi
```

## Define schemas and a route

ArkType implements Standard JSON Schema natively, so use `type()` schemas directly in a route.
With ArkType 3, supply a JSON Schema override containing `$id` to name a nested component. The
example below starts from ArkType's generated schema for OpenAPI 3.1 and removes its `$schema`
dialect marker before embedding it.

```ts
import { createRoute, StandardOpenAPIHono } from '@kamaalio/hono-standard-openapi';
import { type, type JsonSchema, type TypeMeta } from 'arktype';

function withSchemaId<T>(schema: { configure: (meta: TypeMeta) => T; toJsonSchema: () => JsonSchema }, $id: string): T {
  const { $schema: _dialect, ...jsonSchema } = schema.toJsonSchema();

  return schema.configure({ jsonSchema: { ...jsonSchema, $id } });
}

const Price = withSchemaId(type({ amount: 'number' }), 'Price');
const Card = withSchemaId(
  type({
    id: 'string',
    name: type('string').configure({ examples: ['Luffy'] }),
    price: Price,
  }).configure({ title: 'Card' }),
  'Card',
);
const ErrorResponse = withSchemaId(type({ code: 'string', message: 'string' }), 'ErrorResponse');

const route = createRoute({
  method: 'get',
  path: '/cards/{cardId}',
  request: { params: type({ cardId: 'string' }) },
  responses: {
    200: {
      description: 'A card',
      content: { 'application/json': { schema: Card } },
    },
    400: {
      description: 'Invalid request',
      content: { 'application/json': { schema: ErrorResponse } },
    },
    404: {
      description: 'Card not found',
      content: { 'application/json': { schema: ErrorResponse } },
    },
  },
});
```

Path parameter names and locations come from the route path and object key. Configure the property
schema with JSON Schema metadata for a parameter example:

```ts
request: {
  params: type({
    cardId: type('string >= 3').configure({ examples: ['1212121'] }),
  }),
},
```

For `/cards/{cardId}`, this generates a required `path` parameter named `cardId`, whose schema
includes `examples: ['1212121']`.

Use `.configure({ examples: [value] })` when the JSON Schema itself should carry examples. Use the
library-neutral `content.example` field for a concrete response example; see the
[README](../README.md#add-response-examples).

## Create the app

```ts
const app = new StandardOpenAPIHono();

app.openapi(route, c => {
  const { cardId } = c.req.valid('param');

  if (cardId === 'missing') {
    return c.json({ code: 'CARD_NOT_FOUND', message: 'Card not found' }, 404);
  }

  return c.json({ id: cardId, name: 'Luffy', price: { amount: 12 } });
});

app.doc('/openapi.json', {
  openapi: '3.1.1',
  info: { title: 'Cards', version: '1.0.0' },
});
```

The generated document contains `Card`, `Price`, and `ErrorResponse` in `components.schemas`:

```json
{
  "paths": {
    "/cards/{cardId}": {
      "get": {
        "responses": {
          "200": { "content": { "application/json": { "schema": { "$ref": "#/components/schemas/Card" } } } },
          "400": { "content": { "application/json": { "schema": { "$ref": "#/components/schemas/ErrorResponse" } } } },
          "404": { "content": { "application/json": { "schema": { "$ref": "#/components/schemas/ErrorResponse" } } } }
        }
      }
    }
  }
}
```

ArkType's `.toJsonSchema()` can throw for types it cannot represent, such as custom predicates.
Its Standard JSON Schema converter uses fallbacks for those types. ArkType 3 supports OpenAPI 3.0
and 3.1. When embedding a JSON Schema override, use keywords valid for the document version.
