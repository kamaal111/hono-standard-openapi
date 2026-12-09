import { Hono } from 'hono';
import { hc } from 'hono/client';
import { getRouterName } from 'hono/dev';
import { mount } from 'hono/mount';
import { RegExpRouter } from 'hono/router/reg-exp-router';
import { TrieRouter } from 'hono/router/trie-router';
import { z } from 'zod';

import { createRoute, StandardOpenAPIHono } from '../src/index.ts';
import type { RouteConfig } from '../src/route.ts';

const documentConfig = { info: { title: 'Paths', version: '1' }, openapi: '3.1.1' };
const responses = { 200: { description: 'OK' } };

it.each([
  { name: 'RegExpRouter', Router: RegExpRouter },
  { name: 'TrieRouter', Router: TrieRouter },
])('exposes mixed-segment parameters through the native request with $name', async ({ name, Router }) => {
  const child = new StandardOpenAPIHono().openapi(
    createRoute({ method: 'get', path: '/files/{name}.json', responses }),
    c => {
      expect(Object.hasOwn(c.req, 'param')).toBe(false);

      return c.json(c.req.param(), 200);
    },
  );

  const middle = new StandardOpenAPIHono().route('/files-api', child);
  const app = new StandardOpenAPIHono({ router: new Router() }).route('/orgs/:id', middle);

  const response = await app.request('/orgs/7/files-api/files/report%2520final.json');
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ id: '7', name: 'report%20final' });
  expect(getRouterName(app)).toBe(name);
});

it.each([
  { path: '/files/{name}.json', url: '/files/report.json', params: { name: 'report' } },
  { path: '/range/{from}-{to}', url: '/range/1-5', params: { from: '1', to: '5' } },
  { path: '/range/{from}-{to}', url: '/range/1-2-3', params: { from: '1', to: '2-3' } },
  { path: '/v1/items/{id}:archive', url: '/v1/items/7:archive', params: { id: '7' } },
  { path: '/files/report-{id}', url: '/files/report-7', params: { id: '7' } },
])('extracts named parameters from $path for $url', async ({ path, url, params }) => {
  const schema = z.object(Object.fromEntries(Object.keys(params).map(key => [key, z.string()])));

  const app = new StandardOpenAPIHono().openapi(
    createRoute({ method: 'get', path, request: { params: schema }, responses }),
    c => c.json(c.req.valid('param'), 200),
  );

  const response = await app.request(url);
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual(params);
  expect(Object.keys(app.getOpenAPIDocument(documentConfig).paths ?? {})).toEqual([path]);
});

it.each([
  { path: '/files/{name}.json', url: '/files/report.txt' },
  { path: '/files/{name}.json', url: '/files/reportXjson' },
  { path: '/files/{name}.json', url: '/files/.json' },
  { path: '/files/{name}.json', url: '/files/report.json/extra' },
  { path: '/files/report-{id}', url: '/files/draft-7' },
  { path: '/range/{from}-{to}', url: '/range/1_5' },
  { path: '/range/{from}-{to}', url: '/range/-5' },
  { path: '/range/{from}-{to}', url: '/range/1-' },
  { path: '/v1/items/{id}:archive', url: '/v1/items/7:delete' },
])('does not match $url against $path', async ({ path, url }) => {
  const handler = vi.fn<() => Response>(() => new Response(null));

  const app = new StandardOpenAPIHono().openapi(createRoute({ method: 'get', path, responses }), handler);

  const response = await app.request(url);
  expect(response.status).toBe(404);
  expect(handler).not.toHaveBeenCalled();
});

it('rejects a matching path when the extracted value fails validation', async () => {
  const handler = vi.fn<() => Response>(() => new Response(null));

  const app = new StandardOpenAPIHono().openapi(
    createRoute({
      method: 'get',
      path: '/v1/items/{id}:archive',
      request: { params: z.object({ id: z.string().regex(/^\d+$/) }) },
      responses,
    }),
    handler,
  );

  const response = await app.request('/v1/items/abc:archive');
  expect(response.status).toBe(400);
  expect(await response.json()).toMatchObject({
    data: { id: 'abc' },
    error: [{ path: ['id'] }],
    success: false,
  });
  expect(handler).not.toHaveBeenCalled();
});

it('lets a whole-segment route handle a path that does not match the mixed template', async () => {
  const fileHandler = vi.fn<() => Response>(() => new Response(null));

  const app = new StandardOpenAPIHono().openapi(
    createRoute({ method: 'get', path: '/files/{name}.json', responses }),
    fileHandler,
  );

  app.get('/files/:file', c => c.json(c.req.param(), 200));

  const response = await app.request('/files/report.txt');
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ file: 'report.txt' });
  expect(fileHandler).not.toHaveBeenCalled();
});

it('serves mixed segments when a plain Hono app mounts the child fetch handler', async () => {
  const child = new StandardOpenAPIHono().openapi(
    createRoute({ method: 'get', path: '/files/{name}.json', responses }),
    c => c.json(c.req.param(), 200),
  );

  const app = new Hono().all('/api/*', mount(child.fetch));
  const response = await app.request('/api/files/report.json');

  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ name: 'report' });
});

it('exposes decoded named parameters to middleware and validators on a mounted route', async () => {
  const child = new StandardOpenAPIHono().openapi(
    createRoute({
      method: 'get',
      middleware: async (c, next) => {
        expect(c.req.param('name')).toBe('my%20report');
        expect(c.req.param('absent')).toBeUndefined();
        expect(c.req.param()).toEqual({ name: 'my%20report', orgId: '123' });
        await next();
      },
      path: '/files/{name}.json',
      request: { params: z.object({ name: z.string(), orgId: z.string() }) },
      responses,
    }),
    c => c.json(c.req.valid('param'), 200),
  );

  const app = new StandardOpenAPIHono().route('/orgs/:orgId', child);

  const response = await app.request('/orgs/123/files/my%2520report.json');
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ name: 'my%20report', orgId: '123' });
});

it('keeps extracted parameters scoped to their route when a handler calls next', async () => {
  const app = new StandardOpenAPIHono().openapi(
    createRoute({ method: 'get', path: '/files/{name}.json', responses }),
    async (c, next) => {
      expect(c.req.param('name')).toBe('report');
      await next();

      return c.res;
    },
  );

  app.get('/files/:file', c => c.json(c.req.param(), 200));

  const response = await app.request('/files/report.json');
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ file: 'report.json' });
});

it('keeps the names of overlapping templates separate', async () => {
  const app = new StandardOpenAPIHono()
    .openapi(createRoute({ hide: true, method: 'get', path: '/files/{name}.json', responses }), async (c, next) => {
      expect(c.req.param()).toEqual({ name: 'report' });
      await next();

      return c.res;
    })
    .openapi(createRoute({ method: 'get', path: '/files/{reportId}.json', responses }), c => {
      return c.json(c.req.param(), 200);
    });

  const response = await app.request('/files/report.json');
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ reportId: 'report' });
});

it('extracts the same parameter name according to each matching template', async () => {
  const app = new StandardOpenAPIHono()
    .openapi(createRoute({ hide: true, method: 'get', path: '/files/{name}.json', responses }), async (c, next) => {
      expect(c.req.param('name')).toBe('report-report');
      await next();

      return c.res;
    })
    .openapi(createRoute({ method: 'get', path: '/files/report-{name}', responses }), c => {
      return c.json(c.req.param(), 200);
    });

  const response = await app.request('/files/report-report.json');
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ name: 'report.json' });
});

it('keeps captures distinct when two mounts match different segments with the same template', async () => {
  const first = new StandardOpenAPIHono().openapi(
    createRoute({ method: 'get', path: '/{part}.json/{tail}', responses }),
    async (c, next) => {
      expect(c.req.param()).toEqual({ part: 'left', tail: 'right.json' });
      await next();

      return c.res;
    },
  );

  const second = new StandardOpenAPIHono().openapi(
    createRoute({ method: 'get', path: '/{part}.json', responses }),
    c => {
      return c.json(c.req.param(), 200);
    },
  );

  const app = new StandardOpenAPIHono({ router: new TrieRouter() })
    .route('/files', first)
    .route('/files/:folder', second);

  const response = await app.request('/files/left.json/right.json');
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ folder: 'left.json', part: 'right' });
});

it('registers the current route path after a route created by the factory is edited', async () => {
  const config = { method: 'get', path: '/files/{name}.json', responses } satisfies RouteConfig;
  const route = createRoute(config);
  const originalRoutingPath = route.getRoutingPath();

  route.path = '/images/{name}.png';

  const app = new StandardOpenAPIHono().openapi(route, c => c.json(c.req.param(), 200));
  const response = await app.request('/images/card.png');

  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ name: 'card' });
  expect((await app.request('/files/card.json')).status).toBe(404);
  expect(route.getRoutingPath()).toBe(originalRoutingPath);
});

it.each(['/orgs/:orgId{[0-9]+}', '/orgs/:orgId{[0-9]{2,4}}'])(
  'documents a child mounted at %s using the parameter name',
  async prefix => {
    const child = new StandardOpenAPIHono().openapi(
      createRoute({
        method: 'get',
        path: '/members',
        request: { params: z.object({ orgId: z.string() }) },
        responses,
      }),
      c => c.json(c.req.valid('param'), 200),
    );

    const app = new StandardOpenAPIHono().route(prefix, child);

    const response = await app.request('/orgs/123/members');
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ orgId: '123' });
    expect(Object.keys(app.getOpenAPIDocument(documentConfig).paths ?? {})).toEqual(['/orgs/{orgId}/members']);
  },
);

it.each(['abc', '1', '12345'])('rejects org ID %s outside the regex mount constraint', async orgId => {
  const handler = vi.fn<() => Response>(() => new Response(null));

  const child = new StandardOpenAPIHono().openapi(createRoute({ method: 'get', path: '/members', responses }), handler);

  const app = new StandardOpenAPIHono().route('/orgs/:orgId{[0-9]{2,4}}', child);
  const response = await app.request(`/orgs/${orgId}/members`);

  expect(response.status).toBe(404);
  expect(handler).not.toHaveBeenCalled();
});

it('accepts a whole-segment parameter from the Hono client', async () => {
  const app = new StandardOpenAPIHono().openapi(
    createRoute({
      method: 'get',
      path: '/users/{id}',
      request: { params: z.object({ id: z.string() }) },
      responses,
    }),
    c => c.json(c.req.valid('param'), 200),
  );

  const client = hc<typeof app>('http://localhost', { fetch: app.request });

  const response = await client.users[':id'].$get({ param: { id: '7' } });
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ id: '7' });
});
