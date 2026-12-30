# Composing schemas

A route's `content.schema` — and `objectSchema`'s own properties — accept exactly one value each.
Normally that value is a single schema from a single library. `allOf` and `objectSchema` let you
combine several schemas, possibly from different libraries, into one document fragment instead.

When every member supports Standard Schema, the result also validates values and infers their types.
Each `allOf` member receives the original input. Nested object outputs merge, and conflicting values
produce a validation issue. `objectSchema` requires each named property and prefixes issues with its key.
Raw OpenAPI fragments and references keep the composition documentation-only.

## `allOf`: combine whole schemas

`allOf(schemas)` presents several schemas as one `allOf`. A member that names itself through `$id`
still becomes its own component and a `$ref`, exactly as it would as a route's only schema:

```ts
import { allOf, createRoute } from '@kamaalio/hono-standard-openapi';
import { type } from 'arktype';
import { z } from 'zod';

const Card = z.object({ id: z.string(), name: z.string() }).meta({ $id: 'Card' });
const PricingType = type({ amount: 'number' });
const { $schema: _dialect, ...pricingSchema } = PricingType.toJsonSchema();
const Pricing = PricingType.configure({ jsonSchema: { ...pricingSchema, $id: 'Pricing' } });

const getCard = createRoute({
  method: 'get',
  path: '/cards/{cardId}',
  request: { params: z.object({ cardId: z.string() }) },
  responses: {
    200: { content: { 'application/json': { schema: allOf([Card, Pricing]) } }, description: 'A card' },
  },
});
```

The response schema in the generated document is:

```json
{
  "allOf": [{ "$ref": "#/components/schemas/Card" }, { "$ref": "#/components/schemas/Pricing" }]
}
```

## `objectSchema`: nest a schema under a property key

`allOf` combines whole schemas — it can't fold one schema under a specific _property_ of another.
`objectSchema(properties)` builds an object schema out of independently-converted properties (every
property required), which is what you compose with `allOf` to extend one field of a larger response
without touching the rest of it:

```ts
import { allOf, objectSchema } from '@kamaalio/hono-standard-openapi';

// Order already has a `customer` property with its own fields.
const withLoyaltyTier = allOf([Order, objectSchema({ customer: LoyaltyTierSchema })]);
```

The instance's `customer` value must now satisfy both `Order`'s own constraints on `customer` and
`LoyaltyTierSchema` — ordinary JSON Schema `allOf` semantics, applied independently per property, so
neither schema needs to know the other's shape.

## Preserve a named response

Pass an existing object first to retain its component name, examples, field descriptions and optional fields.

```ts
import { arraySchema, objectSchema } from '@kamaalio/hono-standard-openapi';
import { z } from 'zod';

const User = z.object({ id: z.string() });
const Page = z.object({ users: z.array(User), cursor: z.string().optional() }).meta({ $id: 'Page' });
const response = objectSchema(Page, {
  users: arraySchema(User),
  cursor: Page.shape.cursor,
});
```

Declare every field. The base supplies the document and field presence rules. Each member validates its own value once. Keep whole-object refinements in the producer or input schema.
