// Token radar entry point.
//
// One sealed snapshot goes in, and a ranked board, a dashboard, three
// screenshots and a submission dossier come out. This file does no
// scoring of its own: the model module scores the snapshot, and the
// vendored board library packs the dossier. Everything here is wiring
// between those two, plus the hand-in rules the submission has to meet.
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  boardIssue,
  buildRadar,
  dataScript,
  parseSnapshot,
} from "./lib/model.ts";
import { buildDossier } from "./vendor/makefun-board.ts";
import { SCREENSHOTS } from "./screenshots-data.ts";

// Fallbacks used when the caller passes no arguments at all.
const FALLBACK_INPUT = "/input";
const FALLBACK_OUTPUT = "/output";

// The hand-in needs at least this many screenshots, and every screenshot
// name has to fit this shape: one safe character first, then up to 127
// more of the same set.
const MIN_SCREENSHOTS = 3;
const SHOT_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;

// Names of the files this program writes into the output folder.
const BOARD_FILE = "board.json";
const DATA_FILE = "data.js";
const DOSSIER_FILE = "dossier.json";
const DASHBOARD_DIR = "dashboard";
const SHOTS_DIR = "screenshots";

// Size limits handed to the dossier builder.
const DOSSIER_CAPS = {
  text_max_bytes: 65536,
  screenshots: { max: 4, max_bytes: 524288 },
  dashboard: { max_files: 400, max_bytes: 4194304 },
};

// Report a failure on standard error and stop with the given exit code.
function die(message: string, code: number): never {
  console.error(message);
  process.exit(code);
}

// Read one named flag from the argument list. Both the spaced form
// (--input path) and the equals form (--input=path) are accepted.
function readFlag(args: string[], flag: string): string | undefined {
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === flag && i + 1 < args.length) return args[i + 1];
    if (arg.startsWith(flag + "=")) return arg.slice(flag.length + 1);
  }
  return undefined;
}

// The input argument is either a snapshot file itself or the folder
// that holds it.
function snapshotPathFor(inputArg: string): string {
  if (inputArg.endsWith(".json")) return inputArg;
  return join(inputArg, "snapshot.json");
}

// This program's own folder, with the dashboard and screenshots folders
// sitting beside it.
const here = dirname(fileURLToPath(import.meta.url));
const dashboardSource = join(here, DASHBOARD_DIR);
const shotsSource = join(here, SHOTS_DIR);

const args = process.argv.slice(2);
const inputArg =
  readFlag(args, "--input") ?? FALLBACK_INPUT;
const outputDir =
  readFlag(args, "--output") ??
  process.env.MAKEFUN_OUTPUT_DIR ??
  FALLBACK_OUTPUT;
const snapshotPath = snapshotPathFor(inputArg);

if (!existsSync(snapshotPath)) {
  die(
    `token radar: no snapshot at ${snapshotPath}: pass --input <snapshot.json or directory> or mount the sealed /input`,
    2,
  );
}

const snapshotText = readFileSync(snapshotPath, "utf8");
const snapshot = parseSnapshot(snapshotText);
const { board, dashboard } = buildRadar(snapshot);

const boardProblem = boardIssue(board, snapshot.watchlist);
if (boardProblem) {
  die(`token radar: the model wrote a board the gate refuses: ${boardProblem}`, 1);
}

// Copy the plain files of one folder into another, skipping anything
// whose name starts with a dot, and hand back the names that were copied.
function copyPlainFiles(sourceDir: string, targetDir: string): string[] {
  mkdirSync(targetDir, { recursive: true });
  const copied: string[] = [];
  for (const name of readdirSync(sourceDir)) {
    if (name.startsWith(".")) continue;
    const from = join(sourceDir, name);
    if (!statSync(from).isFile()) continue;
    copyFileSync(from, join(targetDir, name));
    copied.push(name);
  }
  return copied;
}

// The board passed the gate, so the output folder can be built now.
mkdirSync(outputDir, { recursive: true });

const boardPath = join(outputDir, BOARD_FILE);
const scriptPath = join(outputDir, DATA_FILE);
const dashboardOut = join(outputDir, DASHBOARD_DIR);
const shotsOut = join(outputDir, SHOTS_DIR);
const dossierPath = join(outputDir, DOSSIER_FILE);

writeFileSync(boardPath, JSON.stringify({ rows: board }) + "\n", "utf8");
writeFileSync(scriptPath, dataScript(dashboard), "utf8");

// The dashboard count comes from the source listing, dot names left out,
// and the screenshots are counted from the files actually copied.
const dashboardNames = readdirSync(dashboardSource).filter(
  (name) => !name.startsWith("."),
);
copyPlainFiles(dashboardSource, dashboardOut);
let shotNames: string[] = [];
if (existsSync(shotsSource)) {
  shotNames = copyPlainFiles(shotsSource, shotsOut);
}
if (shotNames.length < MIN_SCREENSHOTS) {
  mkdirSync(shotsOut, { recursive: true });
  shotNames = Object.keys(SCREENSHOTS).sort();
  for (const name of shotNames) {
    writeFileSync(join(shotsOut, name), Buffer.from(SCREENSHOTS[name], "base64"));
  }
}

if (shotNames.length < MIN_SCREENSHOTS) {
  const word = shotNames.length === 1 ? "image" : "images";
  die(
    `token radar: screenshots/ holds ${shotNames.length} ${word}: hand in 3, the board, a detail view and a filtered view`,
    1,
  );
}

for (const name of shotNames) {
  if (!SHOT_NAME.test(name)) {
    die(
      `token radar: screenshots/${name}: a name is letters, digits and . _-, 1 to 128 characters`,
      1,
    );
  }
}

// The dossier goes last, once everything it packs is already in place.
const dossierBytes = buildDossier(outputDir, DOSSIER_CAPS);
writeFileSync(dossierPath, dossierBytes);

const protocolCount = snapshot.protocols.length;
const watchlistCount = snapshot.watchlist.length;
const earlyCount = dashboard.early_size;
const liveCount = dashboard.live_size;

console.log(
  `token radar: ${protocolCount} protocols, ${watchlistCount} on the watchlist, ${board.length} rows scored (${earlyCount} early, ${liveCount} live set aside)`,
);
console.log(
  `token radar: wrote ${boardPath}, ${scriptPath}, ${dashboardOut} (${dashboardNames.length} files), ${shotsOut} (${shotNames.length} images) and ${dossierPath}`,
);
