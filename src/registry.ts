import { changelogFor } from './changelog.ts';
import { Failure, invalid } from './failure.ts';
import { modelFactory } from './model.ts';

export interface Version {
  readonly id: number;
  readonly retired?: boolean;
}

export type Active<V> = Exclude<V, { retired: true }>;

export type InferVersion<R extends { versions: readonly Version[] }> = R['versions'][number]['id'];

/**
 * Extract the union of active IDs from a registry type.
 *
 * @example
 * ```ts
 * const versions = defineVersions({ versions: [{ id: 1, retired: true }, { id: 2 }] });
 * type ActiveId = InferActiveVersion<typeof versions>; // 2
 * ```
 */
export type InferActiveVersion<R extends { versions: readonly Version[] }> = Active<R['versions'][number]>['id'];

// Compare decimal digits so sparse version IDs do not require tuples as long as the ID.
type Earlier<
  A extends string,
  B extends string,
  Less extends boolean | undefined = undefined,
> = A extends `${infer X}${infer XS}`
  ? B extends `${infer Y}${infer YS}`
    ? Earlier<
        XS,
        YS,
        Less extends boolean
          ? Less
          : X extends Y
            ? undefined
            : '0123456789' extends `${string}${X}${string}${Y}${string}`
              ? true
              : false
      >
    : false
  : B extends ''
    ? Less
    : true;

type Ordered<H extends readonly Version[], Last extends number = 0> = H extends readonly [
  infer V extends Version,
  ...infer Rest extends Version[],
]
  ? number extends V['id']
    ? H
    : readonly [
        `${V['id']}` extends `-${string}`
          ? never
          : `${V['id']}` extends `${bigint}`
            ? Earlier<`${Last}`, `${V['id']}`> extends true
              ? V
              : never
            : never,
        ...Ordered<Rest, V['id']>,
      ]
  : H;

function activeVersion<V extends Version>(item: V): item is Active<V> {
  return !item.retired;
}

/**
 * Register API versions and choose the fallback for requests without a version header.
 *
 * @param options - Version history and default selection.
 * @param options.versions - Positive safe integer IDs in strictly increasing order. Mark retired entries with `retired: true`.
 * @param options.default - Active ID to use when the header is absent. Defaults to the highest active ID.
 * @returns A frozen registry with header resolution, schema options and discovery metadata.
 * @throws A failure with kind `Failure.configuration` for invalid IDs, no active versions or an inactive default.
 *
 * @example
 * ```ts
 * const versions = defineVersions({ versions: [{ id: 1 }, { id: 2 }], default: 1 });
 * versions.resolve(); // { version: { id: 1 } }
 * versions.resolve('2'); // { version: { id: 2 } }
 * versions.resolve('3'); // { kind: 'unknown' }
 * ```
 */
export function defineVersions<const H extends readonly Version[]>(options: {
  versions: H & NoInfer<Ordered<H>> & ([Active<H[number]>] extends [never] ? never : unknown);
  default?: NoInfer<Active<H[number]>['id']>;
}): ReturnType<typeof registry<H>> & {
  /**
   * Define a model for this registry.
   *
   * @param schema - Standard Schema for the newest version.
   * @param changes - Changes keyed by the version that introduced them. Omit for a shared shape.
   * @returns A model with request and response schemas, `parse` and `serialize`.
   * @throws A failure with kind `Failure.configuration` for an unknown or initial version ID.
   *
   * @example
   * ```ts
   * const user = versions.model(z.strictObject({ fullName: z.string() }), {
   *   2: { rename: { from: 'name', to: 'fullName' } },
   * });
   * await user.parse(1, { name: 'Ada' }); // { value: { fullName: 'Ada' } }
   * ```
   */
  readonly model: ReturnType<typeof modelFactory<H>>;
} {
  const values = registry<H>(options);

  return Object.freeze({ ...values, model: modelFactory(values.versions, values.activeVersions) });
}

function registry<H extends readonly Version[]>(options: { versions: H; default?: number }) {
  const versions: H = structuredClone(options.versions);

  for (const item of versions) {
    Object.freeze(item);
  }

  Object.freeze(versions);

  let last = 0;
  const byId = new Map<number, H[number]>();

  for (const item of versions) {
    if (!Number.isSafeInteger(item.id) || item.id <= last) {
      invalid('Version IDs must be positive, unique and increasing');
    }

    byId.set(item.id, item);
    last = item.id;
  }

  const active = [...byId.values()].filter(activeVersion);
  const minimum = active[0];
  const latest = active.at(-1);

  if (!minimum || !latest) {
    invalid('At least one version must be active');
  }

  const defaultEntry = options.default === undefined ? latest : byId.get(options.default);

  if (!defaultEntry || !activeVersion(defaultEntry)) {
    invalid('The default version must be active');
  }

  const defaultVersion = defaultEntry;

  function resolve(
    header?: string,
  ):
    | { version: Active<H[number]>; kind?: never }
    | { kind: typeof Failure.malformed | typeof Failure.unknown | typeof Failure.retired; version?: never } {
    if (header === undefined) {
      return { version: defaultVersion } as const;
    }

    const id = Number(header);

    if (!id || !Number.isSafeInteger(id) || !/^[1-9]\d*$/.test(header)) {
      return { kind: Failure.malformed } as const;
    }

    const version = byId.get(id);

    if (!version) {
      return { kind: Failure.unknown } as const;
    }

    if (!activeVersion(version)) {
      return { kind: Failure.retired } as const;
    }

    return { version } as const;
  }

  function schemaOptions(apiVersion: Active<H[number]>['id']) {
    return { libraryOptions: { apiVersion } };
  }

  const discovery = Object.freeze({ default: defaultEntry.id, minimum: minimum.id, latest: latest.id });

  return Object.freeze({
    /** List documented model operations after from through to, including retired versions. */
    changelog: changelogFor<H[number]['id']>(byId),
    /** All registered entries in ascending order, including retired versions. */
    versions,
    /** Entries available to clients, in ascending order. */
    activeVersions: Object.freeze(active),
    /** Build Standard Schema options for an active ID, e.g. `versions.schemaOptions(2)`. */
    schemaOptions,
    /** Resolve a decimal header to a version or failure kind. Omit it to select the default. */
    resolve,
    /** Default, minimum active and latest active IDs. */
    discovery,
    /** Entry selected when the header is absent. */
    defaultVersion,
  });
}
