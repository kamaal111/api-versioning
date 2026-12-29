import type { StandardOpenAPIHono } from '@kamaalio/hono-standard-openapi';
import type { Env, Handler, Hono } from 'hono';

import { invalid } from './failure.ts';
import type { Active, defineVersions, Version } from './registry.ts';

type Source = Pick<StandardOpenAPIHono, 'getOpenAPIDocument'>;

type Config = Parameters<Source['getOpenAPIDocument']>[0];

type Document = ReturnType<Source['getOpenAPIDocument']>;

type Metadata = Omit<Config, 'info'> & { info: Omit<Config['info'], 'version'> };

interface Options<I extends number> {
  /** Format the document's info.version. Defaults to the decimal ID. */
  formatVersion?: (id: I) => string;
}

interface Format {
  /** MIME type returned for this extension. */
  contentType: string;
  /** Render the generated document, for example with a YAML serializer. */
  serialize: (document: Document) => string;
}

export interface Documents<I extends number> {
  /** Generate the latest active contract or select an active ID with `{ version: 1 }`. */
  getDocument(app: Source, config: Metadata, options?: Options<I> & { version?: I }): Document;
  /** Generate each active contract in registry order, keyed by version ID. */
  getDocuments(app: Source, config: Metadata, options?: Options<I>): ReadonlyMap<I, Document>;
  /**
   * Serve JSON at `<path>.json` and `<path>/v<id>.json`. The unversioned URL uses the latest active ID.
   * @param app - Router that serves the documents.
   * @param path - URL prefix without a trailing slash or extension.
   * @param config - OpenAPI metadata shared across versions.
   * @param options - Set `source` to document another router and `formats` to add renderers by extension.
   * @example
   * ```ts
   * plugin.doc(app, '/openapi', { openapi: '3.1.1', info: { title: 'Users' } });
   * ```
   */
  doc<E extends Env>(
    app: Pick<Hono<E>, 'get'> & Partial<Source>,
    path: string,
    config: Metadata,
    options?: Options<I> & { source?: Source; formats?: Record<string, Format> },
  ): void;
}

/** Bind document generation and route registration to the same active version IDs. */
export function documents<H extends readonly Version[]>(
  registry: ReturnType<typeof defineVersions<H>>,
  handlers: Set<object>,
): Documents<Active<H[number]>['id']> {
  type Id = Active<H[number]>['id'];

  const ids = registry.activeVersions.map((entry): Id => entry.id);
  const latest = ids.at(-1);

  function getDocument(app: Source, config: Metadata, options?: Options<Id> & { version?: Id }): Document {
    const id = options?.version ?? latest;

    if (id === undefined || !ids.includes(id)) {
      return invalid('Select an active document version');
    }

    const version = options?.formatVersion?.(id) ?? String(id);

    return app.getOpenAPIDocument({ ...config, info: { ...config.info, version } }, registry.schemaOptions(id));
  }

  return {
    getDocument,
    getDocuments(app, config, options) {
      return new Map(ids.map(version => [version, getDocument(app, config, { ...options, version })]));
    },
    doc(app, path, config, options) {
      const source = options?.source ?? app;
      const generate = source.getOpenAPIDocument?.bind(source);

      if (!generate) {
        return invalid('Provide an OpenAPI source router');
      }

      const formats = {
        json: { contentType: 'application/json', serialize: (document: Document) => JSON.stringify(document) },
        ...options?.formats,
      } satisfies Record<string, Format>;

      for (const [extension, format] of Object.entries(formats)) {
        const serve = (version: Id | undefined): Handler => {
          return c => {
            const document = getDocument({ getOpenAPIDocument: generate }, config, { ...options, version });

            return c.body(format.serialize(document), 200, { 'Content-Type': format.contentType });
          };
        };

        const current = serve(latest);
        handlers.add(current);
        app.get(path + '.' + extension, current);

        for (const entry of registry.versions) {
          const id = ids.find(value => value === entry.id);
          const handler: Handler = id === undefined ? c => c.notFound() : serve(id);
          handlers.add(handler);
          app.get(path + '/v' + entry.id + '.' + extension, handler);
        }
      }
    },
  };
}
