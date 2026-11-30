// Compile-time type assertions, e.g. `type _check = Expect<Equal<RowType, ZodType>>;`

/** True only if A and B are identical (not merely mutually assignable). */
export type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;

/** Fails to compile unless T is `true`. */
export type Expect<T extends true> = T;
