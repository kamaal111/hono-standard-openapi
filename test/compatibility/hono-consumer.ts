import { createRoute, StandardOpenAPIHono } from '@kamaalio/hono-standard-openapi';
import { Hono, type MiddlewareHandler } from 'hono';
import { hc } from 'hono/client';
import { z } from 'zod';

const identify: MiddlewareHandler<{ Variables: { user: string } }> = async (c, next) => {
  c.set('user', 'Ada');
  await next();
};

const params = z.object({ name: z.string().regex(/^[a-z]+$/) });

const responses = {
  200: {
    description: 'File',
    content: { 'application/json': { schema: z.object({ name: z.string(), user: z.string() }) } },
  },
};

const child = new StandardOpenAPIHono()
  .openapi(
    createRoute({ method: 'get', middleware: [identify], path: '/files/{name}.json', request: { params }, responses }),
    c => c.json({ name: c.req.valid('param').name, user: c.var.user }, 200),
  )
  .openapi(
    createRoute({ method: 'get', middleware: [identify], path: '/names/{name}', request: { params }, responses }),
    c => c.json({ name: c.req.valid('param').name, user: c.var.user }, 200),
  );

const app = new StandardOpenAPIHono().route('/api', child);

it('serves a mounted mixed-segment route with Hono middleware', async () => {
  expect(app).toBeInstanceOf(Hono);
  const response = await app.request('/api/files/report.json');

  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ name: 'report', user: 'Ada' });
});

it('rejects a matching path whose parameter fails validation', async () => {
  const response = await app.request('/api/files/42.json');

  expect(response.status).toBe(400);
});

it('exposes a mounted route to the typed Hono client', async () => {
  const client = hc<typeof app>('http://localhost', { fetch: app.request });
  const response = await client.api.names[':name'].$get({ param: { name: 'report' } });

  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ name: 'report', user: 'Ada' });
});

it('documents the mounted OpenAPI paths', () => {
  const document = app.getOpenAPIDocument({ info: { title: 'Files', version: '1' }, openapi: '3.1.1' });

  expect(Object.keys(document.paths ?? {})).toEqual(['/api/files/{name}.json', '/api/names/{name}']);
});
