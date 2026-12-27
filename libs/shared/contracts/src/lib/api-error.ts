import { z } from 'zod';

export const ApiErrorSchema = z
  .object({
    code: z.string().min(1),
    message: z.string().min(1),
    correlationId: z.string().min(1).optional(),
  })
  .strict();

export type ApiError = z.infer<typeof ApiErrorSchema>;
