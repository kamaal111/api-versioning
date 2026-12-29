export interface Version {
  readonly id: number;
  readonly retired?: boolean;
}

export const Failure = {
  configuration: 'configuration',
  missing: 'missing',
  malformed: 'malformed',
  retired: 'retired',
  unknown: 'unknown',
  documentation: 'documentation',
} as const;

export function invalid(message: string): never {
  throw { kind: Failure.configuration, message };
}

export type Active<V> = Exclude<V, { retired: true }>;

export type InferVersion<R extends { versions: readonly Version[] }> = R['versions'][number]['id'];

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

export function defineVersions<const H extends readonly Version[]>(options: {
  versions: H & NoInfer<Ordered<H>> & ([Active<H[number]>] extends [never] ? never : unknown);
  default?: NoInfer<Active<H[number]>['id']>;
}) {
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
    versions,
    activeVersions: Object.freeze(active),
    schemaOptions,
    resolve,
    discovery,
    defaultVersion,
  });
}
