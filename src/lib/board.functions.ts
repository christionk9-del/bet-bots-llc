import { createServerFn } from "@tanstack/react-start"

export const getBoard = createServerFn({ method: "POST" }).handler(async () => {
  const { scanBoard } = await import("./scan.server")
  return scanBoard()
})
