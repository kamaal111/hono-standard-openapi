import type { StandardSchemaV1 } from '@standard-schema/spec';
import type { Context, Env, MiddlewareHandler } from 'hono';

import { StandardOpenAPIError } from './errors.ts';
import type { StandardSchema } from './standard-schema.ts';

type Convert = (
  field: string,
  item: StandardSchemaV1.InferInput<StandardSchema>,
) => StandardSchemaV1.InferOutput<StandardSchema>;

type Select = (schema: StandardSchema) => Convert | undefined;

const selectors = new WeakMap<object, Select[]>();

/** Scope stream converters to the current request, including mounted routers. */
export function provideStream<E extends Env>(
  select: (schema: StandardSchema, c: Context<E>) => ReturnType<Select>,
): MiddlewareHandler<E> {
  return async (c, next) => {
    const stack = selectors.get(c) ?? [];
    stack.push(schema => select(schema, c));
    selectors.set(c, stack);

    try {
      await next();
    } finally {
      stack.pop();
    }
  };
}

type Fields<T> = {
  [K in keyof T]: NonNullable<T[K]> extends readonly (infer I)[] ? Iterable<I> | AsyncIterable<I> : T[K];
};

function sequence(value: unknown): value is Iterable<unknown> | AsyncIterable<unknown> {
  return typeof value === 'object' && value !== null && (Symbol.iterator in value || Symbol.asyncIterator in value);
}

/** Encode one record per pull. Only close the document after the producer commits. */
export async function encode<S extends StandardSchema>(
  c: Context,
  schema: S,
  fields: Fields<StandardSchemaV1.InferInput<S>>,
  commit: () => Promise<void>,
) {
  const transforms =
    selectors
      .get(c)
      ?.map(select => select(schema))
      .filter(fn => fn !== undefined) ?? [];

  const encoder = new TextEncoder();

  async function* chunks() {
    let prefix = '{';

    for (const [key, field] of Object.entries(Object(fields))) {
      if (field === undefined) {
        continue;
      }

      const header = prefix + JSON.stringify(key) + ':';
      prefix = ',';

      if (!sequence(field)) {
        yield encoder.encode(header + JSON.stringify(field));
        continue;
      }

      yield encoder.encode(header + '[');
      let comma = '';

      for await (const item of field) {
        let value = item;

        for (const transform of transforms) {
          value = await transform(key, value);
        }

        const json = JSON.stringify(value);

        if (json === undefined) {
          throw new StandardOpenAPIError('Invalid JSON stream item');
        }

        yield encoder.encode(comma + json);
        comma = ',';
      }

      yield encoder.encode(']');
    }

    await commit();
    yield encoder.encode(prefix === '{' ? '{}' : '}');
  }

  const source = chunks();

  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      const chunk = await source.next();

      if (chunk.done) {
        controller.close();
      } else {
        controller.enqueue(chunk.value);
      }
    },
    async cancel() {
      await source.return(undefined);
    },
  });
}
