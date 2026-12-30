import type { Hook } from '@hono/standard-validator';
import type { StandardSchemaV1 } from '@standard-schema/spec';
import { type Context, type Env, Hono, type Schema, type ToSchema, type ValidationTargets } from 'hono';
import type { BlankInput, BlankSchema, H, Handler, MergePath, MergeSchemaPath, RouterRoute } from 'hono/types';
import { mergePath } from 'hono/utils/url';
import type { OpenAPIObject } from 'openapi3-ts/oas31';

import { JSON_CONTENT_TYPE, responseMiddleware, transformSchemas } from './contracts.ts';
import { publisher, type PublishOptions } from './documents.ts';
import { type DocumentConfig, type GeneratorOptions, OpenAPIGenerator } from './generator.ts';
import { createRequestValidator } from './hono5-validator.ts';
import { PathTemplateRouter } from './path-router.ts';
import { toOpenAPIPath } from './path-template.ts';
import { checkNames, type OpenAPIPlugin, provideOptions, validationResolver } from './plugin.ts';
import { OpenAPIRegistry } from './registry.ts';
import {
  getCompiledRoutePath,
  type OpenAPIRoute,
  type RouteConfig,
  type RouteHook,
  type RouteMiddlewareList,
} from './route.ts';
import { isStandardJSONSchema, type StandardSchema } from './standard-schema.ts';
import { provideStream } from './stream.ts';
import type { RouteEnv, RouteHandler, RoutesToSchema, RouteToSchema } from './type-inference.ts';
import { type ContentObject, type RouteConfigBase, PARAMETER_SOURCES, type RouteRequest } from './types.ts';

export interface StandardOpenAPIHonoOptions<E extends Env> {
  /** Install plugins in declaration order. Parent plugins also apply to mounted OpenAPI routes. */
  readonly plugins?: readonly OpenAPIPlugin<E>[];
  /** Runs for every validation on this app, and on apps mounted under it that define none. */
  readonly defaultHook?: Hook<unknown, E, string>;
  /** Resolve options for each Standard Schema validation after route middleware runs. */
  readonly validationOptions?: (c: Context<E>) => StandardSchemaV1.Options | undefined;
}

type HonoInit<E extends Env> = ConstructorParameters<typeof Hono<E>>[0] & StandardOpenAPIHonoOptions<E>;

interface ValidationSettings<E extends Env> {
  readonly options: StandardOpenAPIHonoOptions<E>;
  parent?: ValidationSettings<E>;
}

function inherited<E extends Env, T>(
  settings: ValidationSettings<E>,
  select: (options: StandardOpenAPIHonoOptions<E>) => T | undefined,
): T | undefined {
  const local = select(settings.options);

  if (local != null || settings.parent == null) {
    return local;
  }

  const visited = new Set([settings]);
  let current: ValidationSettings<E> | undefined = settings.parent;

  while (current != null && !visited.has(current)) {
    const value = select(current.options);

    if (value != null) {
      return value;
    }

    visited.add(current);
    current = current.parent;
  }

  return undefined;
}

const FORM_CONTENT_TYPES = ['multipart/form-data', 'application/x-www-form-urlencoded'];

/**
 * A Hono app that documents itself.
 *
 * Routes registered through {@link StandardOpenAPIHono.openapi} are both served and recorded, so the
 * document can never drift from what the server actually accepts.
 */
export class StandardOpenAPIHono<
  E extends Env = Env,
  S extends Schema = BlankSchema,
  BasePath extends string = '/',
> extends Hono<E, S, BasePath> {
  readonly defaultHook: StandardOpenAPIHonoOptions<E>['defaultHook'];
  readonly validationOptions: StandardOpenAPIHonoOptions<E>['validationOptions'];
  readonly #plugins: readonly OpenAPIPlugin<E>[];
  // Index the first route entry after user middleware, including routes mounted from children.
  readonly #entries = new Map<
    number,
    {
      route: RouteConfig;
      documented: RouteConfigBase;
      names: string[];
      before: number;
      validators: number;
      build: (request: RouteRequest | undefined) => H[];
    }
  >();
  readonly #registry: OpenAPIRegistry;
  readonly #pathRouter: PathTemplateRouter<[H, RouterRoute]>;
  readonly #settings: ValidationSettings<E> = { options: this };

  constructor(init?: HonoInit<E>) {
    super(init);
    this.#pathRouter = new PathTemplateRouter(this.router);
    this.router = this.#pathRouter;
    this.#registry = new OpenAPIRegistry();
    this.defaultHook = init?.defaultHook;
    this.validationOptions = init?.validationOptions;
    this.#plugins = init?.plugins ?? [];
    checkNames(this.#plugins.map(plugin => plugin.name));

    for (const plugin of this.#plugins) {
      if (plugin.middleware) {
        this.use(plugin.middleware);
      }

      if (plugin.validationOptions) {
        this.use(provideOptions(plugin.validationOptions));
      }
    }
  }

  /** Routes and components recorded for this app's document. */
  get openAPIRegistry(): OpenAPIRegistry {
    return this.#registry;
  }

  /** Registers a route: mounts it, validates its request, and records it in the document. */
  openapi<R extends RouteConfig>(
    route: R,
    handler: RouteHandler<R, RouteEnv<R['middleware'], E>>,
    hook?: RouteHook<R, E>,
  ): StandardOpenAPIHono<E, S & RouteToSchema<R, BasePath>, BasePath> {
    const transformed = this.#transform(route);
    const { hide, middleware, ...metadata } = transformed;
    const documented = { ...metadata, path: mergePath('/', route.path) };
    const { path, mixedSegments } = getCompiledRoutePath(route);

    if (hide !== true) {
      this.openAPIRegistry.registerPath(documented);
    }

    const effectiveHook: Hook<unknown, E, string> = (result, c) => {
      const resolved = hook ?? this.getDefaultHook();

      return resolved?.(result, c);
    };

    const methods = [route.method];
    const paths = [path];

    this.#pathRouter.addSegments(mixedSegments);

    for (const middlewareHandler of normalizeMiddleware(middleware)) {
      this.on(methods, paths, middlewareHandler);
    }

    const selected = this.#select(transformed);
    const build = (request: RouteRequest | undefined) => this.#buildValidators(request, effectiveHook);
    const validators = build(transformed.request);

    this.#entries.set(this.routes.length, {
      route: transformed,
      documented,
      names: this.#plugins.map(plugin => plugin.name),
      before: selected.length,
      validators: validators.length,
      build,
    });

    for (const middlewareHandler of [...selected, ...validators]) {
      this.on(methods, paths, middlewareHandler);
    }

    this.on(methods, paths, handler);

    return this;
  }

  /**
   * Registers reusable route definitions, mounting and documenting each one.
   *
   * The configs are inferred as a tuple and each entry is checked against its own route, so a
   * handler still sees exactly the request and responses its own route declares.
   */
  openapiRoutes<const Configs extends readonly RouteConfig[]>(routes: {
    readonly [K in keyof Configs]: OpenAPIRoute<E, Configs[K]>;
  }): StandardOpenAPIHono<E, S & RoutesToSchema<Configs, BasePath>, BasePath> {
    for (const { route, handler, hook } of routes) {
      this.openapi(route, handler, hook);
    }

    return this;
  }

  /** Mounts another app, taking its documented routes along with its handlers. */
  route<SubPath extends string, SubEnv extends Env, SubSchema extends Schema, SubBasePath extends string>(
    path: SubPath,
    app: Hono<SubEnv, SubSchema, SubBasePath>,
  ): StandardOpenAPIHono<E, MergeSchemaPath<SubSchema, MergePath<BasePath, SubPath>> & S, BasePath> {
    if (app.router instanceof PathTemplateRouter) {
      this.#pathRouter.addSegments(app.router.mixedSegments);
    }

    if (app instanceof StandardOpenAPIHono) {
      // Hono copies the route table on mount. Decorate a clone so the child stays reusable.
      checkNames([...this.#plugins, ...app.#plugins].map(plugin => plugin.name));

      const mounted = app.basePath('/');
      mounted.routes = [];
      const offset = this.routes.length;

      const prefix = toOpenAPIPath(path);
      const mapPath = (value: string) => mergePath(prefix, value);
      const documents = new Map<RouteConfigBase, RouteConfigBase>();
      let skip = 0;

      for (const [index, entry] of app.routes.entries()) {
        if (index < skip) {
          continue;
        }

        const registration = app.#entries.get(index);

        if (!registration) {
          mounted.routes.push(entry);
          continue;
        }

        const names = [...this.#plugins.map(plugin => plugin.name), ...registration.names];
        checkNames(names);
        const route = this.#transform(registration.route);

        const documented = {
          ...registration.documented,
          path: mapPath(registration.documented.path),
          request: route.request,
          responses: route.responses,
        };

        documents.set(registration.documented, documented);
        const start = offset + mounted.routes.length;
        const selected = this.#select(route);

        for (const handler of selected) {
          mounted.routes.push({ ...entry, handler });
        }

        // Copy existing middleware and replace only validators affected by this mount.
        const first = index + registration.before;
        skip = first + registration.validators;
        mounted.routes.push(...app.routes.slice(index, first));

        const validators =
          route.request === registration.route.request
            ? app.routes.slice(first, skip)
            : registration.build(route.request).map(handler => ({ ...entry, handler }));

        mounted.routes.push(...validators);
        this.#entries.set(start, {
          route,
          documented,
          names,
          before: selected.length + registration.before,
          validators: validators.length,
          build: registration.build,
        });
        mounted.routes.push(...app.routes.slice(skip, skip + 1));
        skip++;
      }

      super.route(path, mounted);
      app.#settings.parent ??= this.#settings;
      this.openAPIRegistry.absorb(app.openAPIRegistry, mapPath, documents);
    } else {
      super.route(path, app);
    }

    return this;
  }

  /** Builds the document for everything registered so far. */
  getOpenAPIDocument(config: DocumentConfig, generatorConfig: GeneratorOptions = {}): OpenAPIObject {
    return new OpenAPIGenerator(this.openAPIRegistry, generatorConfig).generateDocument(config);
  }

  /** Bind metadata and formats once for HTTP routes and static exports. */
  documents(config: DocumentConfig, options: PublishOptions = {}) {
    return publisher(() => this.getOpenAPIDocument(config, options.generatorOptions), options);
  }

  /** Serves the document as JSON at `path`. */
  doc<P extends string>(
    path: P,
    config: DocumentConfig,
    generatorConfig: GeneratorOptions = {},
  ): StandardOpenAPIHono<E, S & ToSchema<'get', MergePath<BasePath, P>, BlankInput, BlankInput>, BasePath> {
    this.get(path, c => c.json(this.getOpenAPIDocument(config, generatorConfig)));

    return this;
  }

  /** The nearest hook, preferring this app's own and falling back to the app it is mounted under. */
  getDefaultHook(): Hook<unknown, E, string> | undefined {
    return inherited(this.#settings, options => options.defaultHook);
  }

  #transform(route: RouteConfig) {
    for (const plugin of this.#plugins) {
      if (plugin.transformRoute) {
        const { request, responses } = plugin.transformRoute(route);
        route = { ...route, request, responses };
      }

      if (plugin.transformSchema) {
        route = transformSchemas(route, plugin.transformSchema);
      }
    }

    return route;
  }

  #select(route: RouteConfig) {
    return this.#plugins.flatMap(plugin => {
      const handlers = [plugin.routeMiddleware?.(route)];

      if (plugin.transformStream) {
        handlers.push(provideStream<E>(plugin.transformStream));
      }

      if (plugin.transformResponse) {
        handlers.push(responseMiddleware<E>(route, plugin.transformResponse));
      }

      return handlers.filter(handler => handler != null);
    });
  }

  #buildValidators(request: RouteRequest | undefined, hook: Hook<unknown, E, string>): Handler<E, string>[] {
    if (request == null) {
      return [];
    }

    const validators: Handler<E, string>[] = [];

    const getResolver = (c: Context<E>) => {
      return validationResolver(
        c,
        inherited(this.#settings, options => options.validationOptions),
      );
    };

    const build = (target: keyof ValidationTargets, schema: StandardSchema) => {
      return createRequestValidator(target, schema, hook, getResolver);
    };

    for (const { key, target } of VALIDATED_PARTS) {
      const schema = request[key];

      if (schema == null) {
        continue;
      }

      validators.push(build(target, schema));
    }

    const body = request.body;

    if (body != null) {
      validators.push(...buildBodyValidators(body.content, body.required === true, build));
    }

    return validators;
  }
}

const VALIDATED_PARTS = [
  { key: 'query', target: 'query' },
  { key: 'params', target: 'param' },
  { key: 'headers', target: 'header' },
  { key: 'cookies', target: 'cookie' },
] as const satisfies readonly { key: keyof RouteRequest; target: keyof ValidationTargets }[];

function buildBodyValidators<E extends Env>(
  content: ContentObject,
  required: boolean,
  build: (target: keyof ValidationTargets, schema: StandardSchema) => Handler<E, string>,
): Handler<E, string>[] {
  const validators: Handler<E, string>[] = [];

  for (const [mediaType, media] of Object.entries(content)) {
    const schema = media.schema;

    if (!isStandardJSONSchema(schema)) {
      continue;
    }

    let target: 'json' | 'form';

    if (JSON_CONTENT_TYPE.test(mediaType)) {
      target = 'json';
    } else if (FORM_CONTENT_TYPES.some(formType => mediaType.startsWith(formType))) {
      target = 'form';
    } else {
      continue;
    }

    const validator = build(target, schema);
    validators.push(required ? validator : skipWhenBodyAbsent(validator, mediaType, target));
  }

  return validators;
}

/**
 * Lets an optional body through when the request didn't send one.
 *
 * The handler still gets an empty value from `c.req.valid()`, so it can read the body the same way
 * whether or not the caller supplied it.
 */
function skipWhenBodyAbsent<E extends Env>(
  validator: Handler<E, string>,
  mediaType: string,
  target: 'json' | 'form',
): Handler<E, string> {
  const expectedContentType = mediaType.replace(/;.*/, '');

  return async (c, next) => {
    const contentType = c.req.header('content-type');

    if (contentType != null && contentType.startsWith(expectedContentType)) {
      return validator(c, next);
    }

    c.req.addValidatedData(target, {});

    await next();

    return undefined;
  };
}

function isSingleMiddleware(value: RouteMiddlewareList): value is H {
  return !Array.isArray(value);
}

function normalizeMiddleware(middleware: RouteConfig['middleware']): H[] {
  if (middleware == null) {
    return [];
  }

  if (isSingleMiddleware(middleware)) {
    return [middleware];
  }

  return [...middleware];
}

/**
 * The documenting app type behind a plain Hono type.
 *
 * Hono's own chaining methods return `Hono`, which loses the registry from the type but not from the
 * value; this names what the value actually is.
 */
export type HonoToStandardOpenAPIHono<T> =
  T extends Hono<infer E, infer S, infer BasePath> ? StandardOpenAPIHono<E, S, BasePath> : T;

/** Restores an app's type after Hono's own chaining methods widen it. */
export function $<E extends Env, S extends Schema, BasePath extends string>(
  app: Hono<E, S, BasePath>,
): StandardOpenAPIHono<E, S, BasePath> {
  if (!(app instanceof StandardOpenAPIHono)) {
    throw new TypeError('The chaining helper only accepts a StandardOpenAPIHono instance.');
  }

  return app;
}

export { PARAMETER_SOURCES };
