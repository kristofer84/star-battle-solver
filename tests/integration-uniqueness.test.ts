import { describe, expect, it } from 'vitest';
import { getSchema, initSchemas } from '../src/logic/schemas/index';
import { isBranchSchema } from '../src/logic/schemas/types';

/**
 * The uniqueness searches are tier-3 schemas now, not registry rows:
 * by-a-thread is G16_byAThread, at-sea is G31_atSea, by-a-thread-at-sea is
 * G32_byAThreadAtSea. This used to assert that the two "at sea" techniques were
 * registered as techniques; it asserts their schemas instead, which is where the
 * rules live since `specs/schema-engine.md` §3.
 */
describe('Integration Tests: Uniqueness Category', () => {
  it('registers the at-sea schema at tier 3', () => {
    initSchemas();
    const schema = getSchema('G31_atSea');
    expect(schema).toBeDefined();
    expect(schema?.tier).toBe(3);
    expect(schema && isBranchSchema(schema)).toBe(false);
  });

  it('registers the by-a-thread-at-sea schema as a tier-3 branch schema', () => {
    initSchemas();
    const schema = getSchema('G32_byAThreadAtSea');
    expect(schema).toBeDefined();
    expect(schema?.tier).toBe(3);
    expect(schema && isBranchSchema(schema)).toBe(true);
  });
});
