import { expect, test } from 'vitest';
import { isError } from '../shared/types.ts';
import { Engine } from '../shared/formula/engine.ts';
import { unkey } from '../shared/address.ts';
import { validDoc } from '../shared/validate.ts';
import { TEMPLATES } from '../src/lib/templates.ts';

test.each(TEMPLATES)('$name is valid and has no formula errors', ({ make }) => {
  const d = { id: 'x', ...make() };
  expect(validDoc(d)).toBe(true);
  const e = new Engine(d);
  for (const s of d.sheets) for (const k in s.cells) expect(isError(e.get(s.id, ...unkey(k))), `${s.name} ${k}`).toBe(false);
});
