import { createServerFn } from "@tanstack/react-start"

async function pack() {
  const { runnerStatus } = await import("./runners.server")
  const { sessionStatus } = await import("./live-session.server")
  return { ...runnerStatus(), accounts: sessionStatus() }
}

export const getRunners = createServerFn({ method: "POST" }).handler(async () => {
  const { ensureRunning } = await import("./runners.server")
  ensureRunning()
  return pack()
})

export const setRunner = createServerFn({ method: "POST" })
  .validator((data: { name: "kalshi" | "polymarket"; on: boolean }) => data)
  .handler(async ({ data }) => {
    const { setRunner: apply } = await import("./runners.server")
    apply(data.name, data.on)
    return pack()
  })

export const stopRunners = createServerFn({ method: "POST" }).handler(async () => {
  const { stopAll } = await import("./runners.server")
  stopAll()
  return pack()
})
