export interface NormalizedPhone {
  original: string;
  normalized: string | null;
  countryCode: string | null;
  valid: boolean;
}

export class PhoneStandardizer {
  /**
   * Normalize a phone number to E.164 format.
   * Handles Myanmar (MM) numbers specifically:
   *   - "09 799 123456"  → "+959799123456"
   *   - "09799123456"    → "+959799123456"
   *   - "+959799123456"  → stays unchanged
   * Non-MM numbers pass through with basic validation.
   */
  static normalize(input: string | null | undefined): NormalizedPhone {
    const result: NormalizedPhone = {
      original: input ?? '',
      normalized: null,
      countryCode: null,
      valid: false,
    };

    if (!input) return result;

    // Remove all non-digit characters except leading +
    const cleaned = input.replace(/[^\d+]/g, '');

    if (!cleaned) return result;

    // Already has international prefix
    if (cleaned.startsWith('+')) {
      const digits = cleaned.slice(1);
      if (digits.length >= 7 && digits.length <= 15) {
        result.normalized = cleaned;
        result.countryCode = this.extractCountryCode(cleaned);
        result.valid = true;
      }
      return result;
    }

    // Starts with 00 (international prefix)
    if (cleaned.startsWith('00')) {
      const withoutPrefix = cleaned.slice(2);
      if (withoutPrefix.length >= 7 && withoutPrefix.length <= 15) {
        result.normalized = '+' + withoutPrefix;
        result.countryCode = this.extractCountryCode(result.normalized);
        result.valid = true;
      }
      return result;
    }

    // Myanmar number handling
    if (cleaned.startsWith('09') || cleaned.startsWith('9')) {
      const localNumber = cleaned.startsWith('09') ? cleaned.slice(1) : cleaned;
      // Myanmar numbers are typically 8-10 digits after dropping leading 0
      if (localNumber.length >= 8 && localNumber.length <= 10) {
        result.normalized = '+95' + localNumber;
        result.countryCode = 'MM';
        result.valid = true;
      }
      return result;
    }

    // Any other local number — assume Myanmar if it looks right
    if (cleaned.length >= 7 && cleaned.length <= 11) {
      const localNumber = cleaned.startsWith('0') ? cleaned.slice(1) : cleaned;
      result.normalized = '+95' + localNumber;
      result.countryCode = 'MM';
      result.valid = true;
      return result;
    }

    return result;
  }

  private static extractCountryCode(e164: string): string | null {
    if (!e164.startsWith('+')) return null;

    const knownCodes: Record<string, string> = {
      '95': 'MM',
      '1': 'US',
      '44': 'GB',
      '65': 'SG',
      '66': 'TH',
      '81': 'JP',
      '82': 'KR',
      '86': 'CN',
    };

    // Try 2-digit code first, then 1-digit
    const twoDigit = e164.slice(1, 3);
    if (knownCodes[twoDigit]) return knownCodes[twoDigit];

    const oneDigit = e164.slice(1, 2);
    if (knownCodes[oneDigit]) return knownCodes[oneDigit];

    return null;
  }
}
