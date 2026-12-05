import { useState, type ReactNode } from "react"
import { Link, useRouterState } from "@tanstack/react-router"
import { Menu, X } from "lucide-react"

const LINKS = [
  { to: "/", label: "Desk", note: "Live board" },
  { to: "/bot", label: "The bot", note: "Copy and paste" },
  { to: "/strategy", label: "Our strategy", note: "Thorp and Walters" },
  { to: "/insights", label: "Our insights", note: "What the tape showed" },
] as const

export function Shell({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false)
  const path = useRouterState({ select: (s) => s.location.pathname })

  return (
    <div className="min-h-screen">
      <header className="sticky top-0 z-30 border-b border-line bg-bg/95 backdrop-blur">
        <div className="mx-auto flex h-14 max-w-5xl items-center justify-between px-4">
          <Link to="/" className="flex min-w-0 items-center gap-2.5" onClick={() => setOpen(false)}>
            <span className="flex h-8 w-8 shrink-0 overflow-hidden rounded-[7px] border border-line" aria-hidden="true">
              <span className="w-1/2 bg-accent" />
              <span className="w-1/2 bg-[#3d4a36]" />
            </span>
            <span className="min-w-0 leading-none">
              <span className="block truncate text-[13px] font-semibold tracking-[0.16em] text-fg">BET BOTS</span>
              <span className="mt-1 block font-mono text-[9px] tracking-[0.32em] text-muted">LLC</span>
            </span>
          </Link>
          <button
            type="button"
            className="inline-flex size-11 items-center justify-center rounded-full border border-line bg-surface"
            aria-expanded={open}
            aria-label={open ? "Close menu" : "Open menu"}
            onClick={() => setOpen((v) => !v)}
          >
            {open ? <X className="size-4" /> : <Menu className="size-4" />}
          </button>
        </div>
      </header>
      {open ? (
        <div className="fixed inset-0 z-20 bg-bg/70" onClick={() => setOpen(false)}>
          <nav
            className="absolute inset-x-3 top-16 rounded-card border border-line bg-surface p-2 shadow-none sm:inset-x-auto sm:right-4 sm:w-80"
            onClick={(event) => event.stopPropagation()}
          >
            <p className="px-3 pb-1 pt-2 font-mono text-[10px] tracking-[0.22em] text-muted">BET BOTS LLC</p>
            {LINKS.map((link) => {
              const on = path === link.to
              return (
                <Link
                  key={link.to}
                  to={link.to}
                  onClick={() => setOpen(false)}
                  className={`flex min-h-11 items-center justify-between rounded-lg px-3 ${on ? "bg-bg text-fg" : "text-fg"}`}
                >
                  <span className="text-sm font-medium">{link.label}</span>
                  <span className="font-mono text-[10px] text-muted">{link.note}</span>
                </Link>
              )
            })}
          </nav>
        </div>
      ) : null}
      {children}
    </div>
  )
}
