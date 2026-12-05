import { createFileRoute } from "@tanstack/react-router"
import { BotPage } from "@/components/pages"

export const Route = createFileRoute("/bot")({ component: BotPage })
