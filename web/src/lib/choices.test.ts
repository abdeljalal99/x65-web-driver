import { test } from 'node:test'
import assert from 'node:assert/strict'
import { FN_CHOICE, GROUPS } from './choices.ts'
import { describeAction } from './describe.ts'
import { decodeAction, encodeAction } from './protocol.ts'

test('every picker choice is a valid key entry with a real name', () => {
  for (const g of [...GROUPS, { name: 'Fn', choices: [FN_CHOICE] }]) {
    assert.equal(new Set(g.choices.map(c => c.label)).size, g.choices.length, `duplicate label in ${g.name}`)
    for (const c of g.choices) {
      assert.doesNotMatch(c.label, /^0x/, `${g.name}: unnamed usage ${c.label}`)
      // Index 0 isn't a key, so no choice is mistaken for that key's default.
      assert.deepEqual(decodeAction(encodeAction(c.action, 'base', 0), 'base', 0), c.action, `${g.name}: ${c.label}`)
      assert.doesNotMatch(describeAction(c.action).long, /Unknown|function \d/, `${g.name}: ${c.label}`)
    }
  }
  const all = GROUPS.flatMap(g => g.choices)
  assert.ok(!all.some(c => c.action.type === 'function' && c.action.bytes[0] === 10 && c.action.bytes[1] === 2), 'factory reset is never offered')
  const f16 = GROUPS.find(g => g.name === 'Function keys')!.choices.find(c => c.label === 'F16')!
  assert.deepEqual(encodeAction(f16.action, 'base', 0), [0, 0x6b, 0, 0])
})
