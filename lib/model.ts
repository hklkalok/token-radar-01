// A ranking of tokenless protocols worth farming, built from one snapshot.
//
// The idea is simple: start from how much value a protocol already holds,
// then adjust for how fast it is growing, how long it has been around, and
// how many chains it runs on. Protocols that already have a token, or that
// belong to a kind of product we never want to farm, are left out of the
// ranking and listed separately instead. Every ranked protocol also gets a
// short practical plan: how much to put in, on which chain, and how long to
// leave it there.
//
// Nothing here reaches the network or the disk. It takes a parsed snapshot
// in, and hands a board plus a small dashboard bundle back out.

export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SnapshotError";
  }
}

interface SnapshotFile {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: ProtocolRecord[];
  watchlist: string[];
}

interface ProtocolRecord {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

interface ScoreCard {
  implied: number;
  growthPct: number;
  growthFactor: number;
  maturityFactor: number;
  breadthFactor: number;
  realAge: number | null;
  effectiveAge: number;
}

interface ModelBreakdown {
  base_multiple: number;
  growth_pct: number;
  growth_multiplier: number;
  maturity_multiplier: number;
  breadth_multiplier: number;
  age_days: number | null;
}

interface BoardEntry {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
  token_status: string;
  age_days: number | null;
  implied_value_usd: number;
  model: ModelBreakdown;
  farm_steps: string[];
}

interface CompactEntry {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  age_days: number | null;
  implied_value_usd: number;
  growth_multiplier: number;
  maturity_multiplier: number;
  breadth_multiplier: number;
}

interface LiveEntry {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number | null;
  change_7d: number | null;
}

interface SetAsideEntry {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  reason: string;
}

interface ModelSettings {
  base_multiple: number;
  growth_weight: number;
  growth_floor: number;
  growth_cap: number;
  maturity_floor: number;
  maturity_range: number;
  maturity_days: number;
  unknown_age_days: number;
  breadth_weight: number;
  breadth_cap: number;
}

interface DashboardPack {
  as_of: string;
  source: string;
  floor_usd: number;
  model: ModelSettings;
  model_version: string;
  watchlist_size: number;
  board_size: number;
  early_size: number;
  live_size: number;
  set_aside_size: number;
  total_implied_usd: number;
  watchlist_slugs: string[];
  rows: CompactEntry[];
  live: LiveEntry[];
  set_aside: SetAsideEntry[];
}

interface ActionRule {
  keys: string[];
  build: (capital: number, name: string, chain: string) => string;
}

interface PlanLine {
  text: string;
  cost: string;
  time: string;
}

// Tuning values for the ranking. Keeping them together makes the model easy
// to retune later without hunting through the scoring code.
const BASE_RATE = 0.25;
const GROWTH_SHARE = 0.5;
const GROWTH_LOW = -60;
const GROWTH_HIGH = 120;
const MATURITY_BASE = 0.6;
const MATURITY_SPAN = 0.4;
const MATURITY_DAYS = 1095;
const FALLBACK_AGE = 365;
const BREADTH_STEP = 0.02;
const BREADTH_LIMIT = 5;
const MODEL_TAG = "radar-2";
const LIVE_LIMIT = 24;
const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_STEP_LEN = 600;
const MIN_STEP_LEN = 20;

// ---------- small numeric helpers ----------

function clampNum(value: number, low: number, high: number): number {
  if (value < low) return low;
  if (value > high) return high;
  return value;
}

function round4(value: number): number {
  return Math.round(value * 10000) / 10000;
}

function compareText(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

// ---------- dates and age ----------

// Read a calendar date as the start of that day in UTC. Returns null for
// anything that is not a real calendar date, so callers can tell "unknown"
// apart from a genuine age.
function dayStartMs(text: string | null): number | null {
  if (typeof text !== "string") return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (match === null) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const stamp = Date.UTC(year, month - 1, day);
  const check = new Date(stamp);
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    return null;
  }
  return stamp;
}

// Whole days between the listing date and the snapshot date. A listing dated
// after the snapshot counts as brand new rather than negative.
function ageInDays(listedAt: string | null, snapshotMs: number | null): number | null {
  const listedMs = dayStartMs(listedAt);
  if (listedMs === null || snapshotMs === null) return null;
  const span = Math.floor((snapshotMs - listedMs) / DAY_MS);
  return span < 0 ? 0 : span;
}

// ---------- scoring ----------

// The weekly move, kept inside the band the model trusts. A missing figure
// is treated as no move at all.
function growthPctOf(change: number | null): number {
  const weekly = change === null ? 0 : change;
  return clampNum(weekly, GROWTH_LOW, GROWTH_HIGH);
}

// A growing protocol earns a lift above one, a shrinking one a drag below
// it, with only half the weekly move feeding through.
function growthFactorOf(change: number | null): number {
  return 1 + (growthPctOf(change) / 100) * GROWTH_SHARE;
}

// Older protocols earn more of the maturity range, up to the full amount
// after three years. Brand new ones start at the floor.
function maturityFactorOf(effectiveAge: number): number {
  const capped = clampNum(effectiveAge, 0, MATURITY_DAYS);
  return MATURITY_BASE + (capped / MATURITY_DAYS) * MATURITY_SPAN;
}

// Each extra chain adds a small lift, capped so a very wide protocol does
// not run away with the ranking on breadth alone.
function breadthFactorOf(chainCount: number): number {
  const capped = chainCount < BREADTH_LIMIT ? chainCount : BREADTH_LIMIT;
  return 1 + BREADTH_STEP * capped;
}

// Score one protocol end to end. The effective age falls back to a year when
// the listing date is unknown, but the real age is kept alongside it so the
// board can still show that the date was missing.
function scoreProtocol(
  record: ProtocolRecord,
  snapshotMs: number | null,
): ScoreCard {
  const realAge = ageInDays(record.listed_at, snapshotMs);
  const effectiveAge = realAge === null ? FALLBACK_AGE : realAge;
  const growthFactor = growthFactorOf(record.change_7d);
  const maturityFactor = maturityFactorOf(effectiveAge);
  const breadthFactor = breadthFactorOf(record.chains.length);
  const raw = record.tvl_usd * BASE_RATE * growthFactor * maturityFactor * breadthFactor;
  const implied = Math.max(1, Math.round(raw));
  return {
    implied,
    growthPct: growthPctOf(record.change_7d),
    growthFactor,
    maturityFactor,
    breadthFactor,
    realAge,
    effectiveAge,
  };
}

// ---------- classification ----------

// A protocol counts as tokenless only when every token signal is absent.
function isPreToken(record: ProtocolRecord): boolean {
  return (
    record.mcap_usd === null &&
    record.gecko_id === null &&
    record.symbol === null
  );
}

const BLOCKED_CATEGORIES = new Set([
  "Bridge",
  "Canonical Bridge",
  "Liquid Staking",
  "Liquid Restaking",
  "Restaked BTC",
  "CEX",
]);

// The category block, with a friendlier label for each kind of product.
function blockedCategoryReason(category: string | null): string | null {
  if (category === null || !BLOCKED_CATEGORIES.has(category)) return null;
  if (category === "CEX") return "Centralised exchange";
  if (category === "Bridge" || category === "Canonical Bridge") return "Bridge product";
  if (
    category === "Liquid Staking" ||
    category === "Liquid Restaking" ||
    category === "Restaked BTC"
  ) {
    return "Staking product";
  }
  return "Excluded category";
}

// Names ending in a version tag, like a trailing V2 or 1.4, usually mark one
// version of a pool rather than the protocol itself.
function hasVersionTag(name: string): boolean {
  return /(?: [Vv]\d+(?:\.\d+)?|\d+\.\d+)$/.test(name);
}

// A whole word in the name, not just matching letters inside another word.
function hasWrappedWord(name: string): boolean {
  return /\b(?:wrapped|staked|staking)\b/i.test(name);
}

const EXCHANGE_LEADS = [
  "Binance",
  "Coinbase",
  "Bybit",
  "Kraken",
  "Bitget",
  "OKX",
  "Bitfinex",
  "Gemini",
];

function hasExchangeLead(name: string): boolean {
  return EXCHANGE_LEADS.some((lead) => name.startsWith(lead));
}

// The reason a tokenless protocol is set aside, or null when it is fine to
// rank. The checks run in a fixed order so a protocol matching several
// rules always gets the same reason.
function setAsideReason(record: ProtocolRecord): string | null {
  const byCategory = blockedCategoryReason(record.category);
  if (byCategory !== null) return byCategory;
  if (hasVersionTag(record.name)) return "Versioned pool";
  if (hasWrappedWord(record.name)) return "Wrapped or staked product";
  if (hasExchangeLead(record.name)) return "Exchange product";
  return null;
}

function isRankable(record: ProtocolRecord): boolean {
  return isPreToken(record) && setAsideReason(record) === null;
}

// ---------- farm plan ----------

function mainChainOf(record: ProtocolRecord): string {
  return record.chains.length > 0 ? record.chains[0] : "its main chain";
}

// Bigger protocols get a bigger suggested position, in four bands.
function capitalFor(tvl: number): number {
  if (tvl >= 5000000000) return 250;
  if (tvl >= 1000000000) return 150;
  if (tvl >= 100000000) return 100;
  return 50;
}

// How long to leave the position open. Very young protocols need longer
// before the activity is likely to be counted.
function holdDaysFor(realAge: number | null): number {
  if (realAge === null) return 30;
  if (realAge < 180) return 60;
  if (realAge < 365) return 45;
  return 30;
}

// One rule per kind of product. Each rule lists the words that trigger it
// and knows how to word the action for that kind. The first matching rule
// wins, so the order of this table is the order of the checks.
const ACTION_RULES: ActionRule[] = [
  {
    keys: ["lend", "cdp", "collateral"],
    build: (capital, name, chain) =>
      `Supply $${capital} of USDC to ${name} on ${chain} and keep the position open.`,
  },
  {
    keys: ["dex", "yield", "leveraged farm"],
    build: (capital, name, chain) =>
      `Provide $${capital} of liquidity to ${name}'s main pool on ${chain} and keep the position open.`,
  },
  {
    keys: ["bridge"],
    build: (capital, name, chain) =>
      `Bridge $${capital} of USDC to ${chain} through ${name} and use the bridged funds in its app.`,
  },
  {
    keys: ["staking", "restak"],
    build: (capital, name) =>
      `Stake $${capital} of the chain's staking asset through ${name} and keep the receipt.`,
  },
  {
    keys: ["perpetual", "derivative", "option", "synthetic"],
    build: (capital, name) =>
      `Deposit $${capital} of USDC as margin on ${name} and open one small hedged position.`,
  },
  {
    keys: ["prediction"],
    build: (capital, name) =>
      `Fund $${capital} and place one market position on ${name}.`,
  },
  {
    keys: ["curator", "allocator", "risk"],
    build: (capital, name, chain) =>
      `Deposit $${capital} into a ${name} vault on ${chain} and keep the shares.`,
  },
  {
    keys: ["stable"],
    build: (capital, name, chain) =>
      `Mint or deposit $${capital} of the stable asset through ${name} on ${chain}.`,
  },
  {
    keys: ["rwa"],
    build: (capital, name, chain) =>
      `Mint $${capital} of the protocol's yield asset on ${chain} and hold it.`,
  },
  {
    keys: ["insurance"],
    build: (capital, name, chain) =>
      `Buy $${capital} of cover from ${name} on ${chain} and keep the policy.`,
  },
  {
    keys: ["gaming", "game"],
    build: (capital, name) =>
      `Buy $${capital} of the in-game asset on ${name} and play one session a week.`,
  },
  {
    keys: ["social"],
    build: (capital, name) =>
      `Create a profile on ${name}, post once a week and hold $${capital} in its app.`,
  },
  {
    keys: ["ai", "agent"],
    build: (capital, name) =>
      `Run one agent task a week on ${name} and keep $${capital} staked for access.`,
  },
  {
    keys: ["privacy"],
    build: (capital, name, chain) =>
      `Deposit $${capital} into ${name}'s shielded pool on ${chain} and keep the receipt.`,
  },
  {
    keys: ["index"],
    build: (capital, name, chain) =>
      `Buy $${capital} of the ${name} index on ${chain} and hold it.`,
  },
];

function fallbackAction(capital: number, name: string, chain: string): string {
  return `Deposit $${capital} of USDC into ${name} on ${chain} and keep the position open.`;
}

function categoryAction(
  category: string | null,
  capital: number,
  name: string,
  chain: string,
): string {
  const lowered = (category ?? "").toLowerCase();
  for (const rule of ACTION_RULES) {
    if (rule.keys.some((key) => lowered.includes(key))) {
      return rule.build(capital, name, chain);
    }
  }
  return fallbackAction(capital, name, chain);
}

// Turn one plan line into its display form: the action, then what it costs
// and how long it takes. Overlong lines are trimmed with an ellipsis, and a
// suspiciously short line gets a reminder appended so it still says
// something useful.
function renderPlanLine(line: PlanLine): string {
  const joined = `${line.text} Cost: ${line.cost}. Time: ${line.time}.`;
  if (joined.length > MAX_STEP_LEN) {
    return `${joined.slice(0, 596)}...`;
  }
  if (joined.length < MIN_STEP_LEN) {
    return `${joined} Hold the position and check the protocol's own page`;
  }
  return joined;
}

// The six-step plan for one ranked protocol.
function farmStepsFor(record: ProtocolRecord, realAge: number | null): string[] {
  const chain = mainChainOf(record);
  const capital = capitalFor(record.tvl_usd);
  const holdDays = holdDaysFor(realAge);
  const gasFee = capital >= 150 ? 8 : 4;
  const lines: PlanLine[] = [
    {
      text: "Use a fresh wallet that holds only the funds you plan to farm, and keep its seed phrase offline.",
      cost: "under $3 of gas for the first transaction",
      time: "5 minutes",
    },
    {
      text: categoryAction(record.category, capital, record.name, chain),
      cost: `$${capital} of capital and about $${gasFee} of gas`,
      time: "15 minutes to set up",
    },
    {
      text: "Make one qualifying action each week, such as a deposit, a borrow, a swap or a vote.",
      cost: "about $2 of gas a week",
      time: "10 minutes a week",
    },
    {
      text: `Hold the position for at least ${holdDays} days so the activity is counted in more than one snapshot.`,
      cost: `the $${capital} stays in the position`,
      time: `${holdDays} days`,
    },
    {
      text: "Before you withdraw, open the protocol's own points or rewards page and claim only from the link it publishes.",
      cost: "no fee to check, and never pay to claim",
      time: "10 minutes",
    },
    {
      text: "Write the wallet, the dates and every transaction in a farm log so you can repeat the position or unwind it.",
      cost: "nothing but the log",
      time: "5 minutes",
    },
  ];
  return lines.map((line) => renderPlanLine(line));
}

// ---------- shaping ----------

function boardEntryFor(
  record: ProtocolRecord,
  score: ScoreCard,
  rank: number,
): BoardEntry {
  return {
    rank,
    slug: record.slug,
    name: record.name,
    category: record.category,
    chains: [...record.chains],
    tvl_usd: record.tvl_usd,
    change_7d: record.change_7d,
    mcap_usd: record.mcap_usd,
    listed_at: record.listed_at,
    gecko_id: record.gecko_id,
    symbol: record.symbol,
    token_status: "pre-token",
    age_days: score.realAge,
    implied_value_usd: score.implied,
    model: {
      base_multiple: BASE_RATE,
      growth_pct: score.growthPct,
      growth_multiplier: round4(score.growthFactor),
      maturity_multiplier: round4(score.maturityFactor),
      breadth_multiplier: round4(score.breadthFactor),
      age_days: score.realAge,
    },
    farm_steps: farmStepsFor(record, score.realAge),
  };
}

function compactEntryFor(row: BoardEntry): CompactEntry {
  return {
    rank: row.rank,
    slug: row.slug,
    name: row.name,
    category: row.category,
    chains: [...row.chains],
    tvl_usd: row.tvl_usd,
    change_7d: row.change_7d,
    mcap_usd: row.mcap_usd,
    listed_at: row.listed_at,
    age_days: row.age_days,
    implied_value_usd: row.implied_value_usd,
    growth_multiplier: row.model.growth_multiplier,
    maturity_multiplier: row.model.maturity_multiplier,
    breadth_multiplier: row.model.breadth_multiplier,
  };
}

function liveEntryFor(record: ProtocolRecord): LiveEntry {
  return {
    slug: record.slug,
    name: record.name,
    category: record.category,
    chains: [...record.chains],
    tvl_usd: record.tvl_usd,
    mcap_usd: record.mcap_usd,
    change_7d: record.change_7d,
  };
}

function setAsideEntryFor(record: ProtocolRecord, reason: string): SetAsideEntry {
  return {
    slug: record.slug,
    name: record.name,
    category: record.category,
    chains: [...record.chains],
    tvl_usd: record.tvl_usd,
    change_7d: record.change_7d,
    reason,
  };
}

function byTvlDescSlugAsc(a: ProtocolRecord, b: ProtocolRecord): number {
  if (b.tvl_usd !== a.tvl_usd) return b.tvl_usd - a.tvl_usd;
  return compareText(a.slug, b.slug);
}

// ---------- snapshot parsing ----------

function fail(message: string): never {
  throw new SnapshotError(message);
}

export function parseSnapshot(text: string): SnapshotFile {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    fail("snapshot.json is not JSON");
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    fail("snapshot.json is not a JSON object");
  }
  const doc = parsed as Record<string, unknown>;
  if (typeof doc.as_of !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(doc.as_of)) {
    fail("snapshot.json has no as_of date");
  }
  if (typeof doc.source !== "string") {
    fail("snapshot.json has no source");
  }
  if (
    typeof doc.floor_usd !== "number" ||
    !Number.isSafeInteger(doc.floor_usd) ||
    doc.floor_usd <= 0
  ) {
    fail("snapshot.json has no floor_usd");
  }
  if (!Array.isArray(doc.protocols)) {
    fail("snapshot.json has no protocols array");
  }
  if (
    !Array.isArray(doc.watchlist) ||
    !doc.watchlist.every((entry) => typeof entry === "string")
  ) {
    fail("snapshot.json has no watchlist of slugs");
  }
  const protocols: ProtocolRecord[] = doc.protocols.map((entry, index) => {
    if (typeof entry !== "object" || entry === null || Array.isArray(entry)) {
      fail(`snapshot.json's protocol ${index} is not an object`);
    }
    const item = entry as Record<string, unknown>;
    if (
      typeof item.slug !== "string" ||
      typeof item.name !== "string" ||
      typeof item.tvl_usd !== "number" ||
      !Number.isFinite(item.tvl_usd)
    ) {
      fail(`snapshot.json's protocol ${index} lacks a slug, a name or a TVL`);
    }
    const chains = Array.isArray(item.chains)
      ? item.chains.filter((chain): chain is string => typeof chain === "string")
      : [];
    const change =
      typeof item.change_7d === "number" && Number.isFinite(item.change_7d)
        ? item.change_7d
        : null;
    const mcap =
      typeof item.mcap_usd === "number" && Number.isFinite(item.mcap_usd)
        ? item.mcap_usd
        : null;
    return {
      slug: item.slug,
      name: item.name,
      category: typeof item.category === "string" ? item.category : null,
      chains,
      tvl_usd: item.tvl_usd,
      change_7d: change,
      mcap_usd: mcap,
      listed_at: typeof item.listed_at === "string" ? item.listed_at : null,
      gecko_id: typeof item.gecko_id === "string" ? item.gecko_id : null,
      symbol: typeof item.symbol === "string" ? item.symbol : null,
    };
  });
  return {
    as_of: doc.as_of,
    source: doc.source,
    floor_usd: doc.floor_usd,
    protocols,
    watchlist: [...(doc.watchlist as string[])],
  };
}

// ---------- board checks ----------

function watchlistFrom(
  input: unknown,
): readonly string[] {
  if (Array.isArray(input)) {
    return input.filter((entry): entry is string => typeof entry === "string");
  }
  if (typeof input === "object" && input !== null) {
    const holder = input as Record<string, unknown>;
    if (Array.isArray(holder.watchlist)) {
      return holder.watchlist.filter(
        (entry): entry is string => typeof entry === "string",
      );
    }
    if (Array.isArray(holder.watchlist_slugs)) {
      return holder.watchlist_slugs.filter(
        (entry): entry is string => typeof entry === "string",
      );
    }
  }
  return [];
}

export function boardIssue(
  board: BoardEntry[],
  watchlist: readonly string[] | { watchlist?: readonly string[]; watchlist_slugs?: readonly string[] } | null | undefined,
): string | null {
  const wanted = watchlistFrom(watchlist);
  const present = new Set(board.map((row) => row.slug));
  const missing = wanted.filter((slug) => !present.has(slug));
  if (missing.length > 0) {
    const label = missing.length > 1 ? "watchlist slugs" : "watchlist slug";
    return `the board misses ${missing.length} ${label}: ${missing.slice(0, 5).join(", ")}`;
  }
  for (let i = 0; i < board.length; i += 1) {
    if (board[i].rank !== i + 1) {
      return `rank ${i + 1} is ${board[i].rank}`;
    }
  }
  for (let i = 1; i < board.length; i += 1) {
    if (board[i].implied_value_usd > board[i - 1].implied_value_usd) {
      return `row ${i + 1} outranks row ${i} on implied value`;
    }
  }
  if (
    board.length >= 2 &&
    board[0].implied_value_usd === board[board.length - 1].implied_value_usd
  ) {
    return `all ${board.length} rows share the same implied value $${board[0].implied_value_usd}: a board that ranks nothing by value is not a ranking`;
  }
  for (const row of board) {
    const steps = row.farm_steps ?? [];
    if (steps.length < 3 || steps.length > 12) {
      return `${row.slug} has ${steps.length} farm steps`;
    }
    for (const step of steps) {
      if (step.length < MIN_STEP_LEN || step.length > MAX_STEP_LEN) {
        return `${row.slug} has a farm step of ${step.length} characters`;
      }
    }
    if (
      !Number.isSafeInteger(row.implied_value_usd) ||
      row.implied_value_usd <= 0
    ) {
      return `${row.slug} has implied value ${row.implied_value_usd}`;
    }
  }
  return null;
}

// ---------- building the radar ----------

export function buildRadar(snapshot: SnapshotFile): {
  board: BoardEntry[];
  dashboard: DashboardPack;
} {
  const snapshotMs = dayStartMs(snapshot.as_of);
  const bySlug = new Map<string, ProtocolRecord>();
  for (const record of snapshot.protocols) {
    if (!bySlug.has(record.slug)) bySlug.set(record.slug, record);
  }

  // Watchlist first, then every other rankable protocol by size, each only
  // once. The final ranking is decided by implied value, not by this order.
  const picked = new Map<string, ProtocolRecord>();
  for (const slug of snapshot.watchlist) {
    const record = bySlug.get(slug);
    if (record !== undefined && isRankable(record)) picked.set(slug, record);
  }
  const rest = snapshot.protocols
    .filter((record) => isRankable(record) && !picked.has(record.slug))
    .sort(byTvlDescSlugAsc);
  for (const record of rest) picked.set(record.slug, record);

  const scored = [...picked.values()].map((record) => ({
    record,
    score: scoreProtocol(record, snapshotMs),
  }));
  scored.sort((a, b) => {
    if (b.score.implied !== a.score.implied) return b.score.implied - a.score.implied;
    return compareText(a.record.slug, b.record.slug);
  });
  const board = scored.map((entry, index) =>
    boardEntryFor(entry.record, entry.score, index + 1),
  );

  const live = snapshot.protocols
    .filter((record) => !isPreToken(record) && record.category !== "CEX")
    .sort((a, b) => {
      const aCap = a.mcap_usd === null ? Number.NEGATIVE_INFINITY : a.mcap_usd;
      const bCap = b.mcap_usd === null ? Number.NEGATIVE_INFINITY : b.mcap_usd;
      if (bCap !== aCap) return bCap - aCap;
      if (b.tvl_usd !== a.tvl_usd) return b.tvl_usd - a.tvl_usd;
      return compareText(a.slug, b.slug);
    })
    .slice(0, LIVE_LIMIT)
    .map((record) => liveEntryFor(record));

  const setAside = snapshot.protocols
    .filter((record) => isPreToken(record) && setAsideReason(record) !== null)
    .sort(byTvlDescSlugAsc)
    .map((record) =>
      setAsideEntryFor(record, setAsideReason(record) as string),
    );

  const watchlistSet = new Set(snapshot.watchlist);
  const earlySize = board.filter((row) => !watchlistSet.has(row.slug)).length;
  const totalImplied = board.reduce(
    (sum, row) => sum + row.implied_value_usd,
    0,
  );

  const dashboard: DashboardPack = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model: {
      base_multiple: BASE_RATE,
      growth_weight: GROWTH_SHARE,
      growth_floor: GROWTH_LOW,
      growth_cap: GROWTH_HIGH,
      maturity_floor: MATURITY_BASE,
      maturity_range: MATURITY_SPAN,
      maturity_days: MATURITY_DAYS,
      unknown_age_days: FALLBACK_AGE,
      breadth_weight: BREADTH_STEP,
      breadth_cap: BREADTH_LIMIT,
    },
    model_version: MODEL_TAG,
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    early_size: earlySize,
    live_size: live.length,
    set_aside_size: setAside.length,
    total_implied_usd: totalImplied,
    watchlist_slugs: [...snapshot.watchlist],
    rows: board.map((row) => compactEntryFor(row)),
    live,
    set_aside: setAside,
  };

  return { board, dashboard };
}

// ---------- serialisation ----------

export function dataScript(dashboard: DashboardPack): string {
  return `window.RADAR=${JSON.stringify(dashboard)};\n`;
}
