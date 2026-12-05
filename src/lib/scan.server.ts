import { contractsForBudget, EV_MAX_PLAUSIBLE, EV_MIN, LIMITS, pairQuote, pmRate, KALSHI_RATE, thorpQuote } from "./arb-math.ts"
import {
  looksWomens,
  leagueByKalshi,
  leagueBySlug,
  matchDesk,
  sharedCityTokens,
  slugEventDate,
  sportOf,
  tickerEventDate,
  type DeskGame,
  type Side,
} from "./match.ts"

const KALSHI = "https://api.elections.kalshi.com/trade-api/v2"
const PM = "https://gateway.polymarket.us"
const SCAN_LEAGUES = ["nfl", "ncaaf", "nba", "ncaamb"]

export type LegQuote = {
  venue: "Kalshi" | "Polymarket"
  team: string
  market: string
  side: "YES" | "NO"
  price: number
}

export type BoardRow = {
  id: string
  sample: boolean
  title: string
  league: string
  sport: string
  eventDate: string
  start: string | null
  status: "matched" | "review"
  tieRisk: boolean
  suspect: boolean
  note: string
  legA: LegQuote
  legB: LegQuote
  contracts: number
  stakeKalshi: number
  stakePm: number
  feeKalshi: number
  feePm: number
  cost: number
  edgePct: number
  netPerPair: number
  edgeAfterSlipPct: number
}

export type EvLeg = {
  id: string
  sample: boolean
  title: string
  league: string
  sport: string
  eventDate: string
  start: string | null
  tieRisk: boolean
  suspect: boolean
  tradable: boolean
  venue: "Kalshi" | "Polymarket"
  team: string
  side: "YES" | "NO"
  market: string
  price: number
  fee: number
  cost: number
  fair: number
  fairLow: number
  fairHigh: number
  fairSource: string
  payout: number
  evPct: number
  evLowPct: number
  evHighPct: number
  breakEven: number
  note: string
}

export type BlockedRow = { id: string; title: string; reason: string }

export type Board = {
  fetchedAt: string
  source: "live" | "sample"
  warning: string | null
  matched: BoardRow[]
  ev: EvLeg[]
  blocked: BlockedRow[]
  counts: { polymarket: number; kalshi: number; matched: number; rejected: number; hiddenNegative: number; evShown: number; evHidden: number }
}

let cache: { at: number; board: Board } | null = null
const SCAN_BUDGET_MS = 7000

export async function scanBoard(force = false): Promise<Board> {
  if (!force && cache && Date.now() - cache.at < 45_000) return cache.board
  const ac = new AbortController()
  const timer = setTimeout(() => ac.abort(), SCAN_BUDGET_MS)
  try {
    const board = await liveBoard(ac.signal)
    if (!ac.signal.aborted) cache = { at: Date.now(), board }
    return board
  } catch (err) {
    const warning = ac.signal.aborted
      ? "The books were slow, so this pass stopped. The desk is still here. Refresh to try again."
      : err instanceof Error
        ? err.message
        : "Live books did not load"
    return { ...sampleBoard(), warning, source: "sample" }
  } finally {
    clearTimeout(timer)
  }
}

async function liveBoard(signal: AbortSignal): Promise<Board> {
  const now = Date.now()
  const min = new Date(now - 4 * 3600_000).toISOString().replace(/\.\d{3}Z$/, "Z")
  const max = new Date(now + 48 * 3600_000).toISOString().replace(/\.\d{3}Z$/, "Z")
  const [pmEvents, kalshiRaw] = await Promise.all([
    polymarketEvents(min, max, signal).catch(() => [] as Record<string, unknown>[]),
    loadKalshiEvents(signal).catch(() => [] as Record<string, unknown>[]),
  ])
  if (signal.aborted) throw new Error("Scan stopped")
  if (!pmEvents.length && !kalshiRaw.length) throw new Error("Live books did not load")
  const pmGames = pmEvents.map(pmGame).filter((g): g is DeskGame => !!g)
  const kGames = kalshiRaw.map(kalshiGame).filter((g): g is DeskGame => !!g)
  const byLeague = new Map<string, DeskGame[]>()
  for (const g of kGames) {
    if (!g.league) continue
    const list = byLeague.get(g.league) || []
    list.push(g)
    byLeague.set(g.league, list)
  }

  const matched: BoardRow[] = []
  const evAll: EvLeg[] = []
  const blocked: BlockedRow[] = []
  let rejected = 0

  for (const pg of pmGames) {
    if (!pg.league || !SCAN_LEAGUES.includes(pg.league)) continue
    const cands = byLeague.get(pg.league) || []
    const results = cands.map((kg) => ({ kg, m: matchDesk(kg, pg) }))
    const good = results.filter((r) => r.m.status !== "rejected")
    if (good.length > 1) {
      rejected += 1
      if (blocked.length < 6) {
        blocked.push({
          id: `multi-${pg.id}`,
          title: pg.title,
          reason: "More than one Kalshi game matched these teams. Skipped.",
        })
      }
      continue
    }
    if (!good.length) {
      rejected += 1
      const best = results
        .map((r) => r.m)
        .sort((a, b) => b.checks.length - a.checks.length)[0]
      if (best && best.checks.length > 2 && blocked.length < 6) {
        blocked.push({ id: `no-${pg.id}`, title: pg.title, reason: best.reason })
      }
      continue
    }
    const { kg, m } = good[0]
    if (!m.order) continue
    const row = priceRow(pg, kg, m.order, m.status === "review" ? "review" : "matched", m.tieRisk, m.reason)
    if (row) matched.push(row)
    evAll.push(...handicapLegs(pg, kg, m.order, m.tieRisk))
  }

  for (const pg of pmGames) {
    if (blocked.length >= 8) break
    if (!pg.eventDate || pg.teams.length !== 2) continue
    for (const kg of kGames) {
      if (!kg.sport || kg.sport === pg.sport || kg.eventDate !== pg.eventDate) continue
      if (kg.teams.length !== 2) continue
      const both = pg.teams.every((p) => kg.teams.some((k) => sharedCityTokens(p.names, k.names)))
      if (!both) continue
      blocked.push({
        id: `x-${pg.id}-${kg.id}`,
        title: `${pg.title} vs ${kg.title}`,
        reason: `Blocked: same names, different sports (${pg.sport} vs ${kg.sport}) on ${pg.eventDate}.`,
      })
      break
    }
  }

  const negative = matched.filter((row) => row.edgePct < 0)
  const shown = matched.filter((row) => row.edgePct >= 0)
  shown.sort((a, b) => b.edgePct - a.edgePct)
  const evShown = evAll.filter((leg) => leg.evPct > 0)
  evShown.sort((a, b) => b.evPct - a.evPct)
  const board: Board = {
    fetchedAt: new Date().toISOString(),
    source: "live",
    warning: shown.length
      ? null
      : matched.length
        ? "Matched games exist, but each locked pair has negative profit after fees, so the arb list is empty."
        : "No men's game cleared sport, league, date, start, and both team names on this pass.",
    matched: shown,
    ev: evShown,
    blocked: blocked.slice(0, 8),
    counts: {
      polymarket: pmGames.length,
      kalshi: kGames.length,
      matched: shown.length,
      rejected,
      hiddenNegative: negative.length,
      evShown: evShown.length,
      evHidden: evAll.length - evShown.length,
    },
  }
  return board
}

type SideBook = { bid: number; ask: number; mid: number }

function yesBook(yesAsk: number | null, noAsk: number | null): SideBook | null {
  if (yesAsk == null || noAsk == null) return null
  const bid = round4(1 - noAsk)
  return cleanBook(bid, yesAsk)
}

function noBook(yesAsk: number | null, noAsk: number | null): SideBook | null {
  if (yesAsk == null || noAsk == null) return null
  return cleanBook(round4(1 - yesAsk), noAsk)
}

function cleanBook(bid: number, ask: number): SideBook | null {
  if (!(bid > 0.01 && bid < 0.99 && ask > 0.01 && ask < 0.99)) return null
  if (bid > ask + 0.001) return null
  return { bid, ask, mid: round4((bid + ask) / 2) }
}

function handicapLegs(pg: DeskGame, kg: DeskGame, order: [number, number], tieRisk: boolean): EvLeg[] {
  const a = pg.teams[0]
  const b = pg.teams[1]
  const kA = kg.teams[order[0]]
  const kB = kg.teams[order[1]]
  const pmA = yesBook(a.yesAsk, a.noAsk)
  const pmB = noBook(a.yesAsk, a.noAsk)
  const kalA = yesBook(kA.yesAsk, kA.noAsk)
  const kalB = yesBook(kB.yesAsk, kB.noAsk)
  const rateP = pmRate()
  const out: EvLeg[] = []
  const push = (
    venue: EvLeg["venue"],
    team: string,
    side: EvLeg["side"],
    market: string,
    ask: number | null,
    rate: number,
    fair: SideBook | null,
    fairSource: string,
  ) => {
    if (ask == null || !fair) return
    const q = thorpQuote(fair.mid, fair.bid, fair.ask, ask, rate, 1)
    if (!q) return
    const suspect = q.ev > EV_MAX_PLAUSIBLE
    const tradable = !tieRisk && !suspect && q.evLow > 0 && q.ev >= EV_MIN && q.ev <= EV_MAX_PLAUSIBLE
    const notes = [
      `Fair ${(fair.mid * 100).toFixed(1)}% (${(fair.bid * 100).toFixed(1)}–${(fair.ask * 100).toFixed(1)}%) from the ${fairSource} bid/ask midpoint.`,
      `Break-even ${(q.breakEven * 100).toFixed(1)}%. EV is expected profit as a percent of stake, not of bankroll.`,
      tieRisk ? "NFL moneyline tie is unpriced, so this is not a clean two-way handicap. The EV trader will not take it." : "",
      suspect ? "EV over 60% of stake is treated as a bad match or a stale line, not an edge." : "",
      q.ev > 0 && q.evLow <= 0 ? "The low end of the range is not positive, so the Thorp rule is pass." : "",
      q.ev > 0 && q.ev < EV_MIN ? "Below the 25% minimum the EV trader uses." : "",
      "Not a promise.",
    ].filter(Boolean)
    out.push({
      id: `${pg.id}|${kg.id}|${venue}|${side}|${market}`,
      sample: false,
      title: pg.title || kg.title,
      league: pg.league || "",
      sport: pg.sport || "",
      eventDate: pg.eventDate || "",
      start: pg.startMs ? new Date(pg.startMs).toISOString() : null,
      tieRisk,
      suspect,
      tradable,
      venue,
      team,
      side,
      market,
      price: ask,
      fee: q.fee,
      cost: q.cost,
      fair: fair.mid,
      fairLow: Math.min(fair.bid, fair.ask),
      fairHigh: Math.max(fair.bid, fair.ask),
      fairSource,
      payout: q.payout,
      evPct: q.ev * 100,
      evLowPct: q.evLow * 100,
      evHighPct: q.evHigh * 100,
      breakEven: q.breakEven,
      note: notes.join(" "),
    })
  }
  push("Kalshi", kA.names[0] || "A", "YES", kA.market, kA.yesAsk, KALSHI_RATE, pmA, "Polymarket")
  push("Kalshi", kB.names[0] || "B", "YES", kB.market, kB.yesAsk, KALSHI_RATE, pmB, "Polymarket")
  push("Polymarket", a.names[0] || "A", "YES", a.market, a.yesAsk, rateP, kalA, "Kalshi")
  push("Polymarket", b.names[0] || "B", "NO", a.market, a.noAsk, rateP, kalB, "Kalshi")
  return out
}

function priceRow(
  pg: DeskGame,
  kg: DeskGame,
  order: [number, number],
  status: "matched" | "review",
  tieRisk: boolean,
  reason: string,
): BoardRow | null {
  const a = pg.teams[0]
  const b = pg.teams[1]
  const kA = kg.teams[order[0]]
  const kB = kg.teams[order[1]]
  const pmYes = a.yesAsk
  const pmNo = a.noAsk
  const kYesA = kA.yesAsk
  const kYesB = kB.yesAsk
  const rateP = pmRate()
  type Pack = {
    a: LegQuote
    b: LegQuote
    n: number
    stakeK: number
    stakeP: number
    feeK: number
    feeP: number
    net: number
  }
  const packs: Pack[] = []
  const consider = (
    pa: number | null,
    pb: number | null,
    legA: Omit<LegQuote, "price">,
    legB: Omit<LegQuote, "price">,
    kalshiIsA: boolean,
  ) => {
    if (pa == null || pb == null) return
    const rateA = kalshiIsA ? KALSHI_RATE : rateP
    const rateB = kalshiIsA ? rateP : KALSHI_RATE
    const n = contractsForBudget(pa, pb, LIMITS.maxCost, LIMITS.maxContracts, rateA, rateB)
    if (n <= 0) return
    const q = pairQuote(n, pa, pb, rateA, rateB)
    packs.push({
      a: { ...legA, price: pa },
      b: { ...legB, price: pb },
      n,
      stakeK: kalshiIsA ? q.stakeA : q.stakeB,
      stakeP: kalshiIsA ? q.stakeB : q.stakeA,
      feeK: kalshiIsA ? q.feeA : q.feeB,
      feeP: kalshiIsA ? q.feeB : q.feeA,
      net: q.netPerPair ?? 99,
    })
  }
  consider(
    pmYes,
    kYesB,
    { venue: "Polymarket", team: a.names[0] || "A", market: a.market, side: "YES" },
    { venue: "Kalshi", team: kB.names[0] || "B", market: kB.market, side: "YES" },
    false,
  )
  consider(
    kYesA,
    pmNo,
    { venue: "Kalshi", team: kA.names[0] || "A", market: kA.market, side: "YES" },
    { venue: "Polymarket", team: b.names[0] || "B", market: a.market, side: "NO" },
    true,
  )
  if (!packs.length) return null
  packs.sort((x, y) => x.net - y.net)
  const best = packs[0]
  const cost = best.stakeK + best.stakeP
  const net = best.net
  const edgePct = (1 - net) * 100
  const slip = net + LIMITS.slippage
  const suspect = 1 - net > LIMITS.suspectEdge
  const notes = [
    tieRisk
      ? "NFL moneyline tie is an unhedged risk. A tie is not booked as a covered $1."
      : "No draw in this league's winner market. Still not a sure payout: one leg can miss.",
    suspect ? "Edge over 8¢ a pair is treated as a bad match, not an opportunity." : "",
    status === "review" ? reason : "Sport, league, event date, start, and both teams agree.",
    "Asks are public quotes. Fees use 0.07×p×(1−p) on Kalshi, rounded up, and the Polymarket taker schedule.",
  ].filter(Boolean)
  return {
    id: `${pg.id}|${kg.id}|${best.a.market}|${best.b.market}`,
    sample: false,
    title: pg.title || kg.title,
    league: pg.league || "",
    sport: pg.sport || "",
    eventDate: pg.eventDate || "",
    start: pg.startMs ? new Date(pg.startMs).toISOString() : null,
    status: tieRisk || suspect ? "review" : status,
    tieRisk,
    suspect,
    note: notes.join(" "),
    legA: best.a,
    legB: best.b,
    contracts: best.n,
    stakeKalshi: round2(best.stakeK),
    stakePm: round2(best.stakeP),
    feeKalshi: best.feeK,
    feePm: best.feeP,
    cost: round2(cost),
    edgePct,
    netPerPair: net,
    edgeAfterSlipPct: (1 - slip) * 100,
  }
}

function round2(n: number): number {
  return Math.round(n * 100) / 100
}

function pmGame(event: Record<string, unknown>): DeskGame | null {
  const slug = String(event.slug || "")
  const league = leagueBySlug(slug)
  const sport = sportOf(league)
  const markets = (event.markets as Record<string, unknown>[]) || []
  const wins = markets.filter((m) => {
    const kind = String(m.sportsMarketType || "")
    return kind.endsWith("_winner") && m.marketType === "moneyline" && m.active !== false && !m.closed
  })
  if (wins.length !== 1) return null
  const m = wins[0]
  const sides = ((m.marketSides as Record<string, unknown>[]) || []).filter((s) => s.team)
  if (sides.length !== 2) return null
  const ordered = [...sides].sort((a, b) => Number(Boolean(b.long)) - Number(Boolean(a.long)))
  const yesAsk = quoteNum(m.bestAskQuote) ?? lastPrice(m.outcomePrices)
  const bid = quoteNum(m.bestBidQuote)
  const noAsk = bid == null ? null : round4(1 - bid)
  const teams: Side[] = ordered.map((s) => {
    const team = s.team as Record<string, unknown>
    const names = [team.name, team.safeName, team.alias].map((x) => String(x || "")).filter(Boolean)
    return { names, market: String(m.slug || slug), yesAsk, noAsk }
  })
  const startRaw = m.gameStartTime || event.startTime
  const startMs = startRaw ? Date.parse(String(startRaw)) : null
  const title = String(event.title || "")
  const texts = [title, slug, ...teams.flatMap((t) => t.names)]
  return {
    venue: "pm",
    id: slug,
    title,
    league,
    sport,
    eventDate: slugEventDate(slug),
    startMs: Number.isFinite(startMs) ? startMs : null,
    teams,
    womens: looksWomens(texts) || /(?:^|-)w(?:cbb|nba|t20)/i.test(slug),
  }
}

function kalshiGame(event: Record<string, unknown>): DeskGame | null {
  const series = String(event.series_ticker || String(event.event_ticker || "").split("-")[0])
  const league = leagueByKalshi(series)
  const sport = sportOf(league)
  const markets = ((event.markets as Record<string, unknown>[]) || []).filter((m) =>
    ["active", "open"].includes(String(m.status || "")),
  )
  const isTie = (m: Record<string, unknown>) => {
    const tail = String(m.ticker || "").split("-").pop()?.toUpperCase()
    const sub = String(m.yes_sub_title || "").trim().toLowerCase()
    return tail === "TIE" || tail === "DRAW" || sub === "tie" || sub === "draw"
  }
  const teamsMk = markets.filter((m) => !isTie(m))
  if (teamsMk.length !== 2) return null
  const teams: Side[] = teamsMk.map((m) => ({
    names: [String(m.yes_sub_title || "")].filter(Boolean),
    market: String(m.ticker || ""),
    yesAsk: dollarAsk(m, "yes"),
    noAsk: dollarAsk(m, "no"),
  }))
  const rules = String(teamsMk[0].rules_primary || "")
  const startMs = kalshiStart(rules, teamsMk[0])
  const id = String(event.event_ticker || "")
  const title = String(event.title || id)
  return {
    venue: "kalshi",
    id,
    title,
    league,
    sport,
    eventDate: tickerEventDate(id),
    startMs,
    teams,
    womens: looksWomens([title, id, ...teams.flatMap((t) => t.names)]),
  }
}

function kalshiStart(rules: string, market: Record<string, unknown>): number | null {
  const m = /scheduled for ([A-Z][a-z]{2} \d{1,2}, \d{4}) at (\d{1,2}:\d{2} [AP]M) (E[SD]T)/.exec(rules)
  if (m) {
    const zone = m[3] === "EDT" ? "GMT-0400" : "GMT-0500"
    const ms = Date.parse(`${m[1]} ${m[2]} ${zone}`)
    if (Number.isFinite(ms)) return ms
  }
  const exp = market.expected_expiration_time || market.expiration_time
  if (exp) {
    const ms = Date.parse(String(exp))
    if (Number.isFinite(ms)) return ms - 3 * 3600_000
  }
  return null
}

function dollarAsk(m: Record<string, unknown>, side: "yes" | "no"): number | null {
  const raw = m[`${side}_ask_dollars`]
  if (raw != null && raw !== "") {
    const n = Number(raw)
    if (Number.isFinite(n) && n > 0 && n < 1) return n
  }
  return null
}

function quoteNum(q: unknown): number | null {
  if (q == null) return null
  const v = typeof q === "object" && q && "value" in q ? (q as { value: unknown }).value : q
  const n = Number(v)
  if (!Number.isFinite(n) || n <= 0 || n >= 1) return null
  return n
}

function lastPrice(px: unknown): number | null {
  if (!Array.isArray(px) || !px.length) return null
  return quoteNum(px[px.length - 1])
}

function round4(n: number): number {
  return Math.round(n * 10000) / 10000
}

async function polymarketEvents(min: string, max: string, signal: AbortSignal): Promise<Record<string, unknown>[]> {
  const out: Record<string, unknown>[] = []
  const seen = new Set<string>()
  for (let page = 0; page < 2; page++) {
    if (signal.aborted) break
    const url = `${PM}/v1/events?${new URLSearchParams({
      active: "true",
      closed: "false",
      categories: "sports",
      limit: "100",
      offset: String(page * 100),
      startTimeMin: min,
      startTimeMax: max,
    })}`
    const data = await getJson(url, signal)
    const events = (data.events as Record<string, unknown>[]) || []
    let fresh = 0
    for (const e of events) {
      const slug = String(e.slug || "")
      if (!slug || seen.has(slug)) continue
      seen.add(slug)
      fresh += 1
      const prefix = slug.split("-")[0]
      if (["nba", "nfl", "cfb", "cbb"].includes(prefix)) out.push(e)
    }
    if (events.length < 100 || fresh === 0) break
  }
  return out
}

async function loadKalshiEvents(signal: AbortSignal): Promise<Record<string, unknown>[]> {
  const series = ["KXNFLGAME", "KXNCAAFGAME", "KXNBAGAME", "KXNCAAMBGAME"]
  const pages = await Promise.all(series.map((s) => loadKalshiSeries(s, signal)))
  return pages.flat()
}

async function loadKalshiSeries(series: string, signal: AbortSignal): Promise<Record<string, unknown>[]> {
  const out: Record<string, unknown>[] = []
  let cursor = ""
  for (let page = 0; page < 2; page++) {
    if (signal.aborted) break
    const params = new URLSearchParams({
      series_ticker: series,
      status: "open",
      with_nested_markets: "true",
      limit: "200",
    })
    if (cursor) params.set("cursor", cursor)
    const data = await getJson(`${KALSHI}/events?${params}`, signal)
    for (const e of (data.events as Record<string, unknown>[]) || []) {
      e.series_ticker = e.series_ticker || series
      out.push(e)
    }
    cursor = String(data.cursor || "")
    if (!cursor) break
  }
  return out
}

async function getJson(url: string, signal: AbortSignal): Promise<Record<string, unknown>> {
  let last = "Book request failed"
  for (let i = 0; i < 2; i++) {
    if (signal.aborted) throw new Error("Scan stopped")
    const r = await fetch(url, {
      headers: { accept: "application/json", "user-agent": "arb-desk/0.1" },
      signal,
    })
    if (r.status === 429) {
      last = "The public books rate-limited this scan."
      await sleep(250)
      continue
    }
    if (!r.ok) throw new Error(`Book request failed (${r.status})`)
    return (await r.json()) as Record<string, unknown>
  }
  throw new Error(last)
}

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms))
}

function sampleBoard(): Board {
  const nba = exampleRow({
    id: "sample-nba",
    title: "Washington Wizards vs Miami Heat",
    league: "nba",
    sport: "basketball",
    eventDate: "2026-12-03",
    tieRisk: false,
    priceA: 0.46,
    priceB: 0.5,
    legA: { venue: "Kalshi", team: "Washington", market: "KXNBAGAME-26DEC03WASMIA-WAS", side: "YES", price: 0.46 },
    legB: { venue: "Polymarket", team: "Miami Heat", market: "aec-nba-was-mia-2026-12-03", side: "NO", price: 0.5 },
    note: "Example only, not a live quote. No draw in this market. One leg can still miss, so this is not a sure payout.",
  })
  const nfl = exampleRow({
    id: "sample-nfl",
    title: "Kansas City Chiefs vs Los Angeles Rams",
    league: "nfl",
    sport: "football",
    eventDate: "2026-12-03",
    tieRisk: true,
    priceA: 0.48,
    priceB: 0.49,
    legA: { venue: "Kalshi", team: "Kansas City", market: "KXNFLGAME-26DEC03KCLAR-KC", side: "YES", price: 0.48 },
    legB: { venue: "Polymarket", team: "Los Angeles Rams", market: "aec-nfl-kc-lar-2026-12-03", side: "NO", price: 0.49 },
    note: "Example only. NFL moneyline tie is an unhedged risk. Do not treat a tie as a covered $1.",
  })
  return {
    fetchedAt: new Date().toISOString(),
    source: "sample",
    warning: null,
    matched: [nba, nfl],
    ev: [sampleEv()],
    blocked: [
      {
        id: "sample-block",
        title: "Boston Celtics vs Boston Bruins",
        reason: "Blocked: same city name, different sports (basketball vs hockey) and not the same event.",
      },
    ],
    counts: { polymarket: 0, kalshi: 0, matched: 2, rejected: 1, hiddenNegative: 0, evShown: 1, evHidden: 0 },
  }
}

function sampleEv(): EvLeg {
  const q = thorpQuote(0.62, 0.58, 0.66, 0.46, KALSHI_RATE, 1)
  if (!q) throw new Error("sample handicap")
  return {
    id: "sample-ev",
    sample: true,
    title: "Washington Wizards vs Miami Heat",
    league: "nba",
    sport: "basketball",
    eventDate: "2026-12-03",
    start: null,
    tieRisk: false,
    suspect: false,
    tradable: q.ev >= EV_MIN && q.evLow > 0,
    venue: "Kalshi",
    team: "Washington",
    side: "YES",
    market: "KXNBAGAME-26DEC03WASMIA-WAS",
    price: 0.46,
    fee: q.fee,
    cost: q.cost,
    fair: 0.62,
    fairLow: 0.58,
    fairHigh: 0.66,
    fairSource: "Polymarket",
    payout: q.payout,
    evPct: q.ev * 100,
    evLowPct: q.evLow * 100,
    evHighPct: q.evHigh * 100,
    breakEven: q.breakEven,
    note: "Example only, not a live quote. Fair 62% is a stand-in midpoint. EV is expected profit as a percent of stake. Not a promise.",
  }
}

function exampleRow(input: {
  id: string
  title: string
  league: string
  sport: string
  eventDate: string
  tieRisk: boolean
  priceA: number
  priceB: number
  legA: LegQuote
  legB: LegQuote
  note: string
}): BoardRow {
  const n = contractsForBudget(input.priceA, input.priceB)
  const q = pairQuote(n, input.priceA, input.priceB)
  const net = q.cost / n
  return {
    id: input.id,
    sample: true,
    title: input.title,
    league: input.league,
    sport: input.sport,
    eventDate: input.eventDate,
    start: null,
    status: input.tieRisk ? "review" : "matched",
    tieRisk: input.tieRisk,
    suspect: 1 - net > LIMITS.suspectEdge,
    note: input.note,
    legA: input.legA,
    legB: input.legB,
    contracts: n,
    stakeKalshi: round2(q.stakeA),
    stakePm: round2(q.stakeB),
    feeKalshi: q.feeA,
    feePm: q.feeB,
    cost: round2(q.cost),
    edgePct: q.edgePct,
    netPerPair: net,
    edgeAfterSlipPct: (1 - (net + LIMITS.slippage)) * 100,
  }
}
