import crypto from "node:crypto"

import { LIMITS } from "./arb-math.ts"
import type { BoardRow, EvLeg, LegQuote } from "./scan.server"

const KALSHI = "https://api.elections.kalshi.com"
const PM = "https://api.polymarket.us"

type KalshiConn = { keyId: string; pem: string; balance: number }
type PmConn = { keyId: string; key: crypto.KeyObject; balance: number }
type Store = {
  live: boolean
  kalshi: KalshiConn | null
  polymarket: PmConn | null
  spentDay: string
  spent: number
  seen: Set<string>
}

const globalKey = "__deskLiveAccounts"

function store(): Store {
  const g = globalThis as typeof globalThis & { [globalKey]?: Store }
  if (!g[globalKey]) {
    g[globalKey] = { live: false, kalshi: null, polymarket: null, spentDay: "", spent: 0, seen: new Set() }
  }
  return g[globalKey]
}

export type AccountSnap = {
  connected: boolean
  funded: boolean
  balance: number | null
}

export type SessionSnap = {
  live: boolean
  kalshi: AccountSnap
  polymarket: AccountSnap
}

function snapOne(balance: number | null, connected: boolean): AccountSnap {
  return { connected, funded: connected && (balance || 0) > 0, balance: connected ? balance : null }
}

export function sessionStatus(): SessionSnap {
  const s = store()
  return {
    live: s.live,
    kalshi: snapOne(s.kalshi?.balance ?? null, !!s.kalshi),
    polymarket: snapOne(s.polymarket?.balance ?? null, !!s.polymarket),
  }
}

function fail(reason: string): { ok: false; reason: string; status: SessionSnap } {
  return { ok: false, reason, status: sessionStatus() }
}

export async function connectKalshi(keyId: string, pem: string) {
  const id = keyId.trim()
  const key = pem.includes("\\n") ? pem.replace(/\\n/g, "\n").trim() : pem.trim()
  if (!id || !key.includes("PRIVATE KEY")) return fail("Kalshi needs the key id and the private key from Account settings.")
  if (key.length > 20000) return fail("That key is too large.")
  try {
    crypto.createPrivateKey(key)
  } catch {
    return fail("Kalshi could not read that private key.")
  }
  const probe = { keyId: id, pem: key, balance: 0 }
  try {
    const data = await kalshiRequest(probe, "GET", "/trade-api/v2/portfolio/balance")
    const cents = Number((data as { balance?: unknown }).balance)
    if (!Number.isFinite(cents)) return fail("Kalshi signed in, but the balance did not come back.")
    store().kalshi = { keyId: id, pem: key, balance: cents / 100 }
    return { ok: true as const, reason: "", status: sessionStatus() }
  } catch (err) {
    store().kalshi = null
    return fail(err instanceof Error ? err.message : "Kalshi refused the sign-in.")
  }
}

export async function connectPolymarket(keyId: string, secret: string) {
  const id = keyId.trim()
  const raw = secret.trim()
  if (!id || !raw) return fail("Polymarket needs the key id and secret from polymarket.us/developer.")
  if (raw.length > 5000) return fail("That secret is too large.")
  let key: crypto.KeyObject
  try {
    key = ed25519Key(raw)
  } catch {
    return fail("That Polymarket secret is not a usable Ed25519 key.")
  }
  const probe: PmConn = { keyId: id, key, balance: 0 }
  try {
    const data = await pmRequest(probe, "GET", "/v1/account/balances")
    const row = ((data as { balances?: { buyingPower?: unknown }[] }).balances || [])[0]
    const buying = Number(row?.buyingPower ?? 0)
    if (!Number.isFinite(buying)) return fail("Polymarket signed in, but the balance did not come back.")
    store().polymarket = { keyId: id, key, balance: buying }
    return { ok: true as const, reason: "", status: sessionStatus() }
  } catch (err) {
    store().polymarket = null
    return fail(err instanceof Error ? err.message : "Polymarket refused the sign-in.")
  }
}

export function disconnect(venue: "kalshi" | "polymarket") {
  const s = store()
  s[venue] = null
  if (!s.kalshi?.balance && !s.polymarket?.balance) s.live = false
  return sessionStatus()
}

export function setLive(on: boolean) {
  const s = store()
  if (!on) {
    s.live = false
    return { ok: true as const, reason: "", status: sessionStatus() }
  }
  const funded = (s.kalshi && s.kalshi.balance > 0) || (s.polymarket && s.polymarket.balance > 0)
  if (!funded) return fail("Sign in and fund Kalshi or Polymarket before live mode can send an order.")
  s.live = true
  return { ok: true as const, reason: "", status: sessionStatus() }
}

export async function tradeEv(leg: EvLeg): Promise<{ ok: boolean; detail: string }> {
  if (!store().live) return { ok: false, detail: "Live is off. No order sent." }
  if (leg.sample || leg.tieRisk || leg.suspect || !leg.tradable || leg.evPct <= 0) {
    return { ok: false, detail: "Handicap skipped. No order sent." }
  }
  if (store().seen.has(leg.id)) return { ok: false, detail: "Already sent this handicap." }
  const cost = leg.cost
  if (!canSpend(cost)) return { ok: false, detail: "Daily stake cap reached. No order sent." }
  const venue = leg.venue === "Kalshi" ? store().kalshi : store().polymarket
  if (!venue || venue.balance < cost) return { ok: false, detail: `${leg.venue} is not funded for this stake. No order sent.` }
  const sent =
    leg.venue === "Kalshi"
      ? await sendKalshi(leg.market, leg.side, 1, leg.price)
      : await sendPm(leg.market, leg.side, 1, leg.price)
  if (!sent.ok) return sent
  store().seen.add(leg.id)
  noteSpend(cost)
  return { ok: true, detail: `${leg.venue} order accepted for ${leg.team}. Fill-or-kill. This is not a guaranteed profit.` }
}

export async function tradeArb(row: BoardRow): Promise<{ ok: boolean; detail: string }> {
  const s = store()
  if (!s.live) return { ok: false, detail: "Live is off. No order sent." }
  if (!s.kalshi || !s.polymarket) return { ok: false, detail: "An arb needs both accounts. No order sent." }
  if (row.sample || row.tieRisk || row.suspect || row.status !== "matched" || row.edgePct < 0) {
    return { ok: false, detail: "Pair skipped. No order sent." }
  }
  if (s.seen.has(row.id)) return { ok: false, detail: "Already sent this pair." }
  if (row.cost > LIMITS.maxCost || !canSpend(row.cost)) return { ok: false, detail: "Over the stake cap. No order sent." }
  if (s.kalshi.balance < row.stakeKalshi || s.polymarket.balance < row.stakePm) {
    return { ok: false, detail: "Buying power does not cover both legs. No order sent." }
  }
  const kalshi = row.legA.venue === "Kalshi" ? row.legA : row.legB
  const poly = row.legA.venue === "Polymarket" ? row.legA : row.legB
  const count = Math.max(1, Math.min(row.contracts, LIMITS.maxContracts))
  const first = await sendKalshi(kalshi.market, kalshi.side, count, kalshi.price)
  if (!first.ok) return { ok: false, detail: `Kalshi did not fill. Polymarket was not sent. ${first.detail}` }
  const second = await sendPm(poly.market, poly.side, count, poly.price)
  s.seen.add(row.id)
  noteSpend(row.cost)
  if (!second.ok) {
    return {
      ok: false,
      detail: `Kalshi filled and Polymarket did not. That Kalshi leg is unhedged. ${second.detail}`,
    }
  }
  return { ok: true, detail: `Both arb orders accepted for ${row.title}. A fill is not a guaranteed profit.` }
}

function canSpend(cost: number): boolean {
  const s = store()
  const day = new Date().toISOString().slice(0, 10)
  if (s.spentDay !== day) {
    s.spentDay = day
    s.spent = 0
  }
  return s.spent + cost <= LIMITS.dailyCap + 1e-9
}

function noteSpend(cost: number) {
  const s = store()
  canSpend(0)
  s.spent += cost
}

async function sendKalshi(market: string, side: LegQuote["side"], count: number, price: number) {
  const conn = store().kalshi
  if (!conn) return { ok: false, detail: "Kalshi is signed out." }
  const yes = side === "YES" ? price : 1 - price
  const body = {
    ticker: market,
    side: side === "YES" ? "bid" : "ask",
    count: count.toFixed(2),
    price: yes.toFixed(4),
    time_in_force: "fill_or_kill",
    self_trade_prevention_type: "taker_at_cross",
    client_order_id: crypto.randomUUID(),
  }
  try {
    const data = await kalshiRequest(conn, "POST", "/trade-api/v2/portfolio/events/orders", body)
    const order = (data as { order?: Record<string, unknown> }).order || (data as Record<string, unknown>)
    const filled = Number(order.fill_count_fp ?? order.fill_count ?? 0)
    const status = String(order.status || "")
    if (filled > 0 || status === "executed") {
      conn.balance = Math.max(0, conn.balance - count * price)
      return { ok: true, detail: "Kalshi accepted the order." }
    }
    return { ok: false, detail: "Kalshi did not fill the order." }
  } catch (err) {
    return { ok: false, detail: err instanceof Error ? err.message : "Kalshi order failed." }
  }
}

async function sendPm(slug: string, side: LegQuote["side"], count: number, price: number) {
  const conn = store().polymarket
  if (!conn) return { ok: false, detail: "Polymarket is signed out." }
  const yes = side === "YES" ? price : 1 - price
  const intent = side === "YES" ? "ORDER_INTENT_BUY_LONG" : "ORDER_INTENT_BUY_SHORT"
  const body = {
    marketSlug: slug,
    type: "ORDER_TYPE_LIMIT",
    price: { value: yes.toFixed(4), currency: "USD" },
    quantity: count,
    tif: "TIME_IN_FORCE_FILL_OR_KILL",
    intent,
    manualOrderIndicator: "MANUAL_ORDER_INDICATOR_AUTOMATIC",
    synchronousExecution: true,
  }
  try {
    const data = await pmRequest(conn, "POST", "/v1/orders", body)
    const executions = (data as { executions?: { type?: string; lastShares?: string }[] }).executions || []
    const got = executions.reduce((sum, e) => {
      if (e.type === "EXECUTION_TYPE_FILL" || e.type === "EXECUTION_TYPE_PARTIAL_FILL") {
        return sum + Number(e.lastShares || 0)
      }
      return sum
    }, 0)
    const cum = Number((data as { order?: { cumQuantity?: unknown } }).order?.cumQuantity || 0)
    if (got > 0 || cum > 0) {
      conn.balance = Math.max(0, conn.balance - count * price)
      return { ok: true, detail: "Polymarket accepted the order." }
    }
    return { ok: false, detail: "Polymarket did not fill the order." }
  } catch (err) {
    return { ok: false, detail: err instanceof Error ? err.message : "Polymarket order failed." }
  }
}

async function kalshiRequest(conn: KalshiConn, method: string, path: string, body?: unknown) {
  const ts = String(Date.now())
  const signature = crypto
    .sign("sha256", Buffer.from(ts + method.toUpperCase() + path), {
      key: conn.pem,
      padding: crypto.constants.RSA_PKCS1_PSS_PADDING,
      saltLength: crypto.constants.RSA_PSS_SALTLEN_DIGEST,
    })
    .toString("base64")
  const response = await fetch(KALSHI + path, {
    method,
    headers: {
      accept: "application/json",
      "content-type": "application/json",
      "KALSHI-ACCESS-KEY": conn.keyId,
      "KALSHI-ACCESS-TIMESTAMP": ts,
      "KALSHI-ACCESS-SIGNATURE": signature,
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(8000),
  })
  const data = (await response.json().catch(() => ({}))) as Record<string, unknown>
  if (!response.ok) throw new Error(venueError("Kalshi", response.status, data))
  return data
}

async function pmRequest(conn: PmConn, method: string, path: string, body?: unknown) {
  const ts = String(Date.now())
  const signature = crypto.sign(null, Buffer.from(`${ts}${method}${path}`), conn.key).toString("base64")
  const response = await fetch(PM + path, {
    method,
    headers: {
      accept: "application/json",
      "content-type": "application/json",
      "X-PM-Access-Key": conn.keyId,
      "X-PM-Timestamp": ts,
      "X-PM-Signature": signature,
      ...(method === "POST" ? { "Idempotency-Key": crypto.randomUUID() } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(8000),
  })
  const data = (await response.json().catch(() => ({}))) as Record<string, unknown>
  if (!response.ok) throw new Error(venueError("Polymarket", response.status, data))
  return data
}

function venueError(venue: string, status: number, data: Record<string, unknown>): string {
  if (status === 401 || status === 403) return `${venue} rejected the key.`
  const msg = typeof data.message === "string" ? data.message.slice(0, 140) : ""
  return msg ? `${venue} returned ${status}: ${msg}` : `${venue} returned ${status}.`
}

function ed25519Key(secret: string): crypto.KeyObject {
  const seed = Buffer.from(secret, "base64").subarray(0, 32)
  if (seed.length < 32) throw new Error("short")
  const pkcs8 = Buffer.concat([Buffer.from("302e020100300506032b657004220420", "hex"), seed])
  return crypto.createPrivateKey({ key: pkcs8, format: "der", type: "pkcs8" })
}
