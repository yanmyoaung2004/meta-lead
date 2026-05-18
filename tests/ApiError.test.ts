import { describe, it, expect } from 'vitest';
import { ApiError } from '../src/utils/ApiError';

describe('ApiError', () => {
  it('creates a bad request error', () => {
    const err = ApiError.badRequest('Invalid input', { field: 'name' });
    expect(err.statusCode).toBe(400);
    expect(err.code).toBe('BAD_REQUEST');
    expect(err.details).toEqual({ field: 'name' });
  });

  it('creates a not found error', () => {
    const err = ApiError.notFound('Lead not found');
    expect(err.statusCode).toBe(404);
    expect(err.message).toBe('Lead not found');
  });

  it('creates a conflict error', () => {
    const err = ApiError.conflict('Duplicate lead');
    expect(err.statusCode).toBe(409);
  });

  it('creates an unauthorized error', () => {
    const err = ApiError.unauthorized();
    expect(err.statusCode).toBe(401);
    expect(err.message).toBe('Unauthorized');
  });

  it('creates a forbidden error', () => {
    const err = ApiError.forbidden();
    expect(err.statusCode).toBe(403);
  });

  it('creates a too many requests error', () => {
    const err = ApiError.tooManyRequests();
    expect(err.statusCode).toBe(429);
  });

  it('creates an internal error', () => {
    const err = ApiError.internal('Something went wrong');
    expect(err.statusCode).toBe(500);
  });

  it('has default code INTERNAL_ERROR', () => {
    const err = new ApiError(500, 'test');
    expect(err.code).toBe('INTERNAL_ERROR');
  });
});
