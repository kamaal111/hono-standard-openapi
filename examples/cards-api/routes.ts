import { Card, InvalidRequest, Params } from './schemas.ts';
import { createRoute, defineOpenAPIRoute } from '../../src/index.ts';

export const getCard = defineOpenAPIRoute({
  route: createRoute({
    method: 'get',
    path: '/cards/{cardId}',
    request: { params: Params },
    responses: {
      200: { description: 'A card', content: { 'application/json': { schema: Card } } },
      400: { description: 'Invalid card ID', content: { 'application/json': { schema: InvalidRequest } } },
    },
  }),
  handler: c => c.json({ id: c.req.valid('param').cardId, name: 'Luffy' }, 200),
});
