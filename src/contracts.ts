import type { StandardSchemaV1 } from '@standard-schema/spec';
import type { Context, Env, MiddlewareHandler } from 'hono';

import { StandardOpenAPIError } from './errors.ts';
import type { OpenAPIPlugin } from './plugin.ts';
import type { RouteConfig } from './route.ts';
import { isStandardJSONSchema, type StandardSchema } from './standard-schema.ts';
import { encode } from './stream.ts';
import { type ContentObject, PARAMETER_SOURCES } from './types.ts';

export const JSON_CONTENT_TYPE = /^application\/([a-z\d.+-]+\+)?json(?:;|$)/i;

const streams = new WeakMap<StandardSchema, StandardSchema>();

class StreamResponse<T, Status extends number> extends Response {
  declare readonly _data: T;
  declare readonly _status: Status;
  declare readonly _format: 'json';
}

/**
 * Document a JSON response whose producer writes the final bytes without buffering.
 * @param source - Schema describing the complete JSON value.
 * @returns A route schema and a typed response sender.
 * @example
 * ```ts
 * const users = jsonStream(UsersSchema);
 * // Declare users.schema in the route response and send the encoded JSON.
 * return users.send(encodeUsers(), 200);
 * ```
 */
export function jsonStream<S extends StandardSchema>(source: S) {
  const schema: Pick<S, '~standard'> = { '~standard': source['~standard'] };
  streams.set(schema, source);

  return {
    /** Use this schema in the response content declaration. */
    schema,
    /** Stream object fields and iterable records. A successful commit releases the closing brace. */
    async sendFields<const Status extends number>(
      c: Context,
      fields: Parameters<typeof encode<S>>[2],
      status: Status,
      commit: () => Promise<void> = async () => {},
    ) {
      return this.send(await encode(c, source, fields, commit), status);
    },
    /** Send UTF-8 JSON with the declared status and optional headers. */
    send<const Status extends number>(
      body: ReadableStream<Uint8Array>,
      status: Status,
      headers?: ConstructorParameters<typeof Headers>[0],
    ) {
      const fields = new Headers(headers);
      fields.set('Content-Type', 'application/json');

      return new StreamResponse<StandardSchemaV1.InferOutput<S>, Status>(body, { status, headers: fields });
    },
  };
}

export type SchemaContext = Pick<RouteConfig, 'method' | 'path'> &
  (
    | { direction: 'request'; target: (typeof PARAMETER_SOURCES)[number]['key'] | 'json' }
    | { direction: 'response'; target: 'json'; status: number; streaming: boolean }
  );

type Transform = NonNullable<OpenAPIPlugin['transformSchema']>;

/** Apply schema hooks to the same route copy used by validators and the generator. */
export function transformSchemas(route: RouteConfig, transform: Transform) {
  const { method, path } = route;

  function json(input: ContentObject, status?: number) {
    const content = { ...input };

    for (const [type, media] of Object.entries(input)) {
      if (!JSON_CONTENT_TYPE.test(type) || !isStandardJSONSchema(media.schema)) {
        continue;
      }

      const source = streams.get(media.schema);

      const schema = transform(
        source ?? media.schema,
        status === undefined
          ? { method, path, direction: 'request', target: 'json' }
          : { method, path, direction: 'response', target: 'json', status, streaming: !!source },
      );

      content[type] = { ...media, schema: source ? jsonStream(schema).schema : schema };
    }

    return content;
  }

  const request = route.request && { ...route.request };

  if (request) {
    for (const { key } of PARAMETER_SOURCES) {
      const schema = request[key];

      if (schema) {
        request[key] = transform(schema, { method, path, direction: 'request', target: key });
      }
    }

    if (request.body) {
      request.body = { ...request.body, content: json(request.body.content) };
    }
  }

  const responses = { ...route.responses };

  for (const [status, response] of Object.entries(responses)) {
    if (/^2\d\d$/.test(status) && 'content' in response && response.content) {
      responses[status] = { ...response, content: json(response.content, Number(status)) };
    }
  }

  return { ...route, request, responses };
}

function invalidate(response: Response) {
  response.headers.delete('etag');
  response.headers.delete('content-length');
}

/** Select a converter before consuming the response so untouched bodies stay readable. */
export function responseMiddleware<E extends Env>(
  route: RouteConfig,
  select: NonNullable<OpenAPIPlugin<E>['transformResponse']>,
): MiddlewareHandler<E> {
  return async (c, next) => {
    await next();
    const response = c.res;
    const entry = route.responses[response.status];
    const contentType = response.headers.get('content-type');
    const type = contentType?.split(';')[0]?.trim().toLowerCase();

    if (
      !response.ok ||
      !response.body ||
      !contentType ||
      !type ||
      !JSON_CONTENT_TYPE.test(type) ||
      !entry ||
      !('content' in entry)
    ) {
      return;
    }

    const schema = entry.content?.[type]?.schema;

    if (!isStandardJSONSchema(schema) || streams.has(schema)) {
      return;
    }

    const convert = select(schema, c);

    if (!convert) {
      return;
    }

    const original = new Uint8Array(await response.arrayBuffer());

    try {
      const result = await convert(JSON.parse(new TextDecoder().decode(original)));

      if (result instanceof Response) {
        invalidate(response);
        c.res = result;

        return;
      }

      const serialized = JSON.stringify(result);

      if (serialized === undefined) {
        throw new StandardOpenAPIError('Expected a JSON response');
      }

      const body = new TextEncoder().encode(serialized);

      if (original.length !== body.length || original.some((byte, index) => byte !== body[index])) {
        invalidate(response);
      }

      c.res = new Response(body, {
        status: response.status,
        statusText: response.statusText,
        headers: { 'Content-Type': contentType },
      });
    } catch (error) {
      invalidate(response);
      throw error;
    }
  };
}
