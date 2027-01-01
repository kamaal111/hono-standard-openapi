# Changelog

## [0.11.0](https://github.com/kamaal111/hono-standard-openapi/compare/0.10.0...0.11.0) (2027-01-01)


### Features

* filter OpenAPI routes before schema generation ([40a84d9](https://github.com/kamaal111/hono-standard-openapi/commit/40a84d99f895f9af83dbb5ca37a27c410d619d8b)), refs [#75](https://github.com/kamaal111/hono-standard-openapi/issues/75)

## [0.10.0](https://github.com/kamaal111/hono-standard-openapi/compare/0.9.0...0.10.0) (2026-12-30)


### Features

* preserve named response schemas when composing object fields ([331d706](https://github.com/kamaal111/hono-standard-openapi/commit/331d7063e50e064b38caa357290e2412c6c8bb43))

## [0.9.0](https://github.com/kamaal111/hono-standard-openapi/compare/0.8.0...0.9.0) (2026-12-30)


### Features

* compose nested arrays and support cancellable JSON producers ([719f71e](https://github.com/kamaal111/hono-standard-openapi/commit/719f71e7a9a651d4101166086b0f0e0d77890d69))

## [0.8.0](https://github.com/kamaal111/hono-standard-openapi/compare/0.7.0...0.8.0) (2026-12-30)


### Features

* validate composed schemas and stream JSON records ([66fe1b5](https://github.com/kamaal111/hono-standard-openapi/commit/66fe1b5cfa531eae6fe1a044e539c2e4c35d55cd))

## [0.7.0](https://github.com/kamaal111/hono-standard-openapi/compare/0.6.0...0.7.0) (2026-12-30)


### Features

* transform individual schemas and stream typed JSON ([749ec67](https://github.com/kamaal111/hono-standard-openapi/commit/749ec674280b5d8268ed4bcff47f29fae563ce86))

## [0.6.0](https://github.com/kamaal111/hono-standard-openapi/compare/0.5.0...0.6.0) (2026-12-30)


### Features

* transform OpenAPI contracts per router mount ([6f86736](https://github.com/kamaal111/hono-standard-openapi/commit/6f8673693d73d4ab4e03abd2cdcaaf35e4a34475))

## [0.5.0](https://github.com/kamaal111/hono-standard-openapi/compare/0.4.0...0.5.0) (2026-12-30)


### Features

* publish OpenAPI documents as JSON and YAML ([effb2a7](https://github.com/kamaal111/hono-standard-openapi/commit/effb2a77b19978da5f944abca1093323f6e20dc6))

## [0.4.0](https://github.com/kamaal111/hono-standard-openapi/compare/0.3.0...0.4.0) (2026-12-29)


### Features

* support plugins on OpenAPI routes and mounted routers ([6fbe9ae](https://github.com/kamaal111/hono-standard-openapi/commit/6fbe9aef8b4690db356b91de98f7464cf18bf42e))

## [0.3.0](https://github.com/kamaal111/hono-standard-openapi/compare/0.2.3...0.3.0) (2026-12-28)


### Features

* pass request-specific options to Standard Schema validation ([70ce4d6](https://github.com/kamaal111/hono-standard-openapi/commit/70ce4d6f4e901cb76b3dddf70040ab2ab29d95f3))

## [0.2.3](https://github.com/kamaal111/hono-standard-openapi/compare/0.2.2...0.2.3) (2026-12-09)


### Performance Improvements

* reduce shared routing and validation overhead ([00881e3](https://github.com/kamaal111/hono-standard-openapi/commit/00881e3d1d7b6b214759cfa2e91a0908306c24d6))
* shorten synchronous validation on Hono 5 ([edc8176](https://github.com/kamaal111/hono-standard-openapi/commit/edc8176762eefe4cce9593ca9f42111ab0892eeb))

## [0.2.2](https://github.com/kamaal111/hono-standard-openapi/compare/0.2.1...0.2.2) (2026-12-09)


### Performance Improvements

* reuse compiled paths and partial captures ([c3b7cd2](https://github.com/kamaal111/hono-standard-openapi/commit/c3b7cd2253061fb9d574732c20c57b298fafbdb4))

## [0.2.1](https://github.com/kamaal111/hono-standard-openapi/compare/0.2.0...0.2.1) (2026-12-09)


### Bug Fixes

* support partial-segment OpenAPI path parameters ([4570b06](https://github.com/kamaal111/hono-standard-openapi/commit/4570b06f44173d6c251b9254478dbc6674881647)), closes [#48](https://github.com/kamaal111/hono-standard-openapi/issues/48)

## [0.2.0](https://github.com/kamaal111/hono-standard-openapi/compare/0.1.1...0.2.0) (2026-11-11)


### ⚠ BREAKING CHANGES

* **deps:** basePath() now returns Hono's native app rather than StandardOpenAPIHono. Register OpenAPI routes on a child app, then mount it with app.route('/api', child) instead of chaining openapi() after basePath('/api').

### Build System

* **deps:** upgrade dependencies and use native Hono routing ([5740878](https://github.com/kamaal111/hono-standard-openapi/commit/574087813109e72bc12b807c43abc448a6c85243))

## [0.1.1](https://github.com/kamaal111/hono-standard-openapi/compare/0.1.0...0.1.1) (2026-10-18)


### Bug Fixes

* **release:** publish through the configured pnpm version ([e769d34](https://github.com/kamaal111/hono-standard-openapi/commit/e769d347c987bcb549f457b2b3fd50223a135941))

## [0.1.0](https://github.com/kamaal111/hono-standard-openapi/compare/0.0.24...0.1.0) (2026-10-18)


### Features

* **release:** exercise the automated release flow ([30a4e98](https://github.com/kamaal111/hono-standard-openapi/commit/30a4e98f656396f85682150174d7af783dad1e8b))


### Bug Fixes

* **ci:** report required checks on release pull requests ([9f528cb](https://github.com/kamaal111/hono-standard-openapi/commit/9f528cb4b0ff91301ddc79c966df6a9f2bbf4fe6))

## Changelog

Release notes are maintained by Release Please. Releases through 0.0.24 are available in
[GitHub Releases](https://github.com/kamaal111/hono-standard-openapi/releases).
