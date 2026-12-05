// node tests/real-map.cjs [path to the host's typescript package]
// What a real city map taught him, kept as tests on a made-up town shaped the same way: one map
// service with groups inside groups, layers named for a year, layers that are off, a layer titled
// for its service, and a service that refuses totals. No real place is in here.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const Module = require('node:module')
const ts = require(process.argv[2] || 'typescript')
require.extensions['.ts'] = (mod, file) => mod._compile(ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true, resolveJsonModule: true } }).outputText, file)

const demo = path.join(__dirname, '..', '..', 'demo', 'src')
global.cancelAnimationFrame = () => {}
const fake = require(path.join(demo, 'fakemap.ts'))
const places = []
const norm = s => String(s || '').toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim()
const locator = { addressToLocations: async (url, params) => { const text = norm(Object.values(params?.address || {})[0]); return places.filter(p => norm(p.label) === text).map(p => ({ address: p.label, score: 100, location: new fake.Point({ x: p.lon, y: p.lat }), attributes: { Match_addr: p.label } })) } }
const MODULES = { 'esri/Graphic': fake.Graphic, 'esri/geometry/Point': fake.Point, 'esri/geometry/Polygon': fake.Polygon, 'esri/geometry/Polyline': fake.Polyline, 'esri/rest/locator': locator, 'esri/request': async () => ({ data: { capabilities: 'Geocode', singleLineAddressField: { name: 'SingleLine' } } }), 'esri/geometry/operators/projectOperator': { isLoaded: () => true, load: async () => {}, execute: g => g }, 'esri/geometry/projection': { isLoaded: () => true, load: async () => {}, project: g => g }, 'esri/Viewpoint': { fromJSON: j => ({ scale: j?.scale, rotation: 0, targetGeometry: fake.asGeometry(j?.targetGeometry) }) } }
const originalLoad = Module._load
Module._load = function (name, ...args) { if (name === 'jimu-core') return { loadArcGISJSAPIModules: async names => names.map(n => { if (!(n in MODULES)) throw new Error('no stand-in for ' + n); return MODULES[n] }), getAppStore: () => ({ getState: () => ({}) }) }; return originalLoad.call(this, name, ...args) }
fake.places = places

const A = require('../src/brain/ask.ts')
const T = require('../src/brain/text.ts')

// ---- the town of Riverbend
const X0 = -108.60; const Y0 = 39.00; const D = 0.01
const sq = (cx, cy, w = D, h = D) => new fake.Polygon({ rings: [[[cx, cy], [cx + w, cy], [cx + w, cy + h], [cx, cy + h], [cx, cy]]] })
const pt = (x, y) => new fake.Point({ x, y })
const F = (name, alias, type = 'string', domain) => ({ name, alias, type, domain })
const OID = F('OBJECTID', 'OBJECTID', 'oid')
function build () {
  const L = (id, title, kind, fields, display, rows, on = false) => new fake.FakeLayer(id, title, kind, [OID, ...fields], display, rows, on)
  const group = (title, layers, visible = true) => ({ type: 'group', id: 'g-' + title, title, visible, opacity: 1, listMode: 'show', layers })
  const facilities = L('fac', 'Community Facilities', 'point', [F('NAME', 'Name'), F('TYPE', 'Type')], 'NAME', [
    ['Station 1', 'FIRE'], ['Station 2', 'FIRE'], ['Central Library', 'LIBRARY'], ['Police HQ', 'POLICE'], ['Main Post Office', 'US POST OFFICE'], ['Riverbend High', 'SCHOOL']
  ].map(([n, t], i) => ({ attributes: { NAME: n, TYPE: t }, geometry: pt(X0 + 0.002 + i * 0.003, Y0 + 0.004) })))
  const lodging = L('lodge', 'Lodging', 'point', [F('CONAME', 'Company'), F('ZIP', 'Zip')], 'CONAME', [['River Inn', '81001'], ['Bend Motel', '81002'], ['Canyon Suites', '81001']].map(([n, z], i) => ({ attributes: { CONAME: n, ZIP: z }, geometry: pt(X0 + 0.003 + i * 0.004, Y0 + 0.012) })))
  const eating = L('eat', 'Eating & Drinking Est.', 'point', [F('CONAME', 'Company'), F('ZIP', 'Zip')], 'CONAME', [['Bend Diner', '81001'], ['Taco Stop', '81002']].map(([n, z], i) => ({ attributes: { CONAME: n, ZIP: z }, geometry: pt(X0 + 0.004 + i * 0.004, Y0 + 0.006) })))
  const grocery = L('groc', 'Grocery Stores', 'point', [F('CONAME', 'Company'), F('ZIP', 'Zip')], 'CONAME', [['Market One', '81001'], ['Market Two', '81001'], ['Market Three', '81002']].map(([n, z], i) => ({ attributes: { CONAME: n, ZIP: z }, geometry: pt(X0 + 0.001 + i * 0.006, Y0 + 0.003) })))
  const sale = (id, title, rows) => L(id, title, 'polygon', [F('SPRICE', 'Sale Price', 'double'), F('PROPTYPE', 'Type'), F('Acres', 'Acres', 'double')], 'PROPTYPE', rows.map(([p, t, a], i) => ({ attributes: { SPRICE: p, PROPTYPE: t, Acres: a }, geometry: sq(X0 + i * 0.002, Y0 + 0.015, 0.001, 0.001) })))
  const s24 = sale('s24', '2024 Sales', [[300000, 'Residential', 0.2], [900000, 'Commercial', 2], [150000, 'Residential', 0.1]])
  const s25 = sale('s25', '2025 Sales', [[400000, 'Residential', 0.3], [2500000, 'Commercial', 12], [650000, 'Residential', 0.5], [80000, 'Agricultural', 40]])
  // "Fire Station" is a type the parks layer allows but has none of; the facilities layer has the real ones.
  const parkTypes = { type: 'coded-value', codedValues: ['Park', 'School', 'Undeveloped', 'Fire Station'].map(c => ({ code: c, name: c })) }
  const parks = L('parks', 'Parks', 'polygon', [F('Name', 'Name'), F('Type', 'Type', 'string', parkTypes)], 'Name', [['LINCOLN PARK', 'Park', 0.004], ['EAST SCHOOL FIELD', 'School', 0.002], ['MESA OPEN SPACE', 'Undeveloped', 0.008]].map(([n, t, w], i) => ({ attributes: { Name: n, Type: t }, geometry: sq(X0 + 0.001 + i * 0.006, Y0 + 0.001, w, 0.002) })))
  const trees = L('trees', 'Trees', 'point', [F('CommonName', 'Common Name'), F('Owner', 'Owner')], 'CommonName', Array.from({ length: 12 }, (_, i) => ({ attributes: { CommonName: i % 3 === 0 ? 'Honeylocust' : i % 3 === 1 ? 'Ash, Green' : 'Elm, Siberian', Owner: i < 9 ? 'City' : 'Private Tree' }, geometry: pt(X0 + 0.0015 + i * 0.0015, Y0 + 0.002) })))
  const districts = L('dist', 'Town Council Districts', 'polygon', [F('REP_NAME', 'Representative Name'), F('DISTRICT', 'District')], 'REP_NAME', [['Ana Ruiz', 'DISTRICT A'], ['Bo Chen', 'DISTRICT B']].map(([r, d], i) => ({ attributes: { REP_NAME: r, DISTRICT: d }, geometry: sq(X0 + i * D, Y0, D, 2 * D) })))
  // Its display field is one the layer does not have, as some services do.
  const zips = L('zips', 'Zip Codes', 'polygon', [F('ZIPCODE', 'Zip Code')], 'NAME', [['81001'], ['81002']].map(([z], i) => ({ attributes: { ZIPCODE: z }, geometry: sq(X0 + i * D, Y0, D, 2 * D) })))
  const school = (id, title, names) => L(id, title, 'polygon', [F('NAME', 'Name')], 'NAME', names.map((n, i) => ({ attributes: { NAME: n }, geometry: sq(X0 + i * D, Y0, D, 2 * D) })))
  // Layers named only for a year under a group, the same layer names under groups that overlap in time, and a layer sorted by a code.
  const annex = (id, title, names, col) => L(id, title, 'polygon', [F('NAME', 'Name')], 'NAME', names.map((n, i) => ({ attributes: { NAME: n }, geometry: sq(X0 + col * D, Y0 + i * D, D, D) })))
  const calls = (id, title, n, dx) => L(id, title, 'point', [F('KIND', 'Kind'), F('ADDR', 'Address')], 'KIND', Array.from({ length: n }, (_, i) => ({ attributes: { KIND: title, ADDR: `${100 + i} Main St` }, geometry: pt(X0 + 0.003 + dx + i * 0.0002, Y0 + 0.003) })))
  const zoning = L('zon', 'Zoning', 'polygon', [F('PARCEL_NUM', 'Parcel Number'), F('ZONE_PRIM', 'Primary Zoning')], 'PARCEL_NUM', [['P-1', 'R-1'], ['P-2', 'R-1'], ['P-3', 'C-1'], ['P-4', 'R-1'], ['P-5', 'I-1']].map(([n, z], i) => ({ attributes: { PARCEL_NUM: n, ZONE_PRIM: z }, geometry: sq(X0 + i * 0.002, Y0 + 0.016, 0.002, 0.002) })))
  const trail = L('trl', 'Trails', 'polyline', [F('NAME', 'Name'), F('MILES', 'Miles', 'double')], 'NAME', [['River Trail', 2.5], ['Canyon Loop', 4]].map(([n, m], i) => ({ attributes: { NAME: n, MILES: m }, geometry: new fake.Polyline({ paths: [[[X0, Y0 + i * 0.001], [X0 + 0.01, Y0 + i * 0.001]]] }) })))
  const layers = [group('Town Map', [
    group('Annexations', [annex('a25', '2025', ['North Mesa'], 1), annex('a24', '2024', ['Old Town', 'Riverside'], 0)], false),
    group('Recent Calls', [group('Past Year', [calls('ny', 'Noise', 6, 0), calls('py', 'Parking', 3, 0.001)]), group('Past Month', [calls('nm', 'Noise', 2, 0), calls('pm', 'Parking', 1, 0.001)])], false),
    zoning, trail,
    group('School Attendance Areas', [school('hs', 'High', ['Riverbend High', 'Mesa High']), school('ms', 'Middle', ['West Middle', 'East Middle']), school('es', 'Elementary', ['Oak Elementary', 'Pine Elementary'])], false),
    zips,
    group('Council Districts', [districts], false),
    trees, parks,
    group('Property Sales', [s25, s24], false),
    group('Businesses', [grocery, eating, lodging], false),
    facilities
  ])]
  places.length = 0
  places.push({ label: '100 Main St', lon: X0 + 0.003, lat: Y0 + 0.003 }, { label: '900 East Rd', lon: X0 + 0.015, lat: Y0 + 0.012 })
  return layers
}
function town (extra = {}) {
  const { LiveMap } = require('../src/runtime/live.ts')
  const { Mind } = require('../src/runtime/mind.ts')
  const { MappyIndex } = require('../src/brain/engine.ts')
  const view = new fake.FakeView(build(), { lon: X0 + 0.01, lat: Y0 + 0.01, scale: 20000 })
  const live = new LiveMap(); live.bind({ view })
  const mind = new Mind({ index: new MappyIndex(live.docs()), model: {}, live, hints: new Map(), name: 'Mappy', appTitle: 'the Riverbend map', featureSearch: true, maxResults: 8, showInLayerList: false, layerListIds: [], layerListLabel: '', geocoders: [{ url: 'https://demo.invalid/GeocodeServer', name: 'Riverbend addresses', singleLineFieldName: 'SingleLine' }], typoFix: true, store: { get: () => null, set: () => {} }, ...extra })
  const say = async q => { const r = await mind.respond(q); return { ...r, text: String(r.text).split('\n\nNew stamp')[0] } }
  const on = title => { const e = live.entries().find(x => x.title === title); return !!e && live.isVisible(e) }
  return { mind, live, say, on }
}
const schemas = () => { const { live } = town(); const { schemaOf } = require('../src/runtime/ask.ts'); return live.entries().filter(e => !e.isGroup).map(e => schemaOf(live, e)) }

const tests = []
const test = (name, fn) => tests.push([name, fn])

test('a layer is known by the end of its name, by its words apart, and by an everyday word for what it holds', () => {
  const S = schemas()
  const named = q => { const h = A.mentionedLayer(q, S); return h ? h.layer.title : null }
  assert.equal(named('how many council districts are there'), 'Town Council Districts')
  assert.equal(named('sale price in 2024'), '2024 Sales')
  assert.equal(named('how many sales in 2025'), '2025 Sales')
  assert.equal(named('list the hotels'), 'Lodging')
  assert.equal(named('restaurants'), 'Eating & Drinking Est.')
  assert.equal(named('what can you do'), null)
  assert.deepEqual(A.placeKin('hotels').includes('lodging'), true)
  assert.deepEqual(A.placeKin('parcels'), [])
})

test('questions about year-named layers land on the right year, field and filter', () => {
  const S = schemas()
  const read = q => { const r = A.readAsk(q, S); return r && { layer: S.find(l => l.key === r.layer).title, kind: r.kind, field: r.field && r.field.name, stat: r.stat, sql: r.clauses.map(c => c.sql), unknown: r.unknown } }
  assert.deepEqual(read('average sale price 2024'), { layer: '2024 Sales', kind: 'stat', field: 'SPRICE', stat: 'avg', sql: [], unknown: [] })
  assert.deepEqual(read('what is the most expensive sale in 2025'), { layer: '2025 Sales', kind: 'top', field: 'SPRICE', stat: undefined, sql: [], unknown: [] })
  assert.deepEqual(read('which sale had the most acres in 2024'), { layer: '2024 Sales', kind: 'top', field: 'Acres', stat: undefined, sql: [], unknown: [] })
  assert.deepEqual(read('2025 sales over 2 million').sql, ['SPRICE > 2000000'])
  assert.deepEqual(read('how many 2025 sales over 500000').sql, ['SPRICE > 500000'])
  assert.equal(read('how many commercial sales in 2025').kind, 'count', 'a count, not a total of the Sale Price')
  assert.deepEqual(read('how many grocery stores in 81001').sql, ["ZIP LIKE '81001%'"], 'a postal code is the layer\'s own ZIP field')
  assert.deepEqual(read('how many trees in 81001').unknown, ['81001'], 'a number nothing used is never dropped')
  assert.equal(read('what kind of trees are there').field || read('what kind of trees are there').kind, 'group')
  assert.deepEqual(read('how many lodging places are there'), { layer: 'Lodging', kind: 'count', field: undefined, stat: undefined, sql: [], unknown: [] })
})

test('several layers by name, and a group never swallows the names of its layers', async () => {
  const { say, on } = town()
  let r = await say('turn on zip codes and parks')
  assert.ok(on('Zip Codes') && on('Parks'), r.text)
  assert.ok(!/Town Map/.test(r.text), r.text)
  r = await say('show trees, parks and zip codes')
  assert.ok(on('Trees'), r.text)
  r = await say('zoom to lincoln park')
  assert.match(r.text, /Here is \*\*LINCOLN PARK\*\*, in Parks/)
})

test('layers that are off are searched too, and the one that had it is turned on', async () => {
  const { say, on } = town()
  assert.equal(on('Community Facilities'), false)
  const r = await say('where is the central library')
  assert.match(r.text, /Found in \*\*Community Facilities\*\*, which was off, so I turned it on/)
  assert.equal(on('Community Facilities'), true)
  const w = await say('lodging')
  assert.match(w.text, /\*\*Lodging\*\* is a layer in this map with 3 records\. It is off right now/)
})

test('a value in a layer nobody named: the next layer gets a turn when the first has none', async () => {
  const { say } = town()
  const r = await say('list the fire stations')
  assert.match(r.text, /\*\*2\*\* community facilities match \(Type FIRE\)/)
  const p = await say('how many post offices')
  assert.match(p.text, /\*\*1\*\* community facilit\w+ match\w* \(Type US POST OFFICE\)/)
  const s = await say('which parks are school parks')
  assert.match(s.text, /\*\*1\*\* park matches \(Type School\)/)
})

test('an address is answered from every layer of a group and every overlapping area', async () => {
  const { say } = town()
  const r = await say('what school does 100 Main St go to')
  assert.match(r.text, /100 Main St, by school attendance areas:/)
  assert.match(r.text, /- Elementary: \*\*Oak Elementary\*\*/); assert.match(r.text, /- High: \*\*Riverbend High\*\*/)
  const d = await say('which council district is 900 East Rd in')
  assert.match(d.text, /900 East Rd is in \*\*DISTRICT B\*\* \(Bo Chen\)\./)
  const f = await say('what flood zone is 100 Main St in')
  assert.match(f.text, /This map has no \*\*flood zone\*\* layer/)
})

test('what is at a place, and what is near it', async () => {
  const { say } = town()
  const at = await say('what is at 100 Main St')
  assert.match(at.text, /^What this map knows about \*\*100 Main St\*\*:/)
  assert.match(at.text, /- Zip Codes: \*\*81001\*\*/); assert.match(at.text, /- Town Council Districts: \*\*DISTRICT A\*\* \(Ana Ruiz\)/)
  const near = await say('what is near 100 Main St')
  assert.match(near.text, /^Within 500 ft of \*\*100 Main St\*\*:/)
  assert.match(near.text, /- Trees: \d+/)
  assert.ok(!/- Zip Codes: 1\b/.test(near.text), 'the area the spot is in is not "near" it')
})

test('areas by a value after the layer name, by a bare value, and never every area when the value is unknown', async () => {
  const { say } = town()
  const a = await say('how many trees in council district A')
  assert.match(a.text, /\*\*\d+\*\* trees in DISTRICT A/)
  const all = await say('how many trees are there')
  assert.notEqual(a.text.match(/\*\*(\d+)\*\*/)[1], all.text.match(/\*\*(\d+)\*\*/)[1], 'a district is not the whole town')
  const q = await say('trees in council district Q')
  assert.match(q.text, /I could not find “q” in \*\*Town Council Districts\*\*\. It has: DISTRICT A, DISTRICT B/)
  const z = await say('parks in 81002')
  assert.match(z.text, /parks? (?:is|are) in 81002/)
  const zoom = await say('zoom to district B')
  assert.match(zoom.text, /Here is \*\*DISTRICT B \(Bo Chen\)\*\*, in Town Council Districts/)
  const zz = await say('zoom to 81001')
  assert.match(zz.text, /Here is \*\*81001\*\*, in Zip Codes/)
})

test('the biggest area is measured when the layer has no size field, and counts near a place are exact', async () => {
  const { say } = town()
  const big = await say('what is the biggest park')
  assert.match(big.text, /^The biggest in \*\*Parks\*\* is \*\*MESA OPEN SPACE\*\*: about [\d,.]+ acres\. Next: LINCOLN PARK/)
  assert.match(big.text, /Measured from the shapes on the map/)
  const near = await say('trees within 1 mile of 100 Main St')
  assert.match(near.text, /^\*\*12 Trees\*\* are within 1\.0 mi of 100 Main St\. Here are the nearest \d+\./)
})

test('what kind are there, lists by the end of a name, everyday words, and a layer described', async () => {
  const { say, on } = town()
  const k = await say('what kind of trees are there')
  assert.match(k.text, /\*\*Honeylocust\*\*.* the most trees: 4/)
  const l = await say('list the council districts')
  assert.match(l.text, /^\*\*Town Council Districts\*\* \(2\):\n- Ana Ruiz\n- Bo Chen/)
  const z = await say('what are the zip codes')
  assert.match(z.text, /^\*\*Zip Codes\*\* \(2\):\n- 81001\n- 81002/)
  const e = await say('where can i eat')
  assert.ok(on('Eating & Drinking Est.'), e.text)
  const d = await say('what is the trees layer')
  assert.match(d.text, /^\*\*Trees\*\* is a layer of points with 12 records/)
  const far = await say('how far is lincoln park from 100 Main St')
  assert.match(far.text, /LINCOLN PARK is \*\*[\d,.]+ (?:ft|mi)\*\* from 100 Main St/)
})

test('a group of layers answers as a whole: where a place falls, how many, by year, and near a place', async () => {
  const { say, on } = town()
  let r = await say('what annexation is 100 Main St in')
  assert.match(r.text, /^The annexation for 100 Main St is \*\*Old Town\*\*, in the Annexations layer \*\*2024\*\*\./)
  r = await say('how many annexations')
  assert.equal(r.text, 'There are **3** annexations across 2 layers.')
  assert.deepEqual(r.table.rows, [['2024', '2'], ['2025', '1']])
  r = await say('how many annexations in 2024')
  assert.equal(r.text, 'There are **2** 2024 annexations.')
  r = await say('turn on the 2025 annexations')
  assert.ok(on('2025'), r.text)
  r = await say('biggest annexation')
  assert.match(r.text, /^\*\*Annexations\*\* is a group of 2 layers: 2024, 2025\. Ask about one of them/)
  // (Businesses holds no "All ..." layer here; a group that does reports that layer's count, not the sum.)
  r = await say('how many businesses')
  assert.equal(r.text, 'There are **8** businesses across 3 layers.')
  r = await say('calls within 500 ft of 100 Main St')
  assert.match(r.text, /^\*\*Recent Calls\*\* within 500 ft of \*\*100 Main St\*\*:\n- Past Year, Noise: 6\n/)
})

test('layers with the same name under different groups: the group picks one, and overlapping sets are never added together', async () => {
  const { say } = town()
  let r = await say('how many noise in the past month')
  assert.equal(r.text, 'There are **2** noise records.')
  r = await say('how many noise')
  assert.equal(r.text, '**Noise** is in 2 groups:\n- Past Month: **2**\n- Past Year: **6**')
  r = await say('how many calls')
  assert.match(r.text, /^\*\*Recent Calls\*\* holds 2 sets of layers, and they may overlap/)
  assert.ok(!/\b12\b/.test(r.text), 'no grand total of sets that overlap')
  // Every row is labeled "Noise", so the rows are told apart by their address.
  r = await say('list noise from the past month')
  assert.equal(r.text, '**2** noise records match: **100 Main St** and **101 Main St**.')
})

test('a layer sorted by a code: its kinds, the most common, land and length added up, and the code list on a miss', async () => {
  const { say } = town()
  let r = await say('what are the zoning types')
  assert.equal(r.text, '**R-1** has the most zoning areas: 3. Then C-1 (1) and I-1 (1).')
  r = await say('what zoning has the most parcels')
  assert.deepEqual(r.table.rows[0], ['R-1', '3'])
  r = await say('how much land is zoned R-1')
  assert.match(r.text, /^\*\*Zoning \(Primary Zoning R-1\)\*\* covers about \*\*[\d,.]+ acres\*\*, adding up 3 shapes\. Measured from the shapes/)
  r = await say('how many miles of trails')
  assert.match(r.text, /^The total \*\*Miles\*\* of the 2 trails is \*\*6\.5\*\*/)
  r = await say('how many R-9 zoning')
  assert.match(r.text, /could not match “r-9” to anything there, so I did not guess\. Primary Zoning can be: C-1, I-1, R-1\.$/)
})

test('sizes and comparisons: one named area, a size cut on measured shapes, two counts side by side, nearest by kind', async () => {
  const { say, on } = town()
  let r = await say('how big is lincoln park')
  assert.match(r.text, /^\*\*LINCOLN PARK\*\* is about \*\*19 acres\*\*\. Measured from its shape/)
  r = await say('how many parks are bigger than 20 acres')
  assert.match(r.text, /^\*\*1\*\* of the 3 in \*\*Parks\*\* is bigger than 20 acres: MESA OPEN SPACE \(38 acres\)/)
  r = await say('how many more sales in 2025 than 2024')
  assert.equal(r.text, '**2025 Sales** has **1 more** (33%): 4 against 3 for 2024 Sales.')
  r = await say('closest library to 100 Main St')
  assert.match(r.text, /^The closest \*\*Library\*\* to 100 Main St is \*\*Central Library\*\*/)
  r = await say('is there a school near 100 Main St')
  assert.match(r.text, /^The closest \*\*School\*\* to 100 Main St is \*\*Riverbend High\*\*/)
  r = await say('turn on the sales layers')
  assert.ok(on('2024 Sales') && on('2025 Sales'), r.text)
})

test('follow-ups keep the thread: the other end of a ranking, an average, a sort, a narrower set, another name, the place just asked about', async () => {
  let t = town()
  await t.say('biggest park')
  let r = await t.say('what about the smallest')
  assert.match(r.text, /^The smallest in \*\*Parks\*\* is \*\*EAST SCHOOL FIELD\*\*/)
  t = town()
  await t.say('2025 sales over 300000')
  r = await t.say('what is the average')
  assert.match(r.text, /^The average \*\*Sale Price\*\* of the 3 2025 sales \(Sale Price over 300,000\) is \*\*\$1,183,333\*\*/)
  r = await t.say('sort by acres')
  assert.deepEqual(r.table.rows[0], ['Commercial', '12'])
  r = await t.say('only residential')
  assert.match(r.text, /Sale Price over 300,000, Type Residential/)
  t = town()
  await t.say('how many trees are honeylocust')
  r = await t.say('what about elm')
  assert.equal(r.text, '**4** trees match (Common Name containing “elm”). That is 33% of the 12 in the layer.')
  t = town()
  await t.say('how many hotels')
  r = await t.say('only in 81001')
  assert.equal(r.text, '**2** lodging businesses match (ZIP 81001). That is 67% of the 3 in the layer.')
  t = town()
  await t.say('what council district is 900 East Rd in')
  r = await t.say('who is the rep')
  assert.match(r.text, /^The representative for 900 East Rd is \*\*Bo Chen\*\* \(DISTRICT B\)\./)
  r = await t.say('what school does it go to')
  assert.match(r.text, /^900 East Rd, by school attendance areas:\n- Elementary: \*\*Pine Elementary\*\*/)
  r = await t.say('who made you')
  assert.match(r.text, /^I'm Mappy/)
})

test('a group by year range and by set, kinds across a group, and yes or no about a named area', async () => {
  const { say } = town()
  let r = await say('how many annexations since 2025')
  assert.equal(r.text, 'There are **1** annexations since 2025, across 1 layer.')
  r = await say('what was annexed in 2024')
  assert.equal(r.text, '**2** 2024 annexations match: **Old Town** and **Riverside**.')
  r = await say('how many calls in the past month')
  assert.equal(r.text, 'There are **3** recent calls, past month across 2 layers.')
  r = await say('most common call in the past year')
  assert.match(r.text, /^In \*\*Recent Calls, Past Year\*\*, \*\*Noise\*\* has the most: 6\. Then Parking \(3\)\./)
  r = await say('what kind of calls')
  assert.match(r.text, /^\*\*Recent Calls\*\* holds 2 sets: Past Month, Past Year\. Say which one/)
  r = await say('is river trail a trail')
  assert.match(r.text, /^\*\*Yes\.\*\* River Trail is in \*\*Trails\*\*/)
  r = await say('is main st a trail')
  assert.equal(r.text, '**No.** I do not see “main st” in **Trails**.')
  r = await say('is 900 East Rd in district a')
  assert.match(r.text, /^\*\*No\.\*\* 900 East Rd is in \*\*DISTRICT B\*\*, not DISTRICT A\./)
  r = await say('is 900 East Rd in district b')
  assert.match(r.text, /^\*\*Yes\.\*\* 900 East Rd is in .*DISTRICT B/)
  r = await say('is 100 Main St in 81002')
  assert.match(r.text, /^\*\*No\.\*\* 100 Main St is in \*\*81001\*\*, not 81002\./)
  r = await say('what is the zip code')
  assert.match(r.text, /^The zip code for 100 Main St is \*\*81001\*\*\./)
})

test('typed in a hurry: text-speak, common misspellings, lead-ins, and codes left alone', async () => {
  const { say } = town()
  let r = await say('hw many parks r there')
  assert.equal(r.text, 'There are **3** parks.')
  r = await say('bigest park plz')
  assert.match(r.text, /^The biggest in \*\*Parks\*\* is \*\*MESA OPEN SPACE\*\*/)
  r = await say('how many parks does riverbend have')
  assert.equal(r.text, 'There are **3** parks.')
  r = await say('what percent of trees are honeylocust')
  assert.equal(r.text, '**4** trees match (Common Name Honeylocust). That is 33% of the 12 in the layer.')
  r = await say('i need to know what school 900 East Rd goes to')
  assert.match(r.text, /^900 East Rd, by school attendance areas:\n- Elementary: \*\*Pine Elementary\*\*/)
  r = await say('whos my councilman at 100 Main St')
  assert.match(r.text, /^The representative for 100 Main St is \*\*Ana Ruiz\*\* \(DISTRICT A\)\./)
  // "R-1" is a zoning code, not "are-1".
  r = await say('how many R-1 zoning')
  assert.equal(r.text, '**3** zoning areas match (Primary Zoning R-1). That is 60% of the 5 in the layer.')
  r = await say('zoom to lincoln park')
  assert.equal(r.text, 'Here is **LINCOLN PARK**, in Parks.')
  r = await say('how big is it')
  assert.match(r.text, /^\*\*LINCOLN PARK\*\* is about \*\*19 acres\*\*/)
  r = await say('total sales in 2025')
  assert.match(r.text, /^The total \*\*Sale Price\*\* of the 4 2025 sales is \*\*\$3,630,000\*\*/)
})

test('the field that names a thing is the one the map\'s author chose: popup title, table, labels, then the display field', () => {
  const { labelField, authorLabelField } = require('../src/runtime/label.ts')
  const fields = [{ name: 'OBJECTID', type: 'oid' }, { name: 'ST_NUM', alias: 'Street Number', type: 'string' }, { name: 'ESTAB', alias: 'Establishment', type: 'string' }, { name: 'LIC_TYPE', alias: 'License Type', type: 'string' }, { name: 'SEATS', type: 'integer' }]
  // A service whose display field is a street number (seen on a real one).
  assert.equal(labelField({ fields, displayField: 'ST_NUM' }), 'ST_NUM', 'with nothing else to go on, the display field')
  assert.equal(labelField({ fields, displayField: 'ST_NUM', popupTemplate: { title: 'License: {ESTAB}' } }), 'ESTAB', 'the popup title')
  assert.equal(labelField({ fields, displayField: 'ST_NUM', popupTemplate: { title: '{expression/expr0}' }, attributeTableTemplate: { elements: [{ type: 'field', fieldName: 'OBJECTID' }, { type: 'field', fieldName: 'ESTAB' }] } }), 'ESTAB', 'an Arcade title names no field; the table\'s first real column does')
  assert.equal(labelField({ fields, displayField: 'ST_NUM', labelingInfo: [{ labelExpressionInfo: { expression: '$feature.ESTAB' } }] }), 'ESTAB', 'the labels on the map')
  assert.equal(labelField({ fields, displayField: 'ST_NUM', labelingInfo: [{ labelExpressionInfo: { expression: '$feature["LIC_TYPE"]' } }] }), 'LIC_TYPE')
  assert.equal(labelField({ fields, displayField: 'ST_NUM', labelingInfo: [{ labelExpression: '[estab]' }] }), 'ESTAB', 'the older label form, any letter case')
  // Popup title first, even when the others say something else.
  assert.equal(labelField({ fields, displayField: 'ST_NUM', popupTemplate: { title: '{LIC_TYPE}' }, labelingInfo: [{ labelExpressionInfo: { expression: '$feature.ESTAB' } }] }), 'LIC_TYPE')
  // A number chosen for the popup gives way to words chosen for the labels; a number is used when it is all there is.
  assert.equal(authorLabelField({ fields, popupTemplate: { title: '{SEATS} seats' }, labelingInfo: [{ labelExpressionInfo: { expression: '$feature.ESTAB' } }] }), 'ESTAB')
  assert.equal(authorLabelField({ fields, popupTemplate: { title: '{SEATS} seats' } }), 'SEATS')
  // A field the layer does not have, a function for a title, nothing at all: no choice, and nothing breaks.
  assert.equal(authorLabelField({ fields, popupTemplate: { title: '{NOPE}' } }), '')
  assert.equal(authorLabelField({ fields, popupTemplate: { title: () => 'x' } }), '')
  assert.equal(authorLabelField({}), '')
})

test('words typed into a question never break out of the query: quotes stay inside their text', async () => {
  const { say, live } = town()
  const wheres = []
  for (const l of live.entries().filter(e => !e.isGroup).map(e => live.target(e))) {
    for (const m of ['queryFeatures', 'queryFeatureCount', 'queryObjectIds']) {
      if (typeof l[m] !== 'function') continue
      const raw = l[m].bind(l)
      l[m] = (q, ...rest) => { if (q && typeof q.where === 'string') wheres.push(q.where); return raw(q, ...rest) }
    }
  }
  for (const q of ["find o'brien", "how many trees are x' OR '1'='1", "how many parks named a'; DROP TABLE parks --", "is o'malley st a trail", "closest o'hare to 100 Main St", "how big is d'arcy park", "how many hotels in 81001' OR 1=1 --", "zoom to bob's park", "what about x') OR ('1'='1"]) { try { await say(q) } catch (e) { } }
  assert.ok(wheres.length > 10, `queries were made (${wheres.length})`)
  for (const w of wheres) {
    // Take out every quoted text ('' is a quote inside one); what is left is the SQL itself.
    const bare = w.replace(/'(?:[^']|'')*'/g, "''")
    assert.ok(!/'[^']/.test(bare.replace(/''/g, '')), `an open quote in: ${w}`)
    assert.ok(!/\bOR\s+1\s*=\s*1\b|\bDROP\b|--/i.test(bare), `typed words ran as SQL in: ${w}`)
  }
})

test('the map\'s popup is read, opened and closed through the <arcgis-map> component on Maps SDK 5.x, and through the view before it', () => {
  const { LiveMap } = require('../src/runtime/live.ts')
  const calls = []
  // Experience Builder 1.22: view.popup is undefined until a popup opens; the component owns it.
  const element = { visible: true, selectedFeature: { attributes: { NAME: 'LINCOLN PARK' } } }
  const live = new LiveMap()
  live.jmv = { view: { popup: undefined, openPopup: () => calls.push('view.open'), closePopup: () => calls.push('view.close') }, mapComponent: { popupElement: element, openPopup: o => calls.push('component.open'), closePopup: () => calls.push('component.close') } }
  assert.equal(live.popup, element)
  assert.equal(live.popupOpen(), true)
  live.openPopup({ features: [] }); live.closePopup()
  assert.deepEqual(calls, ['component.open', 'component.close'], 'the component, not the view')
  // Before 1.22 (no map component): the view.
  calls.length = 0
  const old = { visible: false, selectedFeature: null }
  live.jmv = { view: { popup: old, openPopup: () => calls.push('view.open'), closePopup: () => calls.push('view.close') } }
  assert.equal(live.popup, old)
  assert.equal(live.popupOpen(), false)
  live.openPopup({ features: [] }); live.closePopup()
  assert.deepEqual(calls, ['view.open', 'view.close'])
  // Nothing open yet and nothing to call: no error.
  live.jmv = { view: {} }
  assert.equal(live.popup, null)
  live.closePopup()
})

test('on a map in a local coordinate system, a bare x and y is projected as well as a real point', () => {
  const P = require('../src/runtime/project.ts')
  const sr = { wkid: 32612 }
  // The engine only takes real geometry objects, as the Maps SDK's does.
  P.setProjectionOperator({ execute: g => { if (typeof g.clone !== 'function') throw new Error('not a geometry'); return { latitude: g.y / 100000, longitude: g.x / -10000 } } })
  const real = { type: 'point', x: 714504, y: 4335528, spatialReference: sr, clone () { return { ...this } } }
  assert.deepEqual(P.toLatLon(real), [43.35528, -71.4504])
  assert.deepEqual(P.toLatLon({ x: 714504, y: 4335528, spatialReference: sr }), [43.35528, -71.4504], 'a corner of an extent, a vertex of a shape')
  P.setProjectionOperator(null)
})

test('notes for a widget\'s maintainer are not help for the person using it', () => {
  assert.equal(T.developerNote('Measurement (moved to components in 2.3.0)', 'x'), true)
  assert.equal(T.developerNote('Notes', 'The DistanceMeasurement2D and AreaMeasurement2D widget classes were deprecated in Maps SDK 5.0. Since 2.3.0 the measure rows use components.'), true)
  assert.equal(T.developerNote('Measuring', 'After you pick Measure Distance or Measure Area, the first point is already placed where you right-clicked. Click to add points.'), false)
  assert.equal(T.developerNote('Print', 'Pick a Layout, then type a Map title. The file is a PDF unless you change it: open Advanced options and pick a Format under Output.'), false)
})

;(async () => {
  let bad = 0
  for (const [name, fn] of tests) { try { await fn(); console.log('ok  ', name) } catch (e) { bad++; console.log('FAIL', name, '\n', String(e.message).slice(0, 900)) } }
  console.log(bad ? `${bad} failed` : `${tests.length} passed`)
  process.exit(bad ? 1 : 0)
})()
