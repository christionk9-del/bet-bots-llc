import { createServerFn } from "@tanstack/react-start"

export const getSession = createServerFn({ method: "POST" }).handler(async () => {
  const { sessionStatus } = await import("./live-session.server")
  return sessionStatus()
})

export const connectKalshi = createServerFn({ method: "POST" })
  .validator((data: { keyId: string; pem: string }) => data)
  .handler(async ({ data }) => {
    const { connectKalshi: apply } = await import("./live-session.server")
    return apply(data.keyId, data.pem)
  })

export const connectPolymarket = createServerFn({ method: "POST" })
  .validator((data: { keyId: string; secret: string }) => data)
  .handler(async ({ data }) => {
    const { connectPolymarket: apply } = await import("./live-session.server")
    return apply(data.keyId, data.secret)
  })

export const disconnectVenue = createServerFn({ method: "POST" })
  .validator((data: { venue: "kalshi" | "polymarket" }) => data)
  .handler(async ({ data }) => {
    const { disconnect } = await import("./live-session.server")
    return disconnect(data.venue)
  })

export const setLiveArmed = createServerFn({ method: "POST" })
  .validator((data: { on: boolean }) => data)
  .handler(async ({ data }) => {
    const { setLive } = await import("./live-session.server")
    return setLive(data.on)
  })
