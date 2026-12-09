import type { Hook } from '@hono/standard-validator';
import type { StandardSchemaV1 } from '@standard-schema/spec';
import type { Context, Env, ValidationTargets } from 'hono';
import { createFactory } from 'hono/factory';
import type { Handler } from 'hono/types';
import { validator } from 'hono/validator';

import { type StandardSchema, validateWithStandardSchema } from './standard-schema.ts';

// The factory export exists in both major versions. Only the v5 factory supplies defineHandler.
const supportsHono5Validation = 'defineHandler' in createFactory();

type ValidationInput = ValidationTargets['query' | 'param'];

type ValidationHookResult = Awaited<ReturnType<Hook<unknown, Env, string>>>;

function hasThen<T>(value: T): value is T & { readonly then: unknown } {
  const hasProperties = (typeof value === 'object' && value !== null) || typeof value === 'function';

  return hasProperties && 'then' in value;
}

function hasHookResponse<T>(value: T): value is T & { response: unknown } {
  return typeof value === 'object' && value !== null && 'response' in value;
}

/** Avoid extra async turns for query and path schemas without changing Hono's middleware. */
export function createHono5Validator<E extends Env>(
  target: keyof ValidationTargets,
  schema: StandardSchema,
  hook: Hook<unknown, E, string>,
): Handler<E, string> | undefined {
  // Standard Validator still owns body and cookie validation and header error sanitization.
  if (!supportsHono5Validation || (target !== 'query' && target !== 'param')) {
    return undefined;
  }

  const validate = (data: ValidationInput, c: Context<E, string>, result: StandardSchemaV1.Result<unknown>) => {
    const intercept = hook(
      result.issues == null ? { data, success: true, target } : { data, error: result.issues, success: false, target },
      c,
    );

    if (hasThen(intercept)) {
      return Promise.resolve(intercept).then(response => finishValidation(c, data, result, response));
    }

    return finishValidation(c, data, result, intercept);
  };

  return validator(target, (data, c: Context<E, string>) => {
    const result = validateWithStandardSchema(schema, data);

    if (hasThen(result)) {
      return Promise.resolve(result).then(resolved => validate(data, c, resolved));
    }

    return validate(data, c, result);
  });
}

function finishValidation<E extends Env>(
  c: Context<E, string>,
  data: ValidationInput,
  result: StandardSchemaV1.Result<unknown>,
  intercept: ValidationHookResult,
) {
  if (intercept instanceof Response) {
    return intercept;
  }

  // Standard Validator also recognizes hook results with a response property.
  if (hasHookResponse(intercept)) {
    return intercept.response;
  }

  if (result.issues != null) {
    return c.json({ data, error: result.issues, success: false }, 400);
  }

  return result.value;
}
