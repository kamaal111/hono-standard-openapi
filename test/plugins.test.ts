import type { MiddlewareHandler } from 'hono';

import { standardSchema } from './helpers.ts';
import { type OpenAPIPlugin, StandardOpenAPIHono } from '../src/index.ts';

const route = { method: 'get', path: '/item', responses: { 200: { description: 'OK' } } } as const;

test('selects middleware once and preserves nesting and standalone child behavior', async () => {
  const calls: string[] = [];

  const plugin: OpenAPIPlugin = {
    name: 'trace',
    middleware: async (_, next) => {
      calls.push('start');
      await next();
      calls.push('end');
    },
    routeMiddleware(config) {
      calls.push(config.path);

      return async (_, next) => {
        calls.push('before');
        await next();
        calls.push('after');
      };
    },
  };

  const child = new StandardOpenAPIHono();
  child.openapi(
    {
      ...route,
      middleware: async (_, next) => {
        calls.push('local');
        await next();
      },
    },
    c => c.json({}),
  );
  const parent = new StandardOpenAPIHono({ plugins: [plugin] });
  parent.route('/api', new StandardOpenAPIHono().route('/v', child));
  expect(calls).toEqual(['/item']);
  await parent.request('/api/v/item');
  await child.request('/item');
  expect(calls).toEqual(['/item', 'start', 'local', 'before', 'after', 'end', 'local']);
});

test('composes validation options after route middleware with application precedence', async () => {
  const schema = standardSchema({ validate: (_, options) => ({ value: options?.libraryOptions }) });

  const app = new StandardOpenAPIHono({
    plugins: [
      { name: 'a', validationOptions: () => ({ libraryOptions: { a: 1, b: 1 } }) },
      { name: 'b', validationOptions: () => ({ libraryOptions: { b: 2, c: 2 } }) },
    ],
    validationOptions: () => ({ libraryOptions: { c: 3 } }),
  });

  app.openapi({ ...route, request: { query: schema } }, c => c.json(c.req.valid('query')));
  expect(await (await app.request('/item')).json()).toEqual({ a: 1, b: 2, c: 3 });
});

test('rejects duplicate names and propagates plugin failures', async () => {
  const plugin: OpenAPIPlugin = {
    name: 'guard',
    routeMiddleware: () => {
      return async () => {
        throw new TypeError('guard');
      };
    },
  };

  expect(() => new StandardOpenAPIHono({ plugins: [plugin, plugin] })).toThrow('Duplicate');
  const app = new StandardOpenAPIHono({ plugins: [plugin] });
  app.onError((error, c) => c.text(error.message, 403));
  app.openapiRoutes([{ route, handler: c => c.json({}) }]);
  expect(await (await app.request('/item')).text()).toBe('guard');
});

test('keeps request options scoped to the parent that mounted a shared child', async () => {
  const schema = standardSchema({ validate: (_, options) => ({ value: options?.libraryOptions ?? {} }) });
  const child = new StandardOpenAPIHono();

  child.openapi({ ...route, request: { query: schema } }, c => c.json(c.req.valid('query')));

  const parent = new StandardOpenAPIHono({
    plugins: [
      { name: 'empty', validationOptions: () => undefined },
      { name: 'tenant', validationOptions: () => ({ libraryOptions: { tenant: 'a' } }) },
    ],
  });

  parent.route('/api', child);
  expect(await (await parent.request('/api/item')).json()).toEqual({ tenant: 'a' });
  expect(await (await child.request('/item')).json()).toEqual({});
});

test('transforms validation and documentation per mount while preserving shared children', async () => {
  const original = standardSchema({ validate: () => ({ issues: [{ message: 'original' }] }) });

  const replacement = standardSchema({
    input: { type: 'object', properties: { term: { type: 'string' } } },
    validate: () => ({ value: { term: 'changed' } }),
  });

  const child = new StandardOpenAPIHono();
  child.openapi({ ...route, request: { query: original } }, c => c.json(c.req.valid('query')));
  const nested = new StandardOpenAPIHono().route('/nested', child);

  const parent = new StandardOpenAPIHono({
    plugins: [{ name: 'replace', transformRoute: config => ({ ...config, request: { query: replacement } }) }],
  }).route('/api', nested);

  expect(await (await parent.request('/api/nested/item')).json()).toEqual({ term: 'changed' });
  expect((await child.request('/item')).status).toBe(400);
  expect((await nested.request('/nested/item')).status).toBe(400);
  const doc = parent.getOpenAPIDocument({ openapi: '3.1.1', info: { title: 'Test', version: '1' } });
  expect(doc.paths?.['/api/nested/item']?.get?.parameters).toMatchObject([{ name: 'term' }]);
});

test('a route helper can guard nested requests before local middleware and validation', async () => {
  const calls: string[] = [];

  const guard: MiddlewareHandler = async (c, next) => {
    calls.push('guard');

    if (!c.req.header('X-Version')) {
      return c.body(null, 403);
    }

    await next();
  };

  const local: MiddlewareHandler = async (_, next) => {
    calls.push('local');
    await next();
  };

  const query = standardSchema({
    validate: value => {
      calls.push('validate');

      return { value };
    },
  });

  function versioned<R extends { middleware: readonly MiddlewareHandler[] }>(config: R) {
    return { ...config, metadata: { since: 2 }, middleware: [guard, ...config.middleware] as const };
  }

  const child = new StandardOpenAPIHono();
  child.openapi(versioned({ ...route, middleware: [local], request: { query } }), c => c.json({}));
  const app = new StandardOpenAPIHono().route('/api', new StandardOpenAPIHono().route('/v', child));
  expect((await app.request('/api/v/item')).status).toBe(403);
  expect(calls).toEqual(['guard']);
  expect((await app.request('/api/v/item', { headers: { 'X-Version': '2' } })).status).toBe(200);
  expect(calls).toEqual(['guard', 'guard', 'local', 'validate']);
});
