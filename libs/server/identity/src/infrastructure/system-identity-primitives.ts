import { randomUUID } from 'node:crypto';
import type { Clock, IdGenerator } from '@agentgate/shared-util';

export class SystemIdentityPrimitives implements Clock, IdGenerator {
  now(): Date {
    return new Date();
  }

  next(): string {
    return randomUUID();
  }
}
