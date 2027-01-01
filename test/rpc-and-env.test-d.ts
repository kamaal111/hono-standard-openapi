import type { TypedResponse } from 'hono';
import { hc } from 'hono/client';
import { every } from 'hono/combine';
import { defineMiddleware } from 'hono/handler';
import type { SuccessStatusCode } from 'hono/utils/http-status';
import { z } from 'zod';

import { createRoute, StandardOpenAPIHono } from '../src/index.ts';
import type { RouteConfigToTypedResponse, RouteHandlerResponse } from '../src/type-inference.ts';

describe('RPC client typing', () => {
  const create = createRoute({
    method: 'post',
    path: '/users',
    request: { body: { content: { 'application/json': { schema: z.object({ name: z.string() }) } }, required: true } },
    responses: {
      200: { content: { 'application/json': { schema: z.object({ id: z.string() }) } }, description: 'created' },
    },
  });

  const read = createRoute({
    method: 'get',
    path: '/users/{id}',
    request: { params: z.object({ id: z.string() }) },
    responses: {
      200: { content: { 'application/json': { schema: z.object({ name: z.string() }) } }, description: 'found' },
    },
  });

  const app = new StandardOpenAPIHono()
    .openapi(create, c => c.json({ id: '1' }, 200))
    .openapi(read, c => c.json({ name: 'Ada' }, 200));

  describe('validationOptions', () => {
    interface AppEnv {
      Variables: { tenant: string };
      Bindings: { region: string };
    }

    it('infers variables and bindings in the resolver and preserves handler and RPC types', async () => {
      const configured = new StandardOpenAPIHono<AppEnv>({
        validationOptions: c => {
          expectTypeOf(c.get('tenant')).toEqualTypeOf<string>();
          expectTypeOf(c.env.region).toEqualTypeOf<string>();

          return { libraryOptions: { tenant: c.get('tenant') } };
        },
      }).openapi(create, c => {
        expectTypeOf(c.req.valid('json')).toEqualTypeOf<{ name: string }>();
        expectTypeOf(c.get('tenant')).toEqualTypeOf<string>();
        expectTypeOf(c.env.region).toEqualTypeOf<string>();

        return c.json({ id: c.req.valid('json').name }, 200);
      });

      const client = hc<typeof configured>('http://localhost');
      const response = await client.users.$post({ json: { name: 'Ada' } });

      expectTypeOf(response.status).toEqualTypeOf<200>();
      expectTypeOf(await response.json()).toEqualTypeOf<{ id: string }>();

      // @ts-expect-error The RPC request must still match the route's input schema.
      await client.users.$post({ json: { name: 123 } });
    });

    it('rejects unknown context variables and invalid Standard Schema options', () => {
      new StandardOpenAPIHono<AppEnv>({
        validationOptions: c => {
          // @ts-expect-error Only declared context variables are available.
          c.get('missing');
          expectTypeOf(c.get('tenant')).toEqualTypeOf<string>();

          return undefined;
        },
      });

      new StandardOpenAPIHono<AppEnv>({
        // @ts-expect-error Standard Schema expects a record of library options.
        validationOptions: () => ({ libraryOptions: 'invalid' }),
      });
    });

    it('rejects a handler response that violates the declared schema', () => {
      const configured = new StandardOpenAPIHono<AppEnv>({ validationOptions: () => undefined });

      // @ts-expect-error The response schema requires a string ID.
      configured.openapi(create, c => c.json({ id: 123 }, 200));
      expectTypeOf(configured).toEqualTypeOf<StandardOpenAPIHono<AppEnv>>();
    });
  });

  it('types the request body a route accepts', async () => {
    const client = hc<typeof app>('http://localhost');
    const response = await client.users.$post({ json: { name: 'Ada' } });

    expectTypeOf(await response.json()).toEqualTypeOf<{ id: string }>();
  });

  it('types a path parameter and its response', async () => {
    const client = hc<typeof app>('http://localhost');
    const response = await client.users[':id'].$get({ param: { id: '1' } });

    expectTypeOf(await response.json()).toEqualTypeOf<{ name: string }>();
  });

  it('retains the whole-segment client signature when the app adds a mixed template', async () => {
    const mixed = createRoute({
      method: 'get',
      path: '/files/{name}.json',
      responses: { 200: { description: 'ok' } },
    });

    const withMixedRoute = app.openapi(mixed, c => c.body(null, 200));
    const client = hc<typeof withMixedRoute>('http://localhost');
    const response = await client.users[':id'].$get({ param: { id: '1' } });

    expectTypeOf(await response.json()).toEqualTypeOf<{ name: string }>();
  });

  it('pins the body a route accepts to the schema it documents', () => {
    const client = hc<typeof app>('http://localhost');

    type CreateBody = NonNullable<Parameters<typeof client.users.$post>[0]>['json'];

    expectTypeOf<CreateBody>().toEqualTypeOf<{ name: string }>();
  });

  it('accumulates routes registered together', async () => {
    const routes = new StandardOpenAPIHono().openapiRoutes([
      { handler: c => c.json({ id: '1' }, 200), route: create },
      { handler: c => c.json({ name: 'Ada' }, 200), route: read },
    ]);

    const client = hc<typeof routes>('http://localhost');

    expectTypeOf(await (await client.users.$post({ json: { name: 'Ada' } })).json()).toEqualTypeOf<{ id: string }>();
  });
});

describe('environment inferred from route middleware', () => {
  const identify = defineMiddleware<{ Variables: { user: string } }>(async (c, next) => {
    c.set('user', 'Ada');

    await next();
  });

  const trace = defineMiddleware<{ Variables: { traceId: number } }>(async (c, next) => {
    c.set('traceId', 1);

    await next();
  });

  it('gives the handler the variables one middleware sets', () => {
    const route = createRoute({
      method: 'get',
      middleware: [identify],
      path: '/one',
      responses: { 200: { description: 'ok' } },
    });

    new StandardOpenAPIHono().openapi(route, c => {
      expectTypeOf(c.var.user).toEqualTypeOf<string>();

      return c.body(null, 200);
    });
  });

  it('intersects the variables several middleware set', () => {
    const route = createRoute({
      method: 'get',
      middleware: [identify, trace],
      path: '/several',
      responses: { 200: { description: 'ok' } },
    });

    new StandardOpenAPIHono().openapi(route, c => {
      expectTypeOf(c.var.user).toEqualTypeOf<string>();
      expectTypeOf(c.var.traceId).toEqualTypeOf<number>();

      return c.body(null, 200);
    });
  });

  it('leaves the app environment alone when a route brings no middleware', () => {
    const route = createRoute({ method: 'get', path: '/none', responses: { 200: { description: 'ok' } } });

    new StandardOpenAPIHono<{ Variables: { fromApp: string } }>().openapi(route, c => {
      expectTypeOf(c.var.fromApp).toEqualTypeOf<string>();

      return c.body(null, 200);
    });
  });
});

describe('status ranges and default responses', () => {
  it('lets a handler answer any code a range covers', () => {
    const route = createRoute({
      method: 'get',
      path: '/ranged',
      responses: {
        '2XX': { content: { 'application/json': { schema: z.object({ ok: z.boolean() }) } }, description: 'fine' },
      },
    });

    expectTypeOf(new StandardOpenAPIHono().openapi(route, c => c.json({ ok: true }, 201))).toHaveProperty('request');
  });

  it('allows only the codes the range covers, so a 404 is not one of them', () => {
    const route = createRoute({
      method: 'get',
      path: '/ranged-only',
      responses: {
        '2XX': { content: { 'application/json': { schema: z.object({ ok: z.boolean() }) } }, description: 'fine' },
      },
    });

    expectTypeOf<RouteConfigToTypedResponse<typeof route>>().toEqualTypeOf<
      Response & TypedResponse<{ ok: boolean }, SuccessStatusCode, 'json'>
    >();
  });

  it('falls back to the default response for an undocumented code', () => {
    const route = createRoute({
      method: 'get',
      path: '/with-default',
      responses: {
        200: { content: { 'application/json': { schema: z.object({ ok: z.boolean() }) } }, description: 'ok' },
        default: { content: { 'application/json': { schema: z.object({ message: z.string() }) } }, description: 'bad' },
      },
    });

    const registered = new StandardOpenAPIHono().openapi(route, c => {
      return Math.random() > 0.5 ? c.json({ message: 'boom' }, 503) : c.json({ ok: true }, 200);
    });

    expectTypeOf(registered).toHaveProperty('request');
  });
});

describe('handler returns held to the documented responses', () => {
  it('offers a pinned route nothing but the response it documents', () => {
    const route = createRoute({
      method: 'get',
      path: '/pinned',
      responses: {
        200: { content: { 'application/json': { schema: z.object({ ok: z.boolean() }) } }, description: 'ok' },
      },
    });

    type Documented = Response & TypedResponse<{ ok: boolean }, 200, 'json'>;

    expectTypeOf<RouteHandlerResponse<typeof route>>().toEqualTypeOf<Documented | Promise<Documented>>();
  });

  it('still allows a plain Response when a response is left undocumented', () => {
    const route = createRoute({
      method: 'get',
      path: '/loose',
      responses: { 204: { description: 'no content' } },
    });

    type Documented = Response & TypedResponse<unknown, 204, 'text'>;

    expectTypeOf<RouteHandlerResponse<typeof route>>().toEqualTypeOf<
      Documented | Promise<Documented> | Response | Promise<Response>
    >();

    new StandardOpenAPIHono().openapi(route, () => new Response(null, { status: 204 }));
  });
});

describe('application environment with untyped route middleware', () => {
  interface AppEnv {
    Variables: { fromApp: string };
    Bindings: { API_KEY: string };
  }

  const session = defineMiddleware<AppEnv>(async (_c, next) => {
    await next();
  });

  const trace = defineMiddleware<{ Variables: { traceId: number } }>(async (c, next) => {
    c.set('traceId', 1);

    await next();
  });

  const config = {
    method: 'get' as const,
    path: '/context',
    responses: { 200: { description: 'ok' } },
  };

  it('preserves app variables and bindings with a single untyped middleware', () => {
    const route = createRoute({ ...config, middleware: every(session) });

    new StandardOpenAPIHono<AppEnv>().openapi(route, c => {
      expectTypeOf(c.get('fromApp')).not.toBeAny();
      expectTypeOf(c.get('fromApp')).toEqualTypeOf<string>();
      expectTypeOf(c.env.API_KEY).toEqualTypeOf<string>();

      return c.body(null, 200);
    });
  });

  it('preserves app variables and bindings with a mutable untyped middleware array', () => {
    const route = createRoute({ ...config, middleware: [every(session)] });

    new StandardOpenAPIHono<AppEnv>().openapi(route, c => {
      expectTypeOf(c.get('fromApp')).toEqualTypeOf<string>();
      expectTypeOf(c.env.API_KEY).toEqualTypeOf<string>();

      return c.body(null, 200);
    });
  });

  it('preserves typed contributions in a mutable mixed middleware array', () => {
    const route = createRoute({ ...config, middleware: [every(session), trace] });

    new StandardOpenAPIHono<AppEnv>().openapi(route, c => {
      expectTypeOf(c.get('fromApp')).toEqualTypeOf<string>();
      expectTypeOf(c.get('traceId')).toEqualTypeOf<number>();
      expectTypeOf(c.env.API_KEY).toEqualTypeOf<string>();

      return c.body(null, 200);
    });
  });

  it('preserves app variables and bindings when registering a readonly untyped middleware tuple', () => {
    const route = createRoute({ ...config, middleware: [every(session)] as const });

    new StandardOpenAPIHono<AppEnv>().openapiRoutes([
      {
        route,
        handler: c => {
          expectTypeOf(c.get('fromApp')).toEqualTypeOf<string>();
          expectTypeOf(c.env.API_KEY).toEqualTypeOf<string>();

          return c.body(null, 200);
        },
      },
    ]);
  });

  it('preserves typed contributions when registering a readonly mixed middleware tuple', () => {
    const route = createRoute({ ...config, middleware: [every(session), trace] as const });

    new StandardOpenAPIHono<AppEnv>().openapiRoutes([
      {
        route,
        handler: c => {
          expectTypeOf(c.get('fromApp')).toEqualTypeOf<string>();
          expectTypeOf(c.get('traceId')).toEqualTypeOf<number>();
          expectTypeOf(c.env.API_KEY).toEqualTypeOf<string>();

          return c.body(null, 200);
        },
      },
    ]);
  });

  it('preserves the app environment with an empty middleware array', () => {
    const route = createRoute({ ...config, middleware: [] as const });

    new StandardOpenAPIHono<AppEnv>().openapi(route, c => {
      expectTypeOf(c.get('fromApp')).toEqualTypeOf<string>();
      expectTypeOf(c.env.API_KEY).toEqualTypeOf<string>();

      return c.body(null, 200);
    });
  });

  it('preserves app bindings when no middleware is present', () => {
    const route = createRoute(config);

    new StandardOpenAPIHono<AppEnv>().openapi(route, c => {
      expectTypeOf(c.get('fromApp')).toEqualTypeOf<string>();
      expectTypeOf(c.env.API_KEY).toEqualTypeOf<string>();

      return c.body(null, 200);
    });
  });
});
