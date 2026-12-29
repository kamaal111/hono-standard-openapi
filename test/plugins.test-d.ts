import { type OpenAPIPlugin, StandardOpenAPIHono } from '../src/index.ts';

test('infers variables from plugins', () => {
  const plugin: OpenAPIPlugin<{ Variables: { tenant: string } }> = { name: 'tenant' };
  const app = new StandardOpenAPIHono({ plugins: [plugin] });
  app.get('/', c => {
    expectTypeOf(c.get('tenant')).toEqualTypeOf<string>();

    return c.text(c.get('tenant'));
  });
});
