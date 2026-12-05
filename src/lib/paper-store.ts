import { create } from "zustand"
import { persist } from "zustand/middleware"
import { LIMITS } from "./arb-math"
import type { BoardRow, EvLeg } from "./scan.server"

export type PaperRow = {
  id: string
  sample: boolean
  openedAt: string
  game: string
  league: string
  eventDate: string
  tieRisk: boolean
  kind: "arb" | "ev"
  legA: string
  legB: string
  contracts: number
  stakeKalshi: number
  stakePm: number
  cost: number
  status: "open" | "settled" | "check"
  result: string
  pnl: number | null
}

type SettleInput = {
  result: "A" | "B" | "tie" | "void"
  kalshiPay: number | null
  pmPay: number | null
}

type PaperState = {
  mode: "paper" | "live"
  killed: boolean
  arbTrader: boolean
  evTrader: boolean
  rows: PaperRow[]
  setMode: (mode: "paper" | "live") => void
  setKilled: (killed: boolean) => void
  setArbTrader: (on: boolean) => void
  setEvTrader: (on: boolean) => void
  logPaper: (row: BoardRow) => { ok: boolean; reason: string }
  logEv: (leg: EvLeg) => { ok: boolean; reason: string }
  settle: (id: string, input: SettleInput) => void
  clearSamples: () => void
  seedIfEmpty: () => void
}

function dayKey(iso: string) {
  return iso.slice(0, 10)
}

function seedRows(): PaperRow[] {
  return [
    {
      id: "sample-open",
      sample: true,
      openedAt: "2026-12-03T22:10:00.000Z",
      game: "Washington Wizards vs Miami Heat",
      league: "nba",
      eventDate: "2026-12-03",
      tieRisk: false,
      kind: "arb",
      legA: "Kalshi YES Washington @ 46¢",
      legB: "Polymarket NO Miami Heat @ 50¢",
      contracts: 10,
      stakeKalshi: 4.78,
      stakePm: 5.05,
      cost: 9.83,
      status: "open",
      result: "",
      pnl: null,
    },
    {
      id: "sample-settled",
      sample: true,
      openedAt: "2026-12-02T18:00:00.000Z",
      game: "Example college game (sample)",
      league: "ncaamb",
      eventDate: "2026-12-02",
      tieRisk: false,
      kind: "arb",
      legA: "Kalshi YES Home @ 40¢",
      legB: "Polymarket NO Away @ 40¢",
      contracts: 8,
      stakeKalshi: 3.34,
      stakePm: 3.26,
      cost: 6.6,
      status: "settled",
      result: "Sample reconciliation: both legs modeled at $1 per pair after a winner. Not a guarantee.",
      pnl: 1.4,
    },
  ]
}

function gate(state: PaperState, _kind: "arb" | "ev"): { ok: false; reason: string } | null {
  if (state.killed) return { ok: false, reason: "Kill switch is on. Both autotraders are stopped." }
  if (state.mode !== "paper") {
    return { ok: false, reason: "Live orders are not sent from this app. Stay on paper to log a fill." }
  }
  return null
}

function commit(
  set: (partial: Partial<PaperState>) => void,
  state: PaperState,
  entry: PaperRow,
): { ok: boolean; reason: string } {
  const open = state.rows.filter((r) => r.status === "open").reduce((s, r) => s + r.cost, 0)
  if (open + entry.cost > LIMITS.maxOpen + 1e-9) {
    return { ok: false, reason: `Open exposure cap is $${LIMITS.maxOpen}. This log would pass it.` }
  }
  const today = new Date().toISOString().slice(0, 10)
  const spent = state.rows.filter((r) => dayKey(r.openedAt) === today).reduce((s, r) => s + r.cost, 0)
  if (spent + entry.cost > LIMITS.dailyCap + 1e-9) {
    return { ok: false, reason: `Daily stake cap is $${LIMITS.dailyCap}.` }
  }
  const lost = state.rows
    .filter((r) => r.status === "settled" && r.pnl != null && dayKey(r.openedAt) === today)
    .reduce((s, r) => s + Math.min(0, r.pnl || 0), 0)
  if (lost <= -LIMITS.dailyLoss) {
    return { ok: false, reason: `Daily loss limit is $${LIMITS.dailyLoss}. No new logs today.` }
  }
  set({ rows: [entry, ...state.rows] })
  return { ok: true, reason: "" }
}

export const usePaper = create<PaperState>()(
  persist(
    (set, get) => ({
      mode: "paper",
      killed: false,
      arbTrader: false,
      evTrader: false,
      rows: [],
      setMode: (mode) => set({ mode }),
      setKilled: (killed) => set({ killed }),
      setArbTrader: (on) => set({ arbTrader: on }),
      setEvTrader: (on) => set({ evTrader: on }),
      seedIfEmpty: () => {
        if (get().rows.length === 0) set({ rows: seedRows() })
      },
      clearSamples: () => set({ rows: get().rows.filter((r) => !r.sample) }),
      logPaper: (row) => {
        const state = get()
        const blocked = gate(state, "arb")
        if (blocked) return blocked
        if (state.rows.some((r) => r.status === "open" && r.kind !== "ev" && r.game === row.title && r.eventDate === row.eventDate)) {
          return { ok: false, reason: "That game is already an open arb paper position." }
        }
        const entry: PaperRow = {
          id: crypto.randomUUID(),
          sample: row.sample,
          openedAt: new Date().toISOString(),
          game: row.title,
          league: row.league,
          eventDate: row.eventDate,
          tieRisk: row.tieRisk,
          kind: "arb",
          legA: `${row.legA.venue} ${row.legA.side} ${row.legA.team} @ ${Math.round(row.legA.price * 100)}¢`,
          legB: `${row.legB.venue} ${row.legB.side} ${row.legB.team} @ ${Math.round(row.legB.price * 100)}¢`,
          contracts: row.contracts,
          stakeKalshi: row.stakeKalshi,
          stakePm: row.stakePm,
          cost: row.cost,
          status: "open",
          result: "",
          pnl: null,
        }
        return commit(set, state, entry)
      },
      logEv: (leg) => {
        const state = get()
        const blocked = gate(state, "ev")
        if (blocked) return blocked
        if (!leg.tradable) return { ok: false, reason: "The EV trader only takes a handicap whose low end is still positive, between 25% and 60% of stake, with no tie." }
        if (state.rows.some((r) => r.status === "open" && r.kind === "ev" && r.game === leg.title && r.legA.includes(leg.team))) {
          return { ok: false, reason: "That handicap is already an open paper position." }
        }
        const stakeKalshi = leg.venue === "Kalshi" ? leg.cost : 0
        const stakePm = leg.venue === "Polymarket" ? leg.cost : 0
        const entry: PaperRow = {
          id: crypto.randomUUID(),
          sample: leg.sample,
          openedAt: new Date().toISOString(),
          game: leg.title,
          league: leg.league,
          eventDate: leg.eventDate,
          tieRisk: leg.tieRisk,
          kind: "ev",
          legA: `${leg.venue} ${leg.side} ${leg.team} @ ${Math.round(leg.price * 100)}¢`,
          legB: `Fair ${(leg.fair * 100).toFixed(1)}% from ${leg.fairSource} midpoint. Not a second fill.`,
          contracts: 1,
          stakeKalshi,
          stakePm,
          cost: leg.cost,
          status: "open",
          result: "",
          pnl: null,
        }
        return commit(set, state, entry)
      },
      settle: (id, input) => {
        set({
          rows: get().rows.map((r) => {
            if (r.id !== id) return r
            const kPay = input.kalshiPay
            const pPay = input.pmPay
            if (r.kind === "ev") {
              if (kPay != null) {
                const pnl = Math.round((r.contracts * kPay - r.cost) * 100) / 100
                return {
                  ...r,
                  status: "settled" as const,
                  pnl,
                  result: `EV handicap reconciled at $${kPay.toFixed(2)} per contract. Not a guarantee.`,
                }
              }
              if (input.result === "tie" || input.result === "void") {
                return {
                  ...r,
                  status: "check" as const,
                  pnl: null,
                  result: input.result === "tie" ? "Tie. Enter the payout before booking P&L." : "Void. Enter the payout before booking P&L.",
                }
              }
              const won = input.result === "A"
              const pnl = Math.round((won ? r.contracts - r.cost : -r.cost) * 100) / 100
              return {
                ...r,
                status: "settled" as const,
                pnl,
                result: won
                  ? "Modeled as the handicap winning at $1. Not a guarantee."
                  : "Modeled as the handicap losing. Stake is the loss. Not a guarantee.",
              }
            }
            if (kPay != null && pPay != null) {
              const pnl = Math.round((r.contracts * (kPay + pPay) - r.cost) * 100) / 100
              return {
                ...r,
                status: "settled" as const,
                pnl,
                result: `Reconciled from Kalshi $${kPay.toFixed(2)} and Polymarket $${pPay.toFixed(2)} per contract. Not a guarantee.`,
              }
            }
            if (input.result === "tie") {
              return {
                ...r,
                status: "check" as const,
                pnl: null,
                result: "Tie is unhedged. Realized P&L stays blank until you enter what each venue paid.",
              }
            }
            if (input.result === "void") {
              return {
                ...r,
                status: "check" as const,
                pnl: null,
                result: "Void. Each venue can pay its own fair price. Check both before booking P&L.",
              }
            }
            if (r.tieRisk) {
              return {
                ...r,
                status: "check" as const,
                pnl: null,
                result: `Winner noted (${input.result === "A" ? "leg A" : "leg B"}). A tie was possible, so this is not booked until both settlements are entered.`,
              }
            }
            const pnl = Math.round((r.contracts - r.cost) * 100) / 100
            return {
              ...r,
              status: "settled" as const,
              pnl,
              result: `Modeled at $1 per pair if both legs settle with ${input.result === "A" ? "leg A" : "leg B"} winning. Not a guarantee.`,
            }
          }),
        })
      },
    }),
    { name: "arb-desk-log", skipHydration: true },
  ),
)
