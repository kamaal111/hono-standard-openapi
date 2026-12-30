# Cards API

Use Node.js 26, pnpm 12 and Just. From a terminal, run

```sh
git clone https://github.com/kamaal111/hono-standard-openapi.git
cd hono-standard-openapi
just cards
```

Open [Scalar](http://127.0.0.1:3000/docs) and try **GET /cards/{cardId}** with
`card-1`. Scalar loads from jsDelivr and needs internet access. You can also use a second terminal.

```sh
curl -i http://127.0.0.1:3000/cards/card-1
curl -i http://127.0.0.1:3000/cards/abc
curl http://127.0.0.1:3000/openapi.json
```

The first request returns a sample card for any ID matching `card-` followed by digits.
The second returns HTTP 400 with a custom message. The last shows both documented responses.
Press Ctrl+C to stop the server.

Start with [schemas](./schemas.ts), follow the [typed route](./routes.ts), then see how
[the server](./index.ts) registers the route, error hook and documentation.
The example imports this checkout's source. In your own app, import from
`@kamaalio/hono-standard-openapi` as shown in the [quickstart](../../README.md#quickstart).
