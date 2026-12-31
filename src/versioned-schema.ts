import type { StandardJSONSchemaV1 as JSONSpec, StandardSchemaV1 as Schema } from '@standard-schema/spec';

import { invalid } from './failure.ts';
import { record, derive, Kind, createStandardSchema, wrapper, type Simple } from './schema.ts';

type Raw = Schema.InferInput<Schema>;

export interface Custom {
  kind: typeof Kind.custom;
  previousSchema: Schema;
  upgrade(value: Raw): Raw;
  downgrade(value: Raw): Raw;
}

export type Step = Simple | Custom;

function callable(value: Raw): value is Custom['upgrade'] {
  return typeof value === 'function';
}

function hasMappings(step: Custom) {
  return (['upgrade', 'downgrade'] as const).every(key => callable(step[key]));
}

type Contract = Schema & JSONSpec;

interface Plan {
  wire: Schema;
  toWire(value: Raw): Raw;
  request: Contract;
  response: Contract;
}

function upgrade(value: Raw, step: Simple): Schema.Result<Raw> {
  if (!record(value)) {
    return { issues: [{ message: 'Expected object' }] };
  }

  // Reject fields that a rename or default would otherwise silently overwrite.
  const target = step.kind === Kind.add ? step.field : step.to;

  if (Object.hasOwn(value, target)) {
    return { issues: [{ path: [target], message: 'Unexpected field' }] };
  }

  if (step.kind === Kind.add) {
    return { value: { ...value, [target]: step.requestDefault } };
  }

  if (!Object.hasOwn(value, step.from)) {
    return { value };
  }

  const { [step.from]: field, ...rest } = value;

  return { value: { ...rest, [target]: field } };
}

async function validateUpgrade(schema: Schema, step: Simple, value: Raw, options?: Schema.Options) {
  const upgraded = upgrade(value, step);

  if (upgraded.issues) {
    return upgraded;
  }

  const parsed = await schema['~standard'].validate(upgraded.value, options);

  if (!parsed.issues || step.kind !== Kind.rename) {
    return parsed;
  }

  const issues = parsed.issues.map(issue => {
    const [first, ...rest] = issue.path ?? [];

    if (first === step.to) {
      return { ...issue, path: [step.from, ...rest] };
    }

    return issue;
  });

  return { issues };
}

function downgrade(value: Raw, step: Simple) {
  if (!record(value)) {
    return invalid('Expected object');
  }

  if (step.kind === Kind.add) {
    const { [step.field]: _removed, ...previous } = value;

    return previous;
  }

  if (!Object.hasOwn(value, step.to)) {
    return value;
  }

  const { [step.to]: field, ...rest } = value;

  return { ...rest, [step.from]: field };
}

function convert(value: Raw, map: (input: Raw) => Raw): Raw {
  return value instanceof Promise ? value.then(map) : map(value);
}

export function createVersionedSchema(schema: Schema, change?: { next: Plan; step: Step; apiVersion: number }): Plan {
  if (!change) {
    const current = wrapper(schema, schema, (value, options) => schema['~standard'].validate(value, options));

    return { wire: schema, request: current, response: current, toWire: value => value };
  }

  const { next, step } = change;

  if (step.kind === Kind.custom) {
    if (!step.previousSchema || !hasMappings(step)) {
      return invalid('Supply prior schema and both mappings');
    }

    const wire = step.previousSchema;

    const request = wrapper(wire, schema, async (value, options) => {
      const parsed = await wire['~standard'].validate(value, options);

      if (parsed.issues) {
        return parsed;
      }

      return next.request['~standard'].validate(await step.upgrade(structuredClone(parsed.value)), options);
    });

    const toWire = (value: Raw) => convert(next.toWire(value), input => step.downgrade(structuredClone(input)));

    const response = wrapper(schema, wire, (value, options) => {
      const output = toWire(value);

      return output instanceof Promise
        ? output.then(input => wire['~standard'].validate(input, options))
        : wire['~standard'].validate(output, options);
    });

    return { wire, request, response, toWire };
  }

  const wire = createStandardSchema({
    jsonSchema: derive(next.wire, step, change.apiVersion),
    async validate(value, options) {
      const parsed = await validateUpgrade(next.wire, step, value, options);

      return parsed.issues ? parsed : { value: downgrade(parsed.value, step) };
    },
  });

  const request = wrapper(wire, schema, (value, options) => validateUpgrade(next.request, step, value, options));

  const response = wrapper(schema, wire, async (value, options) => {
    const parsed = await next.response['~standard'].validate(value, options);

    return parsed.issues ? parsed : { value: downgrade(parsed.value, step) };
  });

  return { wire, request, response, toWire: value => convert(next.toWire(value), input => downgrade(input, step)) };
}

export function selectVersion<Live extends number, I, O>(
  activeVersions: readonly { id: Live }[],
  build: (id: Live) => Schema<I, O> & JSONSpec<I, O>,
): Schema<I, O> & JSONSpec<I, O> {
  function select(options?: Schema.Options) {
    const id = options?.libraryOptions?.apiVersion;
    const version = activeVersions.find(entry => entry.id === id);

    if (!version) {
      return invalid('Pass an active apiVersion in libraryOptions');
    }

    return build(version.id)['~standard'];
  }

  return createStandardSchema<I, O>({
    validate: (value, options) => select(options).validate(value, options),
    jsonSchema: {
      input: options => select(options).jsonSchema.input(options),
      output: options => select(options).jsonSchema.output(options),
    },
  });
}
