import { useEffect, useState } from "react"
import * as Dialog from "@radix-ui/react-dialog"
import * as Switch from "@radix-ui/react-switch"
import { RefreshCw, ShieldAlert } from "lucide-react"
import { LIMITS } from "@/lib/arb-math"
import { getBoard } from "@/lib/board.functions"
import { connectKalshi, connectPolymarket, disconnectVenue, setLiveArmed } from "@/lib/live.functions"
import { getRunners, setRunner, stopRunners } from "@/lib/runner.functions"
import { usePaper, type PaperRow } from "@/lib/paper-store"
import type { Board, BoardRow, EvLeg } from "@/lib/scan.server"

function money(n: number) {
  const sign = n < 0 ? "-" : ""
  return `${sign}$${Math.abs(n).toFixed(2)}`
}

function pct(n: number) {
  const sign = n > 0 ? "+" : ""
  return `${sign}${n.toFixed(2)}%`
}

function cents(n: number) {
  return `${Math.round(n * 100)}¢`
}

function when(iso: string | null) {
  if (!iso) return "time not listed"
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return "time not listed"
  return d.toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })
}

export function Desk() {
  const [board, setBoard] = useState<Board | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [ready, setReady] = useState(false)
  const [liveOpen, setLiveOpen] = useState(false)
  const [phrase, setPhrase] = useState("")
  const [signIn, setSignIn] = useState<"kalshi" | "polymarket" | null>(null)
  const [settleId, setSettleId] = useState<string | null>(null)
  const [runners, setRunners] = useState<Awaited<ReturnType<typeof getRunners>> | null>(null)
  const applied = useState(() => new Set<string>())[0]

  const mode = usePaper((s) => s.mode)
  const killed = usePaper((s) => s.killed)
  const rows = usePaper((s) => s.rows)
  const setMode = usePaper((s) => s.setMode)
  const setKilled = usePaper((s) => s.setKilled)
  const logPaper = usePaper((s) => s.logPaper)
  const logEv = usePaper((s) => s.logEv)
  const seedIfEmpty = usePaper((s) => s.seedIfEmpty)
  const clearSamples = usePaper((s) => s.clearSamples)

  useEffect(() => {
    let cancel = false
    void (async () => {
      await usePaper.persist.rehydrate()
      if (cancel) return
      usePaper.getState().seedIfEmpty()
      setReady(true)
    })()
    return () => {
      cancel = true
    }
  }, [seedIfEmpty])

  async function load() {
    setLoading(true)
    setLoadError(null)
    try {
      setBoard(await getBoard())
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : "The scan did not finish")
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void load()
  }, [])

  useEffect(() => {
    if (!ready) return
    let cancel = false
    async function pull() {
      try {
        const next = await getRunners()
        if (cancel) return
        setRunners(next)
        if (usePaper.getState().killed || usePaper.getState().mode !== "paper") return
        for (const action of [...next.kalshi.actions, ...next.polymarket.actions]) {
          if (applied.has(action.id)) continue
          applied.add(action.id)
          if (action.live) {
            setNotice(action.detail)
            continue
          }
          if (!action.leg) continue
          const res = usePaper.getState().logEv(action.leg)
          if (!res.ok && res.reason) setNotice(res.reason)
        }
      } catch {
        if (!cancel) setNotice("The autotraders did not answer. The switches will try again.")
      }
    }
    void pull()
    const timer = setInterval(() => void pull(), 8000)
    return () => {
      cancel = true
      clearInterval(timer)
    }
  }, [ready, applied])

  async function toggleRunner(name: "kalshi" | "polymarket", on: boolean) {
    if (killed && on) return
    const next = await setRunner({ data: { name, on } })
    setRunners(next)
  }

  const openRows = rows.filter((r) => r.status === "open")
  const settled = rows.filter((r) => r.status === "settled")
  const checks = rows.filter((r) => r.status === "check")
  const realized = settled.reduce((s, r) => s + (r.pnl || 0), 0)
  const openStake = openRows.reduce((s, r) => s + r.cost, 0)

  function onLog(row: BoardRow) {
    const res = logPaper(row)
    setNotice(res.ok ? `Paper log added for ${row.title}. No order was sent.` : res.reason)
  }

  function onLogEv(leg: EvLeg) {
    const res = logEv(leg)
    setNotice(res.ok ? `Paper handicap logged for ${leg.team}. No order was sent.` : res.reason)
  }

  return (
    <main className="mx-auto min-h-screen max-w-5xl px-4 py-5 pb-16">
      <div className="grid grid-cols-2 gap-2">
        <button
          type="button"
          onClick={() => setSignIn("kalshi")}
          className="h-11 rounded-full border border-line bg-surface px-3 text-sm font-medium"
        >
          {runners?.accounts.kalshi.connected
            ? `Kalshi ${money(runners.accounts.kalshi.balance || 0)}`
            : "Sign in to Kalshi"}
        </button>
        <button
          type="button"
          onClick={() => setSignIn("polymarket")}
          className="h-11 rounded-full border border-line bg-surface px-3 text-sm font-medium"
        >
          {runners?.accounts.polymarket.connected
            ? `Polymarket ${money(runners.accounts.polymarket.balance || 0)}`
            : "Sign in to Polymarket"}
        </button>
      </div>
      <header className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <p className="font-mono text-xs tracking-widest text-accent">KALSHI × POLYMARKET</p>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight">Arb desk</h1>
          <p className="mt-1 max-w-xl text-sm leading-relaxed text-muted">
            Arb is a locked pair after fees. EV is a handicap: fair probability from the other book, times the payout, minus one. Nothing here is guaranteed.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          className="inline-flex h-11 shrink-0 items-center gap-2 rounded-full border border-line bg-surface px-3 text-sm"
        >
          <RefreshCw className={`size-4 ${loading ? "animate-spin" : ""}`} aria-hidden="true" />
          Refresh
        </button>
      </header>

      <section className="mt-4 rounded-card border border-line bg-surface p-3">
        <div className="flex items-center gap-2 text-sm font-medium">
          <ShieldAlert className="size-4 text-accent" aria-hidden="true" />
          Limits stay where the bot set them
        </div>
        <dl className="mt-2 grid grid-cols-2 gap-2 font-mono text-xs text-muted sm:grid-cols-4">
          <div><dt>Per arb</dt><dd className="text-fg">${LIMITS.maxCost}</dd></div>
          <div><dt>Open exposure</dt><dd className="text-fg">${openStake.toFixed(0)} / ${LIMITS.maxOpen}</dd></div>
          <div><dt>Daily stake</dt><dd className="text-fg">${LIMITS.dailyCap}</dd></div>
          <div><dt>Daily loss stop</dt><dd className="text-fg">${LIMITS.dailyLoss}</dd></div>
        </dl>
        <label className="mt-3 flex min-h-11 items-center justify-between gap-3 text-sm">
          <span>Kill switch {killed ? "on — new paper logs blocked" : "off"}</span>
          <Switch.Root
            checked={killed}
            onCheckedChange={(on) => {
              setKilled(on)
              if (on) {
                void setLiveArmed({ data: { on: false } })
                void stopRunners().then(setRunners)
              }
            }}
            className="h-7 w-12 shrink-0 rounded-full border border-line bg-surface-2 data-[state=checked]:bg-danger"
            aria-label="Kill switch"
          >
            <Switch.Thumb className="block size-5 translate-x-1 rounded-full bg-fg transition-transform data-[state=checked]:translate-x-6" />
          </Switch.Root>
        </label>
      </section>

      <section className="mt-3 rounded-card border border-line bg-surface p-3">
        <h2 className="text-sm font-medium">Autotraders</h2>
        <p className="mt-1 text-sm leading-relaxed text-muted">
          These switches start and stop the paper scans. On means that venue keeps looking. Off means it stops. Neither one sends an order.
        </p>
        <TraderSwitch
          label="Kalshi auto"
          checked={!!runners?.kalshi.on && !killed}
          onCheckedChange={(on) => void toggleRunner("kalshi", on)}
          detail={killed ? "Stopped by the kill switch." : runners?.kalshi.lastNote || "Starting the paper scan."}
        />
        <TraderSwitch
          label="Polymarket auto"
          checked={!!runners?.polymarket.on && !killed}
          onCheckedChange={(on) => void toggleRunner("polymarket", on)}
          detail={killed ? "Stopped by the kill switch." : runners?.polymarket.lastNote || "Starting the paper scan."}
        />
      </section>

      <section className="mt-3 flex flex-col gap-2 rounded-card border border-line bg-surface p-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <p className="text-sm font-medium">{mode === "paper" ? "Paper mode" : "Live armed on this screen only"}</p>
          <p className="text-sm text-muted">
            {mode === "paper"
              ? "Paper until you sign in, fund the account, and arm live."
              : "Live is armed. A switch that is on can send a real order on a funded account. Nothing is guaranteed."}
          </p>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => {
              void setLiveArmed({ data: { on: false } })
              setMode("paper")
            }}
            className={`h-11 rounded-full px-3 text-sm font-medium ${mode === "paper" ? "bg-accent text-bg" : "border border-line"}`}
          >
            Paper
          </button>
          <button
            type="button"
            onClick={() => {
              setPhrase("")
              setLiveOpen(true)
            }}
            className={`h-11 rounded-full px-3 text-sm font-medium ${mode === "live" ? "bg-danger text-bg" : "border border-line"}`}
          >
            Live
          </button>
        </div>
      </section>

      {notice ? <p className="mt-3 text-sm text-muted">{notice}</p> : null}

      <section className="mt-6">
        <div className="flex items-baseline justify-between gap-3">
          <h2 className="text-lg font-semibold">Matched markets</h2>
          <p className="font-mono text-xs text-muted">
            {board
              ? `${board.counts.matched} shown · ${board.counts.hiddenNegative} negative hidden · ${board.counts.rejected} rejected`
              : "scanning"}
          </p>
        </div>
        {loading && !board ? <p className="mt-3 text-sm text-muted">Reading public books…</p> : null}
        {loadError ? <p className="mt-3 text-sm text-danger">{loadError}</p> : null}
        {board?.warning ? <p className="mt-3 text-sm text-muted">{board.warning}</p> : null}
        {board?.source === "sample" ? (
          <p className="mt-2 text-sm text-danger">Live books did not load. The rows below are examples, not quotes.</p>
        ) : null}
        {board?.source === "live" ? (
          <p className="mt-2 text-sm text-muted">A locked pair with negative profit after fees stays off this list.</p>
        ) : null}
        <div className="mt-3 grid gap-3 md:grid-cols-2">
          {(board?.matched || [])
            .filter((row) => board?.source !== "live" || row.edgePct >= 0)
            .slice(0, 24)
            .map((row) => (
            <article key={row.id} className="flex flex-col rounded-card border border-line bg-surface p-3">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="font-mono text-xs uppercase text-muted">
                    {row.league} · {row.eventDate}
                    {row.sample ? " · example" : ""}
                  </p>
                  <h3 className="mt-1 text-base font-medium leading-snug">{row.title}</h3>
                  <p className="text-xs text-muted">{when(row.start)}</p>
                </div>
                <p className={`font-mono text-lg ${row.suspect || row.edgePct <= 0 ? "text-danger" : "text-accent"}`}>
                  {pct(row.edgePct)}
                </p>
              </div>
              <p className="mt-1 text-xs text-muted">Edge after fees, as a percent of a $1 modeled payout. Not a promise.</p>
              <div className="mt-3 space-y-1 font-mono text-sm">
                <p className="flex justify-between gap-2">
                  <span className="truncate">{row.legA.venue} {row.legA.side} {row.legA.team}</span>
                  <span>{cents(row.legA.price)}</span>
                </p>
                <p className="flex justify-between gap-2">
                  <span className="truncate">{row.legB.venue} {row.legB.side} {row.legB.team}</span>
                  <span>{cents(row.legB.price)}</span>
                </p>
              </div>
              <div className="mt-3">
                <div className="flex h-2 overflow-hidden rounded-full bg-surface-2">
                  <div className="bg-accent" style={{ width: `${(row.stakeKalshi / row.cost) * 100}%` }} />
                </div>
                <p className="mt-1 flex justify-between font-mono text-xs text-muted">
                  <span>Kalshi {money(row.stakeKalshi)}</span>
                  <span>{row.contracts} contracts</span>
                  <span>PM {money(row.stakePm)}</span>
                </p>
              </div>
              <p className="mt-2 text-xs leading-relaxed text-muted">
                Fees {money(row.feeKalshi)} + {money(row.feePm)}. Net {cents(row.netPerPair)} a pair.
                After the 0.5¢ slippage allowance: {pct(row.edgeAfterSlipPct)}.
              </p>
              <div className="mt-2 flex flex-wrap gap-1">
                {row.tieRisk ? <span className="rounded-full bg-danger px-2 py-1 text-xs text-bg">Tie unhedged</span> : null}
                {row.suspect ? <span className="rounded-full border border-danger px-2 py-1 text-xs text-danger">Suspect edge</span> : null}
                {row.status === "review" ? <span className="rounded-full border border-line px-2 py-1 text-xs text-muted">Review only</span> : null}
              </div>
              <p className="mt-2 text-xs leading-relaxed text-muted">{row.note}</p>
              <button
                type="button"
                disabled={mode !== "paper" || killed}
                onClick={() => onLog(row)}
                className="mt-3 h-11 rounded-full bg-accent px-3 text-sm font-medium text-bg disabled:opacity-40"
              >
                Log paper fill
              </button>
            </article>
          ))}
        </div>
        {board && board.matched.length > 24 ? (
          <p className="mt-3 text-sm text-muted">
            Showing the 24 highest expected profits after fees. {board.matched.length - 24} more are still non-negative.
          </p>
        ) : null}
      </section>

      <section className="mt-8">
        <div className="flex items-baseline justify-between gap-3">
          <h2 className="text-lg font-semibold">EV handicaps</h2>
          <p className="text-right font-mono text-xs text-muted">
            {board ? `${board.counts.evShown} shown · ${board.counts.evHidden} negative hidden` : "scanning"}
          </p>
        </div>
        <p className="mt-1 text-sm leading-relaxed text-muted">
          Fair probability is the other book's bid/ask midpoint. Cost is the ask plus the taker fee, rounded up. EV = fair × payout − 1, as a percent of stake. Negative EV stays off this list.
        </p>
        <div className="mt-3 grid gap-3 md:grid-cols-2">
          {(board?.ev || [])
            .filter((leg) => board?.source !== "live" || leg.evPct > 0)
            .slice(0, 24)
            .map((leg) => (
              <article key={leg.id} className="flex flex-col rounded-card border border-line bg-surface p-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-mono text-xs uppercase text-muted">
                      {leg.league} · {leg.eventDate}
                      {leg.sample ? " · example" : ""}
                    </p>
                    <h3 className="mt-1 text-base font-medium leading-snug">{leg.title}</h3>
                    <p className="text-xs text-muted">{when(leg.start)}</p>
                  </div>
                  <p className={`font-mono text-lg ${leg.tradable ? "text-accent" : "text-danger"}`}>{pct(leg.evPct)}</p>
                </div>
                <p className="mt-2 font-mono text-sm">
                  {leg.venue} {leg.side} {leg.team} @ {cents(leg.price)}
                </p>
                <p className="mt-1 text-xs leading-relaxed text-muted">
                  Fair {(leg.fair * 100).toFixed(1)}% from {leg.fairSource}. Range {pct(leg.evLowPct)} to {pct(leg.evHighPct)}. Break-even {(leg.breakEven * 100).toFixed(1)}%. Fee {money(leg.fee)}.
                </p>
                <div className="mt-2 flex flex-wrap gap-1">
                  {leg.tradable ? <span className="rounded-full bg-accent px-2 py-1 text-xs text-bg">Trader can take</span> : <span className="rounded-full border border-line px-2 py-1 text-xs text-muted">Pass</span>}
                  {leg.tieRisk ? <span className="rounded-full bg-danger px-2 py-1 text-xs text-bg">Tie unpriced</span> : null}
                  {leg.suspect ? <span className="rounded-full border border-danger px-2 py-1 text-xs text-danger">Suspect</span> : null}
                </div>
                <p className="mt-2 text-xs leading-relaxed text-muted">{leg.note}</p>
                <button
                  type="button"
                  disabled={mode !== "paper" || killed || !leg.tradable}
                  onClick={() => onLogEv(leg)}
                  className="mt-3 h-11 rounded-full bg-accent px-3 text-sm font-medium text-bg disabled:opacity-40"
                >
                  {leg.tradable ? "Log paper handicap" : "Not taken"}
                </button>
              </article>
            ))}
        </div>
      </section>

      {board && board.blocked.length > 0 ? (
        <section className="mt-6">
          <h2 className="text-lg font-semibold">Blocked</h2>
          <p className="mt-1 text-sm text-muted">Same team names are not enough. Sport, league, and event date have to agree.</p>
          <ul className="mt-3 space-y-2">
            {board.blocked.map((b) => (
              <li key={b.id} className="rounded-card border border-line bg-surface px-3 py-2">
                <p className="text-sm font-medium">{b.title}</p>
                <p className="text-xs text-muted">{b.reason}</p>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <section className="mt-8">
        <div className="flex items-end justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold">Paper log</h2>
            <p className="text-sm text-muted">Open, settled, and anything that still needs both venues checked.</p>
          </div>
          {ready && rows.some((r) => r.sample) ? (
            <button type="button" onClick={clearSamples} className="h-11 shrink-0 text-sm text-muted underline">
              Clear samples
            </button>
          ) : null}
        </div>
        <dl className="mt-3 grid grid-cols-3 gap-2 rounded-card border border-line bg-surface p-3 font-mono text-sm">
          <div>
            <dt className="text-xs text-muted">Open</dt>
            <dd>{ready ? openRows.length : "—"}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted">Settled</dt>
            <dd>{ready ? settled.length : "—"}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted">Realized</dt>
            <dd className={realized < 0 ? "text-danger" : "text-accent"}>{ready ? money(realized) : "—"}</dd>
          </div>
        </dl>
        {ready && checks.length > 0 ? (
          <p className="mt-2 text-xs text-muted">{checks.length} still unchecked. A tie or a void is not booked until both payouts are entered.</p>
        ) : null}
        <div className="mt-3 space-y-3">
          {ready && rows.length === 0 ? <p className="text-sm text-muted">No paper fills yet.</p> : null}
          {ready
            ? rows.map((row) => (
                <LogCard key={row.id} row={row} onSettle={() => setSettleId(row.id)} />
              ))
            : null}
        </div>
      </section>

      <LiveDialog
        open={liveOpen}
        phrase={phrase}
        onPhrase={setPhrase}
        onClose={() => setLiveOpen(false)}
        onConfirm={() => {
          if (phrase.trim() !== "LIVE") return
          void setLiveArmed({ data: { on: true } }).then((res) => {
            if (!res.ok) {
              setNotice(res.reason)
              return
            }
            setMode("live")
            setLiveOpen(false)
            setRunners((prev) => (prev ? { ...prev, accounts: res.status } : prev))
            setNotice("Live is armed. An on switch can send a real order. A fill is not a guaranteed profit.")
          })
        }}
      />
      <SignInDialog
        venue={signIn}
        connected={
          signIn === "kalshi" ? !!runners?.accounts.kalshi.connected : signIn === "polymarket" ? !!runners?.accounts.polymarket.connected : false
        }
        balance={
          signIn === "kalshi" ? runners?.accounts.kalshi.balance || 0 : signIn === "polymarket" ? runners?.accounts.polymarket.balance || 0 : 0
        }
        onClose={() => setSignIn(null)}
        onStatus={(status) => setRunners((prev) => (prev ? { ...prev, accounts: status } : prev))}
      />
      <SettleDialog
        row={rows.find((r) => r.id === settleId) || null}
        onClose={() => setSettleId(null)}
      />
    </main>
  )
}

function TraderSwitch({
  label,
  detail,
  checked,
  onCheckedChange,
}: {
  label: string
  detail: string
  checked: boolean
  onCheckedChange: (on: boolean) => void
}) {
  return (
    <div className="mt-3 border-t border-line pt-3">
      <label className="flex min-h-11 items-center justify-between gap-3">
        <span className="text-sm font-medium">{label}</span>
        <Switch.Root
          checked={checked}
          onCheckedChange={onCheckedChange}
          className="h-7 w-12 shrink-0 rounded-full border border-line bg-surface-2 data-[state=checked]:bg-accent"
          aria-label={label}
        >
          <Switch.Thumb className="block size-5 translate-x-1 rounded-full bg-fg transition-transform data-[state=checked]:translate-x-6" />
        </Switch.Root>
      </label>
      <p className="mt-1 text-sm leading-relaxed text-muted">{detail}</p>
    </div>
  )
}

function LogCard({ row, onSettle }: { row: PaperRow; onSettle: () => void }) {
  return (
    <article className="rounded-card border border-line bg-surface p-3">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="font-mono text-xs uppercase text-muted">
            {row.status}
            {row.kind === "ev" ? " · ev" : " · arb"}
            {row.sample ? " · sample" : ""}
            {row.tieRisk ? " · tie risk" : ""} · {row.eventDate}
          </p>
          <h3 className="mt-1 text-sm font-medium">{row.game}</h3>
        </div>
        <p className="font-mono text-sm">
          {row.pnl == null ? "open" : <span className={row.pnl < 0 ? "text-danger" : "text-accent"}>{money(row.pnl)}</span>}
        </p>
      </div>
      <p className="mt-2 font-mono text-xs text-muted">{row.legA}</p>
      <p className="font-mono text-xs text-muted">{row.legB}</p>
      <p className="mt-2 text-xs text-muted">
        {row.contracts} contracts · Kalshi {money(row.stakeKalshi)} · Polymarket {money(row.stakePm)} · cost {money(row.cost)}
      </p>
      {row.result ? <p className="mt-2 text-xs leading-relaxed text-muted">{row.result}</p> : null}
      <button type="button" onClick={onSettle} className="mt-3 h-11 rounded-full border border-line px-3 text-sm">
        Reconcile settlement
      </button>
    </article>
  )
}

function SignInDialog({
  venue,
  connected,
  balance,
  onClose,
  onStatus,
}: {
  venue: "kalshi" | "polymarket" | null
  connected: boolean
  balance: number
  onClose: () => void
  onStatus: (status: Awaited<ReturnType<typeof connectKalshi>>["status"]) => void
}) {
  const [keyId, setKeyId] = useState("")
  const [secret, setSecret] = useState("")
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const label = venue === "polymarket" ? "Polymarket" : "Kalshi"

  useEffect(() => {
    setKeyId("")
    setSecret("")
    setError(null)
    setBusy(false)
  }, [venue])

  async function submit() {
    if (!venue) return
    setBusy(true)
    setError(null)
    const res =
      venue === "kalshi"
        ? await connectKalshi({ data: { keyId, pem: secret } })
        : await connectPolymarket({ data: { keyId, secret } })
    setSecret("")
    setBusy(false)
    if (!res.ok) {
      setError(res.reason)
      return
    }
    onStatus(res.status)
    onClose()
  }

  async function signOut() {
    if (!venue) return
    const status = await disconnectVenue({ data: { venue } })
    onStatus(status)
    onClose()
  }

  return (
    <Dialog.Root open={venue != null} onOpenChange={(open) => !open && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 bg-bg/80" />
        <Dialog.Content className="fixed inset-x-4 top-16 z-10 mx-auto max-w-md rounded-card border border-line bg-surface p-4">
          <Dialog.Title className="text-lg font-semibold">{label}</Dialog.Title>
          <Dialog.Description className="mt-2 text-sm leading-relaxed text-muted">
            {connected
              ? `Connected. Buying power ${money(balance)}. A zero balance cannot send a live order.`
              : venue === "kalshi"
                ? "Paste the key id and private key from Kalshi Account settings. The key stays in server memory until you sign out. It is not saved or logged."
                : "Paste the key id and secret from polymarket.us/developer. The secret stays in server memory until you sign out. It is not saved or logged."}
          </Dialog.Description>
          {connected ? (
            <button type="button" onClick={() => void signOut()} className="mt-3 h-11 w-full rounded-full border border-line text-sm">
              Sign out
            </button>
          ) : (
            <form
              onSubmit={(event) => {
                event.preventDefault()
                void submit()
              }}
            >
              <label className="mt-3 block text-xs text-muted" htmlFor="venue-key">
                Key id
              </label>
              <input
                id="venue-key"
                value={keyId}
                onChange={(event) => setKeyId(event.target.value)}
                autoComplete="off"
                className="mt-1 h-11 w-full rounded-lg border border-line bg-bg px-3 font-mono text-sm"
              />
              <label className="mt-3 block text-xs text-muted" htmlFor="venue-secret">
                {venue === "kalshi" ? "Private key" : "Secret"}
              </label>
              {venue === "kalshi" ? (
                <textarea
                  id="venue-secret"
                  value={secret}
                  onChange={(event) => setSecret(event.target.value)}
                  autoComplete="off"
                  rows={5}
                  className="mt-1 w-full rounded-lg border border-line bg-bg px-3 py-2 font-mono text-xs"
                />
              ) : (
                <input
                  id="venue-secret"
                  type="password"
                  value={secret}
                  onChange={(event) => setSecret(event.target.value)}
                  autoComplete="off"
                  className="mt-1 h-11 w-full rounded-lg border border-line bg-bg px-3 font-mono text-sm"
                />
              )}
              {error ? <p className="mt-2 text-sm text-danger">{error}</p> : null}
              <button type="submit" disabled={busy} className="mt-3 h-11 w-full rounded-full bg-accent text-sm font-medium text-bg disabled:opacity-40">
                {busy ? "Checking" : "Connect"}
              </button>
            </form>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

function LiveDialog({
  open,
  phrase,
  onPhrase,
  onClose,
  onConfirm,
}: {
  open: boolean
  phrase: string
  onPhrase: (v: string) => void
  onClose: () => void
  onConfirm: () => void
}) {
  return (
    <Dialog.Root open={open} onOpenChange={(v) => !v && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 bg-bg/80" />
        <Dialog.Content className="fixed inset-x-4 top-24 z-10 mx-auto max-w-md rounded-card border border-line bg-surface p-4">
          <Dialog.Title className="text-lg font-semibold">Arm live mode?</Dialog.Title>
          <Dialog.Description className="mt-2 text-sm leading-relaxed text-muted">
            Live mode can send real orders on an account that is signed in and has buying power. The kill switch stops both.
            A fill can still lose money. Type LIVE to arm it.
          </Dialog.Description>
          <input
            value={phrase}
            onChange={(e) => onPhrase(e.target.value)}
            autoCapitalize="characters"
            autoCorrect="off"
            className="mt-3 h-11 w-full rounded-lg border border-line bg-bg px-3 font-mono text-sm"
            aria-label="Type LIVE to confirm"
          />
          <div className="mt-3 grid grid-cols-2 gap-2">
            <button type="button" onClick={onClose} className="h-11 rounded-full border border-line text-sm">
              Stay on paper
            </button>
            <button
              type="button"
              disabled={phrase.trim() !== "LIVE"}
              onClick={onConfirm}
              className="h-11 rounded-full bg-danger text-sm font-medium text-bg disabled:opacity-40"
            >
              Arm live
            </button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

function SettleDialog({ row, onClose }: { row: PaperRow | null; onClose: () => void }) {
  const settle = usePaper((s) => s.settle)
  const [result, setResult] = useState<"A" | "B" | "tie" | "void">("A")
  const [kalshiPay, setKalshiPay] = useState("")
  const [pmPay, setPmPay] = useState("")

  useEffect(() => {
    setResult("A")
    setKalshiPay("")
    setPmPay("")
  }, [row?.id])

  function num(v: string): number | null {
    if (!v.trim()) return null
    const n = Number(v)
    return Number.isFinite(n) && n >= 0 && n <= 1 ? n : null
  }

  return (
    <Dialog.Root open={!!row} onOpenChange={(v) => !v && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 bg-bg/80" />
        <Dialog.Content className="fixed inset-x-4 top-16 z-10 mx-auto max-w-md rounded-card border border-line bg-surface p-4">
          <Dialog.Title className="text-lg font-semibold">Reconcile</Dialog.Title>
          <Dialog.Description className="mt-1 text-sm text-muted">
            {row?.game}. Enter both payouts per contract when you have them. A blank winner path uses a $1 model and says so. A tie is not booked by itself.
          </Dialog.Description>
          <div className="mt-3 grid grid-cols-2 gap-2">
            {(["A", "B", "tie", "void"] as const).map((key) => (
              <button
                key={key}
                type="button"
                onClick={() => setResult(key)}
                className={`h-11 rounded-full text-sm ${result === key ? "bg-accent text-bg" : "border border-line"}`}
              >
                {key === "A" ? "Leg A wins" : key === "B" ? "Leg B wins" : key === "tie" ? "Tie" : "Void"}
              </button>
            ))}
          </div>
          <label className="mt-3 block text-xs text-muted">
            Kalshi paid per contract (0 to 1)
            <input
              value={kalshiPay}
              onChange={(e) => setKalshiPay(e.target.value)}
              inputMode="decimal"
              className="mt-1 h-11 w-full rounded-lg border border-line bg-bg px-3 font-mono text-sm text-fg"
            />
          </label>
          <label className="mt-2 block text-xs text-muted">
            Polymarket paid per contract (0 to 1)
            <input
              value={pmPay}
              onChange={(e) => setPmPay(e.target.value)}
              inputMode="decimal"
              className="mt-1 h-11 w-full rounded-lg border border-line bg-bg px-3 font-mono text-sm text-fg"
            />
          </label>
          <button
            type="button"
            className="mt-3 h-11 w-full rounded-full bg-accent text-sm font-medium text-bg"
            onClick={() => {
              if (!row) return
              const k = num(kalshiPay)
              const p = num(pmPay)
              if ((kalshiPay.trim() || pmPay.trim()) && (k == null || p == null)) {
                return
              }
              settle(row.id, { result, kalshiPay: k, pmPay: p })
              onClose()
            }}
          >
            Save reconciliation
          </button>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
