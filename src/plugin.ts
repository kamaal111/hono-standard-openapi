import type { StandardSchemaV1 } from '@standard-schema/spec';
import type { Context, Env, MiddlewareHandler } from 'hono';

import type { SchemaContext } from './contracts.ts';
import { StandardOpenAPIError } from './errors.ts';
import type { JsonValue } from './json-value.ts';
import type { RouteConfig } from './route.ts';
import type { StandardSchema } from './standard-schema.ts';

/** Install application middleware, select middleware per route, or provide validation options. */
export interface OpenAPIPlugin<E extends Env = Env> {
  /** Unique name across the plugins applied to a route, including those on parent routers. */
  readonly name: string;
  /** Return request and response schemas before validation and documentation. Treat the input as immutable. */
  readonly transformRoute?: (route: RouteConfig) => Pick<RouteConfig, 'request' | 'responses'>;
  /** Transform individual request inputs and successful JSON response schemas after transformRoute. */
  readonly transformSchema?: (schema: StandardSchema, context: SchemaContext) => StandardSchema;
  /** Return a JSON converter or skip reading the body by returning undefined. A Response replaces the result. */
  readonly transformResponse?: (
    schema: StandardSchema,
    c: Context<E>,
  ) => ((value: JsonValue) => StandardSchemaV1.InferOutput<StandardSchemaV1>) | undefined;
  /** Select a record converter before streaming. Set fields on the converter to also receive non-array fields. */
  readonly transformStream?: (
    schema: StandardSchema,
    c: Context<E>,
  ) =>
    | (((
        field: string,
        item: StandardSchemaV1.InferInput<StandardSchema>,
      ) => StandardSchemaV1.InferOutput<StandardSchema>) & { readonly fields?: boolean })
    | undefined;
  /** Run on every request under this app, including requests to mounted routers. */
  readonly middleware?: MiddlewareHandler<E>;
  /**
   * Select middleware when a route is registered or mounted. Return undefined to skip the route.
   * The selected middleware runs after the route's own middleware and before request validation.
   */
  readonly routeMiddleware?: (route: RouteConfig) => MiddlewareHandler<E> | undefined;
  /**
   * Resolve Standard Schema options after route middleware runs. Later plugins override matching
   * `libraryOptions` keys, and explicit application options take precedence.
   */
  readonly validationOptions?: (c: Context<E>) => StandardSchemaV1.Options | undefined;
}

/** Reject duplicate plugins before installing their middleware. */
export function checkNames(names: readonly string[]) {
  if (new Set(names).size !== names.length) {
    throw new StandardOpenAPIError('Duplicate OpenAPI plugin name');
  }
}

// Resolve lazily after route middleware, scoped to this request even for shared child routers.
type Resolver = () => StandardSchemaV1.Options | undefined;

const resolvers = new WeakMap<object, Resolver[]>();

/** Scope a lazy validation resolver to the current request while downstream handlers run. */
export function provideOptions<E extends Env>(
  resolve: NonNullable<OpenAPIPlugin<E>['validationOptions']>,
): MiddlewareHandler<E> {
  return async (c, next) => {
    const stack = resolvers.get(c) ?? [];
    stack.push(() => resolve(c));
    resolvers.set(c, stack);

    try {
      await next();
    } finally {
      stack.pop();
    }
  };
}

/** Combine active plugin resolvers with the nearest application resolver. */
export function validationResolver<E extends Env>(
  context: Context<E>,
  explicit: OpenAPIPlugin<E>['validationOptions'],
) {
  const stack = resolvers.get(context);

  if (!stack?.length) {
    return explicit;
  }

  return (c: Context<E>) => {
    const options = [...stack.map(resolve => resolve()), explicit?.(c)];

    return {
      libraryOptions: Object.fromEntries(options.flatMap(option => Object.entries(option?.libraryOptions ?? {}))),
    };
  };
}
