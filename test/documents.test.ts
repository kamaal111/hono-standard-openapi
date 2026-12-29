import { Hono } from 'hono';
import { load } from 'js-yaml';
import { expect, test } from 'vitest';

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
