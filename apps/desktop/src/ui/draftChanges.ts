// Editor drafts contain immutable, JSON-shaped data. Compare only at dismissal,
// skipping unchanged objects and avoiding copies of large image strings.
export function sameDraft(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
  if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length && a.every((v, i) => sameDraft(v, b[i]));
  if (Array.isArray(b)) return false;
  const left = a as Record<string, unknown>, right = b as Record<string, unknown>;
  return Object.keys(left).every(key => sameDraft(left[key], right[key]))
    && Object.keys(right).every(key => right[key] === undefined || Object.hasOwn(left, key));
}
