/**
 * Android UUID.randomUUID() uses the platform CSPRNG. UUID v4 has fixed
 * version/variant bits; select only 64 genuinely random bits per invocation:
 * the first two groups (48 bits) and the final four hex digits (16 bits).
 * Four separate calls produce a 32-byte key, never a single UUID or a key
 * derived from time, account identifiers, or an ordinary random generator.
 */
export function keyFromAndroidSecureUuids(nextUuid: () => string): string {
  const chunks = new Set<string>();
  try {
    for (let index = 0; index < 4; index++) {
      const value = nextUuid();
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)) {
        throw Error('Invalid native UUID.');
      }
      const normalized = value.toLowerCase().replace(/-/g, '');
      const chunk = normalized.slice(0, 12) + normalized.slice(-4);
      if (chunks.has(chunk)) throw Error('Native random repeated.');
      chunks.add(chunk);
    }
    return [...chunks].join('');
  } catch {
    // Do not expose native error details, generated values, or a weaker fallback.
    throw Error('Native secure random unavailable.');
  }
}
