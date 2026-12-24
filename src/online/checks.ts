/** Turns an unknown value into one of a known kind, or throws. Whatever comes from another computer goes through these. */
export type Check<T> = (value: unknown) => T;

export const number =
  (least: number, most: number): Check<number> =>
  (value) => {
    if (typeof value !== 'number' || !(value >= least && value <= most)) throw new TypeError();
    return value;
  };

export const whole =
  (least: number, most: number): Check<number> =>
  (value) => {
    if (!Number.isInteger(value)) throw new TypeError();
    return number(least, most)(value);
  };

export const flag: Check<boolean> = (value) => {
  if (typeof value !== 'boolean') throw new TypeError();
  return value;
};

export const text =
  (longest: number): Check<string> =>
  (value) => {
    if (typeof value !== 'string' || value.length > longest) throw new TypeError();
    return value;
  };

export const oneOf =
  <T extends string>(...options: T[]): Check<T> =>
  (value) => {
    const option = options.find((one) => one === value);
    if (option === undefined) throw new TypeError();
    return option;
  };

export const list =
  <T>(item: Check<T>, longest: number): Check<T[]> =>
  (value) => {
    if (!Array.isArray(value) || value.length > longest) throw new TypeError();
    return value.map((one) => item(one));
  };

export const optional =
  <T>(check: Check<T>): Check<T | undefined> =>
  (value) =>
    value === undefined || value === null ? undefined : check(value);

/** Checks every field and leaves out any that are not listed. */
export const shape =
  <T extends object>(fields: { [Key in keyof T]-?: Check<T[Key]> }): Check<T> =>
  (value) => {
    if (typeof value !== 'object' || value === null) throw new TypeError();
    const entries = Object.entries(fields as Record<string, Check<unknown>>);
    const given = value as Record<string, unknown>;
    return Object.fromEntries(entries.map(([key, check]) => [key, check(given[key])])) as T;
  };

/** Gives nothing for a value that does not pass. */
export function attempt<T>(check: Check<T>, value: unknown): T | undefined {
  try {
    return check(value);
  } catch {
    return undefined;
  }
}
