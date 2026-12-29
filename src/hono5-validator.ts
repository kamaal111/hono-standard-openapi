import { type Hook, sValidator } from '@hono/standard-validator';
import type { StandardSchemaV1 } from '@standard-schema/spec';
import type { Context, Env, ValidationTargets } from 'hono';
import { createFactory } from 'hono/factory';
import type { Handler } from 'hono/types';
import { validator } from 'hono/validator';

import { type StandardSchema, validateWithStandardSchema } from './standard-schema.ts';

// The factory export exists in both major versions. Only the v5 factory supplies defineHandler.
const supportsHono5Validation = 'defineHandler' in createFactory();

type ValidationHookResult = Awaited<ReturnType<Hook<unknown, Env, string>>>;

function hasThen<T>(value: T): value is T & { readonly then: unknown } {
  const hasProperties = (typeof value === 'object' && value !== null) || typeof value === 'function';

  return hasProperties && 'then' in value;
}

function hasHookResponse<T>(value: T): value is T & { response: unknown } {
  return typeof value === 'object' && value !== null && 'response' in value;
}

/** Build both middleware paths once. Mounted apps can inherit a resolver after route registration. */
export function createRequestValidator<E extends Env>(
  target: keyof ValidationTargets,
  schema: StandardSchema,
  hook: Hook<unknown, E, string>,
  getResolver: (context: Context<E>) => ((c: Context<E>) => StandardSchemaV1.Options | undefined) | undefined,
): Handler<E, string> {
  const useNative = supportsHono5Validation && (target === 'query' || target === 'param');

  const validate = (
    data: ValidationTargets[keyof ValidationTargets],
    c: Context<E, string>,
    result: StandardSchemaV1.Result<unknown>,
  ) => {
    const intercept = hook(
      result.issues == null ? { data, success: true, target } : { data, error: result.issues, success: false, target },
      c,
    );

    if (hasThen(intercept)) {
      return Promise.resolve(intercept).then(response => finishValidation(c, target, data, result, response));
    }

    return finishValidation(c, target, data, result, intercept);
  };

  const native = validator(target, (data, c: Context<E, string>) => {
    const result = validateWithStandardSchema(schema, data, getResolver(c)?.(c));

    if (hasThen(result)) {
      return Promise.resolve(result).then(resolved => validate(data, c, resolved));
    }

    return validate(data, c, result);
  });

  if (useNative) {
    return native;
  }

  const standard = sValidator(target, schema, hook);

  return (c, next) => (getResolver(c) == null ? standard(c, next) : native(c, next));
}

function finishValidation<E extends Env>(
  c: Context<E, string>,
  target: keyof ValidationTargets,
  data: ValidationTargets[keyof ValidationTargets],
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
    // Header data and vendor issue metadata can contain credentials.
    if (target === 'header') {
      return c.json({ data: {}, error: [{ message: 'Invalid headers' }], success: false }, 400);
    }

    return c.json({ data, error: result.issues, success: false }, 400);
  }

  return result.value;
}
