import assert from 'node:assert/strict'
import {test} from 'node:test'
import {
  chunkOptions,
  clampOptions,
  diffOptions,
  placeholderFor,
} from './roleSync.ts'

test('diffOptions is a no-op when current already matches desired', () => {
  const current = [
    {label: 'All Posts', value: '1'},
    {label: 'GPU', value: '2'},
  ]
  const desired = [
    {label: 'GPU', value: '2'},
    {label: 'All Posts', value: '1'},
  ]
  assert.equal(diffOptions(current, desired), undefined)
})

test('diffOptions returns the full desired list when a role is added', () => {
  const current = [{label: 'All Posts', value: '1'}]
  const desired = [
    {label: 'All Posts', value: '1'},
    {label: 'GPU', value: '2'},
  ]
  assert.deepEqual(diffOptions(current, desired), desired)
})

test('diffOptions returns the full desired list when a role is removed', () => {
  const current = [
    {label: 'All Posts', value: '1'},
    {label: 'GPU', value: '2'},
  ]
  const desired = [{label: 'All Posts', value: '1'}]
  assert.deepEqual(diffOptions(current, desired), desired)
})

test('diffOptions treats a renamed flair (same id, new label) as a change', () => {
  const current = [{label: 'GPU', value: '2'}]
  const desired = [{label: 'Graphics Cards', value: '2'}]
  assert.deepEqual(diffOptions(current, desired), desired)
})

test('clampOptions passes through lists at or under the limit', () => {
  const options = [{label: 'A', value: '1'}]
  assert.deepEqual(clampOptions(options), {options, truncated: false})
})

test('clampOptions truncates to 125, alphabetically, and reports truncation', () => {
  const options = Array.from({length: 130}, (_, i) => ({
    label: `Flair ${String(i).padStart(3, '0')}`,
    value: String(i),
  }))
  const {options: clamped, truncated} = clampOptions(options)
  assert.equal(clamped.length, 125)
  assert.equal(truncated, true)
  assert.deepEqual(clamped, options.slice(0, 125))
})

test('chunkOptions passes through a list under the per-select limit as one chunk', () => {
  const options = [{label: 'A', value: '1'}]
  assert.deepEqual(chunkOptions(options), [options])
})

test('chunkOptions splits into groups of at most 25, preserving order', () => {
  const options = Array.from({length: 30}, (_, i) => ({
    label: `Flair ${String(i).padStart(2, '0')}`,
    value: String(i),
  }))
  const chunks = chunkOptions(options)
  assert.equal(chunks.length, 2)
  assert.deepEqual(chunks[0], options.slice(0, 25))
  assert.deepEqual(chunks[1], options.slice(25))
})

test('chunkOptions returns a single empty chunk for an empty list', () => {
  assert.deepEqual(chunkOptions([]), [[]])
})

test('placeholderFor omits the range when there is only one row', () => {
  const chunk = [
    {label: 'All Posts', value: '1'},
    {label: 'GPU', value: '2'},
  ]
  assert.equal(placeholderFor(chunk, 1), 'Choose notification categories')
})

test('placeholderFor appends the alphabetical range across multiple rows', () => {
  const chunk = [
    {label: 'All Posts', value: '1'},
    {label: 'GPU', value: '2'},
  ]
  assert.equal(placeholderFor(chunk, 2), 'Choose notification categories (A–G)')
})

test('placeholderFor collapses the range to one letter when first and last match', () => {
  const chunk = [
    {label: 'GPU', value: '1'},
    {label: 'GPU Accessories', value: '2'},
  ]
  assert.equal(placeholderFor(chunk, 2), 'Choose notification categories (G)')
})
