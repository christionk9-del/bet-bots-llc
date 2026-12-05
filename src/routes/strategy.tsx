import { createFileRoute } from "@tanstack/react-router"
import { StrategyPage } from "@/components/pages"

export const Route = createFileRoute("/strategy")({ component: StrategyPage })
