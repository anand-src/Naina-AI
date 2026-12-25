import test from 'node:test'
import assert from 'node:assert/strict'
import { PermissionManager } from '../../server/tools/PermissionManager.mjs'

function pair() {
  const pm = new PermissionManager({ approvalTtlMs: 2000 })
  pm.setPcControlEnabled(true)
  function request(callId) {
    const result = pm.requestApproval({
      callId,
      tool: 'get_volume',
      args: {},
      description: { category: 'volume', title: 'Read volume', target: 'Speakers' },
    })
    assert.equal(result.ok, true)
    return {
      decision: result.promise,
      allow: () => pm.resolveApproval(callId, result.request.token, 'allow_once'),
      allowed: () => pm.canDispatch(callId, result.generation).ok,
    }
  }
  return { pm, a: request('A'), b: request('B') }
}

test('cancel A while B awaits consent', async () => {
  const { pm, a, b } = pair()
  pm.cancelByIds(['A'])
  assert.equal((await a.decision).approved, false)
  assert.equal(a.allow().ok, false)
  assert.equal(b.allow().approved, true)
  assert.equal(b.allowed(), true)
  pm.markDispatched('B')
  assert.equal(b.allowed(), false)
})

test('cancel A after both approvals but before dispatch', () => {
  const { pm, a, b } = pair()
  a.allow()
  b.allow()
  pm.cancelByIds(['A'])
  assert.equal(a.allowed(), false)
  assert.equal(b.allowed(), true)
})

test('unknown cancellation leaves existing requests intact', () => {
  const { pm, a, b } = pair()
  pm.cancelByIds(['unknown'])
  const approvals = [a.allow().approved, b.allow().approved]
  assert.deepEqual(approvals, [true, true])
})

for (const stop of ['emergency', 'disconnect', 'disable']) {
  test(stop + ' still invalidates both requests', async () => {
    const { pm, a, b } = pair()
    a.allow()
    if (stop === 'emergency') pm.triggerEmergencyStop()
    if (stop === 'disconnect') pm.invalidateSession()
    if (stop === 'disable') pm.setPcControlEnabled(false)
    pm.setPcControlEnabled(true)
    assert.equal(a.allowed(), false)
    assert.equal((await b.decision).approved, false)
    assert.equal(b.allow().ok, false)
  })
}
