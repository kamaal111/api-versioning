/**
 * Failure kinds for version resolution, middleware, configuration and schema conversion.
 *
 * @example
 * ```ts
 * const result = versions.resolve('01');
 * if (result.kind === Failure.malformed) {
 *   // Ask the client for a positive decimal ID without leading zeros.
 * }
 * ```
 */
export const Failure = {
  /** Invalid registry, model or schema selection. */
  configuration: 'configuration',
  /** A required version header was absent. */
  missing: 'missing',
  /** The header was not a canonical positive safe integer. */
  malformed: 'malformed',
  /** The requested version is no longer active. */
  retired: 'retired',
  /** The ID is valid but unregistered. */
  unknown: 'unknown',
  /** The schema cannot supply the requested JSON Schema. */
  documentation: 'documentation',
} as const;

export function invalid(message: string): never {
  throw { kind: Failure.configuration, message };
}
