import type { StandardSchemaV1 } from '@standard-schema/spec';
import { z } from 'zod';

import { standardSchema } from './helpers.ts';
import { allOf, objectSchema } from '../src/index.ts';

const options = { target: 'draft-2020-12' } as const;

test('combines inferred fields and validates nested values against the original input', async () => {
  const base = z.object({ user: z.object({ id: z.string() }) });
  const extras = objectSchema({ user: z.object({ id: z.string(), enabled: z.boolean() }) });
  const session = allOf([base, extras]);

  type Session = StandardSchemaV1.InferOutput<typeof session>;

  expectTypeOf<Session['user']['enabled']>().toEqualTypeOf<boolean>();
  const input = { user: { id: '1', enabled: true } };
  expect(await session['~standard'].validate(input)).toEqual({ value: input });
  expect(await session['~standard'].validate({ user: { id: '1' } })).toMatchObject({
    issues: [{ path: ['user', 'enabled'] }],
  });
  expect(session['~standard'].jsonSchema.output(options)).toMatchObject({
    allOf: [{ type: 'object' }, { required: ['user'] }],
  });
  expect(session['~standard'].jsonSchema.input(options)).toMatchObject({
    allOf: [{ type: 'object' }, { required: ['user'] }],
  });
});

test('rejects missing fields, invalid objects and conflicting outputs', async () => {
  const bad = standardSchema({ validate: async () => ({ issues: [{ message: 'invalid' }] }) });
  const schema = objectSchema({ id: bad })['~standard'];
  expect(await schema.validate(null)).toHaveProperty('issues');
  expect(await schema.validate({})).toMatchObject({ issues: [{ path: ['id'] }] });
  expect(await schema.validate({ id: 1 })).toEqual({ issues: [{ message: 'invalid', path: ['id'] }] });
  const conflict = allOf([z.object({ id: z.number() }), z.object({ id: z.number().transform(value => value + 1) })]);
  expect(await conflict['~standard'].validate({ id: 1 })).toMatchObject({
    issues: [{ message: 'Incompatible allOf outputs' }],
  });
});

test('keeps fragments documentation-only and reports missing converters', () => {
  expect(objectSchema({ name: { type: 'string' } })).not.toHaveProperty('~standard');
  const validator: StandardSchemaV1 = { '~standard': { version: 1, vendor: 'test', validate: value => ({ value }) } };
  expect(() => allOf([validator])['~standard'].jsonSchema.output(options)).toThrow('test');
});

test('merges matching arrays by index and rejects incompatible records', async () => {
  const ids = z.array(z.object({ id: z.number() }));
  const names = z.array(z.object({ name: z.string() }));
  const input = [{ id: 1, name: 'Ada' }];
  expect(await allOf([ids, names])['~standard'].validate(input)).toEqual({ value: input });
  const changed = ids.transform(() => [{ id: 2 }]);
  expect(await allOf([ids, changed])['~standard'].validate(input)).toHaveProperty('issues');
});

test('retains array members and validation paths', async () => {
  const { arraySchema, composition } = await import('../src/index.ts');
  const { z } = await import('zod');
  const item = z.object({ name: z.string() });
  const list = arraySchema(item);
  expect(composition(list)).toEqual({ kind: 'array', items: item });
  expect(composition(item)).toBeUndefined();
  expect(await list['~standard'].validate([{ name: 'ok' }])).toEqual({ value: [{ name: 'ok' }] });
  expect(await list['~standard'].validate([{}])).toMatchObject({ issues: [{ path: [0, 'name'] }] });
  expect(await list['~standard'].validate(null)).toHaveProperty('issues');
  expect(list['~standard'].jsonSchema.output({ target: 'draft-2020-12' })).toMatchObject({ type: 'array' });
});

test('locates pathless array issues', async () => {
  const { arraySchema } = await import('../src/index.ts');
  const schema = arraySchema(standardSchema({ validate: () => ({ issues: [{ message: 'invalid' }] }) }));
  expect(await schema['~standard'].validate([1])).toMatchObject({ issues: [{ path: [0] }] });
});

test('separates optional fields from nullable fields', async () => {
  const schema = objectSchema({ nickname: z.string() }, { optional: ['nickname'], nullable: ['nickname'] });
  expect(await schema['~standard'].validate({})).toEqual({ value: {} });
  expect(await schema['~standard'].validate({ nickname: null })).toEqual({ value: { nickname: null } });
  expect(schema['~standard'].jsonSchema.output(options)).toMatchObject({
    required: [],
    properties: { nickname: { anyOf: [{ type: 'string' }, { type: 'null' }] } },
  });
});
