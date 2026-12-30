import { serve } from '@hono/node-server';

import { getCard } from './routes.ts';
import { StandardOpenAPIHono } from '../../src/index.ts';

const app = new StandardOpenAPIHono({
  defaultHook: (result, c) => {
    return !result.success ? c.json({ message: 'Expected card- followed by digits' }, 400) : undefined;
  },
});

app.openapiRoutes([getCard]);

app.doc('/openapi.json', { openapi: '3.1.1', info: { title: 'Cards API', version: '1.0.0' } });

app.get('/docs', c => {
  return c.html(`<!doctype html>
<html><head><title>Cards API</title><meta charset="utf-8"></head>
<body><div id="app"></div>
<script src="https://cdn.jsdelivr.net/npm/@scalar/api-reference"></script>
<script>Scalar.createApiReference('#app', { url: '/openapi.json' })</script>
</body></html>`);
});

serve({ fetch: app.fetch, hostname: '127.0.0.1', port: 3000 }, () => {
  console.log('Explore the Cards API at http://127.0.0.1:3000/docs');
});
