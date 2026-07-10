export type BenchmarkMode = 'before' | 'after' | 'regressed';

export function isBenchmarkMode(value: string | null): value is BenchmarkMode {
  return value === 'before' || value === 'after' || value === 'regressed';
}

export function modeFromInputs(query: string | null, stored: string | null): BenchmarkMode {
  if (isBenchmarkMode(query)) return query;
  if (isBenchmarkMode(stored)) return stored;
  return 'before';
}
