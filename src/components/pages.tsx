import { useEffect, useState, type ReactNode } from "react"
import { KELLY_RUN, PASTE_BOT } from "@/content/paste-bot"

function Page({ kicker, title, lede, children }: { kicker: string; title: string; lede: string; children: ReactNode }) {
  return (
    <main className="mx-auto max-w-3xl px-4 py-6 pb-20">
      <p className="font-mono text-[10px] tracking-[0.22em] text-accent">{kicker}</p>
      <h1 className="mt-2 text-2xl font-semibold tracking-tight">{title}</h1>
      <p className="mt-2 text-sm leading-relaxed text-muted">{lede}</p>
      <div className="mt-6 space-y-4">{children}</div>
    </main>
  )
}

function Block({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="rounded-card border border-line bg-surface p-4">
      <h2 className="text-base font-semibold">{title}</h2>
      <div className="mt-2 space-y-3 text-sm leading-relaxed text-muted">{children}</div>
    </section>
  )
}

function CopyBlock({ label, text }: { label: string; text: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <section className="rounded-card border border-line bg-surface p-4">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-base font-semibold">{label}</h2>
        <button
          type="button"
          className="h-11 shrink-0 rounded-full bg-accent px-3 text-sm font-medium text-bg"
          onClick={() => {
            void navigator.clipboard.writeText(text).then(() => {
              setCopied(true)
              window.setTimeout(() => setCopied(false), 1600)
            })
          }}
        >
          {copied ? "Copied" : "Copy"}
        </button>
      </div>
      <pre className="mt-3 max-h-[28rem] overflow-auto whitespace-pre-wrap rounded-lg border border-line bg-bg p-3 font-mono text-xs leading-relaxed text-fg">
        {text}
      </pre>
    </section>
  )
}

export function BotPage() {
  const [kelly, setKelly] = useState("Loading the calculator…")
  useEffect(() => {
    void fetch("/kelly.py")
      .then((r) => r.text())
      .then(setKelly)
      .catch(() => setKelly("The calculator file did not load. Refresh and try again."))
  }, [])
  return (
    <Page
      kicker="BET BOTS LLC · THE BOT"
      title="Copy it. Paste it. Run the numbers."
      lede="This is the desk's Thorp–Walters analyst in two pieces. Paste the brief into a chat when you want a verdict. Run the calculator when you want the stake from code, not from memory."
    >
      <CopyBlock label="Paste this brief" text={PASTE_BOT} />
      <CopyBlock label="Commands" text={KELLY_RUN} />
      <CopyBlock label="kelly.py" text={kelly} />
      <p className="text-xs leading-relaxed text-muted">
        The script is the one in the bet repo. It does not place an order. A positive number is an estimate, not a promise.
      </p>
    </Page>
  )
}

export function StrategyPage() {
  return (
    <Page
      kicker="BET BOTS LLC · OUR STRATEGY"
      title="Two jobs. One bet."
      lede="Walters asks whether the line is wrong. Thorp asks whether that wrongness survives the price, the fee, and a smaller stake. The desk will not send a play that fails either test."
    >
      <Block title="The Walters strategy">
        <p>
          Billy Walters did not start from the number on the board. He started from his own number. In the 1980s he and the mathematician Michael Kent ran what people called the Computer Group: a model priced the game, then the bet existed only where Las Vegas had a different price.
        </p>
        <p>
          That is the strategy this desk means by Walters. Make the handicap first. Compare it with the line you can actually get. Bet only when the gap is wide enough to pay the juice and still leave room for the model being a little wrong. Shop every book, because the same opinion at a worse number is a worse bet. Treat legs that move together as one position. Write the bet down. Judge the work by the record and by whether the closing line moved your way, not by whether last night cashed.
        </p>
        <p>
          On this desk the other book's midpoint is the outside number. A Kalshi price is checked against Polymarket, and the other way around. If the two books agree, Walters has nothing to bet. If they disagree, that disagreement is only a candidate until Thorp prices it.
        </p>
      </Block>
      <Block title="The Thorp strategy">
        <p>
          Edward O. Thorp's rule is older than the screen and stricter than a hunch. You bet only when you can measure an edge, and you bet more only when that edge is larger. The size comes from the Kelly criterion, the formula John Kelly wrote in 1956 and Thorp put to work at the tables and later in markets.
        </p>
        <p>
          Expected value is profit as a percent of the stake, not of the bankroll. EV = fair probability × payout − 1. On Kalshi the payout is not 1 / price. The taker fee is 0.07 × price × (1 − price), rounded up to the next cent, and that fee goes into the cost first.
        </p>
        <p>
          Full Kelly is the stake that grows a bankroll fastest if the probability is right. It is also violent when the probability is only an estimate. Thorp's practice is fractional Kelly. This desk uses a third of Kelly as the default, half only when the number comes from a sharp line or a promo against a known normal line, and nothing when the low end of the range is not positive. One bet stays near 5% of bankroll or under. More than about twice Kelly loses money even with a real edge.
        </p>
        <p>
          The EV trader on the desk adds one more gate of our own: it will not take a handicap under 25% EV, and it will not take one over 60%, because a gap that large is usually a bad match or a stale quote. That floor is a house rule. It is not a promise that 25% is sitting there.
        </p>
      </Block>
      <Block title="How the two sit together">
        <p>
          Walters without Thorp is a handicap with no size, and no fee. Thorp without Walters is a formula pointed at someone else's price. Together: the line has to be wrong, the price after fees has to be positive even at the low end of the range, and the stake has to be a fraction of Kelly. If any one of those fails, the play is a pass.
        </p>
        <p>Nothing in that chain is guaranteed. A good price can still lose. The point of the strategy is to stay in the game long enough for a real edge to matter.</p>
      </Block>
    </Page>
  )
}

export function InsightsPage() {
  return (
    <Page
      kicker="BET BOTS LLC · OUR INSIGHTS"
      title="What the tape actually did."
      lede="These are base rates from the public record this project measured, including a large set of Kalshi trades. They are not Thorp's results and they are not Walters' results. They are the caution the strategy has to live with."
    >
      <Block title="Taking the ask is a losing business">
        <p>
          Across more than 100 million Kalshi BTC 15-minute trades, takers who bought the ask got about 97 cents back per dollar. Makers who posted resting orders got a little over a dollar. Pre-game sports singles on Kalshi landed between about 84 and 97 cents per dollar at every price. A price that looks cheap against another book still has to clear that toll.
        </p>
      </Block>
      <Block title="Longshots and long parlays were the worst">
        <p>
          Cheap contracts were the most overpriced. In the BTC up/down tape, a 10 to 20 cent contract returned about 80 cents per dollar. Real sports combos got worse as the legs piled up: two-leg tickets were in the mid-80s to mid-90s, and tickets with 12 or more legs returned roughly 30 to 63 cents per dollar. A bigger payout is not an edge. It is often the place the edge was sold.
        </p>
      </Block>
      <Block title="Most discovered rules did not survive">
        <p>
          Rules that looked sharp in one slice failed in the next. A first-minute fade that made money on its test half returned about 89 cents on six months of new data. Overnight favorites that looked like a 4 to 9 percent edge came out flat on a locked holdout. Out of about 2,400 rule variants, the number that passed three periods was about what chance alone would pass. If you search enough rules, a few will look brilliant by luck.
        </p>
        <p>The lesson Thorp would recognize: prove the edge on data you did not use to find it. The lesson Walters would recognize: a number you loved last month is not a number until it keeps winning against the closing line.</p>
      </Block>
      <Block title="Where an edge has actually shown up">
        <p>
          Promotional lines. A board that cuts a star's points from 26.5 to 19.5 is not a new opinion. It is the same player at a worse line for the house, and the normal line is the median you measure against. Those promos are usually capped, often around $25. The cap, not Kelly, sets the stake.
        </p>
        <p>
          Sharp-line gaps. A price that lags a sharper book can be positive, and the gap is usually one to four points and gone in seconds. Correlation in a combo is often already in the price. A stack of coins that move together is one bet, and the quote is not a gift just because the legs look related.
        </p>
      </Block>
      <Block title="The mistakes that fake an edge">
        <p>
          Plus 20% EV at a 5% stake is about 1% of bankroll per bet, not a 20% richer account. Calling a 3% stake "full Kelly" is wrong on a 3x payout: full Kelly there is about 10% of bankroll at +20% EV. A single winner proves nothing. Averaging prices that include the in-game move makes favorites look better than they were at the time you could have bet. Sub-cent contracts that get recorded as one cent make cheap combos look profitable. Screenshots are the wins someone felt like showing.
        </p>
      </Block>
      <Block title="The two men, in short">
        <p>
          Edward Oakley Thorp was born on August 14, 1932. He took a mathematics doctorate at UCLA in 1958, taught at MIT, New Mexico State, and UC Irvine, and used an IBM 704 to prove that blackjack could be beaten. Beat the Dealer came out in 1962. With Claude Shannon he built an early wearable computer to attack roulette. Shannon pointed him to John Kelly's 1956 paper, and that formula became his way of sizing a bet: more when the edge is larger, less when it is thin, and never so much that one wrong estimate can end the game. He later took the same idea to markets, with Sheen Kassouf in Beat the Market and with the Princeton Newport partnership. A Man for All Markets, in 2017, is his own account of that life. The line this desk keeps from him is the plain one: if you are not sure it is an edge, it probably is not.
        </p>
        <p>
          William "Billy" Walters was born in 1946 in rural Kentucky. He came up through pool rooms and small bets, then built a sports betting operation whose edge was a computer, not a feeling. With Michael Kent, the Computer Group priced games and bet them only when the posted line was off that price. The craft around the model was as strict as the model: shop the number, size the bet as a fraction of the bankroll, keep the record, and do not chase. He later told that story in his memoir. In 2017 a federal jury convicted him of insider trading and securities fraud in a Dean Foods case. He was sentenced to five years and received a presidential pardon in 2021. The conviction is part of the record. The part this desk uses is the earlier craft: your own number first, and no bet until the line disagrees with it by enough to matter.
        </p>
        <p>Read them as teachers of method, not as guarantees. Both men won for long stretches because they refused most bets. That is the insight under every number on this site.</p>
      </Block>
    </Page>
  )
}
