/** Fee and stake math mirrored from kalshi_bot/fees.py.
 * Kalshi taker fee is 0.07 * contracts * p * (1 - p), rounded UP to the next cent.
 * edgePct is the modeled gap versus a $1 payout, after fees. It is not a promise.
 */

export const KALSHI_RATE = 0.07
export const PM_TAKER = 0.0695
export const PM_REBATE = 0.7
export const PM_REBATE_UNTIL = Date.parse("2027-01-01T00:00:00.000Z")

export const LIMITS = {
  maxCost: 20,
  maxContracts: 20,
  maxOpen: 100,
  dailyCap: 200,
  dailyLoss: 10,
  slippage: 0.005,
  suspectEdge: 0.08,
} as const

export function pmRate(now = Date.now()): number {
  return now < PM_REBATE_UNTIL ? PM_TAKER * (1 - PM_REBATE) : PM_TAKER
}

export function feeDollars(count: number, price: number, rate: number): number {
  if (count <= 0) return 0
  return Math.ceil(rate * count * price * (1 - price) * 100 - 1e-9) / 100
}

export type PairQuote = {
  contracts: number
  feeA: number
  feeB: number
  stakeA: number
  stakeB: number
  cost: number
  edge: number
  edgePct: number
  netPerPair: number | null
}

export function pairQuote(
  count: number,
  priceA: number,
  priceB: number,
  rateA = KALSHI_RATE,
  rateB = pmRate(),
): PairQuote {
  const feeA = feeDollars(count, priceA, rateA)
  const feeB = feeDollars(count, priceB, rateB)
  const stakeA = count * priceA + feeA
  const stakeB = count * priceB + feeB
  const cost = stakeA + stakeB
  const edge = count - cost
  return {
    contracts: count,
    feeA,
    feeB,
    stakeA,
    stakeB,
    cost,
    edge,
    edgePct: count ? (edge / count) * 100 : 0,
    netPerPair: count ? cost / count : null,
  }
}

export const EV_MIN = 0.25
export const EV_MAX_PLAUSIBLE = 0.6

export type ThorpQuote = {
  fee: number
  cost: number
  payout: number
  breakEven: number
  ev: number
  evLow: number
  evHigh: number
}

/** Thorp EV: expected profit as a fraction of stake, not of bankroll.
 * cost = price + taker fee rounded up to the cent. payout = 1 / cost.
 * EV = fair × payout − 1. Same definition as the Thorp calculator's Kalshi path.
 */
export function thorpQuote(
  fair: number,
  fairLow: number,
  fairHigh: number,
  price: number,
  rate: number,
  count = 1,
): ThorpQuote | null {
  if (count <= 0 || !(price > 0 && price < 1) || !(fair > 0 && fair < 1)) return null
  const fee = feeDollars(count, price, rate)
  const cost = count * price + fee
  if (!(cost > 0)) return null
  const payout = count / cost
  const at = (p: number) => (p > 0 && p < 1 ? p * payout - 1 : Number.NaN)
  const ev = at(fair)
  const evLow = at(Math.min(fairLow, fairHigh))
  const evHigh = at(Math.max(fairLow, fairHigh))
  if (!Number.isFinite(ev) || !Number.isFinite(evLow) || !Number.isFinite(evHigh)) return null
  return { fee, cost, payout, breakEven: cost / count, ev, evLow, evHigh }
}

export function contractsForBudget(
  priceA: number,
  priceB: number,
  maxCost = LIMITS.maxCost,
  maxN = LIMITS.maxContracts,
  rateA = KALSHI_RATE,
  rateB = pmRate(),
): number {
  let n = maxN
  while (n > 0) {
    if (pairQuote(n, priceA, priceB, rateA, rateB).cost <= maxCost + 1e-6) return n
    n -= 1
  }
  return 0
}
