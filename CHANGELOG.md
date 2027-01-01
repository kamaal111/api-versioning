# Changelog

## [0.12.0](https://github.com/kamaal111/api-versioning/compare/0.11.0...0.12.0) (2027-01-01)


### Features

* expose a standalone versioned route builder for Hono ([e00f1c9](https://github.com/kamaal111/api-versioning/commit/e00f1c90ddaf18034f6f636c6cab80f62d31aeb8a2334b74753831672743013c)), closes [#39](https://github.com/kamaal111/api-versioning/issues/39)

## [0.11.0](https://github.com/kamaal111/api-versioning/compare/0.10.0...0.11.0) (2027-01-01)


### Features

* apply Hono route version ranges to requests and OpenAPI documents ([42d8b12](https://github.com/kamaal111/api-versioning/commit/42d8b12c5304d68ed6a5e0900b5989942b36b397d8cc97378a7a5dbdbe4cf125)), closes [#36](https://github.com/kamaal111/api-versioning/issues/36)

## [0.10.0](https://github.com/kamaal111/api-versioning/compare/0.9.1...0.10.0) (2026-12-31)


### Features

* check model compatibility across active API versions ([93c8d3f](https://github.com/kamaal111/api-versioning/commit/93c8d3f9acbc411977e8053f5cef3effa06d5c217f0ecb54a0704ecb7171b140)), closes [#31](https://github.com/kamaal111/api-versioning/issues/31)
* generate changelogs for API version ranges ([ffcf786](https://github.com/kamaal111/api-versioning/commit/ffcf78697ac5759aa7026a7804c70abb57ddb79eafb7dbfc7d2320071fdd4aab)), closes [#29](https://github.com/kamaal111/api-versioning/issues/29)
* support cumulative named behaviors in version registries ([7192c1c](https://github.com/kamaal111/api-versioning/commit/7192c1c63ee0bd68ee8690fa8d6eb4be8cec96667565af34572293d363f5604e)), closes [#30](https://github.com/kamaal111/api-versioning/issues/30)

## [0.9.1](https://github.com/kamaal111/api-versioning/compare/0.9.0...0.9.1) (2026-12-30)


### Bug Fixes

* align the optional Hono Standard OpenAPI peer with 0.10 ([ae220f2](https://github.com/kamaal111/api-versioning/commit/ae220f2e4440e3098d89f2c5aeaaf83b6b2714d0e92b2da1feed08f368f7989e))

## [0.9.0](https://github.com/kamaal111/api-versioning/compare/0.8.0...0.9.0) (2026-12-30)


### ⚠ BREAKING CHANGES

* propagate migrations through composed response schemas

### Features

* propagate migrations through composed response schemas ([029697a](https://github.com/kamaal111/api-versioning/commit/029697a491a0388af5a86fc04cc04b505dc6c5d5e2140fbc9ba108677a1806e3))

## [0.8.0](https://github.com/kamaal111/api-versioning/compare/0.7.0...0.8.0) (2026-12-30)


### Features

* migrate nested response items in structured JSON streams ([436e365](https://github.com/kamaal111/api-versioning/commit/436e36568502d4ae9f0a8e166fbc30ce1302f1f9c07b47354f8bda4d44dbfa69))

## [0.7.0](https://github.com/kamaal111/api-versioning/compare/0.6.0...0.7.0) (2026-12-30)


### ⚠ BREAKING CHANGES

* The OpenAPI integration requires Hono Standard OpenAPI ^0.7.0. Replace model.stream with jsonStream(model.response) and use its schema and send method.

### Features

* delegate OpenAPI schema traversal and JSON responses ([c4eee48](https://github.com/kamaal111/api-versioning/commit/c4eee480a96a28f9245b20d3fc40e35957fa3373f24922dd75faa4de4154f971))

## [0.6.0](https://github.com/kamaal111/api-versioning/compare/0.5.0...0.6.0) (2026-12-30)


### ⚠ BREAKING CHANGES

* The OpenAPI plugin requires hono-standard-openapi ^0.6.0. Unchanged responses skip output validation. Validate in the handler if validation is required independently of migration.

### Features

* version OpenAPI contracts automatically ([2f1ad7c](https://github.com/kamaal111/api-versioning/commit/2f1ad7c779408b251b47d94d7ff64a2972143ee04ae91cf3fe8ab69ab3452470))

## [0.5.0](https://github.com/kamaal111/api-versioning/compare/0.4.0...0.5.0) (2026-12-30)


### Features

* publish versioned contracts from one OpenAPI router ([c9b3fdf](https://github.com/kamaal111/api-versioning/commit/c9b3fdf7ccf4f0b7038f18931389e16315bfd0dd843420057251ca2a52ba7be9))

## [0.4.0](https://github.com/kamaal111/api-versioning/compare/0.3.1...0.4.0) (2026-12-29)


### Features

* serve versioned OpenAPI documents from the plugin ([f95ed67](https://github.com/kamaal111/api-versioning/commit/f95ed67a29eeeed7222cce07a3fe2b191473eb67e9f77fb7418525a3439cd37f))

## [0.3.1](https://github.com/kamaal111/api-versioning/compare/0.3.0...0.3.1) (2026-12-29)


### Bug Fixes

* declare Hono Standard OpenAPI as an optional peer ([c023de7](https://github.com/kamaal111/api-versioning/commit/c023de707692a0c7c6a80b5bb5d5849a7faa2084c85b51895429ed7d63cddcc4))

## [0.3.0](https://github.com/kamaal111/api-versioning/compare/0.2.0...0.3.0) (2026-12-29)


### Features

* integrate API versioning with Hono Standard OpenAPI ([7746f69](https://github.com/kamaal111/api-versioning/commit/7746f69a4b9bb4190788634d56c628a25f9401d392d2005241c1bde1f08a5106))

## 0.2.0 (2026-12-29)


### Features

* automatically version JSON responses in Hono routes ([6e7f3f6](https://github.com/kamaal111/api-versioning/commit/6e7f3f6441e27b43038a8615d5f21258c6310528f182987533c128fd691fd636))
