import assert from "node:assert/strict"
import test from "node:test"
import { matchDesk, teamMatch, type DeskGame } from "./match.ts"

function game(over: Partial<DeskGame> & Pick<DeskGame, "venue" | "id" | "league" | "sport">): DeskGame {
  return {
    title: "Game",
    eventDate: "2026-12-03",
    startMs: Date.parse("2026-12-04T00:30:00Z"),
    teams: [],
    womens: false,
    ...over,
  }
}

const celtics = game({
  venue: "pm",
  id: "nba-bos-chi-2026-12-03",
  league: "nba",
  sport: "basketball",
  title: "Boston Celtics vs Chicago Bulls",
  teams: [
    { names: ["Boston Celtics", "Boston"], market: "pm-nba", yesAsk: 0.55, noAsk: 0.47 },
    { names: ["Chicago Bulls", "Chicago"], market: "pm-nba", yesAsk: 0.55, noAsk: 0.47 },
  ],
})

test("same city names do not match across sports", () => {
  const bruins = game({
    venue: "kalshi",
    id: "KXNHLGAME-26DEC03BOSCHI",
    league: "nhl",
    sport: "hockey",
    title: "Boston vs Chicago",
    teams: [
      { names: ["Boston"], market: "KX-BOS", yesAsk: 0.4, noAsk: 0.62 },
      { names: ["Chicago"], market: "KX-CHI", yesAsk: 0.6, noAsk: 0.42 },
    ],
  })
  const r = matchDesk(bruins, celtics)
  assert.equal(r.status, "rejected")
  assert.equal(r.order, null)
  assert.match(r.reason, /hockey/)
  assert.match(r.reason, /basketball/)
  assert.equal(teamMatch("nba", ["Boston Celtics"], "Boston"), "alias")
  assert.equal(teamMatch("nhl", ["Boston Bruins"], "Boston"), "alias")
  assert.equal(teamMatch("nhl", ["Boston Celtics"], "Boston"), null)
})

test("same teams on a different event date are rejected", () => {
  const later = game({
    venue: "kalshi",
    id: "KXNBAGAME-26DEC10BOSCHI",
    league: "nba",
    sport: "basketball",
    eventDate: "2026-12-10",
    title: "Boston vs Chicago",
    teams: [
      { names: ["Boston"], market: "KX-BOS", yesAsk: 0.4, noAsk: null },
      { names: ["Chicago"], market: "KX-CHI", yesAsk: 0.6, noAsk: null },
    ],
  })
  const r = matchDesk(later, celtics)
  assert.equal(r.status, "rejected")
  assert.match(r.reason, /2026-12-10/)
  assert.match(r.reason, /2026-12-03/)
})

test("a real NBA pair matches, and an NFL tie is only a review flag", () => {
  const kalshi = game({
    venue: "kalshi",
    id: "KXNBAGAME-26DEC03BOSCHI",
    league: "nba",
    sport: "basketball",
    title: "Boston vs Chicago",
    teams: [
      { names: ["Boston"], market: "KX-BOS", yesAsk: 0.55, noAsk: 0.47 },
      { names: ["Chicago"], market: "KX-CHI", yesAsk: 0.47, noAsk: 0.55 },
    ],
  })
  const ok = matchDesk(kalshi, celtics)
  assert.equal(ok.status, "matched")
  assert.equal(ok.tieRisk, false)
  assert.deepEqual(ok.order, [0, 1])

  const nflK = game({
    venue: "kalshi",
    id: "KXNFLGAME-26DEC03KCLAR",
    league: "nfl",
    sport: "football",
    title: "Kansas City vs Los Angeles R",
    teams: [
      { names: ["Kansas City"], market: "KX-KC", yesAsk: 0.48, noAsk: 0.54 },
      { names: ["Los Angeles R"], market: "KX-LAR", yesAsk: 0.52, noAsk: 0.5 },
    ],
  })
  const nflP = game({
    venue: "pm",
    id: "nfl-kc-lar-2026-12-03",
    league: "nfl",
    sport: "football",
    title: "Kansas City Chiefs vs Los Angeles Rams",
    teams: [
      { names: ["Kansas City Chiefs", "Kansas City"], market: "pm-nfl", yesAsk: 0.48, noAsk: 0.54 },
      { names: ["Los Angeles Rams", "Los Angeles R"], market: "pm-nfl", yesAsk: 0.48, noAsk: 0.54 },
    ],
  })
  const nfl = matchDesk(nflK, nflP)
  assert.equal(nfl.status, "review")
  assert.equal(nfl.tieRisk, true)
  assert.match(nfl.reason, /unhedged/)
  assert.match(nfl.reason, /guaranteed/)
})
