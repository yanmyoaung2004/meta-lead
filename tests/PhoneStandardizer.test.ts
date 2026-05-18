import { describe, it, expect } from 'vitest';
import { PhoneStandardizer } from '../src/services/PhoneStandardizer';

describe('PhoneStandardizer', () => {
  it('normalizes "09 799 123456" to "+959799123456"', () => {
    const result = PhoneStandardizer.normalize('09 799 123456');
    expect(result.normalized).toBe('+959799123456');
    expect(result.countryCode).toBe('MM');
    expect(result.valid).toBe(true);
  });

  it('normalizes "09799123456" to "+959799123456"', () => {
    const result = PhoneStandardizer.normalize('09799123456');
    expect(result.normalized).toBe('+959799123456');
    expect(result.valid).toBe(true);
  });

  it('passes through "+959799123456" unchanged', () => {
    const result = PhoneStandardizer.normalize('+959799123456');
    expect(result.normalized).toBe('+959799123456');
    expect(result.valid).toBe(true);
  });

  it('returns null normalized for empty input', () => {
    const result = PhoneStandardizer.normalize('');
    expect(result.normalized).toBeNull();
    expect(result.valid).toBe(false);
  });

  it('returns null normalized for null input', () => {
    const result = PhoneStandardizer.normalize(null);
    expect(result.normalized).toBeNull();
    expect(result.valid).toBe(false);
  });

  it('returns null normalized for undefined input', () => {
    const result = PhoneStandardizer.normalize(undefined);
    expect(result.normalized).toBeNull();
    expect(result.valid).toBe(false);
  });

  it('handles number with country code 00 prefix', () => {
    const result = PhoneStandardizer.normalize('00959799123456');
    expect(result.normalized).toBe('+959799123456');
    expect(result.valid).toBe(true);
  });

  it('handles Singapore number with +65 prefix', () => {
    const result = PhoneStandardizer.normalize('+6581234567');
    expect(result.normalized).toBe('+6581234567');
    expect(result.countryCode).toBe('SG');
    expect(result.valid).toBe(true);
  });

  it('handles raw "9799123456" (without leading 0 or 09)', () => {
    const result = PhoneStandardizer.normalize('9799123456');
    expect(result.normalized).toBe('+959799123456');
    expect(result.valid).toBe(true);
  });
});
