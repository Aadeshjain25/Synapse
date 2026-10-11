import { Injectable } from '@nestjs/common';
import argon2 from 'argon2';

/**
 * argon2id with library defaults (64 MiB memory, 3 iterations) — the
 * OWASP-recommended choice for new systems. Wrapped in a service so tests
 * can replace it and so parameters live in one place.
 */
@Injectable()
export class PasswordService {
  /** Pre-computed hash used to keep login timing equal for unknown emails. */
  private dummyHash?: Promise<string>;

  hash(password: string): Promise<string> {
    return argon2.hash(password, { type: argon2.argon2id });
  }

  async verify(hash: string, password: string): Promise<boolean> {
    try {
      return await argon2.verify(hash, password);
    } catch {
      return false;
    }
  }

  /** Burn the same CPU time as a real verify so attackers can't detect valid emails by timing. */
  async verifyAgainstDummy(password: string): Promise<false> {
    this.dummyHash ??= this.hash('synapse-timing-equaliser');
    await this.verify(await this.dummyHash, password);
    return false;
  }
}
