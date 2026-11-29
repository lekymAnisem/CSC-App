import { ApiBody, type ApiBodyOptions } from '@nestjs/swagger';
import { z } from 'zod';

export function JsonBody(schema: z.ZodType) {
  const { $schema, ...input } = z.toJSONSchema(schema, {
    io: 'input',
    target: 'openapi-3.0',
    unrepresentable: 'any',
  });
  return ApiBody({
    schema: input as NonNullable<
      Extract<ApiBodyOptions, { schema?: unknown }>['schema']
    >,
    required: true,
  });
}
