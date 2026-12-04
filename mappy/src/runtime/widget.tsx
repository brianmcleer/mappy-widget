/*
  Mappy - a friendly assistant for any Experience Builder app.

  He reads the app he is dropped into (pages, views, windows, every widget, the text, links
  and help configured inside them), the layers that are drawing on the map, whatever the
  builder's deep scan learned (web maps, services, coded values, ArcGIS documentation for the
  out-of-the-box widgets, help guides, widget docs from the EB folder) and the author's own
  answers. He answers questions, opens tools, works through the layer list, and finds
  features. Everything runs in the browser: no model download, no outside AI service.

  Layout: the character, his bubble and his menu are portaled to <body> with fixed
  positions, so no transformed layout container can trap them, and placement.ts keeps all
  three inside the browser tab at any size, on resize, and while he is dragged.
*/
import { React, ReactRedux, ReactDOM, SessionManager, MessageManager, LocationChangeMessage, loadArcGISJSAPIModules } from 'jimu-core'
import type { AllWidgetProps } from 'jimu-core'
import { JimuMapViewComponent } from 'jimu-arcgis'
import type { JimuMapView } from 'jimu-arcgis'
import type { IMConfig } from '../config'
import type { Brain, Doc, LayerHint, MappyAction } from '../brain/types'
import type { Reply } from '../brain/answer'
import { MappyIndex } from '../brain/engine'
import { applyLanguagePack, languagePack } from '../brain/language'
import { DEFAULT_FEED_URL, feedDocs, describeFeed } from '../brain/feed'
import type { KnowledgeFeed } from '../brain/feed'
import { cachedFeed, loadFeed } from './feed'
import { addTerms } from '../brain/glossary'
import { warmProjection, needsProjection } from './project'
import { buildMapFacts } from './mapFacts'
import { extractApp } from '../brain/extract'
import { adminDocs } from '../brain/admin'
import type { FaqEntry } from '../brain/admin'
import { cleanContact } from '../brain/care'
import { Speaker } from './speech'
import { parseIntent } from '../brain/intents'
import { V, pick } from '../brain/voice'
import { season, dayFeel } from '../brain/fun'
import { cleanLabel } from '../brain/text'
import { widgetName } from '../brain/builtin'
import { loadMissingManifests } from '../brain/manifests'
import type { ManifestMap } from '../brain/manifests'
import { LiveMap } from './live'
import { Mind } from './mind'
import { openInTable, tableWidgetIds } from './tableWidget'
import { openWidget } from './navigate'
import { McpClient } from './mcp'
import type { McpPort } from '../brain/mcpTools'
import { helperMode, assistantPort } from '../brain/handoff'
import { placeTargets, parcelLayerIds } from '../brain/sendPlace'
import { developerNote } from '../brain/text'
import type { AssistantPort } from '../brain/handoff'
import { configuredGeocoders } from '../brain/addresses'
import { useDesktopWindow } from './desktop'
import MappyCharacter from './components/MappyCharacter'
import type { Mood, PointDir } from './components/MappyCharacter'
import ChatBubble from './components/ChatBubble'
import type { ChatMsg } from './components/ChatBubble'
import MappyMenu from './components/MappyMenu'
import HelpPopup from './components/HelpPopup'
import { buildHelpSections } from './helpSections'
import type { HelpFeatures } from './helpSections'
import type { MenuItem } from './components/MappyMenu'
import { injectStyles, CLASSIC, themeColors } from './styles'
import { play, soundFor } from './sounds'
import { placeBubble, clampCharacter, viewport } from './placement'
import type { Placement } from './placement'
import { useTokens } from './theme'
import { __setIntl, __t } from './i18n-t'
import { beacon } from '../shared/beacon'
import type { BeaconHandle } from '../shared/beacon'
import { stopWork } from './sturdy'

type Props = AllWidgetProps<IMConfig> & { id: string, useMapWidgetIds?: any, intl?: any }

const SIZES = { small: 72, medium: 96, large: 128 }
const MOOD_MS: { [m: string]: number } = {
  talk: 1600, wave: 2600, happy: 1500, pleased: 1500, acknowledge: 1200, celebrate: 1400, confused: 1400, attention: 2300, point: 2800, love: 2800, excited: 2300, dance: 3600, roll: 1300, dizzy: 2600, party: 5200,
  // the Clippy pack: long enough for the act to finish (processing stays until the answer comes)
  // feelings
  sorry: 2600, sad: 3600, shy: 3200, proud: 2800, surprised: 1800, laugh: 2600, hug: 3000, grateful: 2800, cheer: 3000, sleepy: 4200, curious: 2600,
  // the second pack (calling and camera stay until the answer comes)
  route: 3400, pindrop: 2600, measure: 2600, chart: 2600, idea: 2800, layers: 2400, treasure: 4600, boat: 4400, kite: 4600, juggle: 3800, coffee: 4600,
  writing: 3600, checking: 3000, alert: 2200, explain: 3600, knock: 2600, print: 2800, trash: 3400, mail: 2600, save: 2800, artsy: 3600, techy: 3400, wizardy: 3800, airplane: 4400, bike: 3800, congratulate: 3200, goodbye: 1800
}
const LAYER_LIST = /(^|[-_])(map-?layers|layer-?list|layerlist|layers-?custom|toc)([-_]|$)/i

function plain<T> (v: any): T {
  if (!v) return v
  return typeof v.asMutable === 'function' ? v.asMutable({ deep: true }) : v
}

function store (key: string, value?: string | null, session = false): string | null {
  try {
    const s = session ? window.sessionStorage : window.localStorage
    if (value === undefined) return s.getItem(key)
    if (value === null) s.removeItem(key)
    else s.setItem(key, value)
  } catch (e) { }
  return null
}

function reducedMotion (): boolean {
  try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches } catch (e) { return false }
}

let msgSeq = 1

export default function Widget (props: Props): any {
  const desktopWindow = useDesktopWindow()
  const desktop = desktopWindow.desktop
  __setIntl(props.intl)
  const cfg: any = props.config || {}
  const name: string = cfg.assistantName || 'Mappy'
  // His size: the app author's choice, or what the person asked for ("make yourself smaller"), remembered.
  const [sizeStep, setSizeStep] = React.useState<number>(() => { const v = Number(store('mappy-size-step')); return Number.isFinite(v) && v >= -2 && v <= 2 ? v : 0 })
  const baseSize: number = SIZES[cfg.size as keyof typeof SIZES] || SIZES.medium
  const size: number = Math.round(baseSize * Math.pow(1.3, sizeStep))
  const tokens = useTokens()
  const uid = 'mappy-' + props.id

  const appConfig = ReactRedux.useSelector((s: any) => s.appConfig)
  const portalSelf = ReactRedux.useSelector((s: any) => s.portalSelf)
  const geocoders = React.useMemo(() => configuredGeocoders(appConfig, portalSelf), [appConfig, portalSelf])
  const appMode = ReactRedux.useSelector((s: any) => s.appRuntimeInfo?.appMode)
  const isDesign = appMode === 'DESIGN'
  const floating = cfg.displayMode !== 'inline' && !isDesign
  const appId: string = String(ReactRedux.useSelector((s: any) => s.appId) || appConfig?.attributes?.title || 'app')
  const appTitle: string = appConfig?.attributes?.title || 'this app'

  // ------------------------------------------------------------------ brain
  const brain = React.useMemo<Brain | null>(() => plain<Brain>(cfg.brain) || null, [cfg.brain])
  const faq = React.useMemo<FaqEntry[]>(() => plain<FaqEntry[]>(cfg.faq) || [], [cfg.faq])
  const live = React.useRef<LiveMap>(new LiveMap()).current
  const [liveVersion, setLiveVersion] = React.useState(0)

  const [fetchedManifests, setFetchedManifests] = React.useState<ManifestMap>({})
  const manifests = React.useMemo(() => ({ ...fetchedManifests, ...(brain?.manifests || {}) }), [fetchedManifests, brain])
  React.useEffect(() => {
    if (!appConfig) return
    let alive = true
    loadMissingManifests(appConfig, brain?.manifests || {}).then(m => { if (alive && Object.keys(m).length) setFetchedManifests(m) }).catch(() => {})
    return () => { alive = false }
  }, [appConfig, brain])

  const extracted = React.useMemo(() => extractApp(appConfig, manifests), [appConfig, manifests])

  // Layer list widgets in the app (Map Layers, Map Layers Custom, any "layer list").
  const layerList = React.useMemo(() => {
    const ws = appConfig?.widgets || {}
    const ids = Object.keys(ws).filter(id => LAYER_LIST.test(widgetName(ws[id]?.uri || '')) && extracted.model.isPlaced(id))
    const label = ids.length ? cleanLabel(ws[ids[0]].label || 'Map Layers') : ''
    return { ids, label }
  }, [appConfig, extracted])

  // What Mappy can see right now: only layers drawing in the layer list.
  const seen = React.useMemo(() => (live.ready ? live.seenKeys() : null), [liveVersion])
  const hints = React.useMemo(() => {
    const m = new Map<string, LayerHint>()
    for (const h of brain?.layers || []) if (!seen || seen.has(h.key)) m.set(h.key, h)
    return m
  }, [brain, seen])

  // The knowledge feed: fetched once a day (cached in this browser), never waited for. He
  // starts with the bundled knowledge and takes the feed's newer words, answers, terms,
  // facts and tips when they arrive. Off, or your own copy, in settings.
  const feedUrl = (cfg.feedUrl || '').trim() || DEFAULT_FEED_URL
  const feedOn = cfg.feed !== false
  const [feed, setFeed] = React.useState<KnowledgeFeed | null>(() => (feedOn ? cachedFeed(feedUrl) : null))
  React.useEffect(() => {
    if (!feedOn) { setFeed(null); return }
    let alive = true
    const ctl = new AbortController()
    loadFeed(feedUrl, { signal: ctl.signal }).then(r => { if (alive && r.feed) setFeed(r.feed) }).catch(() => {})
    return () => { alive = false; ctl.abort() }
  }, [feedOn, feedUrl])
  React.useEffect(() => { if (feed?.glossary.length) { try { addTerms(feed.glossary) } catch (e) { } } }, [feed])

  // Facts from this map's own layers, worked out once the map is idle (and again if the layers change a lot).
  const [mapFacts, setMapFacts] = React.useState<string[]>([])
  React.useEffect(() => {
    if (cfg.mapFacts === false || isDesign) { setMapFacts([]); return }
    let alive = true
    const w: any = window
    const run = () => { buildMapFacts(live).then(f => { if (alive) setMapFacts(f) }).catch(() => {}) }
    const id = w.requestIdleCallback ? w.requestIdleCallback(run, { timeout: 15000 }) : setTimeout(run, 8000)
    return () => { alive = false; try { if (w.cancelIdleCallback) w.cancelIdleCallback(id); else clearTimeout(id) } catch (e) { } }
  }, [cfg.mapFacts, isDesign, Math.floor(liveVersion / 5)])

  // A language pack the builder pulled in settings (newer words, phrasings, misspellings),
  // and the feed's pack when that is newer still.
  const langVersion = React.useMemo(() => {
    if (cfg.languagePack) applyLanguagePack(plain<any>(cfg.languagePack))
    if (feed?.languagePack) { try { applyLanguagePack(feed.languagePack) } catch (e) { } }
    return languagePack().version
  }, [cfg.languagePack, feed])

  const index = React.useMemo(() => {
    const docs: Doc[] = []
    docs.push(...extracted.docs)
    // A brain built before developer notes were left out of widget help may still hold some: they are dropped here.
    if (brain?.docs) docs.push(...brain.docs.filter(d => (!d.layer || !seen || seen.has(d.layer)) && !(d.kind === 'doc' && d.src === 'folder' && developerNote(String(d.title || '').split(': ').slice(1).join(': '), d.text))))
    if (live.ready) docs.push(...live.docs())
    docs.push(...feedDocs(feed))
    docs.push(...adminDocs(faq, cfg.notes))
    return new MappyIndex(docs)
  }, [extracted, brain, faq, cfg.notes, liveVersion, seen, langVersion, feed])

  // The MCP server the builder connected (the second way Mappy can help). The signed-in
  // ArcGIS user's token is sent only when the builder chose "ArcGIS sign-in".
  const mcpConfig = React.useMemo(() => plain<any>(cfg.mcp) || null, [cfg.mcp])
  // One choice in settings, "Where he gets help": the app alone, the MCP server, or an AI assistant.
  const helper = helperMode(cfg.helper, mcpConfig)
  const mcp = React.useMemo<McpPort | null>(() => {
    if (!mcpConfig?.url || (helper !== 'mcp' && helper !== 'claude')) return null
    try {
      const client = new McpClient(mcpConfig, () => { try { return SessionManager.getInstance().getMainSession()?.token || null } catch (e) { return null } })
      return { label: mcpConfig.label || 'the MCP server', fallback: mcpConfig.fallback !== false, prefs: mcpConfig.tools || [], tools: () => client.listTools(), call: (n: string, a: any, t?: number) => client.callTool(n, a, t) }
    } catch (e) { return null }
  }, [mcpConfig, helper])
  // The assistant never gets called from here: a stuck answer carries one link that opens it in
  // a new tab with the question written. Offered to signed-in people only unless the builder says otherwise.
  const assistantConfig = React.useMemo(() => plain<any>(cfg.assistant) || null, [cfg.assistant])
  const assistant = React.useMemo<AssistantPort | null>(() => {
    if (helper !== 'assistant') return null
    if (assistantConfig?.signedInOnly !== false) {
      let signedIn = false
      try { signedIn = !!SessionManager.getInstance().getMainSession() } catch (e) { }
      if (!signedIn) return null
    }
    return assistantPort(assistantConfig)
  }, [assistantConfig, helper])

  const beaconRef = React.useRef<BeaconHandle | null>(null)
  const mindRef = React.useRef<Mind | null>(null)
  const mind = React.useMemo(() => {
    const context = {
    index,
    model: extracted.model,
    live,
    hints,
    name,
    appTitle,
    featureSearch: cfg.featureSearch !== false,
    geocoders,
    maxResults: Math.max(1, Math.min(25, Number(cfg.maxResults) || 8)),
    showInLayerList: cfg.showInLayerList !== false,
    layerListIds: layerList.ids,
    layerListLabel: layerList.label,
    beacon: beaconRef.current,
    mcp,
    assistant,
    serverAssistant: helper === 'claude' && mcp ? { label: (plain<any>(cfg.assistant)?.label || '').trim() || 'Claude', shareSelection: plain<any>(cfg.assistant)?.shareSelection !== false, sharePicture: plain<any>(cfg.assistant)?.sharePicture === true, note: plain<any>(cfg.assistant)?.note === undefined ? 'AI answer from the GIS data. Check anything important before relying on it.' : String(plain<any>(cfg.assistant)?.note || '') } : null,
    contact: cleanContact(plain<any>(cfg.contact)),
    telemetry: cfg.telemetry === true,
    shareMisses: cfg.telemetry === true && (cfg as any).telemetryMisses === true,
    notifyLists: (cfg as any).notifyLists === true,
    portalUrl: (() => { try { return String(SessionManager.getInstance().getMainSession()?.portal || '').replace(/\/sharing\/rest\/?$/i, '') || undefined } catch (e) { return undefined } })(),
    waiting: (note: string) => { try { waitNoteRef.current(note) } catch (e) { } },
    typoFix: cfg.typoFix !== false,
    fun: cfg.fun !== false,
    place: {
      org: (cfg.orgName || '').trim() || (portalSelf?.name ? String(portalSelf.name) : '') || 'the City',
      name: (cfg.placeName || '').trim(),
      website: (cfg.website || '').trim(),
      facts: String(cfg.localFacts || '').split(/\r?\n/).map(f => f.trim()).filter(Boolean).concat(mapFacts, feed?.facts || [])
    },
    feedInfo: feed ? describeFeed(feed) : undefined,
    store: { get: (k: string) => store(k + ':' + appId), set: (k: string, v: string | null) => { store(k + ':' + appId, v) } },
    widgetId: props.id,
    placeTargets: placeTargets(extracted.model?.cfg, props.id),
    // Opens the widget the person named, then publishes the place: every action the builder wired to the message runs.
    sendPlace: async (target: any, at: any) => {
      try { await openWidget(target.ids, target.label, extracted.model, { pulse: false }) } catch (e) { }
      await new Promise(resolve => setTimeout(resolve, 250))
      try {
        // In the map's own coordinate system when it can be had (widgets often use the point as it comes); longitude and latitude otherwise.
        let point: any = { x: at.lon, y: at.lat, spatialReference: { wkid: 4326 } }
        try {
          const sr: any = (live as any)?.view?.spatialReference
          if (sr && !sr.isWGS84) {
            const [op, Point] = await loadArcGISJSAPIModules(['esri/geometry/operators/projectOperator', 'esri/geometry/Point'])
            if (!op.isLoaded()) await op.load()
            const out: any = op.execute(new Point({ longitude: at.lon, latitude: at.lat }), sr)
            if (out && Number.isFinite(out.x) && Number.isFinite(out.y)) point = { x: out.x, y: out.y, spatialReference: sr.toJSON ? sr.toJSON() : { wkid: sr.wkid } }
          }
        } catch (e) { }
        const message: any = new LocationChangeMessage(props.id, point)
        // Extras a receiving action may use and others ignore: the place's name, and a distance in feet when one was asked for.
        if (at.label) message.label = at.label
        if (at.feet > 0) message.distanceFeet = at.feet
        // Only the widget that was asked for: its own wired actions are run, not every action on the trigger.
        // (Publishing the message runs them all: a report and a label tool would both start.) When the app's
        // actions cannot be reached one by one, the message is published the usual way.
        const manager: any = MessageManager.getInstance()
        let ran = 0
        for (const a of (target.actions || [])) {
          try {
            let action: any = typeof manager.getAction === 'function' ? manager.getAction(a.widgetId, a.actionName) : null
            if (!action && typeof manager.registerWidgetActions === 'function') {
              const appConfig: any = extracted.model?.cfg
              try { await manager.registerWidgetActions(appConfig?.widgets?.[props.id], appConfig) } catch (e) { }
              action = manager.getAction(a.widgetId, a.actionName)
            }
            if (!action || typeof action.onExecute !== 'function') continue
            if (typeof action.filterMessage === 'function' && action.filterMessage(message) === false) continue
            await action.onExecute(message, a.config)
            ran++
          } catch (e) { }
        }
        if (!ran) manager.publishMessage(message)
        return true
      } catch (e) { return false }
    },
    myLocation: () => new Promise<[number, number] | null>(resolve => {
      try {
        if (!navigator.geolocation) { resolve(null); return }
        navigator.geolocation.getCurrentPosition(p => resolve([p.coords.latitude, p.coords.longitude]), () => resolve(null), { enableHighAccuracy: true, timeout: 8000, maximumAge: 60000 })
      } catch (e) { resolve(null) }
    }),
    openInTable: tableWidgetIds(extracted.model?.cfg).length ? (entry: any, req: any) => openInTable(live, extracted.model, entry, req, props.id) : undefined
    }
    if (!mindRef.current) mindRef.current = new Mind(context)
    else mindRef.current.ctx = context
    return mindRef.current
  }, [index, extracted, hints, name, appTitle, cfg.featureSearch, cfg.maxResults, cfg.showInLayerList, layerList, geocoders, mcp, assistant, cfg.typoFix, cfg.fun, cfg.orgName, cfg.placeName, cfg.website, cfg.localFacts, feed, mapFacts, portalSelf?.name, props.id])

  // ------------------------------------------------------------------ map
  const mapWidgetId: string | undefined = React.useMemo(() => {
    const chosen = props.useMapWidgetIds?.[0]
    if (chosen) return chosen
    const ws = appConfig?.widgets || {}
    return Object.keys(ws).find(id => /\/arcgis-map\/$/.test(ws[id]?.uri || '') && extracted.model.isPlaced(id))
  }, [props.useMapWidgetIds, appConfig, extracted])

  const nudgeRef = React.useRef<() => void>(null)
  const popupRef = React.useRef<(title: string) => void>(null)
  const onActiveViewChange = React.useCallback((jmv: JimuMapView) => {
    live.bind(jmv)
    try { void live.setParcelSource(String((cfg as any).parcelLayer || ''), parcelLayerIds(extracted.model?.cfg, props.id)) } catch (e) { }
    live.onLayersChanged = () => setLiveVersion(v => v + 1)
    live.onBusy = () => nudgeRef.current?.()
    live.onPopup = (title) => popupRef.current?.(title)
    // Local coordinate systems (state plane): load the projection engine now, so places read right away.
    try { if (needsProjection(jmv?.view?.spatialReference)) warmProjection().catch(() => {}) } catch (e) { }
    setLiveVersion(v => v + 1)
    if (jmv?.view) {
      Promise.resolve(jmv.view.when?.()).then(() => live.warmFields()).then(() => setLiveVersion(v => v + 1)).catch(() => {})
    }
  }, [])

  // ------------------------------------------------------------------ state
  const [open, setOpen] = React.useState(false)
  const [mood, setMoodState] = React.useState<Mood>('idle')
  const [busy, setBusy] = React.useState(false)
  const [waitNote, setWaitNote] = React.useState('')
  const confusedRun = React.useRef(0)
  const waitNoteRef = React.useRef(setWaitNote)
  waitNoteRef.current = setWaitNote
  const busyRef = React.useRef(false)
  // The conversation survives a reload of the page (this tab only): the last 40 messages, words and
  // buttons only; map results and tables are not kept.
  const chatKey = 'mappy-chat:' + appId
  const [messages, setMessages] = React.useState<ChatMsg[]>(() => {
    try {
      const saved = JSON.parse(store(chatKey, undefined, true) || '[]')
      if (!Array.isArray(saved) || !saved.length) return []
      const list: ChatMsg[] = saved.filter((m: any) => m && (m.from === 'user' || m.from === 'mappy') && typeof m.text === 'string').map((m: any) => ({ id: msgSeq++, from: m.from, text: String(m.text).slice(0, 4000), reply: m.reply ? { text: String(m.reply.text || m.text), note: typeof m.reply.note === 'string' ? m.reply.note.slice(0, 200) : undefined, suggest: Array.isArray(m.reply.suggest) ? m.reply.suggest.slice(0, 5).map(String) : undefined, actions: Array.isArray(m.reply.actions) ? m.reply.actions.filter((a: any) => a && ((a.type === 'ask' && typeof a.q === 'string') || (a.type === 'url' && typeof a.url === 'string' && /^(?:https:\/\/|claude:\/\/claude\.ai\/|mailto:|tel:)/.test(a.url))) && typeof a.label === 'string').slice(0, 4) : undefined } : undefined }))
      return list.length ? [...list, { id: msgSeq++, from: 'mappy', text: 'Welcome back! That was our chat before the page reloaded. What next?', ephemeral: true }] : []
    } catch (e) { return [] }
  })
  React.useEffect(() => {
    try {
      const keep = messages.filter(m => !m.ephemeral).slice(-40).map(m => ({ from: m.from, text: m.text, reply: m.reply ? { text: m.reply.text, note: m.reply.note, suggest: m.reply.suggest, actions: (m.reply.actions || []).filter(a => a.type === 'ask' || a.type === 'url').map(a => ({ type: a.type, q: a.q, url: a.url, label: a.label })) } : undefined }))
      store(chatKey, keep.length ? JSON.stringify(keep) : null, true)
    } catch (e) { }
  }, [messages])
  const [phase, setPhase] = React.useState<'enter' | 'shown' | 'exit'>('enter')
  const [hidden, setHidden] = React.useState<boolean>(() => store('mappy-hidden:' + appId, undefined, true) === '1')
  const [paused, setPaused] = React.useState<boolean>(() => store('mappy-paused') === '1')
  // Calm map moves: Pause (the person's own switch) or the builder's setting turn animated zooms into jumps; the OS preference is read by the map itself.
  React.useEffect(() => { live.reducedMotion = paused || cfg.calmMap === true }, [paused, cfg.calmMap])
  const [readAloud, setReadAloud] = React.useState<boolean>(() => store('mappy-read-aloud') === '1')
  const [tipsOff, setTipsOff] = React.useState<boolean>(() => store('mappy-tips-off:' + appId) === '1')
  // The chat's size when the user resized it (drag the corner grip, or arrow keys on it); null is automatic.
  const [chatSize, setChatSize] = React.useState<{ w: number, h: number } | null>(() => {
    try { const v = JSON.parse(store('mappy-chat-size:' + appId) || 'null'); return v && v.w > 0 && v.h > 0 ? v : null } catch (e) { return null }
  })
  const resizeChat = React.useCallback((next: { w: number, h: number } | null, done: boolean) => {
    const v = viewport()
    const fit = next ? { w: Math.round(Math.max(280, Math.min(next.w, v.w - 16))), h: Math.round(Math.max(240, Math.min(next.h, v.h - 16))) } : null
    setChatSize(fit)
    if (done) store('mappy-chat-size:' + appId, fit ? JSON.stringify(fit) : null)
  }, [appId])
  const [bulb, setBulb] = React.useState<Reply | null>(null)
  const [helpOpen, setHelpOpen] = React.useState(false)
  const [menu, setMenu] = React.useState<{ x: number, y: number, returnTo: HTMLElement | null } | null>(null)
  const [lookAt, setLookAt] = React.useState<{ x: number, y: number } | null>(null)
  const [pointDir, setPointDir] = React.useState<PointDir | null>(null)
  const [typing, setTyping] = React.useState(false)
  const inputRef = React.useRef<any>(null)
  const charRef = React.useRef<any>(null)
  const bubbleRef = React.useRef<any>(null)
  const moodTimer = React.useRef<any>(null)
  const pointTimer = React.useRef<any>(null)
  const lastInteraction = React.useRef<number>(Date.now())
  const lastSeen = React.useRef<number>(Date.now())
  const still = paused || reducedMotion()
  const stillRef = React.useRef(still); stillRef.current = still

  const setMood = React.useCallback((m: Mood) => {
    setMoodState(m)
    // His little noises (settings: Sound effects), never while paused or under reduced motion.
    if (cfg.sounds && !stillRef.current) { const snd = soundFor(m); if (snd) play(snd) }
    clearTimeout(moodTimer.current)
    const ms = MOOD_MS[m]
    if (ms) moodTimer.current = setTimeout(() => setMoodState('idle'), ms)
  }, [cfg.sounds])

  /** Looks and points at an element (a widget he opened, the layer list, the map). */
  const pointAt = React.useCallback((el: HTMLElement | null | undefined) => {
    const me = charRef.current
    if (!el || !me || typeof el.getBoundingClientRect !== 'function') return
    const r = el.getBoundingClientRect()
    const c = me.getBoundingClientRect()
    const tx = r.left + r.width / 2
    const ty = r.top + r.height / 2
    const dx = tx - (c.left + c.width / 2)
    const dy = ty - (c.top + c.height / 2)
    setLookAt({ x: tx, y: ty })
    setPointDir(Math.abs(dx) > Math.abs(dy) ? (dx < 0 ? 'left' : 'right') : (dy < 0 ? 'up' : 'down'))
    setMood('point')
    clearTimeout(pointTimer.current)
    pointTimer.current = setTimeout(() => { setLookAt(null); setPointDir(null) }, 2800)
  }, [])

  // One speaker for the widget: the most natural voice the browser has.
  const speakerOpts = React.useRef<any>({})
  speakerOpts.current = { voice: plain<any>(cfg.voice) || null }

  const speaker = React.useMemo(() => new Speaker(() => speakerOpts.current), [])
  const speak = React.useCallback((text: string) => {
    if (!readAloud || cfg.allowReadAloud === false) return
    void speaker.speak(text)
  }, [readAloud, cfg.allowReadAloud, speaker])

  const messagesRef = React.useRef<ChatMsg[]>([]); messagesRef.current = messages
  const copyText = (text: string) => {
    const plain = String(text || '').replace(/\*\*/g, '')
    try { navigator.clipboard?.writeText(plain) } catch (e) {
      try { const ta = document.createElement('textarea'); ta.value = plain; document.body.appendChild(ta); ta.select(); document.execCommand('copy'); ta.remove() } catch (err) { }
    }
  }
  /** The conversation as a text file the browser saves ("export chat"). */
  const exportChat = () => {
    try {
      const stamp = new Date()
      const lines = [`${name} chat, ${appTitle}, ${stamp.toLocaleString()}`, ''].concat(messagesRef.current.map(m => `${m.from === 'user' ? 'You' : name}: ${String(m.text).replace(/\*\*/g, '')}`))
      const blob = new Blob([lines.join('\n') + '\n'], { type: 'text/plain;charset=utf-8' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a'); a.href = url; a.download = `${name.toLowerCase()}-chat-${stamp.toISOString().slice(0, 10)}.txt`
      document.body.appendChild(a); a.click(); a.remove()
      setTimeout(() => URL.revokeObjectURL(url), 2000)
    } catch (e) { }
  }

  const say = React.useCallback((text: string, reply?: Reply) => {
    setMessages(list => [...list.slice(-60), { id: msgSeq++, from: 'mappy', text, reply }])
    speak(text)
  }, [speak])

  const focusInput = () => setTimeout(() => { try { inputRef.current?.focus() } catch (e) { } }, 60)

  const openChat = React.useCallback((focus = true) => {
    setOpen(true)
    setBulb(null)
    if (focus) focusInput()
  }, [])

  const closeChat = React.useCallback((returnFocus = true) => {
    setOpen(false)
    speaker.stop()
    if (returnFocus) setTimeout(() => { try { charRef.current?.focus() } catch (e) { } }, 30)
  }, [])

  // The greeting, plus a line for the time of year (Halloween, GIS Day, Thanksgiving...).
  // Once per update, a line about what is new (returning people only; a first visit gets the plain greeting).
  const NEWS_KEY = '2026-11-17b'
  const NEWS = 'New since last time: you have a passport now. Things we do together on the map earn stamps (say "my stamps"). I learn your usual ("the usual"), you can give me a nickname ("can I call you Pip"), tell me your birthday, and say "our story" to see how far we have come. And "talk to a person" finds you one.'
  const greet = React.useCallback(() => {
    const extra = cfg.fun === false ? '' : [season().greeting, dayFeel().line].filter(Boolean).join(' ')
    let news = ''
    let first = false
    try {
      const greetedKey = 'mappy-greeted:' + appId
      if (!store(greetedKey)) { store(greetedKey, '1'); store('mappy-news', NEWS_KEY); first = true } else if (store('mappy-news') !== NEWS_KEY) { news = NEWS; store('mappy-news', NEWS_KEY) }
    } catch (e) { }
    // First visit: offer the tour, so nobody has to guess what to type.
    let back = ''
    try { back = first ? '' : mind.welcome() } catch (e) { }
    const text = (back ? back + ' ' : '') + (cfg.greeting || (back ? 'What are we looking for?' : V.greet(name, appTitle))) + (extra ? '\n\n' + extra : '') + (news ? '\n\n' + news : '') + (first ? '\n\nNew here? Say "show me around" and I will walk you through the app.' : '')
    // Someone he knows: what they ask most is one click away.
    let regulars: string[] = []
    try { regulars = first ? [] : mind.usual(3) } catch (e) { }
    say(text, first ? { text, suggest: ['Show me around', 'What is on the map', 'Help'] } : regulars.length ? { text, suggest: regulars } : undefined)
  }, [cfg.greeting, name, appTitle, say, appId, mind])

  const toggleChat = React.useCallback(() => {
    lastInteraction.current = Date.now()
    if (open) { closeChat(); return }
    if (bulb) { say(bulb.text, bulb); setBulb(null) } else if (!messages.length) greet()
    // Back after a while: he is thrilled to see you.
    // The day's mood on the first hello (party on New Year, a dance on Dance Day), else a wave.
    const today = cfg.fun === false ? undefined : season().mood
    setMood(Date.now() - lastSeen.current > 600000 && messages.length ? 'excited' : messages.length ? 'talk' : today || 'wave')
    lastSeen.current = Date.now()
    openChat()
  }, [open, messages.length, bulb, greet])

  const handlePoint = (r: any) => { if (r && typeof r === 'object' && typeof r.getBoundingClientRect === 'function') pointAt(r) }

  // For checking him in a development build (localhost only): window.__mappyAsk('question') asks and gives back the reply as data.
  React.useEffect(() => {
    if (!/^(?:localhost|127\.0\.0\.1)$/.test(window.location.hostname)) return
    const w: any = window
    w.__mappyAsk = async (text: string) => {
      const t0 = Date.now()
      let r: any
      try { r = await mind.respond(String(text)) } catch (e) { return { error: String((e as any)?.message || e), stack: String((e as any)?.stack || '').slice(0, 600) } }
      try { say(r.text, r) } catch (e) { }
      return { text: r.text, mood: r.mood, ms: Date.now() - t0, actions: (r.actions || []).map((a: any) => a.label), suggest: r.suggest, table: r.table ? { columns: r.table.columns, rows: r.table.rows.length, first: r.table.rows[0] } : undefined, chart: r.chart ? (r.chart.bars || r.chart.rows || []).length || true : undefined, list: r.list ? r.list.length : undefined, results: r.results ? r.results.length : undefined, save: r.save ? r.save.name : undefined, sources: (r.sources || []).map((x: any) => x.title) }
    }
    w.__mappy = { mind, live, messages: MessageManager.getInstance() }
    return () => { try { delete w.__mappyAsk; delete w.__mappy } catch (e) { } }
  }, [mind, say, live])

  const ask = React.useCallback(async (text: string, shown?: string) => {
    if (busyRef.current) return
    busyRef.current = true
    lastInteraction.current = Date.now()
    setMessages(list => [...list.slice(-60), { id: msgSeq++, from: 'user', text: shown || text }])
    setBusy(true)
    const intent = parseIntent(text)
    setMood(intent.name === 'find' ? 'search' : 'think')
    // Taking a while (a server call, a big query): gears turn.
    const gears = setTimeout(() => setMood('processing'), 1400)
    try {
      const reply = await mind.respond(text)
      clearTimeout(gears)
      // "Copy that": the last answer before this one. "Export chat": the whole conversation as text.
      if (reply.effect === 'copy') { const prev = [...messagesRef.current].reverse().find(m => m.from === 'mappy'); if (prev) copyText(prev.text) }
      if (reply.effect === 'export') exportChat()
      if (reply.effect === 'forgetAll') { setMessages([]); store(chatKey, null, true); store('mappy-tips-off:' + appId, null); setTipsOff(false) }
      if (reply.effect === 'quietTips') { setTipsOff(true); store('mappy-tips-off:' + appId, '1'); setBulb(null) }
      say(reply.text, reply)
      // A chart in the answer: bars rise beside him (unless he has something more pressing to act out).
      // Stuck twice in a row: he stops looking puzzled and looks sorry.
      confusedRun.current = reply.mood === 'confused' ? confusedRun.current + 1 : 0
      setMood(reply.chart && !['confused', 'alert', 'attention'].includes(reply.mood || '') ? 'chart' : confusedRun.current >= 2 ? 'sorry' : (reply.mood as Mood) || 'talk')
      handlePoint(reply.pointAt)
      if (reply.mood === 'sleep') setTimeout(() => closeChat(true), 1400)
      if (reply.mood === 'goodbye') setTimeout(() => closeChat(true), 1500)
      // Things he does to himself: hold still, speak, grow or shrink, change corner.
      if (reply.effect === 'pause' || reply.effect === 'resume') { const v = reply.effect === 'pause'; setPaused(v); store('mappy-paused', v ? '1' : null) }
      if (reply.effect === 'speak' && cfg.allowReadAloud !== false) void speaker.speak(reply.text)
      if (reply.effect === 'smaller' || reply.effect === 'bigger') setSizeStep(s => { const next = Math.max(-2, Math.min(2, s + (reply.effect === 'smaller' ? -1 : 1))); store('mappy-size-step', next ? String(next) : null); return next })
      if (reply.effect === 'left' || reply.effect === 'right' || reply.effect === 'otherCorner') { const cur = sideRef.current; const want = reply.effect === 'otherCorner' ? (cur === 'right' ? 'left' : 'right') : reply.effect; if (want !== cur) swapRef.current(false) }
    } catch (e) {
      beaconRef.current?.error(e, 'respond')
      say('Oops, I tripped over a fold. Try that again?', { text: 'Oops, I tripped over a fold. Try that again?', suggest: ['Try again'] })
      setMood('alert')
    } finally {
      clearTimeout(gears)
      busyRef.current = false
      setBusy(false)
      setWaitNote('')
    }
  }, [mind, say])

  const onAction = React.useCallback(async (a: MappyAction) => {
    lastInteraction.current = Date.now()
    if (a.type === 'ask') { ask(a.q || '', a.label); return }
    if (busyRef.current) return
    busyRef.current = true
    setBusy(true)
    const before = live.snapshot()
    try {
    setMood('acknowledge')
    const r = await mind.act(a)
    if (r === false) {
      const where = a.ids?.length ? extracted.model.describePath(extracted.model.pathToWidget(a.ids[0])) : ''
      say(a.type === 'openWidget' || a.type === 'widgetHelp' ? V.cantOpen(a.label?.replace(/^(Open( the)?|Show) |help guide$/g, '').trim() || 'that', where) : "I couldn't do that one.")
      setMood('confused')
      return
    }
    handlePoint(r)
    if (a.type === 'layerOn') say('Selected and turned on the layer. Its row is revealed when a connected layer list is available.', { text: 'Selected and turned on the layer.', suggest: ["What's in it?", 'How many in view?', 'Zoom to it'], actions: [{ type: 'layerOff', id: a.id, label: 'Hide layer' }, { type: 'ask', q: 'undo', label: 'Undo' }] })
    else if (a.type === 'layerOff') say('Layer turned off.', { text: 'Layer turned off.', actions: [{ type: 'ask', q: 'undo', label: 'Undo' }] })
    } catch (e) {
      say("I couldn't complete that action. Try again.")
      setMood('confused')
    } finally {
      live.remember(before, a.label || a.type)
      busyRef.current = false
      setBusy(false)
    }
  }, [mind, extracted, ask, say])

  const onResult = React.useCallback((r: any) => {
    lastInteraction.current = Date.now()
    setMood('pleased')
    live.show(r)
    pointAt(live.mapElement())
  }, [])

  const setTips = (off: boolean) => {
    setTipsOff(off)
    store('mappy-tips-off:' + appId, off ? '1' : null)
    if (off) setBulb(null)
    say(off ? __t('tipsStopped') : __t('tipsStarted'))
  }

  const tipsEnabled = cfg.tipsEnabled !== false && !tipsOff && !isDesign && !hidden
  // Nobody has talked to him for ten minutes: he settles down (slower, rarer idle acts) until they do.
  const [settled, setSettled] = React.useState(false)
  React.useEffect(() => {
    const h = setInterval(() => setSettled(Date.now() - lastInteraction.current > 600000), 30000)
    return () => clearInterval(h)
  }, [])
  // Tips a person leaves alone are tips they did not want: a bulb fades after a minute, and after a
  // few ignored ones tips slow down, then stop for this visit. Nothing is said about it.
  const ignoredTips = React.useRef(0)
  const sessionStart = React.useRef(Date.now())

  /** A tip waiting: a light bulb over his head (default), or the bubble opens (tip style "pop"). */
  const offerTip = React.useCallback((reply: Reply, m: Mood = 'knock') => {
    setMood(m)
    const withOut = { ...reply, suggest: [...(reply.suggest || []), 'Fewer tips'].slice(0, 5) }
    if (cfg.tipStyle === 'pop') { say(withOut.text, withOut); openChat(false) } else setBulb(withOut)
  }, [cfg.tipStyle, say])
  React.useEffect(() => {
    if (!bulb) return
    const h = setTimeout(() => { setBulb(b => { if (b) ignoredTips.current++; return null }) }, 60000)
    return () => clearTimeout(h)
  }, [bulb])

  nudgeRef.current = () => {
    if (!tipsEnabled || open || bulb) return
    offerTip({ text: V.busyMap(), mood: 'attention' })
  }

  // A popup opened on a feature: once in a while, a bulb with what he can do for that layer.
  const popupTipAt = React.useRef(0)
  const popupTipped = React.useRef(new Set<string>())
  popupRef.current = (title: string) => {
    if (!tipsEnabled || open || bulb || !title) return
    // Once per layer per visit, never two within three minutes, and not after tips have been left alone.
    if (Date.now() - popupTipAt.current < 180000 || popupTipped.current.has(title) || ignoredTips.current >= 2) return
    popupTipAt.current = Date.now(); popupTipped.current.add(title)
    offerTip({
      text: `You opened a **${title}** feature. I can tell you what it says, count them in view, or list its fields.`,
      mood: 'knock',
      suggest: ['What did I click', `How many ${title} in view`, `Fields in ${title}`]
    })
  }

  // ------------------------------------------------------------------ position, drag, keyboard
  const side0: 'left' | 'right' = cfg.corner === 'bottom-left' ? 'left' : 'right'
  const posKey = 'mappy-pos:' + appId + ':' + props.id
  const [side, setSide] = React.useState<'left' | 'right'>(() => (store(posKey + ':side') as any) || side0)
  const sideRef = React.useRef(side); sideRef.current = side
  const swapRef = React.useRef<(tell?: boolean) => void>(() => {})
  const [pos, setPos] = React.useState<{ x: number, y: number }>(() => {
    try { const p = JSON.parse(store(posKey) || ''); if (p && isFinite(p.x) && isFinite(p.y)) return p } catch (e) { }
    return { x: 20, y: 20 }
  })
  const [vp, setVp] = React.useState(viewport())

  React.useEffect(() => {
    const onResize = () => setVp(viewport())
    window.addEventListener('resize', onResize)
    const vv: any = (window as any).visualViewport
    vv?.addEventListener?.('resize', onResize)
    return () => { window.removeEventListener('resize', onResize); vv?.removeEventListener?.('resize', onResize) }
  }, [])

  const shown = clampCharacter(pos, size, vp.w, vp.h)
  const savePos = (p: { x: number, y: number }, s = side) => { store(posKey, JSON.stringify(p)); store(posKey + ':side', s) }

  const drag = React.useRef<{ sx: number, sy: number, ox: number, oy: number, moved: boolean } | null>(null)
  const justDragged = React.useRef(false)
  const onPointerDown = (e: any) => {
    if (!floating || cfg.draggable === false || e.button > 0) return
    drag.current = { sx: e.clientX, sy: e.clientY, ox: shown.x, oy: shown.y, moved: false }
    const move = (ev: any) => {
      const d = drag.current
      if (!d) return
      const dx = ev.clientX - d.sx
      const dy = ev.clientY - d.sy
      if (!d.moved && Math.hypot(dx, dy) < 5) return
      d.moved = true
      charRef.current?.classList.add('mappy-dragging')
      setPos(clampCharacter({ x: side === 'right' ? d.ox - dx : d.ox + dx, y: d.oy - dy }, size, vp.w, vp.h))
    }
    const up = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', up)
      charRef.current?.classList.remove('mappy-dragging')
      if (drag.current?.moved) {
        justDragged.current = true
        setTimeout(() => { justDragged.current = false }, 50)
        setPos(p => { savePos(p); return p })
      }
      drag.current = null
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', up)
  }

  const moveBy = (dx: number, dy: number) => {
    const p = clampCharacter({ x: shown.x + (side === 'right' ? -dx : dx), y: shown.y - dy }, size, vp.w, vp.h)
    setPos(p); savePos(p)
  }
  const swapCorner = (tell = true) => {
    const s = side === 'right' ? 'left' : 'right'
    setSide(s); setPos({ x: 20, y: 20 }); savePos({ x: 20, y: 20 }, s)
    if (tell) say(__t('movedTo', { corner: s === 'left' ? __t('cornerLeft') : __t('cornerRight') }))
  }
  swapRef.current = swapCorner
  const resetPos = () => { setSide(side0); setPos({ x: 20, y: 20 }); savePos({ x: 20, y: 20 }, side0) }

  const openMenuAt = (x: number, y: number, returnTo: HTMLElement | null) => setMenu({ x, y, returnTo })
  const openMenuFromChar = () => {
    const r = charRef.current?.getBoundingClientRect()
    if (r) openMenuAt(r.left, r.top - 8, charRef.current)
  }

  const onCharKey = (e: any) => {
    if ((e.shiftKey && e.key === 'F10') || e.key === 'ContextMenu') { e.preventDefault(); openMenuFromChar(); return }
    if (e.key === 'Escape' && open) { e.preventDefault(); closeChat(); return }
    if (!floating) return
    const step = e.shiftKey ? 64 : 16
    if (e.key === 'ArrowLeft') { e.preventDefault(); moveBy(-step, 0) } else if (e.key === 'ArrowRight') { e.preventDefault(); moveBy(step, 0) } else if (e.key === 'ArrowUp') { e.preventDefault(); moveBy(0, -step) } else if (e.key === 'ArrowDown') { e.preventDefault(); moveBy(0, step) } else if (e.key === 'Home') { e.preventDefault(); resetPos() }
  }

  // Click him lots in a row and he gets dizzy.
  const clicks = React.useRef<number[]>([])
  const activate = () => {
    if (justDragged.current) return
    const now = Date.now()
    clicks.current = [...clicks.current.filter(t => now - t < 2500), now]
    if (cfg.sounds && !stillRef.current && clicks.current.length >= 2 && clicks.current.length < 6) play('boing')
    if (clicks.current.length >= 6) { clicks.current = []; setMood('dizzy'); if (!open) openChat(false); say(pick(['Whoa, whoa... the room is spinning. Which way is north? 😵‍💫', 'Okay okay, I am dizzy! Everything looks like Web Mercator.', 'Too... many... clicks... I see three compasses. 😵'])); return }
    toggleChat()
  }

  // The Konami code (up up down down left right left right B A) anywhere in the app: party mode.
  React.useEffect(() => {
    const code = ['ArrowUp', 'ArrowUp', 'ArrowDown', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'ArrowLeft', 'ArrowRight', 'b', 'a']
    if (isDesign) return
    let at = 0
    const onKey = (e: any) => {
      // Not while typing somewhere (the chat box uses the arrow keys for its history).
      const el: any = e.target
      if (el && (el.isContentEditable || /^(input|textarea|select)$/i.test(el.tagName || ''))) { at = 0; return }
      const k = e.key && e.key.length === 1 ? e.key.toLowerCase() : e.key
      if (k === code[at]) at++
      else if (k === 'ArrowUp' && at === 2) at = 2 // a third up arrow still counts as the start
      else at = k === code[0] ? 1 : 0
      if (at === code.length) {
        at = 0
        setMood('party')
        if (!open) openChat(false)
        say('🎮 You found the secret code! PARTY MODE! 🎉 +30 lives, +1 best friend.')
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, openChat, say, setMood, isDesign])
  const animate = () => {
    lastInteraction.current = Date.now()
    const moods: Mood[] = ['celebrate', 'wave', 'love', 'excited', 'confused', 'pleased', 'search', 'think', 'attention', 'listen', 'airplane', 'wizardy', 'artsy', 'techy', 'bike', 'trash', 'congratulate', 'processing', 'knock']
    setMood(pick(moods))
  }

  const hide = () => {
    closeChat(false)
    if (cfg.sounds && !stillRef.current) play('whoosh')
    setPhase('exit')
    setTimeout(() => { setHidden(true); store('mappy-hidden:' + appId, '1', true) }, 450)
  }
  const show = () => {
    setHidden(false)
    store('mappy-hidden:' + appId, null, true)
    setPhase('enter')
    setTimeout(() => setPhase('shown'), 800)
    setTimeout(() => { try { charRef.current?.focus() } catch (e) { } }, 60)
  }

  const menuItems: MenuItem[] = [
    { id: 'desktop', label: desktop ? 'Return to app' : 'Float on desktop', onSelect: () => {
      if (desktop) { desktopWindow.close(); return }
      void desktopWindow.open(`${name} · ${appTitle}`).then(() => { setHidden(false); openChat(false) }).catch(() => {
        say('Desktop floating is unavailable here. Open the app directly in a browser with Document Picture-in-Picture support, then choose Float on desktop again.')
        openChat(false)
      })
    } },
    { id: 'chat', label: __t('menuChat'), onSelect: () => { if (!open) toggleChat(); else focusInput() } },
    { id: 'help', label: __t('helpTitle'), onSelect: () => setHelpOpen(true) },
    { id: 'animate', label: __t('menuAnimate'), onSelect: animate },
    { id: 'tip', label: __t('menuTip'), onSelect: () => { const t = mind.tip(); if (t) { say(t.text, t); openChat(false) } } },
    ...(floating ? [{ id: 'move', label: __t('menuMove'), separatorBefore: true, onSelect: () => swapCorner() }, { id: 'reset', label: __t('menuReset'), onSelect: resetPos }] : []),
    { id: 'pause', label: __t('menuPause'), checked: paused, separatorBefore: true, onSelect: () => { const v = !paused; setPaused(v); store('mappy-paused', v ? '1' : null) } },
    ...(cfg.allowReadAloud !== false && typeof window !== 'undefined' && speaker.available() ? [{ id: 'read', label: __t('menuReadAloud'), checked: readAloud, onSelect: () => { const v = !readAloud; setReadAloud(v); store('mappy-read-aloud', v ? '1' : null); if (!v) speaker.stop() } }] : []),
    ...(cfg.tipsEnabled !== false ? [{ id: 'tips', label: __t('menuTips'), checked: !tipsOff, onSelect: () => setTips(!tipsOff) }] : []),
    { id: 'hide', label: __t('menuHide', { name }), separatorBefore: true, onSelect: hide }
  ]

  // ------------------------------------------------------------------ lifecycle
  React.useEffect(() => {
    injectStyles()
    try { if (cfg.telemetry === true) beaconRef.current = beacon.init(props as any) } catch (e) { }
    mind.ctx.beacon = beaconRef.current
    const t = setTimeout(() => setPhase('shown'), 800)
    return () => { clearTimeout(t); clearTimeout(moodTimer.current); clearTimeout(pointTimer.current); stopWork(); live.unbind(); speaker.stop() }
  }, [])

  React.useEffect(() => { mind.ctx.beacon = beaconRef.current }, [mind])
  // Warm up the typo reader while the page is idle, so the first answer is not slower.
  React.useEffect(() => {
    const w: any = window
    const run = () => mind.warm()
    const id = w.requestIdleCallback ? w.requestIdleCallback(run, { timeout: 4000 }) : setTimeout(run, 1500)
    return () => { try { if (w.cancelIdleCallback) w.cancelIdleCallback(id); else clearTimeout(id) } catch (e) { } }
  }, [mind, index])

  // Alt+Shift+M from anywhere: show him, open the chat, put the cursor in the question box.
  React.useEffect(() => {
    if (isDesign) return
    const onKey = (e: any) => {
      if (e.altKey && e.shiftKey && (e.key === 'M' || e.key === 'm' || e.code === 'KeyM')) {
        e.preventDefault()
        if (hidden) show()
        if (!open) toggleChat(); else focusInput()
      }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [hidden, open, toggleChat, isDesign])

  // Greeting on a first visit.
  React.useEffect(() => {
    if (isDesign || hidden) return
    const key = 'mappy-greeted:' + appId
    const t = setTimeout(() => {
      if (cfg.greetOnFirstVisit !== false && !store(key)) {
        greet()
        setMood('wave')
        openChat(false)
      } else setMood('wave')
    }, 1400)
    return () => clearTimeout(t)
  }, [isDesign, appId])

  // Tips while the user is idle and the chat is closed.
  React.useEffect(() => {
    if (!tipsEnabled) return
    const base = Math.max(30, Number(cfg.tipIntervalSec) || 180) * 1000
    const h = setInterval(() => {
      if (open || bulb || document.visibilityState !== 'visible') return
      if (Date.now() - lastInteraction.current < 30000) return
      // Not in the first few minutes of a visit, not after four ignored bulbs, and slower after two.
      if (Date.now() - sessionStart.current < 180000 || ignoredTips.current >= 4) return
      if (ignoredTips.current >= 2 && Date.now() - lastInteraction.current < base * 2) return
      const tip = mind.tip()
      if (tip) offerTip(tip, 'wave')
    }, base)
    return () => clearInterval(h)
  }, [tipsEnabled, cfg.tipIntervalSec, open, bulb, mind])

  // Doze off after five idle minutes with the chat closed.
  React.useEffect(() => {
    const h = setInterval(() => {
      if (!open && mood === 'idle' && Date.now() - lastInteraction.current > 300000) setMoodState('sleep')
    }, 30000)
    return () => clearInterval(h)
  }, [open, mood])

  // Typing in the box: he leans in to listen.
  React.useEffect(() => { if (typing && !busy) { clearTimeout(moodTimer.current); setMoodState('listen') } else if (!typing && mood === 'listen') setMoodState('idle') }, [typing])

  // ------------------------------------------------------------------ bubble placement
  const [placement, setPlacement] = React.useState<Placement | null>(null)
  const place = React.useCallback(() => {
    const b = bubbleRef.current
    const c = charRef.current
    if (!b || !c) return
    const log = b.querySelector('.mappy-log') as HTMLElement | null
    const natural = b.offsetHeight - (log ? log.clientHeight - log.scrollHeight : 0)
    const r = c.getBoundingClientRect()
    const v = viewport()
    const next = placeBubble({ left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height }, chatSize ? chatSize.h : Math.min(natural, 560), v.w, v.h, { preferLeftAligned: r.left + r.width / 2 < v.w / 2, ...(chatSize ? { maxWidth: chatSize.w, maxHeight: chatSize.h } : {}) })
    setPlacement(prev => (prev && Math.abs(prev.left - next.left) < 1 && Math.abs(prev.top - next.top) < 1 && prev.maxHeight === next.maxHeight && prev.tail === next.tail && Math.abs(prev.tailOffset - next.tailOffset) < 1 && prev.width === next.width) ? prev : next)
  }, [chatSize])

  React.useLayoutEffect(() => { if (open) place(); else setPlacement(null) }, [open, messages.length, busy, shown.x, shown.y, side, vp.w, vp.h, size, phase, desktop, chatSize])

  React.useEffect(() => {
    if (!open) return
    const b = bubbleRef.current
    const RO = (window as any).ResizeObserver
    if (!b || !RO) return
    const ro = new RO(() => place())
    ro.observe(b)
    const log = b.querySelector('.mappy-log')
    if (log) ro.observe(log)
    window.addEventListener('scroll', place, true)
    return () => { ro.disconnect(); window.removeEventListener('scroll', place, true) }
  }, [open, place, desktop])

  // ------------------------------------------------------------------ render
  const vars = cfg.bubbleStyle === 'theme' ? themeColors(tokens) : CLASSIC
  const custom: string[] = plain<string[]>(cfg.suggestions) || []
  const chips = custom.length
    ? custom
    : mind.suggestions()

  // In its own window Mappy rides in the header, small and still: the window is the chat.
  const miniChar = desktop && !hidden && (
    <MappyCharacter
      id={uid + '-mini'}
      mood={busy ? (waitNote ? (/looking at the map/.test(waitNote) ? 'camera' : 'calling') : mood === 'search' ? 'search' : 'think') : mood}
      px={34}
      label={__t('characterLabel', { name })}
      expanded
      controls={uid + '-chat'}
      still={still}
      phase={phase}
      lookAt={null}
      pointDir={null}
      hat={cfg.fun === false ? null : undefined}
      onActivate={() => inputRef.current?.focus()}
      onDoubleClick={animate}
      onContextMenu={(e: any) => { e.preventDefault(); openMenuAt(e.clientX, e.clientY, null) }}
    />
  )

  const bubble = (open || desktop) && (
    <ChatBubble
      id={uid + '-chat'}
      name={name}
      task={mind.task()}
      messages={messages}
      busy={busy}
      waitNote={busy ? waitNote : ''}
      chips={chips}
      complete={(p: string, signal?: AbortSignal) => mind.completeAsync(p, signal)}
      vars={vars}
      placement={placement}
      size={chatSize}
      onHeadDrag={floating && !desktop && cfg.draggable !== false ? onPointerDown : undefined}
      onResize={resizeChat}
      bubbleRef={bubbleRef}
      typewriter={cfg.typewriter !== false && !still}
      onSend={(t) => ask(t)}
      onAction={onAction}
      onResult={onResult}
      onClose={() => closeChat(true)}
      onReset={() => { if (!busyRef.current) { setMessages([]); store(chatKey, null, true); void mind.respond('forget context'); greet() } }}
      onMenu={(el) => { const r = el.getBoundingClientRect(); openMenuAt(r.left, r.bottom + 4, el) }}
      onHelp={() => setHelpOpen(true)}
      onTyping={setTyping}
      inputRef={inputRef}
      docked={desktop ? { avatar: miniChar, subtitle: appTitle, onReturn: desktopWindow.close } : undefined}
    />
  )

  const hintId = uid + '-hint'
  const character = !hidden && (
    <div style={{ position: 'relative', width: size, height: size * 1.1 }}>
      <MappyCharacter
        id={uid + '-char'}
        mood={busy ? (waitNote ? (/looking at the map/.test(waitNote) ? 'camera' : 'calling') : mood === 'search' ? 'search' : 'think') : mood}
        px={size}
        label={__t('characterLabel', { name })}
        expanded={open}
        controls={uid + '-chat'}
        describedBy={hintId}
        still={still}
        phase={phase}
        lookAt={desktop ? null : lookAt}
        pointDir={desktop ? null : pointDir}
        hat={cfg.fun === false ? null : undefined}
        settled={settled}
        onActivate={activate}
        onPointerDown={desktop ? undefined : onPointerDown}
        onDoubleClick={animate}
        onKeyDown={desktop ? undefined : onCharKey}
        onContextMenu={(e: any) => { e.preventDefault(); openMenuAt(e.clientX, e.clientY, charRef.current) }}
        buttonRef={charRef}
      />
      <span id={hintId} className='mappy-sr'>{__t('characterHint', { name })}</span>
      {bulb && !open && (
        <button type='button' className='mappy-bulb' aria-label={__t('bulbLabel', { name })} title={__t('bulbLabel', { name })} onClick={toggleChat}>
          <span aria-hidden='true'>{'\u{1F4A1}'}</span>
        </button>
      )}
    </div>
  )

  // Help guide (WIDGETHANDOFF Section 10). Flags come from the same checks the menu and chat use.
  // No first-run hint on purpose: his greeting on a first visit already does that job.
  const helpFeatures: HelpFeatures = {
    floating,
    draggable: floating && !desktop && cfg.draggable !== false,
    featureSearch: cfg.featureSearch !== false,
    tips: cfg.tipsEnabled !== false,
    readAloud: cfg.allowReadAloud !== false && typeof window !== 'undefined' && speaker.available(),
    voice: typeof window !== 'undefined' && !!((window as any).SpeechRecognition || (window as any).webkitSpeechRecognition),
    saveChat: true
  }
  const helpT = (id: string, values?: Record<string, string>): string => __t(id, { name, ...(values || {}) })
  const helpEl = (
    <HelpPopup
      open={helpOpen}
      onClose={() => { setHelpOpen(false) }}
      sections={buildHelpSections(helpT, helpFeatures)}
      title={__t('helpTitle')}
      intro={helpT('helpIntro')}
      searchPlaceholder={__t('helpSearchPlaceholder')}
      noMatches={__t('helpNoMatches')}
      closeLabel={__t('close')}
    />
  )

  const menuEl = menu && (
    <MappyMenu
      x={menu.x}
      y={menu.y}
      label={__t('menuLabel', { name })}
      items={menuItems}
      onClose={(ret) => { const to = menu.returnTo; setMenu(null); if (ret) setTimeout(() => { try { (to && document.contains(to) ? to : charRef.current)?.focus() } catch (e) { } }, 20) }}
    />
  )

  const mapBridge = mapWidgetId ? <JimuMapViewComponent useMapWidgetId={mapWidgetId} onActiveViewChange={onActiveViewChange} /> : null
  const note = (
    <div className='mappy-panel-note' style={{ color: tokens.textSecondary }}>
      {hidden
        ? <React.Fragment><span>{__t('hiddenNote', { name })}</span><button type='button' className='mappy-btn' style={{ ...CLASSIC as any }} onClick={show}>{__t('showMappy', { name })}</button></React.Fragment>
        : <span>{isDesign ? __t('designNote', { name }) : floating ? __t('floatingNote', { name }) : ''}</span>}
    </div>
  )

  const overlay = (
    <div className='mappy-layer' style={{ ['--mappy-focus' as any]: (vars as any)['--mappy-focus'] }}>
      {floating && !desktop && character && (
        <div className='mappy-char-wrap' style={{ bottom: shown.y, [side]: shown.x } as any}>{character}</div>
      )}
      {bubble}
      {menuEl}
      {helpEl}
    </div>
  )

  return (
    <div className='jimu-widget mappy-widget' style={{ width: '100%', height: '100%', overflow: 'visible' }}>
      {mapBridge}
      {(!floating || hidden || isDesign) && note}
      {!floating && !desktop && character && <div className='mappy-inline'>{character}</div>}
      {typeof document !== 'undefined' && ReactDOM.createPortal(overlay, desktop?.document.body || document.body)}
    </div>
  )
}
