# Troubleshooting

## The app exits immediately

The [quickstart](../README.md#quickstart) exports a Hono app. Use its in-process requests to test
it, or start the [Cards API](../examples/cards-api/README.md) to listen on port 3000.

## A request returns 400 before the handler runs

Check the raw request against the input schema. Path and query values arrive as strings.
In the quickstart, try `/cards/card-1` instead of `/cards/1`. For headers, use lowercase
schema keys. See [validation errors](../README.md#handle-validation-errors) to customize the response.

## A working endpoint is missing from the document

Register the route with `app.openapi()` or `app.openapiRoutes()`. For a prefix, mount a
`StandardOpenAPIHono` child with [route()](../README.md#mount-routers-under-a-prefix).
Request the parent app's document and look for the full prefixed path.

## Validation works but schema generation fails

Check the [library setup](../README.md#choose-a-schema-library). For example, wrap Valibot
schemas with [toStandardJsonSchema](./valibot.md) or enable [Sury's extension](./sury.md)
before registering routes.
