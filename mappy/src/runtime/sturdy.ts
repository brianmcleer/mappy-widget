/*
  sturdy.ts - layers that only answer plain queries.
  Some services say they count, total and page, and then refuse ("Unable to complete operation",
  "Pagination is not supported"): layers over database views, joins, or tables with no real id.
  A plain "give me the rows" still works on them. So when a count, an id list, statistics, sorting
  or paging is refused, the rows are read once and the answer is worked out here, and the layer is
  remembered so the refused request is not sent again. Nothing changes for layers that answer.
*/

/** How many pages of plain rows are read for one answer before giving up (a page is the service's own limit, often 1,000 or 2,000). */
const MAX_PAGES = 30

/*
  Cancelling old work. Every layer query made while one question is being answered carries that question's
  AbortSignal. When the next question starts before the last one finished, or the widget closes, the signal
  is aborted: the browser drops the requests still in flight, and their answers are never worked on.
  (Esri's guidance for the Maps SDK: pass an AbortSignal, and cancel old work before starting new work.)
*/
let work: AbortController | null = null
/** Start a piece of work: anything still running from the last one is cancelled. Returns its signal. */
export function beginWork (cancelLast = true): AbortSignal | null {
  if (typeof AbortController === 'undefined') return null
  if (cancelLast && work) { try { work.abort() } catch (e) { } }
  work = new AbortController()
  return work.signal
}
/** Cancel whatever is running (the widget is closing). */
export function stopWork (): void { if (work) { try { work.abort() } catch (e) { } } work = null }
/** The request options with the current work's signal, unless the caller brought its own. */
const signed = (opts?: any): any => (!work || opts?.signal) ? opts : { ...(opts || {}), signal: work.signal }
/** True for an error that only says the request was cancelled. */
export const isAbort = (e: any): boolean => e?.name === 'AbortError' || /abort/i.test(String(e?.name || '')) || /\baborted\b/i.test(String(e?.message || ''))

const DONE = new WeakSet<object>()
/** What each layer has refused: 'count' | 'ids' | 'stats' | 'page'. */
const WEAK = new WeakMap<object, Set<string>>()

const copy = (q: any): any => {
  if (q && typeof q.clone === 'function') { try { return q.clone() } catch (e) { } }
  return { ...(q || {}) }
}
const isTimeout = (e: any): boolean => /timed? ?out|abort/i.test(String(e?.message || e?.name || e || ''))
const attrs = (f: any): any => f?.attributes || {}

/** The same question as plain rows: no paging, no sorting, no totals. */
function plain (q: any, fields: string[], geometry = false): any {
  const p = copy(q)
  p.outStatistics = null; p.groupByFieldsForStatistics = null; p.orderByFields = null
  p.returnDistinctValues = false
  p.num = undefined; p.start = undefined
  p.returnGeometry = geometry
  p.outFields = fields.length ? fields : ['*']
  if (!p.where) p.where = '1=1'
  return p
}

const num = (v: any): number | null => { if (v === null || v === undefined || v === '') return null; const n = Number(v); return Number.isFinite(n) ? n : null }

/** One statistic over rows, the way the service would work it out. */
export function statOf (type: string, values: any[]): number | null {
  const t = String(type || '').toLowerCase()
  if (t === 'count') return values.filter(v => v !== null && v !== undefined).length
  const ns = values.map(num).filter((n): n is number => n !== null)
  if (t === 'min' || t === 'max') {
    const present = values.filter(v => v !== null && v !== undefined && v !== '')
    if (!present.length) return null
    if (ns.length === present.length) return t === 'min' ? Math.min(...ns) : Math.max(...ns)
    const sorted = present.map(String).sort()
    return (t === 'min' ? sorted[0] : sorted[sorted.length - 1]) as any
  }
  if (!ns.length) return null
  const sum = ns.reduce((a, b) => a + b, 0)
  if (t === 'sum') return sum
  const mean = sum / ns.length
  if (t === 'avg') return mean
  if (t === 'var' || t === 'stddev') {
    if (ns.length < 2) return 0
    const v = ns.reduce((a, b) => a + (b - mean) * (b - mean), 0) / (ns.length - 1)
    return t === 'var' ? v : Math.sqrt(v)
  }
  return null
}

/** Sorts rows by "FIELD", "FIELD ASC" or "FIELD DESC" entries, first entry first. */
export function sortRows (rows: any[], orderBy: string[] | null | undefined): any[] {
  const keys = (orderBy || []).map(o => { const m = String(o).trim().match(/^(.+?)(?:\s+(ASC|DESC))?$/i); return { f: m ? m[1].trim() : String(o), d: m && /desc/i.test(m[2] || '') ? -1 : 1 } })
  if (!keys.length) return rows
  const cmp = (a: any, b: any): number => {
    if (a === b) return 0
    const x = num(a); const y = num(b)
    if (x !== null && y !== null) return x - y
    return String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: 'base' })
  }
  return rows.slice().sort((r1, r2) => {
    for (const k of keys) {
      const a = attrs(r1)[k.f]; const b = attrs(r2)[k.f]
      const an = a === null || a === undefined; const bn = b === null || b === undefined
      if (an && bn) continue
      // Empty values go last whichever way the rest is sorted.
      if (an) return 1
      if (bn) return -1
      const c = cmp(a, b) * k.d
      if (c) return c
    }
    return 0
  })
}

/** Statistics over rows, grouped, sorted and cut the way the request asked. */
export function statRows (rows: any[], q: any): any[] {
  const stats: any[] = q.outStatistics || []
  const groups: string[] = q.groupByFieldsForStatistics || []
  const buckets = new Map<string, any[]>()
  for (const r of rows) { const k = JSON.stringify(groups.map(g => attrs(r)[g] ?? null)); const b = buckets.get(k); if (b) b.push(r); else buckets.set(k, [r]) }
  if (!groups.length && !buckets.size) buckets.set('[]', [])
  let out: any[] = []
  buckets.forEach(list => {
    const a: any = {}
    groups.forEach(g => { a[g] = list.length ? attrs(list[0])[g] ?? null : null })
    stats.forEach(s => { a[s.outStatisticFieldName || `${s.statisticType}_${s.onStatisticField}`] = String(s.statisticType).toLowerCase() === 'count' && (!s.onStatisticField || s.onStatisticField === '*') ? list.length : statOf(s.statisticType, list.map(r => attrs(r)[s.onStatisticField])) })
    out.push({ attributes: a })
  })
  out = sortRows(out, q.orderByFields)
  const n = Number(q.num)
  return Number.isFinite(n) && n > 0 ? out.slice(0, n) : out
}

/**
 * Makes a layer answer counts, id lists, statistics, sorting and paging even when its service
 * refuses them, by reading plain rows and working it out here. Safe to call on any layer, any
 * number of times; a layer that answers is never asked twice.
 */
export function harden<T extends object> (layer: T): T {
  const t: any = layer
  if (!t || typeof t !== 'object' || DONE.has(t) || typeof t.queryFeatures !== 'function') return layer
  DONE.add(t)
  const weak = (): Set<string> => { let s = WEAK.get(t); if (!s) { s = new Set(); WEAK.set(t, s) } return s }
  const rawFeatures = t.queryFeatures.bind(t)
  const rawCount = typeof t.queryFeatureCount === 'function' ? t.queryFeatureCount.bind(t) : null
  const rawIds = typeof t.queryObjectIds === 'function' ? t.queryObjectIds.bind(t) : null
  const oid = (): string => String(t.objectIdField || (t.fields || []).find((f: any) => /oid/i.test(String(f.type || '')))?.name || '')
  const start = (q: any): any => q || (typeof t.createQuery === 'function' ? t.createQuery() : { where: t.definitionExpression || '1=1' })
  /** Plain rows; the original error comes back when even that is cut short or refused. */
  const rows = async (q: any, fields: string[], geometry: boolean, why: any, opts?: any, paging = true): Promise<any> => {
    let res: any
    try { res = await rawFeatures(plain(q, fields, geometry), opts) } catch (e) { throw why }
    if (!res || !Array.isArray(res.features)) throw why
    if (!res.exceededTransferLimit) return res
    // More rows than one answer holds: the rest is read a page at a time, when the service pages
    // and the layer is not enormous. Shapes for a whole big layer are too much to carry.
    const size = res.features.length
    if (geometry || !size || !paging) throw why
    const all: any[] = res.features.slice()
    for (let page = 1; page < MAX_PAGES; page++) {
      const p = plain(q, fields, false)
      p.start = page * size; p.num = size
      let more: any
      try { more = await rawFeatures(p, opts) } catch (e) { throw why }
      const got: any[] = Array.isArray(more?.features) ? more.features : []
      all.push(...got)
      if (!more?.exceededTransferLimit || !got.length) {
        try { res.features = all; res.exceededTransferLimit = false; return res } catch (e) { return { ...res, features: all, exceededTransferLimit: false } }
      }
    }
    throw why
  }
  const tryPlain = async <R>(kind: string, first: (() => Promise<R>) | null, second: (why: any) => Promise<R>): Promise<R> => {
    if (first && !weak().has(kind)) {
      try { return await first() } catch (e) {
        if (isTimeout(e)) throw e
        const r = await second(e)
        weak().add(kind)
        return r
      }
    }
    return second(new Error('This layer does not answer that kind of question.'))
  }

  try {
    if (rawCount) {
      t.queryFeatureCount = (q?: any, opts0?: any) => { const opts = signed(opts0); return tryPlain('count', () => rawCount(q, opts), async why => {
        // The list of ids is not cut off at the service's row limit, so it is the cheapest full count.
        if (rawIds && !weak().has('ids')) { try { const ids = await rawIds(q, opts); if (Array.isArray(ids)) return ids.length } catch (e) { if (isTimeout(e)) throw e; weak().add('ids') } }
        const o = oid()
        return (await rows(start(q), o ? [o] : [], false, why, opts)).features.length
      }) }
    }
    if (rawIds) t.queryObjectIds = (q?: any, opts0?: any, opts: any = signed(opts0)) => tryPlain('ids', () => rawIds(q, opts), async why => { const o = oid(); if (!o) throw why; return (await rows(start(q), [o], false, why, opts)).features.map((f: any) => attrs(f)[o]).filter((v: any) => v !== null && v !== undefined) })
    t.queryFeatures = (q0?: any, opts0?: any) => {
      const opts = signed(opts0)
      // A field the layer does not have (a display field left out of the service, say) makes some services
      // refuse the whole request. Such names are taken out of what is asked for and sorted on.
      let q = q0
      try {
        const have = new Set<string>((Array.from(t.fields || []) as any[]).map(f => String(f.name)))
        if (q && have.size) {
          const real = (n: any): boolean => n === '*' || have.has(String(n).trim().replace(/\s+(?:ASC|DESC)$/i, ''))
          const badOut = Array.isArray(q.outFields) && q.outFields.some((n: any) => !real(n))
          const badSort = Array.isArray(q.orderByFields) && !(Array.isArray(q.outStatistics) && q.outStatistics.length) && q.orderByFields.some((n: any) => !real(n))
          if (badOut || badSort) {
            q = copy(q0)
            if (badOut) { const kept = q0.outFields.filter(real); q.outFields = kept.length ? kept : (oid() ? [oid()] : ['*']) }
            if (badSort) q.orderByFields = q0.orderByFields.filter(real)
          }
        }
      } catch (e) { q = q0 }
      const hasStats = Array.isArray(q?.outStatistics) && q.outStatistics.length > 0
      const pages = !hasStats && q && (q.num != null || q.start != null || (Array.isArray(q.orderByFields) && q.orderByFields.length > 0) || q.returnDistinctValues)
      if (!hasStats && !pages) return rawFeatures(q, opts)
      const kind = hasStats ? 'stats' : 'page'
      return tryPlain(kind, () => rawFeatures(q, opts), async why => {
        if (hasStats) {
          const need = Array.from(new Set<string>([...(q.groupByFieldsForStatistics || []), ...q.outStatistics.map((s: any) => s.onStatisticField).filter((f: string) => f && f !== '*')]))
          const res = await rows(q, need, false, why, opts)
          return { ...res, features: statRows(res.features, q), exceededTransferLimit: false, fields: res.fields }
        }
        const wanted: string[] = Array.isArray(q.outFields) && q.outFields.length ? q.outFields : ['*']
        const sortOn = (q.orderByFields || []).map((o: string) => String(o).trim().replace(/\s+(?:ASC|DESC)$/i, ''))
        const fields = wanted.includes('*') ? ['*'] : Array.from(new Set<string>([...wanted, ...sortOn]))
        // A list, a sort or a set of distinct values is only worked out here when the whole layer fits in one answer:
        // reading a big layer page by page is kept for counts and totals, which are worth it.
        const res = await rows(q, fields, q.returnGeometry !== false, why, opts, false)
        let list: any[] = res.features
        if (q.returnDistinctValues) { const seen = new Set<string>(); list = list.filter(f => { const k = JSON.stringify(wanted.map(w => attrs(f)[w] ?? null)); if (seen.has(k)) return false; seen.add(k); return true }) }
        list = sortRows(list, q.orderByFields)
        const from = Math.max(0, Number(q.start) || 0)
        const n = Number(q.num)
        const cut = Number.isFinite(n) && n > 0 ? list.slice(from, from + n) : list.slice(from)
        const more = from + cut.length < list.length
        try { res.features = cut; res.exceededTransferLimit = more; return res } catch (e) { return { ...res, features: cut, exceededTransferLimit: more } }
      })
    }
  } catch (e) { /* a layer that cannot be given methods keeps its own */ }
  return layer
}

/** For tests and diagnostics: what a layer has refused so far. */
export function refused (layer: object): string[] { return Array.from(WEAK.get(layer) || []) }
