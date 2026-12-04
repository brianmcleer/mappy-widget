// node tests/sturdy.cjs [path to the host's typescript package]
// Layers whose service refuses counts, id lists, statistics, sorting and paging (seen on a real
// city service) are answered from their plain rows instead.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const ts = require(process.argv[2] || 'typescript')
require.extensions['.ts'] = (mod, file) => mod._compile(ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true } }).outputText, file)
const S = require('../src/runtime/sturdy.ts')

const DATA = [
  { OBJECTID: 1, Name: 'Lincoln Park', Type: 'Regional', Acres: 42 },
  { OBJECTID: 2, Name: 'Canyon View Park', Type: 'Regional', Acres: 110 },
  { OBJECTID: 3, Name: 'Hawthorne Park', Type: 'Neighborhood', Acres: 3.5 },
  { OBJECTID: 4, Name: 'Emerson Park', Type: 'Neighborhood', Acres: 2.5 },
  { OBJECTID: 5, Name: 'Las Colonias', Type: 'Regional', Acres: null },
  { OBJECTID: 6, Name: 'Riverside Boat Ramp', Type: 'Boat Ramp', Acres: 1 }
]
const matches = (row, where) => { const m = String(where || '1=1').match(/^Type = '(.+)'$/); return !m || row.Type === m[1] }
// A service like the real one: plain rows only.
function weakLayer (log) {
  return {
    objectIdField: 'OBJECTID',
    fields: [{ name: 'OBJECTID', type: 'oid' }, { name: 'Name', type: 'string' }, { name: 'Type', type: 'string' }, { name: 'Acres', type: 'double' }],
    createQuery () { return { where: '1=1' } },
    async queryFeatureCount (q) { log.push('count'); throw Object.assign(new Error('Unable to complete operation.'), { name: 'request:server' }) },
    async queryObjectIds (q) { log.push('ids'); throw new Error('Unable to complete operation.') },
    async queryFeatures (q) {
      if (q.outStatistics && q.outStatistics.length) { log.push('stats'); throw new Error('Unable to complete operation.') }
      if (q.num != null || q.start != null || (q.orderByFields && q.orderByFields.length) || q.returnDistinctValues) { log.push('page'); throw new Error('Pagination is not supported.') }
      log.push('plain')
      const fields = q.outFields && !q.outFields.includes('*') ? q.outFields : Object.keys(DATA[0])
      return { features: DATA.filter(r => matches(r, q.where)).map(r => ({ attributes: Object.fromEntries(fields.map(f => [f, r[f]])) })), exceededTransferLimit: false }
    }
  }
}
// A healthy service: everything answers, and nothing should be asked twice.
function goodLayer (log) {
  const w = weakLayer([])
  return { ...w, async queryFeatureCount (q) { log.push('count'); return DATA.filter(r => matches(r, q && q.where)).length }, async queryFeatures (q) { log.push('features'); return { features: [{ attributes: { n: 6 } }] } } }
}

const tests = []
const test = (name, fn) => tests.push([name, fn])

test('a count the service refuses is counted from the rows, and not refused twice', async () => {
  const log = []; const t = S.harden(weakLayer(log))
  assert.equal(await t.queryFeatureCount({ where: '1=1' }), 6)
  assert.equal(await t.queryFeatureCount({ where: "Type = 'Regional'" }), 3)
  assert.deepEqual(log, ['count', 'ids', 'plain', 'plain'], 'the id list is tried once, and the second count goes straight to the rows')
  assert.deepEqual(S.refused(t).sort(), ['count', 'ids'])
  assert.equal(await t.queryFeatureCount(), 6, 'no query given: every row')
})

test('ids, totals by group, and sorted pages come out the way the service would give them', async () => {
  const t = S.harden(weakLayer([]))
  assert.deepEqual(await t.queryObjectIds({ where: "Type = 'Neighborhood'" }), [3, 4])
  let r = await t.queryFeatures({ where: '1=1', outStatistics: [{ statisticType: 'count', onStatisticField: 'OBJECTID', outStatisticFieldName: 'n' }, { statisticType: 'sum', onStatisticField: 'Acres', outStatisticFieldName: 'acres' }], groupByFieldsForStatistics: ['Type'], orderByFields: ['n DESC'], num: 2 })
  assert.deepEqual(r.features.map(f => f.attributes), [{ Type: 'Regional', n: 3, acres: 152 }, { Type: 'Neighborhood', n: 2, acres: 6 }])
  r = await t.queryFeatures({ where: '1=1', outStatistics: [{ statisticType: 'avg', onStatisticField: 'Acres', outStatisticFieldName: 'a' }, { statisticType: 'max', onStatisticField: 'Acres', outStatisticFieldName: 'm' }, { statisticType: 'count', onStatisticField: 'Acres', outStatisticFieldName: 'c' }] })
  assert.deepEqual(r.features[0].attributes, { a: 159 / 5, m: 110, c: 5 }, 'empty values are left out, as the service does')
  r = await t.queryFeatures({ where: '1=1', outFields: ['Name', 'Acres'], orderByFields: ['Acres DESC'], num: 2, returnGeometry: false })
  assert.deepEqual(r.features.map(f => f.attributes.Name), ['Canyon View Park', 'Lincoln Park'])
  assert.equal(r.exceededTransferLimit, true, 'there are more than the two asked for')
  r = await t.queryFeatures({ where: '1=1', outFields: ['Type'], returnDistinctValues: true, orderByFields: ['Type'], returnGeometry: false })
  assert.deepEqual(r.features.map(f => f.attributes.Type), ['Boat Ramp', 'Neighborhood', 'Regional'])
  r = await t.queryFeatures({ where: '1=1', outFields: ['Name'], orderByFields: ['Name'], start: 4, num: 5 })
  assert.deepEqual(r.features.map(f => f.attributes.Name), ['Lincoln Park', 'Riverside Boat Ramp'])
})

test('a layer that answers is left alone, and hardening twice changes nothing', async () => {
  const log = []; const raw = goodLayer(log); const t = S.harden(S.harden(raw))
  assert.equal(t, raw)
  assert.equal(await t.queryFeatureCount({ where: "Type = 'Regional'" }), 3)
  await t.queryFeatures({ where: '1=1', outStatistics: [{ statisticType: 'count', onStatisticField: 'OBJECTID', outStatisticFieldName: 'n' }] })
  assert.deepEqual(log, ['count', 'features'])
  assert.deepEqual(S.refused(t), [])
})

test('when even the rows are cut short or refused, the first refusal is what is reported', async () => {
  const t = weakLayer([]); const plain = t.queryFeatures
  t.queryFeatures = async q => { const r = await plain(q); if (!q.outStatistics && q.num == null) r.exceededTransferLimit = true; return r }
  await assert.rejects(S.harden(t).queryFeatureCount({ where: '1=1' }), /Unable to complete operation/)
  const slow = S.harden({ ...weakLayer([]), async queryFeatureCount () { throw new Error('Timed out') } })
  await assert.rejects(slow.queryFeatureCount({ where: '1=1' }), /Timed out/, 'a slow answer is not a refusal')
})

test('a layer bigger than one answer is read a page at a time', async () => {
  // 25 rows, 10 to an answer; totals are refused but plain pages are served.
  const BIG = Array.from({ length: 25 }, (_, i) => ({ OBJECTID: i + 1, Owner: i % 3 ? 'City' : 'County' }))
  const log = []
  const t = S.harden({
    objectIdField: 'OBJECTID', fields: [{ name: 'OBJECTID', type: 'oid' }], createQuery () { return { where: '1=1' } },
    async queryFeatureCount () { throw new Error('Unable to complete operation.') },
    async queryFeatures (q) {
      if (q.outStatistics && q.outStatistics.length) throw new Error('Unable to complete operation.')
      const from = q.start || 0; log.push(from)
      const part = BIG.slice(from, from + 10)
      return { features: part.map(r => ({ attributes: { ...r } })), exceededTransferLimit: from + 10 < BIG.length }
    }
  })
  const r = await t.queryFeatures({ where: '1=1', outStatistics: [{ statisticType: 'count', onStatisticField: 'OBJECTID', outStatisticFieldName: 'n' }], groupByFieldsForStatistics: ['Owner'], orderByFields: ['n DESC'] })
  assert.deepEqual(r.features.map(f => f.attributes), [{ Owner: 'City', n: 16 }, { Owner: 'County', n: 9 }])
  assert.deepEqual(log, [0, 10, 20])
  assert.equal(await t.queryFeatureCount({ where: '1=1' }), 25)
})

test('a refused count is taken from the id list when the service gives one', async () => {
  const log = []
  const t = S.harden({
    objectIdField: 'OBJECTID', fields: [], createQuery () { return { where: '1=1' } },
    async queryFeatureCount () { log.push('count'); throw new Error('Unable to complete operation.') },
    async queryObjectIds () { log.push('ids'); return Array.from({ length: 4430 }, (_, i) => i) },
    async queryFeatures () { log.push('rows'); return { features: [], exceededTransferLimit: true } }
  })
  assert.equal(await t.queryFeatureCount({ where: '1=1' }), 4430)
  assert.deepEqual(log, ['count', 'ids'])
})

test('a field the layer does not have is left out of the request, not sent to be refused', async () => {
  const seen = []
  const t = S.harden({
    objectIdField: 'OBJECTID', fields: [{ name: 'OBJECTID', type: 'oid' }, { name: 'ZIPCODE', type: 'string' }], displayField: 'NAME',
    createQuery () { return { where: '1=1' } },
    async queryFeatures (q) { seen.push({ out: q.outFields, sort: q.orderByFields }); return { features: [] } }
  })
  await t.queryFeatures({ where: '1=1', outFields: ['OBJECTID', 'NAME'], orderByFields: ['NAME', 'ZIPCODE DESC'] })
  await t.queryFeatures({ where: '1=1', outFields: ['NAME'] })
  await t.queryFeatures({ where: '1=1', outFields: ['*'], orderByFields: ['ZIPCODE'] })
  assert.deepEqual(seen, [{ out: ['OBJECTID'], sort: ['ZIPCODE DESC'] }, { out: ['OBJECTID'], sort: undefined }, { out: ['*'], sort: ['ZIPCODE'] }])
})

test('small pieces: statistics and sorting', () => {
  assert.equal(S.statOf('sum', [1, '2', null, 'x']), 3)
  assert.equal(S.statOf('min', ['b', 'a']), 'a')
  assert.equal(S.statOf('avg', []), null)
  assert.equal(Math.round(S.statOf('stddev', [2, 4, 4, 4, 5, 5, 7, 9]) * 1000), 2138)
  assert.deepEqual(S.sortRows([{ attributes: { a: 2 } }, { attributes: { a: null } }, { attributes: { a: 10 } }], ['a DESC']).map(r => r.attributes.a), [10, 2, null], 'empty values last either way')
  assert.deepEqual(S.sortRows([{ attributes: { a: 2 } }, { attributes: { a: null } }, { attributes: { a: 10 } }], ['a']).map(r => r.attributes.a), [2, 10, null])
})

test('every query carries the current question\'s cancel signal; a new question cancels the last one', async () => {
  const seen = []
  const layer = S.harden({
    objectIdField: 'OBJECTID', fields: [{ name: 'OBJECTID', type: 'oid' }, { name: 'Name', type: 'string' }],
    createQuery () { return { where: '1=1' } },
    async queryFeatureCount (q, opts) { seen.push(opts && opts.signal); return 6 },
    async queryObjectIds (q, opts) { seen.push(opts && opts.signal); return [1, 2] },
    async queryFeatures (q, opts) { seen.push(opts && opts.signal); return { features: [] } }
  })
  const first = S.beginWork()
  await layer.queryFeatureCount({ where: '1=1' }); await layer.queryObjectIds({ where: '1=1' }); await layer.queryFeatures({ where: '1=1' })
  assert.deepEqual(seen.map(x => x === first), [true, true, true], 'count, ids and rows all carry it')
  assert.equal(first.aborted, false)
  // The next question arrives before the last one is done.
  const second = S.beginWork(true)
  assert.equal(first.aborted, true, 'the old work is cancelled')
  assert.equal(second.aborted, false)
  // A question that finished is left alone: what it started in the background keeps running.
  const third = S.beginWork(false)
  assert.equal(second.aborted, false)
  // A caller that brings its own signal keeps it.
  const own = new AbortController()
  seen.length = 0
  await layer.queryFeatures({ where: '1=1' }, { signal: own.signal })
  assert.equal(seen[0], own.signal)
  // The widget closes.
  S.stopWork()
  assert.equal(third.aborted, true)
  seen.length = 0
  await layer.queryFeatures({ where: '1=1' })
  assert.equal(seen[0], undefined, 'no signal when nothing is running')
  // A cancelled request is told apart from a refusal: the layer is not marked as one that cannot count.
  assert.equal(S.isAbort(Object.assign(new Error('Aborted'), { name: 'AbortError' })), true)
  assert.equal(S.isAbort(new Error('Unable to complete operation.')), false)
})

;(async () => {
  let bad = 0
  for (const [name, fn] of tests) { try { await fn(); console.log('ok  ', name) } catch (e) { bad++; console.log('FAIL', name, '\n', e.message) } }
  console.log(bad ? `${bad} failed` : `${tests.length} passed`)
  process.exit(bad ? 1 : 0)
})()
