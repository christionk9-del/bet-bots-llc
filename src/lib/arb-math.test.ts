import assert from "node:assert/strict"
import test from "node:test"
import { feeDollars, KALSHI_RATE, pairQuote, thorpQuote } from "./arb-math.ts"

test("kalshi fee rounds up to the next cent", () => {
  assert.equal(feeDollars(1, 0.5, KALSHI_RATE), 0.02)
  assert.equal(feeDollars(1, 0.1, KALSHI_RATE), 0.01)
  assert.equal(feeDollars(100, 0.5, KALSHI_RATE), 1.75)
  assert.equal(feeDollars(3, 0.4, KALSHI_RATE), 0.06)
  assert.equal(feeDollars(10, 0.46, KALSHI_RATE), 0.18)
  assert.equal(feeDollars(0, 0.5, KALSHI_RATE), 0)
})

test("stake split keeps equal contracts and unequal dollars", () => {
  const q = pairQuote(10, 0.46, 0.5, KALSHI_RATE, 0.02)
  assert.equal(q.contracts, 10)
  assert.equal(q.feeA, 0.18)
  assert.equal(q.feeB, feeDollars(10, 0.5, 0.02))
  assert.ok(Math.abs(q.stakeA - (4.6 + q.feeA)) < 1e-9)
  assert.ok(Math.abs(q.stakeB - (5 + q.feeB)) < 1e-9)
  assert.notEqual(q.stakeA, q.stakeB)
  assert.ok(Math.abs(q.cost - (q.stakeA + q.stakeB)) < 1e-9)
  assert.ok(Math.abs(q.edgePct - (q.edge / 10) * 100) < 1e-9)
  const tight = pairQuote(10, 0.49, 0.5, KALSHI_RATE, 0.02)
  assert.equal(tight.feeA, 0.18)
  assert.ok(tight.edge < 0)
})

test("thorp EV is profit as a percent of stake", () => {
  const q = thorpQuote(0.62, 0.58, 0.66, 0.55, KALSHI_RATE, 1)
  assert.ok(q)
  assert.equal(q.fee, 0.02)
  assert.ok(Math.abs(q.cost - 0.57) < 1e-9)
  assert.ok(Math.abs(q.payout - 1 / 0.57) < 1e-9)
  assert.ok(Math.abs(q.ev - (0.62 / 0.57 - 1)) < 1e-9)
  assert.ok(q.ev > 0)
  assert.ok(Math.abs(q.evLow - (0.58 / 0.57 - 1)) < 1e-9)
  const bad = thorpQuote(0.4, 0.36, 0.44, 0.55, KALSHI_RATE, 1)
  assert.ok(bad)
  assert.ok(bad.ev < 0)
})
