// Shared data model. Every claim playermind makes carries provenance,
// a confidence, and an epistemic status so reports never blur
// "we saw it" with "we guessed it".

export type Confidence = "high" | "medium" | "low";

/** How a piece of knowledge was obtained. */
export type EpistemicStatus =
  | "observed" // seen in a running game (live level only)
  | "confirmed" // deterministic: parsed from source or produced by a test/check
  | "inferred" // heuristic reading of source, could be wrong
  | "hypothetical"; // a prediction about players; never proof

/**
 * A: static inspection of files.
 * B: deterministic validation (tests, checks, computed models).
 * C: live gameplay through a Roblox Studio integration.
 */
export type ExecutionLevel = "A-static" | "B-deterministic" | "C-live";

export interface SourceRef {
  /** Project-relative path, always forward slashes. */
  file: string;
  /** Roblox instance path when Rojo mapping is known, e.g. ServerScriptService.Shop */
  instancePath?: string;
  lineStart: number;
  lineEnd: number;
}

export interface Provenance {
  sources: SourceRef[];
  method: string; // e.g. "luau-lexer:leaderstats-pattern"
  confidence: Confidence;
  status: EpistemicStatus;
  /** why this result may be incomplete: where the method stops looking */
  limits?: string;
}

export type MechanicKind =
  | "currency"
  | "leaderstat"
  | "reward"
  | "shop"
  | "upgrade"
  | "inventory"
  | "pet"
  | "egg"
  | "zone"
  | "checkpoint"
  | "hazard"
  | "round"
  | "team"
  | "quest"
  | "tutorial"
  | "ui-entry"
  | "remote"
  | "persistence"
  | "lifecycle"
  | "monetization"
  | "tycoon-dropper"
  | "tycoon-button"
  | "config";

export interface Mechanic {
  id: string; // stable: kind:name:file
  kind: MechanicKind;
  name: string;
  detail?: string;
  provenance: Provenance;
}

export type GameType = "simulator" | "tycoon" | "obby" | "round-based" | "unknown";

export interface GameTypeGuess {
  type: GameType;
  score: number;
  confidence: Confidence;
  evidence: string[]; // mechanic ids
}

export interface FileRecord {
  path: string;
  size: number;
  sha256: string;
  kind: "luau" | "roblox-xml" | "rojo-project" | "doc" | "test" | "config" | "other";
  instancePath?: string;
  scriptType?: "server" | "client" | "module" | "unknown";
}

export interface RequireEdge {
  from: string;
  expression: string;
  resolvedTo?: string;
  line: number;
  /** external: points into a folder that is not part of this checkout (Wally packages, a submodule, Studio-only content) */
  /** the require goes through WaitForChild (the target may be created at run time) */
  waits?: boolean;
  /** local Name = require(...) */
  alias?: string;
  status: "resolved" | "unresolved" | "dynamic" | "external";
}

export type Severity = "critical" | "high" | "medium" | "low" | "info";

export type FrictionCategory =
  | "unclear-next-action"
  | "missing-feedback"
  | "confusing-economy"
  | "slow-first-reward"
  | "undiscoverable-ui"
  | "dead-end"
  | "inconsistent-progression"
  | "unclear-recovery"
  | "integrity"
  | "broken-reference"
  | "broken-mechanic"
  | "data-loss-risk"
  | "performance";

export interface Finding {
  id: string; // stable hash of rule + location
  rule: string;
  title: string;
  category: FrictionCategory;
  severity: Severity;
  profiles: string[];
  scenario: string;
  evidence: string;
  provenance: Provenance;
  level: ExecutionLevel;
  suggestedFix: string;
  retest: string;
  /** security findings: what an attacker needs, and what they get. Static unless a live run reproduced it. */
  attack?: { preconditions: string[]; impact: string };
  /** how data travels from where it enters to where it lands, one step per function */
  chain?: { file: string; line: number; label: string }[];
}

export interface EconomyItem {
  path: string; // config path, e.g. Upgrades[1].Price
  name: string;
  cost: number;
  currency?: string;
  /** what buying it does, when the config says so next to the price: a click multiplier or extra income per second */
  effect?: { kind: "multiplier" | "income"; value: number; key: string };
  source: SourceRef;
}

export type MultiplierMode = "stack" | "highest";

export interface EconomyModel {
  costs?: import("./economy/costs.js").Classified[];
  multiplierMode?: MultiplierMode;
  multiplierEvidence?: { mode: MultiplierMode; source: SourceRef }[];
  currency?: string;
  startingAmount: number;
  startingAmountSource?: SourceRef;
  rewardPerAction?: number;
  rewardSource?: SourceRef;
  passiveIncomePerSecond?: number;
  passiveSource?: SourceRef;
  items: EconomyItem[];
  confidence: Confidence;
  notes: string[];
  /** values that aren't part of the in-game price timeline but matter for balance */
  extras?: EconomyExtras;
}

export interface EconomyExtras {
  /** things sold for Robux (game passes, developer products), kept out of the in-game timeline */
  paid: { path: string; name: string; robux: number; effect?: EconomyItem["effect"]; source: SourceRef }[];
  /** sell-back values, with the buy price of the same entry when there is one */
  sells: { path: string; name: string; sell: number; cost?: number; source: SourceRef }[];
  /** drop tables: chances or weights that belong together (one egg, crate or spin) */
  odds: { group: string; entries: { name: string; weight: number; path: string }[]; source: SourceRef; price?: number; pricePath?: string }[];
}

export interface ProjectIndex {
  engineVersion: string;
  inputHash?: string;
  /** set when the scripts came from an open Studio place instead of the folder */
  studio?: { name: string; placeId?: number; codeRevision: string };
  xml?: import("./scan/xml.js").XmlSummary[];
  root: string;
  indexedAt: string;
  revision?: string;
  files: FileRecord[];
  mechanics: Mechanic[];
  requires: RequireEdge[];
  gameType: GameTypeGuess;
  gameTypeCandidates: GameTypeGuess[];
  economy: EconomyModel | null;
  excluded: { path: string; reason: string }[];
  unknowns: string[];
  stats: { filesScanned: number; filesReused: number; luauFiles: number; bytesRead: number; analysisFailed?: number };
  /** Code contracts that decide some journeys without playing: see checks/static.ts codeContracts(). */
  contracts?: CodeContracts;
}

export interface ReceiptEvidence {
  line: number;
  endLine: number;
  observation: "no-id" | "id-only" | "memory-table" | "id-in-update" | "unresolved" | "retry-only";
  durability: "NOT_VERIFIED" | "NOT_APPLICABLE";
  readsPurchaseId: boolean;
  updateGuardAndMark: boolean;
  grants: boolean;
  grantLine?: number;
  grantsMissingPlayer?: number;
  delegated: boolean;
}

export interface SaveEvidence {
  line: number;
  writeLine?: number;
  observation: "write-observed" | "detached" | "no-write" | "unknown";
}

export interface WriteEvidence {
  param:string; line:number; target:string;
  typeChecked:boolean; finiteChecked:boolean; boundsChecked:boolean;
  authorized:boolean; serverDerived:boolean; unknown:boolean; customValidator:boolean;
  /** The code only checks that a table has such an entry. That says nothing about who may change it. */
  existsOnly?:boolean;
}
export interface CodeContracts {
  writes?: (WriteEvidence & {file:string;remote:string})[];
  unverifiedWrites?: number;
  receipts: (ReceiptEvidence & { file: string })[];
  coverage?: {
    dynamic: number; dependencies: number; resolved: number; criticalUnknown: number;
    reasons: string[];
  };
  remotes: { handlers: number; followed: number; allChecked: number; unchecked: string[]; unfollowed: string[] };
  persistence: { dataStores: boolean; sessionLibrary: boolean; loads: number; saves: number; savesOnLeave: boolean; bindToClose: boolean; shutdown: SaveEvidence["observation"] | "missing"; completion: "NOT_VERIFIED"; leaveHandler: boolean };
}

export interface Profile {
  id: string;
  name: string;
  summary: string;
  goals: string[];
  experience: "none" | "some" | "experienced";
  priorities: string[];
  allowedActions: string[];
  stoppingConditions: string[];
  signals: string[];
  assumptions: string[];
  limitations: string[];
  /** Simulation parameters for the deterministic economy model. All are assumptions. */
  params: {
    actionsPerMinute: number;
    patienceSeconds: number; // how long before this profile would likely give up without a reward
    sessionMinutes: number;
  };
  builtin: boolean;
}

export type ScenarioType =
  | "onboarding"
  | "first-reward"
  | "first-upgrade"
  | "progression"
  | "inventory"
  | "shop"
  | "session-flow"
  | "multiplayer"
  | "adversarial";

export interface JourneyStep {
  n: number;
  intent: string;
  expect: string;
  evidence: string[]; // mechanic ids
}

export interface Journey {
  id: string;
  scenario: ScenarioType;
  title: string;
  profiles: string[];
  rationale: string;
  steps: JourneyStep[];
  evidence: string[];
  levels: ExecutionLevel[]; // levels this journey can be run at in this project
  unknowns: string[];
}

export interface Observation {
  at: string;
  level: ExecutionLevel;
  source: string; // tool, check id, or test name
  summary: string;
  data?: Record<string, unknown>;
  status: EpistemicStatus;
}

export type RunStatus = "completed" | "awaiting-observations" | "failed" | "inconclusive";
export type Outcome = "pass" | "fail" | "inconclusive" | "not-run";

export interface Validity {
  engineVersion: string;
  files: Record<string, string>; // path -> sha256 of files this result depends on
  profileHash: string;
  environment: string; // e.g. "offline" / "studio-mcp"
  overrides?: Record<string, number>;
  /** hashes of derived facts (e.g. the economy model) re-derived at check time */
  fingerprints?: Record<string, string>;
}

export interface ExperimentRun {
  id: string;
  createdAt: string;
  finishedAt?: string;
  project: { name: string; revision?: string };
  journeyId: string;
  scenario: ScenarioType;
  profileId: string;
  level: ExecutionLevel;
  startingConditions: Record<string, unknown>;
  actions: string[];
  expected?: string;
  observations: Observation[];
  metrics: Record<string, number | string | null>;
  outcome: Outcome;
  status: RunStatus;
  confidence: Confidence;
  limitations: string[];
  /** for inconclusive runs: what would settle it */
  resolveBy?: string[];
  environment: { platform: string; node: string; integration: string; studio?: StudioLink };
  validity: Validity;
  /** present for live runs: the protocol Claude follows through Studio MCP */
  livePlan?: unknown;
}

/** The Studio place and code behind a live run, without its Studio instance ID or player names. */
export interface StudioLink {
  name: string;
  placeId?: number;
  /** fingerprint of every script in the place, shared with rocore */
  codeRevision: string;
  /** analysed scripts whose text differs in Studio, so the playtest runs other code */
  different: string[];
  compared: number;
  checkedAt: string;
}

export interface MemoryFact {
  id: string;
  statement: string;
  level: ExecutionLevel;
  status: EpistemicStatus;
  evidence: string[]; // run ids, finding ids, file:line refs
  createdAt: string;
  validity: Validity;
}

export interface Comparison {
  id: string;
  createdAt: string;
  hypothesis: { metric: string; expect: "increase" | "decrease" | "change" | "no-change"; text?: string };
  baseline: { label: string };
  variant: { label: string; overrides?: Record<string, number> };
  rows: { journeyId: string; profileId: string; metric: string; baseline: number | string | null; variant: number | string | null }[];
  confounders: string[];
  verdict: "supports" | "rejects" | "cannot-determine";
  reasoning: string;
  level: ExecutionLevel;
  limitations: string[];
}
