export interface Clock {
  now(): Date;
}

export interface IdGenerator {
  next(): string;
}

export function assertNever(value: never): never {
  void value;
  throw new Error('Unreachable value');
}
