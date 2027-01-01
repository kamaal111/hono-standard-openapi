import { Hono } from 'hono';
import { load } from 'js-yaml';
import { expect, test } from 'vitest';

import type { GeneratorOptions } from '../src/generator.ts';
import { StandardOpenAPIHono } from '../src/index.ts';

const config = { openapi: '3.1.1', info: { title: 'Users', version: '1' } };

test('defaults to the same JSON as the existing document API', async () => {
  const app = new StandardOpenAPIHono();
  app.doc('/original', config);
  app.documents(config).mount(app, '/api');
  expect(await (await app.request('/api.json')).text()).toBe(await (await app.request('/original')).text());
  expect((await app.request('/api.yaml')).status).toBe(404);
});

test('renders aliases and static files without mutating source schemas', async () => {
  const app = new StandardOpenAPIHono();
  const schemas = { User: { type: 'string' as const } };

  const docs = app.documents(
    { ...config, components: { schemas } },
    {
      formats: ['json', 'yaml'],
      schemaMetadata: { User: { example: 'Ada' }, Other: { description: 'unused' } },
    },
  );

  const target = new Hono();
  docs.mount(target, '/api', { aliases: ['/spec'] });
  const yaml = await target.request('/spec.yaml');
  expect(yaml.headers.get('content-type')).toBe('application/yaml');
  const value = load(await yaml.text());
  expect(value).toEqual(await (await target.request('/api.json')).json());
  expect(value).toEqual(load(await docs.render('yaml')));
  expect(value).toMatchObject({ components: { schemas: { User: { example: 'Ada' } } } });
  expect(value).not.toHaveProperty('components.schemas.Other');
  expect(schemas.User).not.toHaveProperty('example');
});

test('filters transformed nested operations consistently across document formats', async () => {
  const child = new StandardOpenAPIHono();
  const route = { method: 'get', path: '/status', responses: { 200: { description: 'OK' } } } as const;
  child.openapi(route, c => c.json({}));
  child.openapi({ ...route, path: '/bootstrap', metadata: { since: 2 } }, c => c.json({}));
  child.openapi({ ...route, path: '/hidden', hide: true }, c => c.json({}));

  const app = new StandardOpenAPIHono({
    plugins: [{ name: 'transform', transformRoute: () => ({ responses: { 200: { description: 'Transformed' } } }) }],
  });

  app.route('/api', new StandardOpenAPIHono().route('/sync', child));

  const seen: string[] = [];

  const options: GeneratorOptions = {
    includeRoute: operation => {
      seen.push(`${operation.method} ${operation.path}`);

      const { metadata = {} } = operation;

      return !('since' in metadata) || metadata.since !== 2;
    },
  };

  const filtered = app.getOpenAPIDocument(config, options);
  expect(seen).toEqual(['get /api/sync/status', 'get /api/sync/bootstrap']);
  expect(Object.keys(filtered.paths ?? {})).toEqual(['/api/sync/status']);
  expect(filtered.paths?.['/api/sync/status']?.get?.responses?.[200]).toEqual({ description: 'Transformed' });
  const full = app.getOpenAPIDocument(config);
  expect(Object.keys(full.paths ?? {})).toEqual(['/api/sync/status', '/api/sync/bootstrap']);
  expect(JSON.stringify(full)).not.toContain('metadata');
  const docs = app.documents(config, { formats: ['json', 'yaml'], generatorOptions: options });
  docs.mount(app, '/public');
  app.doc('/v1', config, options);

  const [yaml, json, unfiltered] = await Promise.all([
    docs.render('yaml'),
    docs.render('json'),
    app.documents(config).render('yaml'),
  ]);

  expect(load(unfiltered)).toEqual(full);
  expect(load(yaml)).toEqual(filtered);
  expect(JSON.parse(json)).toEqual(filtered);

  for (const path of ['/v1', '/public.json', '/public.yaml']) {
    expect(load(await (await app.request(path)).text())).toEqual(filtered);
  }

  expect((await app.request('/api/sync/bootstrap')).status).toBe(200);
});
