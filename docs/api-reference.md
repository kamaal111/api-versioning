# API reference

## Core

Import from `@kamaalio/api-versioning`. In the table, `versions` is the registry
returned by `defineVersions({ versions, default })`. The default is optional.

| API                                            | Purpose                                                                                                          |
| ---------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `versions.resolve(header)`                     | Read a decimal version string. Check the returned `version` or failure `kind`.                                   |
| `versions.discovery`                           | Read the default, minimum active and latest active IDs.                                                          |
| `versions.versions`, `versions.activeVersions` | List all entries or only those clients can select.                                                               |
| `versions.model(schema, changes)`              | Define a [versioned model](transformations.md). The object form is `defineModel({ versions, schema, changes })`. |
| `model.parse(id, input)`                       | Await a current model value or validation issues.                                                                |
| `model.serialize(id, value)`                   | Await a client representation or validation issues.                                                              |
| `change(options)`                              | Define a [custom conversion](validators.md).                                                                     |
| `versions.hasFeature(id, name)`                | Check [behavior](versioned-behavior.md) for an active version.                                                   |
| `versions.changelog({ models, from, to })`     | List [documented changes](changelog.md) after the first ID through the last ID.                                  |

Use `InferActiveVersion` for selectable IDs, `InferModel` for the handler shape
and `InferWire` for the client shape. Compare failure kinds against `Failure`.

## Package entry points

- [`@kamaalio/api-versioning/hono`](integrations/hono.md) selects the request version.
- [`@kamaalio/api-versioning/openapi`](integrations/hono-standard-openapi.md) integrates versioned schemas with Hono Standard OpenAPI.
- [`@kamaalio/api-versioning/testing`](testing.md) checks model compatibility.

[Documentation](../README.md#documentation)
