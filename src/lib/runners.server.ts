import { scanBoard, type Board, type EvLeg } from "./scan.server"
import { sessionStatus, tradeArb, tradeEv } from "./live-session.server"

export type SystemName = "kalshi" | "polymarket"

export type RunnerAction = {
  id: string
  at: string
  system: SystemName
  title: string
  team: string
  detail: string
  cost: number
  live: boolean
  leg: EvLeg | null
}

type Slot = {
  on: boolean
  scanning: boolean
  lastAt: string | null
  lastNote: string
  seen: Set<string>
  actions: RunnerAction[]
  timer: ReturnType<typeof setTimeout> | null
}

type RunState = {
  started: boolean
  kalshi: Slot
  polymarket: Slot
}

const globalKey = "__deskRunners"

function emptySlot(): Slot {
  return {
    on: false,
    scanning: false,
    lastAt: null,
    lastNote: "Off",
    seen: new Set(),
    actions: [],
    timer: null,
  }
}

function boot(): RunState {
  const g = globalThis as typeof globalThis & { [globalKey]?: RunState }
  if (!g[globalKey]) {
    g[globalKey] = { started: false, kalshi: emptySlot(), polymarket: emptySlot() }
  }
  return g[globalKey]
}

let scanInflight: Promise<Board> | null = null

function sharedScan(): Promise<Board> {
  if (!scanInflight) {
    scanInflight = scanBoard().finally(() => {
      scanInflight = null
    })
  }
  return scanInflight
}

function view(name: SystemName) {
  const slot = boot()[name]
  return {
    on: slot.on,
    scanning: slot.scanning,
    lastAt: slot.lastAt,
    lastNote: slot.lastNote,
    actions: slot.actions.slice(0, 8),
  }
}

export function runnerStatus() {
  return { kalshi: view("kalshi"), polymarket: view("polymarket") }
}

function queue(name: SystemName, ms: number) {
  const slot = boot()[name]
  if (slot.timer) clearTimeout(slot.timer)
  slot.timer = setTimeout(() => {
    void tick(name)
  }, ms)
}

export function setRunner(name: SystemName, on: boolean) {
  const slot = boot()[name]
  slot.on = on
  if (slot.timer) clearTimeout(slot.timer)
  slot.timer = null
  if (!on) {
    slot.scanning = false
    slot.lastNote = "Off. This venue's paper scan is stopped. No order is sent."
    return runnerStatus()
  }
  slot.lastNote = "On. Starting a paper scan. No order is sent."
  queue(name, 250)
  return runnerStatus()
}

export function stopAll() {
  setRunner("kalshi", false)
  setRunner("polymarket", false)
  return runnerStatus()
}

export function ensureRunning() {
  const state = boot()
  if (!state.started) {
    state.started = true
    setRunner("kalshi", true)
    setRunner("polymarket", true)
  }
  return runnerStatus()
}

async function tick(name: SystemName) {
  const slot = boot()[name]
  slot.timer = null
  if (!slot.on || slot.scanning) {
    if (slot.on) queue(name, 5000)
    return
  }
  slot.scanning = true
  slot.lastNote = "Scanning the public book."
  try {
    const board = await sharedScan()
    const venue = name === "kalshi" ? "Kalshi" : "Polymarket"
    const accounts = sessionStatus()
    const liveVenue = name === "kalshi" ? accounts.kalshi : accounts.polymarket
    const legs = (board.ev || []).filter((leg) => leg.venue === venue && leg.tradable && !leg.sample && leg.evPct > 0)
    if (accounts.live && liveVenue.funded) {
      const leg = legs.find((item) => !slot.seen.has(item.id))
      if (leg) {
        const sent = await tradeEv(leg)
        slot.seen.add(leg.id)
        slot.actions.unshift({
          id: leg.id,
          at: new Date().toISOString(),
          system: name,
          title: leg.title,
          team: leg.team,
          detail: sent.detail,
          cost: leg.cost,
          live: true,
          leg,
        })
      }
      if (name === "kalshi" && boot().polymarket.on && accounts.polymarket.funded) {
        const row = (board.matched || []).find(
          (item) => !item.sample && !item.tieRisk && !item.suspect && item.status === "matched" && item.edgePct >= 0 && !slot.seen.has(item.id),
        )
        if (row) {
          const sent = await tradeArb(row)
          slot.seen.add(row.id)
          slot.actions.unshift({
            id: row.id,
            at: new Date().toISOString(),
            system: name,
            title: row.title,
            team: row.title,
            detail: sent.detail,
            cost: row.cost,
            live: true,
            leg: null,
          })
        }
      }
      slot.actions = slot.actions.slice(0, 20)
      slot.lastAt = new Date().toISOString()
      slot.lastNote = slot.actions[0]?.detail || "Live is on. Nothing cleared the rules on this pass. No order sent."
      return
    }
    let added = 0
    for (const leg of legs) {
      if (slot.seen.has(leg.id) || added >= 3) continue
      slot.seen.add(leg.id)
      added += 1
      slot.actions.unshift({
        id: leg.id,
        at: new Date().toISOString(),
        system: name,
        title: leg.title,
        team: leg.team,
        detail: `${leg.side} ${leg.team} @ ${Math.round(leg.price * 100)}¢ · EV ${leg.evPct.toFixed(1)}% of stake. Paper only.`,
        cost: leg.cost,
        live: false,
        leg,
      })
    }
    slot.actions = slot.actions.slice(0, 20)
    slot.lastAt = new Date().toISOString()
    slot.lastNote = legs.length
      ? `Running. ${legs.length} cleared the rules, ${added} new paper ${added === 1 ? "fill" : "fills"}. No order sent.`
      : board.warning || "Running. Nothing cleared the rules on this pass. No order sent."
  } catch (err) {
    slot.lastAt = new Date().toISOString()
    slot.lastNote = err instanceof Error ? err.message : "Scan failed"
  } finally {
    slot.scanning = false
    if (slot.on) queue(name, 30_000)
  }
}
