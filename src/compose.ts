import type { StandardSchemaV1 as Schema, StandardJSONSchemaV1 as Json } from '@standard-schema/spec';

import { StandardOpenAPIError, UnsupportedSchemaError } from './errors.ts';
import { describeMember } from './json-schema.ts';
import { isObjectLike } from './json-value.ts';
import { isStandardSchema, isStandardJSONSchema, type SchemaIO } from './standard-schema.ts';
import type { SchemaOrReference } from './types.ts';

type Contract<I, O> = ComposedSchema & Schema<I, O> & Json<I, O>;

type Value<S extends Schema, K extends SchemaIO> = K extends 'input' ? Schema.InferInput<S> : Schema.InferOutput<S>;

type Combined<S extends readonly Schema[], K extends SchemaIO> = S extends readonly [
  infer First extends Schema,
  ...infer Rest extends Schema[],
]
  ? Value<First, K> & Combined<Rest, K>
  : unknown;

type Fields<S extends Record<string, Schema>, K extends SchemaIO, O, N> = {
  -readonly [P in keyof S as P extends O ? never : P]: Value<S[P], K> | (P extends N ? null : never);
} & { -readonly [P in keyof S as P extends O ? P : never]?: Value<S[P], K> | (P extends N ? null : never) };

type Raw = Schema.InferInput<Schema>;

function describe(schema: Schema, side: SchemaIO, options: Json.Options, nested = false) {
  if (!isStandardJSONSchema(schema)) {
    throw new UnsupportedSchemaError(schema['~standard'].vendor);
  }

  return nested ? describeMember(schema, side, options) : schema['~standard'].jsonSchema[side](options);
}

function contract(
  composite: ComposedSchema,
  validate: Schema['~standard']['validate'],
  document: (side: SchemaIO, options: Json.Options) => ReturnType<Json.Converter['input']>,
): Contract<Raw, Raw> {
  return {
    ...composite,
    '~standard': {
      version: 1,
      vendor: 'hono-standard-openapi',
      validate,
      jsonSchema: { input: options => document('input', options), output: options => document('output', options) },
    },
  };
}

function merge(left: Raw, right: Raw): Schema.Result<Raw> {
  if (Object.is(left, right)) {
    return { value: left };
  }

  if (Array.isArray(left) && Array.isArray(right) && left.length === right.length) {
    const values: Raw[] = [];

    for (const [index, item] of left.entries()) {
      const result = merge(item, right[index]);

      if (result.issues) {
        return result;
      }

      values.push(result.value);
    }

    return { value: values };
  }

  if (
    isObjectLike(left) &&
    isObjectLike(right) &&
    Object.getPrototypeOf(left) === Object.prototype &&
    Object.getPrototypeOf(right) === Object.prototype
  ) {
    const entries = new Map<string, Raw>(Object.entries(left));

    for (const [key, value] of Object.entries(right)) {
      const result = entries.has(key) ? merge(entries.get(key), value) : { value };

      if (result.issues) {
        return result;
      }

      entries.set(key, result.value);
    }

    return { value: Object.fromEntries(entries) };
  }

  return { issues: [{ message: 'Incompatible allOf outputs' }] };
}

type Composite =
  | { readonly kind: 'array'; readonly items: Schema }
  | { readonly kind: typeof COMPOSITE_KINDS.ALL_OF; readonly schemas: readonly SchemaOrReference[] }
  | {
      readonly kind: typeof COMPOSITE_KINDS.OBJECT;
      readonly base?: Schema | undefined;
      readonly optional: readonly string[];
      readonly nullable: readonly string[];
      readonly properties: Readonly<Record<string, SchemaOrReference>>;
    };

/**
 * Several schemas presented to the document as one `allOf`, or several properties presented as one
 * object.
 *
 * Built by {@link allOf} or {@link objectSchema}; carries the member schemas rather than a converted
 * fragment, since each member may come from a different Standard Schema library and needs its own
 * conversion.
 */
export interface ComposedSchema {
  readonly [COMPOSE]: Composite;
}

const COMPOSE: unique symbol = Symbol.for('@kamaalio/hono-standard-openapi/compose');

const COMPOSITE_KINDS = { ALL_OF: 'allOf', OBJECT: 'object' } as const;

/**
 * Presents several schemas to a route as one `allOf`, so e.g. a base object and an app-supplied
 * extension can each keep their own schema library while the document sees a single composite.
 *
 * Standard Schema members validate the same input and merge compatible outputs.
 * Every member converts independently: one that names itself becomes a `$ref` to its own component,
 * exactly as it would if it were the route's only schema.
 */
export function allOf<const S extends readonly Schema[]>(
  schemas: S,
): Contract<Combined<S, 'input'>, Combined<S, 'output'>>;
export function allOf(schemas: readonly SchemaOrReference[]): ComposedSchema;
export function allOf(schemas: readonly SchemaOrReference[]): ComposedSchema {
  const composite: ComposedSchema = { [COMPOSE]: { kind: COMPOSITE_KINDS.ALL_OF, schemas } };

  if (!schemas.every(isStandardSchema)) {
    return composite;
  }

  return contract(
    composite,
    async (value, options) => {
      let output = value;

      for (const [index, schema] of schemas.entries()) {
        const result = await schema['~standard'].validate(value, options);

        if (result.issues) {
          return result;
        }

        const merged = index === 0 ? result : merge(output, result.value);

        if (merged.issues) {
          return merged;
        }

        output = merged.value;
      }

      return { value: output };
    },
    (side, options) => ({ allOf: schemas.map(schema => describe(schema, side, options)) }),
  );
}

type Members<B extends Schema> = { [K in keyof Schema.InferInput<B>]-?: Schema };

type Replaced<T, S, K extends SchemaIO> = {
  [P in keyof T]: P extends keyof S ? (S[P] extends Schema ? Value<S[P], K> | Extract<T[P], null> : never) : never;
};

function objectDocument(base: Schema, side: SchemaIO, options: Json.Options) {
  const doc = describe(base, side, options, true);

  if (!isObjectLike(doc.properties)) {
    throw new StandardOpenAPIError('Expected inline object properties');
  }

  return { ...doc, required: doc.required, properties: doc.properties };
}

/** Keep the base document and validate each field through its declared member exactly once. */
export function objectSchema<B extends Schema, const S extends Members<B>>(
  base: B,
  properties: S,
): Contract<Replaced<Schema.InferInput<B>, S, 'input'>, Replaced<Schema.InferOutput<B>, S, 'output'>>;
/**
 * Builds an object schema out of independently-converted properties, required unless listed as optional.
 *
 * With Standard Schema members, validation issues include the property name.
 * Exists to nest a schema from one library inside a property of an object described by another —
 * for example, folding an app-supplied extension under the `user` key of a base response that
 * {@link allOf} then composes with the rest of that response.
 */
export function objectSchema<
  const S extends Record<string, Schema>,
  O extends keyof S & string = never,
  N extends keyof S & string = never,
>(
  properties: S,
  options?: { optional?: readonly O[]; nullable?: readonly N[] },
): Contract<Fields<S, 'input', O, N>, Fields<S, 'output', O, N>>;
export function objectSchema(properties: Readonly<Record<string, SchemaOrReference>>): ComposedSchema;
export function objectSchema(
  source: Schema | Readonly<Record<string, SchemaOrReference>>,
  settings:
    | Readonly<Record<string, SchemaOrReference>>
    | { optional?: readonly string[]; nullable?: readonly string[] } = {},
): ComposedSchema {
  if (isStandardSchema(source)) {
    return basedObject(source, settings);
  }

  return buildObject(source, settings);
}

interface Settings {
  optional?: readonly string[];
  nullable?: readonly string[];
}

function basedObject(base: Schema, properties: Readonly<Record<string, SchemaOrReference>> | Settings) {
  const doc = objectDocument(base, 'input', { target: 'draft-2020-12' });
  const keys = Object.keys(doc.properties);
  const required = doc.required;
  const optional = keys.filter(key => !Array.isArray(required) || !required.includes(key));

  const nullable = keys.filter(key => {
    const field = doc.properties[key];

    return (
      isObjectLike(field) &&
      Array.isArray(field.anyOf) &&
      field.anyOf.some(branch => isObjectLike(branch) && branch.type === 'null')
    );
  });

  const members = new Map<string, Schema>();

  for (const [key, member] of Object.entries(properties)) {
    if (!keys.includes(key) || !isStandardSchema(member)) {
      throw new StandardOpenAPIError('Invalid object member ' + key);
    }

    members.set(key, member);
  }

  if (members.size !== keys.length) {
    throw new StandardOpenAPIError('Declare every base property');
  }

  return buildObject(Object.fromEntries(members), { optional, nullable }, base);
}

function buildObject(
  properties: Readonly<Record<string, SchemaOrReference>>,
  settings: Settings | Readonly<Record<string, SchemaOrReference>>,
  base?: Schema,
): ComposedSchema {
  const optional: readonly string[] = Array.isArray(settings.optional) ? settings.optional : [];
  const nullable: readonly string[] = Array.isArray(settings.nullable) ? settings.nullable : [];

  const composite: ComposedSchema = {
    [COMPOSE]: { kind: COMPOSITE_KINDS.OBJECT, properties, optional, nullable, base },
  };

  const members = new Map<string, Schema>();

  for (const [key, schema] of Object.entries(properties)) {
    if (!isStandardSchema(schema)) {
      return composite;
    }

    members.set(key, schema);
  }

  return contract(
    composite,
    async (value, options) => {
      if (!isObjectLike(value)) {
        return { issues: [{ message: 'Expected an object' }] };
      }

      const output = new Map<string, Raw>();

      for (const [key, schema] of members) {
        if (!Object.hasOwn(value, key)) {
          if (optional.includes(key)) {
            continue;
          }

          return { issues: [{ message: 'Required property', path: [key] }] };
        }

        if (value[key] === null && nullable.includes(key)) {
          output.set(key, null);
          continue;
        }

        const result = await schema['~standard'].validate(value[key], options);

        if (result.issues) {
          return { issues: result.issues.map(issue => ({ ...issue, path: [key, ...(issue.path ?? [])] })) };
        }

        output.set(key, result.value);
      }

      return { value: Object.fromEntries(output) };
    },
    (side, options) => {
      const doc = base ? objectDocument(base, side, options) : undefined;

      const properties = Object.fromEntries(
        [...members].map(([key, schema]) => {
          const child = base && composition(schema);

          const value =
            child?.kind === 'array'
              ? { type: 'array', items: describe(child.items, side, options, true) }
              : describe(schema, side, options, !!base);

          const original: Raw = doc?.properties[key];
          const field = propertyDocument(value, nullable.includes(key));

          return [key, isObjectLike(original) ? { ...original, ...field } : field];
        }),
      );

      if (doc) {
        return { ...doc, properties };
      }

      return { properties, required: [...members.keys()].filter(key => !optional.includes(key)), type: 'object' };
    },
  );
}

export function isComposedSchema<T>(value: T): value is T & ComposedSchema {
  return typeof value === 'object' && value !== null && COMPOSE in value;
}

export function compositeOf(schema: ComposedSchema): Composite {
  return schema[COMPOSE];
}

/** Compose a list of independently validated records, retaining item paths for plugins. */
export function arraySchema<S extends Schema>(items: S): Contract<Value<S, 'input'>[], Value<S, 'output'>[]>;
export function arraySchema(items: Schema): Contract<Raw, Raw> {
  return contract(
    { [COMPOSE]: { kind: 'array', items } },
    async (value, options) => {
      if (!Array.isArray(value)) {
        return { issues: [{ message: 'Expected an array' }] };
      }

      const values: Raw[] = [];

      for (const [index, item] of value.entries()) {
        const result = await items['~standard'].validate(item, options);

        if (result.issues) {
          return { issues: result.issues.map(issue => ({ ...issue, path: [index, ...(issue.path ?? [])] })) };
        }

        values.push(result.value);
      }

      return { value: values };
    },
    (side, options) => ({ type: 'array', items: describe(items, side, options) }),
  );
}

/** Inspect a composition without relying on a schema library's internals. */
export function composition(schema: Schema) {
  return isComposedSchema(schema) ? compositeOf(schema) : undefined;
}

export function propertyDocument<T>(document: T, nullable: boolean) {
  return nullable ? { anyOf: [document, { type: 'null' as const }] } : document;
}
