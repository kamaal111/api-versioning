# Core concepts

A client speaks one API version. Your handler works with the current model. In the
[quick start](../README.md#quick-start), a version 1 client still uses `name` after
version 2 introduces `fullName`.

```text
v1 request  { name: "Ada" }  → parse(1, …)     → { fullName: "Ada" }
                                                        ↓ handler
v1 response { name: "Ada" }  ← serialize(1, …) ← { fullName: "Ada" }
```

## Select a version

Register positive safe integer IDs in increasing order. Gaps are fine. With IDs
1, 3 and 5, a request for 2 fails as unknown. The [Hono middleware](integrations/hono.md)
reads `X-API-Version`. An absent header selects the highest active ID unless you
set an explicit default or require the header.

## Choose what changes

- If the payload changes, [transform the model](transformations.md). A rename belongs
  to the version that introduces the new field name.
- If the same payload should trigger a different action, [declare a feature](versioned-behavior.md)
  and check it in the handler.
- If an endpoint exists only in certain versions, configure [route availability](integrations/hono-standard-openapi.md#route-availability).

## Retire a version

Keep the entry and mark it with `retired: true`. Clients can no longer select it.
Later versions still inherit its features, and its changes remain in the migration
history. Keep at least one active version and update any default that points to
the retiring version.

[Documentation](../README.md#documentation)
