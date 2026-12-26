import test from 'node:test';
import assert from 'node:assert/strict';
import { sameDraft } from '../apps/desktop/src/ui/draftChanges.ts';

test('restored form data is clean even after recreating objects and optional properties', () => {
  const initial = { title: 'A', media: [{ carrierId: 'cd', label: '' }], tags: [] };
  const restored = { tags: [], media: [{ label: '', carrierId: 'cd' }], title: 'A', extra: undefined };
  assert.ok(sameDraft(initial, restored));
  assert.ok(sameDraft(restored, initial));
  assert.ok(!sameDraft(initial, { ...restored, extra: null }));
  assert.ok(!sameDraft(initial, { ...restored, title: '' }));
  assert.ok(!sameDraft(initial, { ...restored, tags: ['tag'] }));
});

test('nested edits preserve order and distinguish removals, empty fields and changed coordinates', () => {
  const points = [{ x: 1, y: 2 }, { x: 2, y: 3 }];
  const draft = { points, photos: [{ dataUrl: 'image' }] };
  assert.ok(sameDraft(draft, structuredClone(draft)));
  assert.ok(!sameDraft(draft, { ...draft, points: [...points].reverse() }));
  assert.ok(!sameDraft(draft, { ...draft, points: [{ x: 1.1, y: 2 }, points[1]] }));
  assert.ok(!sameDraft(draft, { ...draft, photos: [] }));
  assert.ok(!sameDraft(draft, { ...draft, photos: [{ dataUrl: '' }] }));
  assert.ok(!sameDraft(draft, { points }));
  assert.ok(!sameDraft([], {}));
});
