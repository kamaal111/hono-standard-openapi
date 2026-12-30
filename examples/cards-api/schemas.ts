import { z } from 'zod';

export const Card = z.object({ id: z.string(), name: z.string() }).meta({ $id: 'Card' });
export const Params = z.object({ cardId: z.string().regex(/^card-[0-9]+$/) });
export const InvalidRequest = z.object({ message: z.string() });
