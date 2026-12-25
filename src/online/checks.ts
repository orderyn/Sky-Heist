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

/** How a value is sent, and how it is read again. */
export interface Codec<T> {
  pack(value: T): unknown;
  read: Check<T>;
}

/** One of a few words, sent as its number in this list. */
export const coded = <T extends string>(...options: T[]): Codec<T> => ({
  pack: (value) => options.indexOf(value),
  read: (value) => options[whole(0, options.length - 1)(value)]!,
});

/** Yes or no, sent as 1 or 0. */
export const bit: Codec<boolean> = { pack: Number, read: (value) => whole(0, 1)(value) === 1 };

export const rounded = (check: Check<number>, digits: number): Codec<number> => ({
  pack: (value) => Number(value.toFixed(digits)),
  read: check,
});

export const maybe = <T>(codec: Codec<T>): Codec<T | undefined> => ({
  pack: (value) => (value === undefined ? null : codec.pack(value)),
  read: optional(codec.read),
});

export const many = <T>(codec: Codec<T>, longest: number): Codec<T[]> => ({
  pack: (values) => Array.from(values, (value) => codec.pack(value)),
  read: list(codec.read, longest),
});

/**
 * A fixed set of fields that is sent as a plain list of values, in this order.
 * Without the names of the fields, it is about half as long.
 */
export const row = <T extends object>(fields: { [Key in keyof T]-?: Check<T[Key]> | Codec<T[Key]> }): Codec<T> => {
  const entries = Object.entries(fields as Record<string, Check<unknown> | Codec<unknown>>).map(
    ([key, field]) => [key, typeof field === 'function' ? { read: field, pack: (value: unknown) => value } : field] as const,
  );
  return {
    // An empty place in a list would not get through.
    pack: (item) => entries.map(([key, codec]) => codec.pack((item as Record<string, unknown>)[key]) ?? null),
    read: (value) => {
      if (!Array.isArray(value) || value.length !== entries.length) throw new TypeError();
      return Object.fromEntries(entries.map(([key, { read }], i) => [key, read(value[i])])) as T;
    },
  };
};

/** Gives nothing for a value that does not pass. */
export function attempt<T>(check: Check<T>, value: unknown): T | undefined {
  try {
    return check(value);
  } catch {
    return undefined;
  }
}
