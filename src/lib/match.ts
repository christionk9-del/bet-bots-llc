import tables from "./league-data.json" with { type: "json" }

export type Tables = typeof tables

const AFFIXES = new Set(
  "fc cf afc sc ac cd ud fk sk bk if sv ssc as rc club the".split(" "),
)
const GENERIC = new Set(
  "city town united real atletico athletic sporting state university college st saint san santa sao new los las north south east west de la el al of and".split(
    " ",
  ),
)

const MONTHS: Record<string, number> = {
  JAN: 1, FEB: 2, MAR: 3, APR: 4, MAY: 5, JUN: 6,
  JUL: 7, AUG: 8, SEP: 9, OCT: 10, NOV: 11, DEC: 12,
}

const WOMENS_RE = /\(w\)|\bwomen'?s?\b|\bladies\b|\bfemenil\b|\bfeminin/i

export type Side = {
  names: string[]
  market: string
  yesAsk: number | null
  noAsk: number | null
}

export type DeskGame = {
  venue: "kalshi" | "pm"
  id: string
  title: string
  league: string | null
  sport: string | null
  eventDate: string | null
  startMs: number | null
  teams: Side[]
  womens: boolean
}

export type Check = { name: string; ok: boolean | null; detail: string }

export type DeskMatch = {
  status: "matched" | "review" | "rejected"
  checks: Check[]
  reason: string
  tieRisk: boolean
  /** kalshi team index for polymarket team 0 and team 1 */
  order: [number, number] | null
}

export function norm(name: string): string {
  const stripped = name
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
  let toks = stripped.replace(/[^a-z0-9]+/g, " ").trim().split(/\s+/).filter(Boolean)
  const kept = toks.filter((t) => !AFFIXES.has(t))
  if (kept.length) toks = kept
  if (toks.length && toks[toks.length - 1] === "st") toks[toks.length - 1] = "state"
  return toks.join(" ")
}

export function tickerEventDate(id: string): string | null {
  const m = /-(\d{2})([A-Z]{3})(\d{2})/.exec(id || "")
  if (!m || !MONTHS[m[2]]) return null
  return padDate(2000 + Number(m[1]), MONTHS[m[2]], Number(m[3]))
}

export function slugEventDate(id: string): string | null {
  const m = /(20\d{2})-(\d{2})-(\d{2})/.exec(id || "")
  if (!m) return null
  return padDate(Number(m[1]), Number(m[2]), Number(m[3]))
}

function padDate(y: number, mo: number, d: number): string | null {
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null
  return `${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`
}

export function leagueByKalshi(series: string): string | null {
  const key = (series || "").toUpperCase()
  for (const [id, row] of Object.entries(tables.leagues)) {
    if (row.kalshi.some((s) => s.toUpperCase() === key)) return id
  }
  return null
}

export function leagueBySlug(slug: string): string | null {
  const prefix = (slug || "").toLowerCase().split("-")[0]
  for (const [id, row] of Object.entries(tables.leagues)) {
    if (row.pm.some((s) => s.toLowerCase() === prefix)) return id
  }
  return null
}

export function sportOf(league: string | null): string | null {
  if (!league) return null
  return tables.leagues[league as keyof typeof tables.leagues]?.sport ?? null
}

export function isWomensLeague(league: string | null): boolean {
  return !!league && (tables.womens as string[]).includes(league)
}

export function looksWomens(texts: string[]): boolean {
  return texts.some((t) => WOMENS_RE.test(t))
}

function canon(table: Record<string, string[]> | undefined, name: string): string | null {
  if (!table) return null
  const n = norm(name)
  for (const [c, aliases] of Object.entries(table)) {
    if (n === c || aliases.includes(n)) return c
  }
  return null
}

export function teamMatch(
  league: string | null,
  pmNames: string[],
  kalshiLabel: string,
): "exact" | "alias" | "partial" | null {
  const k = norm(kalshiLabel)
  const pn = pmNames.map(norm).filter(Boolean)
  if (!k || !pn.length) return null
  const row = league ? tables.leagues[league as keyof typeof tables.leagues] : undefined
  const table = row?.aliases
  if (table && Object.keys(table).length) {
    const kc = canon(table, kalshiLabel)
    const pcs = new Set(pmNames.map((n) => canon(table, n)).filter((x): x is string => !!x))
    return kc && pcs.size === 1 && pcs.has(kc) ? "alias" : null
  }
  if (k === pn[0]) return "exact"
  const kc = canon(tables.globalAliases, kalshiLabel)
  if (kc && pmNames.some((n) => canon(tables.globalAliases, n) === kc)) return "alias"
  if (pn.slice(1).includes(k)) return "alias"
  const kt = new Set(k.split(" "))
  const pt = new Set(pn[0].split(" "))
  const shared = [...kt].filter((t) => pt.has(t))
  const subset = [...kt].every((t) => pt.has(t)) || [...pt].every((t) => kt.has(t))
  if (subset && shared.some((t) => !GENERIC.has(t) && t.length > 2)) return "partial"
  return null
}

export function matchDesk(kg: DeskGame, pg: DeskGame, toleranceHours = 3): DeskMatch {
  const checks: Check[] = []
  const rejected = (name: string, detail: string): DeskMatch => {
    checks.push({ name, ok: false, detail })
    return finish("rejected", checks, false, null)
  }

  if (!kg.sport || !pg.sport) {
    return rejected(
      "sport",
      `unknown sport (kalshi ${kg.sport || "unknown"}, polymarket ${pg.sport || "unknown"}); unknown never matches`,
    )
  }
  if (kg.sport !== pg.sport) {
    return rejected("sport", `kalshi ${kg.sport} vs polymarket ${pg.sport}`)
  }
  checks.push({ name: "sport", ok: true, detail: kg.sport })

  if (!kg.league || !pg.league || kg.league !== pg.league) {
    return rejected("league", `kalshi ${kg.league || "unknown"} vs polymarket ${pg.league || "unknown"}`)
  }
  checks.push({ name: "league", ok: true, detail: kg.league })

  if (kg.womens || pg.womens || isWomensLeague(kg.league)) {
    return rejected("mens_only", "women's game; only men's sports are scanned")
  }

  if (!kg.eventDate || !pg.eventDate) {
    return rejected("event_date", "event date missing")
  }
  if (kg.eventDate !== pg.eventDate) {
    return rejected(
      "event_date",
      `kalshi ${kg.eventDate} vs polymarket ${pg.eventDate}; matching team names do not make these the same event`,
    )
  }
  checks.push({ name: "event_date", ok: true, detail: kg.eventDate })

  if (kg.startMs == null || pg.startMs == null) {
    return rejected("start_time", "start time missing")
  }
  const gap = Math.abs(kg.startMs - pg.startMs) / 3_600_000
  if (gap > toleranceHours) {
    return rejected("start_time", `${gap.toFixed(1)}h apart (limit ${toleranceHours}h)`)
  }
  checks.push({ name: "start_time", ok: true, detail: `${gap.toFixed(1)}h apart` })

  if (kg.teams.length !== 2 || pg.teams.length !== 2) {
    return rejected("teams", "both games need two teams")
  }
  const grid = pg.teams.map((p) => kg.teams.map((k) => teamMatch(kg.league, p.names, k.names[0] || "")))
  let order: [number, number] | null = null
  if (grid[0][0] && grid[1][1] && !grid[0][1] && !grid[1][0]) order = [0, 1]
  else if (grid[0][1] && grid[1][0] && !grid[0][0] && !grid[1][1]) order = [1, 0]
  if (!order) {
    return rejected("teams", "both teams must match on the full name or a curated alias")
  }
  const kinds = [grid[0][order[0]], grid[1][order[1]]]
  const partial = kinds.includes("partial")
  checks.push({
    name: "teams",
    ok: partial ? null : true,
    detail: kinds.join("/"),
  })

  const draw = tables.leagues[kg.league as keyof typeof tables.leagues]?.draw
  let tieRisk = false
  if (draw) {
    tieRisk = true
    checks.push({
      name: "tie_risk",
      ok: null,
      detail:
        "NFL moneyline tie is an unhedged risk and is flagged, not traded live. Do not describe this pair as guaranteed.",
    })
  }

  const status = checks.some((c) => c.ok === false)
    ? "rejected"
    : checks.some((c) => c.ok == null)
      ? "review"
      : "matched"
  return finish(status, checks, tieRisk, order)
}

function finish(
  status: DeskMatch["status"],
  checks: Check[],
  tieRisk: boolean,
  order: [number, number] | null,
): DeskMatch {
  const bad = checks.filter((c) => c.ok === false)
  const soft = checks.filter((c) => c.ok == null)
  const reason =
    [...bad, ...soft].map((c) => `${c.name}: ${c.detail}`).join("; ") || "sport, league, date, start, and both teams agree"
  return { status, checks, reason, tieRisk, order }
}

export function sharedCityTokens(aNames: string[], bNames: string[]): boolean {
  const tok = (names: string[]) => {
    const n = norm(names[0] || "")
    return n.split(" ").filter((t) => t.length > 3 && !GENERIC.has(t))
  }
  const a = new Set(tok(aNames))
  return tok(bNames).some((t) => a.has(t))
}
