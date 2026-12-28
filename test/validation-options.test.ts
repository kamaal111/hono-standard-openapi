import { standardSchema } from './helpers.ts';
import { createRoute, StandardOpenAPIHono } from '../src/index.ts';

const schema = standardSchema({
  async validate(_value, options) {
    await Promise.resolve();
    const tenant = options?.libraryOptions?.tenant;

    if (tenant === 'blocked') {
      return { issues: [{ message: 'blocked' }] };
    }

    return { value: tenant };
  },
});

const route = createRoute({
  method: 'post',
  path: '/items/{id}',
  request: {
    params: schema,
    query: schema,
    headers: schema,
    cookies: schema,
    body: { required: true, content: { 'application/json': { schema } } },
  },
  responses: { 200: { description: 'OK' } },
});

function request(tenant: string) {
  return new Request('https://example.com/api/items/1', {
    method: 'POST',
    headers: { tenant, 'Content-Type': 'application/json' },
    body: '{}',
  });
}

it('inherits request options across mounts and keeps concurrent validations isolated', async () => {
  const app = new StandardOpenAPIHono<{ Variables: { tenant: string } }>({
    validationOptions: c => ({ libraryOptions: { tenant: c.get('tenant') } }),
    defaultHook: (result, c) => {
      if (!result.success) {
        return c.text('blocked', 422);
      }
    },
  });

  app.use(async (c, next) => {
    c.set('tenant', c.req.header('tenant') ?? '');
    await next();
  });

  const child = new StandardOpenAPIHono();
  child.openapi(route, c => {
    return c.json([
      c.req.valid('param'),
      c.req.valid('query'),
      c.req.valid('cookie'),
      c.req.valid('header'),
      c.req.valid('json'),
    ]);
  });
  app.route('/api', child);

  await Promise.all(
    ['one', 'two'].map(async tenant => {
      const response = await app.request(request(tenant));
      expect(await response.json()).toEqual(Array(5).fill(tenant));
    }),
  );
  expect((await app.request(request('blocked'))).status).toBe(422);
});

it('prefers the child resolver', async () => {
  const parent = new StandardOpenAPIHono({ validationOptions: () => ({ libraryOptions: { tenant: 'blocked' } }) });
  const child = new StandardOpenAPIHono({ validationOptions: () => ({ libraryOptions: { tenant: 'child' } }) });
  child.openapi(route, c => c.json(c.req.valid('json')));
  parent.route('/api', child);
  expect(await (await parent.request(request('one'))).json()).toBe('child');
});

it('keeps sensitive headers out of validation failures', async () => {
  const app = new StandardOpenAPIHono({ validationOptions: () => ({ libraryOptions: { tenant: 'blocked' } }) });
  app.openapi(createRoute({ ...route, path: '/headers', request: { headers: schema } }), c => c.json({}));

  const response = await app.request('/headers', {
    method: 'POST',
    headers: { authorization: 'secret', cookie: 'token=secret' },
  });

  expect(response.status).toBe(400);
  expect(await response.text()).not.toContain('secret');
});
