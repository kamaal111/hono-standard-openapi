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
