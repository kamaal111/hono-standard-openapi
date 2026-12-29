import type { Env, Handler, Hono } from 'hono';
import type { OpenAPIObject, SchemaObject } from 'openapi3-ts/oas31';

import type { GeneratorOptions } from './generator.ts';

const contentTypes = { json: 'application/json', yaml: 'application/yaml' };

type Format = keyof typeof contentTypes;

export interface PublishOptions {
  /** Extensions served by mount. Defaults to JSON. */
  formats?: readonly Format[];
  /** Add documentation to existing components without changing validation. */
  schemaMetadata?: Readonly<Record<string, Pick<SchemaObject, 'description' | 'example'>>>;
  /** Options passed to each document generation. */
  generatorOptions?: GeneratorOptions;
}

/** Share one renderer across static exports, routes and aliases. */
export function publisher(generate: () => OpenAPIObject, options: PublishOptions) {
  async function render(format: Format) {
    const document = generate();
    const schemas = document.components?.schemas;

    for (const [name, metadata] of Object.entries(options.schemaMetadata ?? {})) {
      if (schemas && Object.hasOwn(schemas, name)) {
        schemas[name] = { ...schemas[name], ...metadata };
      }
    }

    if (format === 'json') {
      return JSON.stringify(document);
    }

    const { dump } = await import('js-yaml');

    return dump(document, { indent: 2, noRefs: true });
  }

  return {
    /** Serialize the current routes without registering an endpoint. */
    render,
    /** Register each extension and return the handlers for middleware integration. */
    mount<E extends Env>(
      app: Pick<Hono<E>, 'get'>,
      path: string,
      { aliases = [] }: { aliases?: readonly string[] } = {},
    ) {
      const handlers: Handler[] = [];

      for (const format of new Set<Format>(options.formats ?? ['json'])) {
        const handler: Handler = async c => c.body(await render(format), 200, { 'Content-Type': contentTypes[format] });
        handlers.push(handler);

        for (const prefix of new Set([path, ...aliases])) {
          app.get(prefix + '.' + format, handler);
        }
      }

      return handlers;
    },
  };
}
