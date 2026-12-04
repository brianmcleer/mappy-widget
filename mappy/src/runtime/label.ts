/*
  label.ts - which field names a thing in a layer.
  The person who made the map already answered this, more than once: in the popup's title, in the first
  column of the layer's table, in the labels drawn on the map. Those are read first, in that order, the way
  Esri's own guidance for the ArcGIS Maps SDK for JavaScript sets out (popup title, then the table's first
  column, then a labeling field, then the service's display field, then the object id). The service's
  display field alone is often empty, an id, or a field the service left out.
*/

const isText = (f: any): boolean => /string/i.test(String(f?.type || ''))
const said = (f: any): string => `${f?.alias || ''} ${String(f?.name || '').replace(/_/g, ' ')}`
const idLike = (f: any): boolean => /oid|global|guid/i.test(String(f?.type || '')) || /^(?:objectid|fid|globalid|oid)$/i.test(String(f?.name || ''))

/** The field the map's author chose to name things by, or '' when the layer carries no such choice. */
export function authorLabelField (t: any): string {
  const fields = Array.from(t?.fields || []) as any[]
  if (!fields.length) return ''
  const real = (name: any): any => { const n = String(name || '').trim().toLowerCase(); return n ? fields.find(f => String(f.name).toLowerCase() === n) : undefined }
  const ok = (f: any): boolean => !!f && !idLike(f)
  const found: any[] = []
  // 1. The popup's title: "{NAME}", "Park: {NAME}". An Arcade expression ({expression/expr0}) names no field.
  try {
    const title = t?.popupTemplate?.title
    if (typeof title === 'string') for (const m of title.matchAll(/\{([^{}]+)\}/g)) { const f = real(m[1]); if (ok(f)) { found.push(f); break } }
  } catch (e) { }
  // 2. The first column of the layer's saved table.
  try {
    const els = Array.from(t?.attributeTableTemplate?.elements || []) as any[]
    const col = els.map(el => real(el?.fieldName)).find(ok)
    if (col) found.push(col)
  } catch (e) { }
  // 3. The field the labels on the map are drawn from: $feature.NAME, $feature["NAME"], or the older [NAME].
  try {
    for (const lc of Array.from(t?.labelingInfo || []) as any[]) {
      const exp = String(lc?.labelExpressionInfo?.expression || '')
      const old = String(lc?.labelExpression || '')
      const m = exp.match(/\$feature\.([A-Za-z_][\w.]*)/) || exp.match(/\$feature\[\s*["']([^"']+)["']\s*\]/) || old.match(/\[([^\]]+)\]/)
      const f = m ? real(m[1]) : undefined
      if (ok(f)) { found.push(f); break }
    }
  } catch (e) { }
  // A name in words is a better label than a number: the first text field among the choices, else the first choice.
  const pick = found.find(isText) || found[0]
  return pick ? String(pick.name) : ''
}

/**
 * The field to call a thing by. The map author's own choice first (see above); then the service's display
 * field when the layer really has it and it is not an id or a kind beside a proper Name; then the first plain
 * text field that is not a link or an id.
 */
export function labelField (t: any): string {
  const fields = Array.from(t?.fields || []) as any[]
  const authored = authorLabelField(t)
  if (authored && isText(fields.find(f => f.name === authored))) return authored
  const text0 = fields.filter(isText)
  const named = text0.find(f => /\bname\b/i.test(said(f)) && !/\b(?:user|street|file|field|last|first)\b/i.test(said(f)))
  const shown = t?.displayField ? fields.find(f => f.name === t.displayField) : null
  // A display field that is a street number, an id or a kind, in a layer that also has a Name: the name is the label.
  if (shown && named && shown !== named && (!isText(shown) || /\b(?:number|num|no|id|code|type|status|class|category)\b/i.test(said(shown)))) return String(named.name)
  if (shown) return String(t.displayField)
  if (authored) return authored
  const text = fields.filter(f => isText(f) && !/global|guid/i.test(f.name) && !/\b(?:url|link|website|photo|picture|image)\b/i.test(`${f.name} ${f.alias || ''}`))
  const pick = text.find(f => /name|label|title/i.test(f.name)) || text.find(f => /\bname\b/i.test(String(f.alias || ''))) || text[0]
  return pick ? String(pick.name) : ''
}
