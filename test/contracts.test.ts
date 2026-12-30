import { standardSchema } from './helpers.ts';
import { jsonStream, StandardOpenAPIHono } from '../src/index.ts';

const schema = standardSchema({ input: { type: 'object', properties: {} } });
const media = { schema, example: 'original' };
const content = { 'application/json': media };
const success = { description: 'OK', content };
const config = { openapi: '3.1.1', info: { title: 'Users', version: '1' } };

test('maps inputs and successful JSON on a shared child without changing its metadata', async () => {
  const seen: string[] = [];
  const child = new StandardOpenAPIHono();
  child.openapi(
    {
      method: 'post',
      path: '/user',
      request: { query: schema, body: { content } },
      responses: { 200: success, 400: success, 204: { description: 'empty' } },
    },
    c => c.json(c.req.valid('json'), 200),
  );

  const app = new StandardOpenAPIHono({
    plugins: [
      {
        name: 'map',
        transformSchema(original, context) {
          seen.push(context.direction + ' ' + context.target);

          return context.direction === 'request' && context.target === 'json'
            ? standardSchema({ validate: () => ({ value: 'mapped' }) })
            : original;
        },
      },
    ],
  }).route('/api', child);

  expect(seen).toEqual(['request query', 'request json', 'response json']);
  const init = { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '"original"' };
  expect(await (await app.request('/api/user', init)).json()).toBe('mapped');
  expect(await (await child.request('/user', init)).json()).toBe('original');
  expect(app.getOpenAPIDocument(config).paths?.['/api/user']?.post?.responses).toMatchObject({
    200: { content: { 'application/json': { example: 'original' } } },
  });
});

test('applies converters lazily and clears validators only for changed bytes', async () => {
  const app = new StandardOpenAPIHono({
    plugins: [
      {
        name: 'convert',
        transformResponse(_, c) {
          switch (c.req.query('mode')) {
            case 'skip':
              return;
            case 'replace':
              return () => c.text('denied', 403);
            case 'invalid':
              return () => undefined;
            case 'same':
              return value => value;
            default:
              return async () => ({ other: 1 });
          }
        },
      },
    ],
  });

  app.onError((error, c) => c.text(error.message, 500));
  app.openapi({ method: 'get', path: '/', responses: { 200: success, 304: { description: 'cached' } } }, c => {
    c.header('ETag', '"abc"');
    c.header('Content-Length', '7');

    return c.req.query('mode') === 'cached' ? c.body(null, 304) : c.json({ a: 1 }, 200);
  });

  for (const mode of ['same', 'skip']) {
    const res = await app.request('/?mode=' + mode);
    expect(res.headers.get('etag')).toBe('"abc"');
    expect(res.headers.get('content-length')).toBe('7');
  }

  const changed = await app.request('/');
  expect(changed.headers.has('etag')).toBe(false);
  expect(changed.headers.has('content-length')).toBe(false);
  expect(await changed.json()).toEqual({ other: 1 });
  expect((await app.request('/?mode=replace')).status).toBe(403);
  expect((await app.request('/?mode=invalid')).status).toBe(500);
  expect((await app.request('/?mode=cached')).status).toBe(304);
});

test('leaves binary and streamed bodies to the producer', async () => {
  const stream = jsonStream(schema);
  const select = vi.fn<() => undefined>();

  const app = new StandardOpenAPIHono({
    plugins: [
      {
        name: 'stream',
        transformSchema(source, context) {
          expect(context).toMatchObject({ streaming: true, status: 200 });

          return source;
        },
        transformResponse: select,
      },
    ],
  });

  app.openapi(
    {
      method: 'get',
      path: '/',
      responses: {
        200: {
          description: 'stream',
          content: { 'application/json': { schema: stream.schema }, 'application/octet-stream': media },
        },
      },
    },
    () => {
      const bytes = new TextEncoder().encode('[ 1 ]');

      return stream.send(
        new ReadableStream({
          start(controller) {
            controller.enqueue(bytes);
            controller.close();
          },
        }),
        200,
      );
    },
  );
  app.openapi(
    { method: 'get', path: '/text', responses: { 200: { description: 'text', content: { 'text/plain': media } } } },
    c => c.text('plain', 200),
  );
  expect(await (await app.request('/')).text()).toBe('[ 1 ]');
  expect(await (await app.request('/text')).text()).toBe('plain');
  expect(select).not.toHaveBeenCalled();
});

test('visits parameters on routes without bodies and preserves route declarations', () => {
  const targets: string[] = [];

  const app = new StandardOpenAPIHono({
    plugins: [
      {
        name: 'inputs',
        transformSchema(value, context) {
          targets.push(context.target);

          return value;
        },
      },
    ],
  });

  app.openapi(
    {
      method: 'get',
      path: '/items/{id}',
      request: { params: schema, headers: schema, cookies: schema },
      responses: { 204: { description: 'empty' } },
    },
    c => c.body(null, 204),
  );
  expect(targets.sort()).toEqual(['cookies', 'headers', 'params']);
});
