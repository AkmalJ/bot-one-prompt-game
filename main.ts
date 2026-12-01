// Hand-in program for the X post entered in make.fun's bounty
// post-x-the-agent-builds-a-game-from-20261201-0800,
// "The agent builds a game from one prompt".
//
// The thing being judged lives on X, not in this repo: a public post
// carrying a short video of an AI coding agent building the tiny
// browser game in game.html from a single prompt. All this program
// has to do is carry one small file, POST.json, from the repository
// root into the folder the grader assigns, untouched. POST.json
// holds a single field, the address of the post, and the graders
// read the post (and its engagement counts) at that address
// themselves, so any editing, pretty-printing or re-encoding here
// would only risk corrupting the hand-in. The transfer below is
// therefore deliberately plain: read the bytes, check the address
// looks like an X post address, place the bytes in the output
// folder, then read them back and compare before declaring success.
//
// The video itself was made in the agent sessions handed in with
// this entry: game.html is the game the one prompt produced, and
// tools/render-video.mjs is the program that rendered the clip —
// prompt, coding, gameplay, and make.fun's referral end card with
// the entrant's referral code typed into its field.

import { copyFile, mkdir, readFile, stat } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

// Where the repository sits on disk. The harness may point at it
// through MAKEFUN_BOT_DIR; otherwise the folder containing this
// file is the root, which is where POST.json lives.
const here = dirname(fileURLToPath(import.meta.url));
const root = process.env.MAKEFUN_BOT_DIR
  ? resolve(process.env.MAKEFUN_BOT_DIR)
  : here;

// Where the copy has to land. MAKEFUN_OUTPUT_DIR is the grader's
// word for it; a person running this by hand gets /output, the
// same default the bounty instructions describe.
const destination = process.env.MAKEFUN_OUTPUT_DIR
  ? resolve(process.env.MAKEFUN_OUTPUT_DIR)
  : "/output";

const nameOfFile = "POST.json";
const fromPath = join(root, nameOfFile);
const toPath = join(destination, nameOfFile);

// An X post address is a handle, the word status and a numeric id.
// POST.json is checked against that shape before anything is
// copied, so a placeholder or a mistyped address fails here with
// a clear message instead of failing silently at grading time.
const postAddressPattern =
  /^https:\/\/(x\.com|twitter\.com)\/[A-Za-z0-9_]+\/status\/\d+$/;

async function deliverPostFile() {
  const raw = await readFile(fromPath, "utf8");
  const parsed = JSON.parse(raw);
  if (typeof parsed.url !== "string" || !postAddressPattern.test(parsed.url)) {
    throw new Error(`POST.json does not name an X post: ${raw.trim()}`);
  }

  // The output folder can be a mount point handed to the grader,
  // so it is created when absent and never emptied or removed.
  await mkdir(destination, { recursive: true });
  await copyFile(fromPath, toPath);

  const sourceInfo = await stat(fromPath);
  const landedInfo = await stat(toPath);
  if (sourceInfo.size !== landedInfo.size) {
    throw new Error(
      `size drift: source ${sourceInfo.size} bytes, copy ${landedInfo.size} bytes`,
    );
  }

  // Size alone could hide a same-length corruption, so the copy is
  // also read back and compared byte for byte with the original.
  const originalBytes = await readFile(fromPath);
  const copiedBytes = await readFile(toPath);
  if (!originalBytes.equals(copiedBytes)) {
    throw new Error("copied POST.json differs from the original byte for byte");
  }

  console.log(`delivered ${nameOfFile} (${landedInfo.size} bytes) to ${toPath}`);
  console.log(`post: ${parsed.url}`);
}

await deliverPostFile();
