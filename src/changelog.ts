import type { StandardSchemaV1 as Schema } from '@standard-schema/spec';

import { invalid } from './failure.ts';
import type { Step } from './versioned-schema.ts';

/** One author-documented operation introduced by a model version. */
export interface ChangelogEntry {
  version: number;
  model: string;
  kind: Step['kind'];
  description: string;
}

type OperationNote = Pick<ChangelogEntry, 'kind' | 'description'>;

export type History = Map<number, OperationNote[]>;

export const histories = new WeakMap<object, History>();

export function changelogFor<Id extends number>(versions: ReadonlyMap<Id, unknown>) {
  /** Return documented changes in (from, to], including retired versions.
   * Entries follow version, model key and operation declaration order.
   * @throws Failure.configuration for unregistered or reversed bounds.
   */
  return function changelog({
    models,
    from,
    to,
  }: {
    models: Readonly<Record<string, { wireSchemas: Record<Id, Schema> }>>;
    from: Id;
    to: Id;
  }): ChangelogEntry[] {
    if (!versions.has(from) || !versions.has(to) || from > to) {
      invalid('Changelog bounds must be registered versions in ascending order');
    }

    const entries: ChangelogEntry[] = [];
    const selected = Object.entries(models);

    for (const version of versions.keys()) {
      if (version <= from || version > to) {
        continue;
      }

      for (const [model, value] of selected) {
        for (const note of histories.get(value)?.get(version) ?? []) {
          entries.push({ version, model, ...note });
        }
      }
    }

    return entries;
  };
}
