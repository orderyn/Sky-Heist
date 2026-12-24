/** Numbers from 0 to 1 that look random but are the same every time for the same seed, a whole number from 1. */
export function scatter(seed: number): () => number {
  let value = seed;
  return () => {
    value = (value * 16807) % 2147483647;
    return value / 2147483647;
  };
}
