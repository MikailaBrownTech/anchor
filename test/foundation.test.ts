import { describe, it, expect } from 'vitest';
import { getTableColumns } from 'drizzle-orm';
import * as schema from '@/db/schema';
import { mockProvider } from '@/lib/sms/mock';
import { normPhone } from '@/lib/phone';

describe('schema', () => {
  it('has no clinical fields anywhere (NFR-2)', () => {
    const banned = /diagnos|medication|treatment_record|clinical|symptom|dosage/i;
    for (const t of [schema.people, schema.appointments, schema.messages, schema.alerts, schema.consents]) {
      for (const col of Object.values(getTableColumns(t))) expect(col.name).not.toMatch(banned);
    }
  });

  it('scopes people and alerts to an organization (FR-33)', () => {
    expect(getTableColumns(schema.people).orgId.notNull).toBe(true);
    expect(getTableColumns(schema.alerts).orgId.notNull).toBe(true);
  });

  it('limits missed-visit reasons to the fixed list (US-10)', () => {
    expect(schema.failureReason.enumValues).toEqual(['no ride', 'no ID', 'program full', 'could not reach', 'other']);
  });
});

describe('sms mock', () => {
  it('delivers normally and fails for numbers ending in 0000', async () => {
    const p = mockProvider();
    expect((await p.send('2165550111', 'hi')).status).toBe('delivered');
    expect((await p.send('2165550000', 'hi')).status).toBe('failed');
    expect(p.sent).toHaveLength(2);
  });
});

describe('normPhone', () => {
  it('normalizes US numbers and rejects bad ones', () => {
    expect(normPhone('(216) 555-0111')).toBe('2165550111');
    expect(normPhone('1-216-555-0111')).toBe('2165550111');
    expect(normPhone('123')).toBeNull();
    expect(normPhone(undefined)).toBeNull();
  });
});
