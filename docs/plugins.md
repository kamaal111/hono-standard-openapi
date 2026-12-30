# Plugins

Register plugins in the app constructor before adding routes.

## Change schemas and response bodies

Use `transformSchema` for individual request inputs and successful JSON responses. It runs after `transformRoute` on each plugin. The context includes the route method, path, direction and target. Responses also include the status and `streaming` flag.

```ts
import { StandardOpenAPIHono, type OpenAPIPlugin } from '@kamaalio/hono-standard-openapi';
import { z } from 'zod';

const User = z.object({ id: z.string(), email: z.string() });
const PublicUser = User.pick({ id: true });

const plugin: OpenAPIPlugin = {
  name: 'public-users',
  transformSchema(schema, context) {
    return context.direction === 'response' && schema === User ? PublicUser : schema;
  },
  transformResponse(schema) {
    if (schema === PublicUser) return value => PublicUser.parse(value);
  },
};

const app = new StandardOpenAPIHono({ plugins: [plugin] });
```

Return a converter only when needed. Other responses keep their original bytes. Streams, errors and non-JSON bodies bypass conversion. A converter may return a replacement `Response`.

## Change a route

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

## Pass request data to validation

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
