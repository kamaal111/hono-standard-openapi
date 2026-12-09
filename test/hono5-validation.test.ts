import { sValidator } from '@hono/standard-validator';
import { Hono } from 'hono';
import { z } from 'zod';

import { createRoute, StandardOpenAPIHono } from '../src/index.ts';

const responses = { 200: { description: 'OK' } };

const query = z.object({ limit: z.coerce.number().int().positive() });

const params = z.object({ id: z.string().regex(/^\d+$/) });

const route = createRoute({ method: 'get', path: '/items/{id}', request: { params, query }, responses });

it('keeps the upstream response when query and path validation both fail', async () => {
  const app = new StandardOpenAPIHono().openapi(route, c => c.text('ok'));

  const upstream = new Hono().get('/items/:id', sValidator('query', query), sValidator('param', params), c => {
    return c.text('ok');
  });

  const request = '/items/invalid?limit=0';
  const actual = await app.request(request);
  const expected = await upstream.request(request);

  expect(actual.status).toBe(400);
  expect(await actual.json()).toEqual(await expected.json());
});

it('awaits asynchronous query validation and honors a wrapped hook response', async () => {
  const asyncQuery = z.object({ limit: z.coerce.number().refine(async limit => limit > 5) });

  const app = new StandardOpenAPIHono({
    defaultHook: async (result, c) => ({
      _data: result.data,
      _format: 'json',
      _status: 202,
      response: c.json({ success: result.success, target: result.target }, 202),
    }),
  }).openapi(createRoute({ ...route, request: { query: asyncQuery } }), c => c.text('ok'));

  const response = await app.request('/items/7?limit=5');

  expect(response.status).toBe(202);
  expect(await response.json()).toEqual({ success: false, target: 'query' });
});
