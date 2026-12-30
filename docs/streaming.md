# Stream JSON responses

Use `jsonStream` to describe the complete response in OpenAPI while sending it in chunks.
Register the returned `.schema` in the response and use the same object's sender in the handler.

## Stream object fields

Use `sendFields` when you have an iterable or async iterable of records. This example sends
`{"users":[{"id":"1"},{"id":"2"}]}` without building the entire array in memory.

```ts
import { arraySchema, jsonStream, objectSchema, StandardOpenAPIHono } from '@kamaalio/hono-standard-openapi';
import { z } from 'zod';

const app = new StandardOpenAPIHono();
const User = z.object({ id: z.string() });
const users = jsonStream(objectSchema({ users: arraySchema(User) }));

async function* readUsers(signal: AbortSignal) {
  for (const id of ['1', '2']) {
    if (signal.aborted) return;
    yield { id };
  }
}

app.openapi(
  {
    method: 'get',
    path: '/users',
    responses: {
      200: {
        description: 'Users',
        content: { 'application/json': { schema: users.schema } },
      },
    },
  },
  c => users.sendFields(c, { users: signal => readUsers(signal) }, 200),
);
```

Forward the signal to your data source so it can stop work when the client disconnects.
Await setup before calling the sender. An optional fourth callback runs before the closing brace.
A failed callback or item interrupts the stream.

[Plugins](./plugins.md) can inspect nested members with `composition(schema)`. The router selects
a `transformStream` converter once per request and passes it each array field name and item before encoding.

## Send pre-encoded JSON

If your data source already provides a `ReadableStream<Uint8Array>` containing a complete UTF-8
JSON value, replace the handler above with `() => users.send(encodeUsers(), 200)`, where
`encodeUsers()` returns that stream. The sender forwards the bytes without buffering.
