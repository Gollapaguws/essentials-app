#!/usr/bin/env node
/**
 * Compare freshly rendered console screenshots with the committed baseline.
 *
 * The theme's risk is silent drift: a token tweak, a font swap or a new badge
 * that pushes a label under AA does not break the build, and nobody looks at
 * eleven screens by hand on every PR. `npm run render:console` writes the
 * screenshots; this diffs them.
 *
 *   npm run check:visual              # compare
 *   npm run check:visual -- --update  # accept the current renders as baseline
 *
 * The comparison decodes PNGs with node:zlib, so it needs no image dependency.
 * A missing baseline is not a failure: it prints what to run.
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { inflateSync } from "node:zlib";

const RENDERS = "artifacts/console";
const BASELINE = "apps/web/visual-baseline";
/** A channel must move this far to count as changed, so JPEG-free PNG output
 *  still tolerates sub-pixel antialiasing. */
const CHANNEL_TOLERANCE = 12;
/** Above this share of changed pixels the screen has actually changed. */
const PIXEL_BUDGET = 0.002;
const update = process.argv.includes("--update");

/** Minimal PNG reader: 8-bit, non-interlaced, RGB or RGBA, every filter type. */
function decodePng(buffer) {
  if (buffer.readUInt32BE(0) !== 0x89504e47) throw new Error("not a PNG");
  let offset = 8;
  let width = 0;
  let height = 0;
  let depth = 0;
  let colorType = 0;
  let interlaced = 0;
  const chunks = [];

  while (offset < buffer.length) {
    const length = buffer.readUInt32BE(offset);
    const type = buffer.toString("ascii", offset + 4, offset + 8);
    const data = buffer.subarray(offset + 8, offset + 8 + length);
    offset += length + 12;
    if (type === "IHDR") {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      depth = data[8];
      colorType = data[9];
      interlaced = data[12];
    } else if (type === "IDAT") chunks.push(data);
    else if (type === "IEND") break;
  }

  if (depth !== 8) throw new Error(`unsupported bit depth ${depth}`);
  if (interlaced) throw new Error("interlaced PNG is not supported");
  const channels = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[colorType];
  if (!channels) throw new Error(`unsupported colour type ${colorType}`);

  const raw = inflateSync(Buffer.concat(chunks));
  const stride = width * channels;
  const out = Buffer.alloc(height * stride);
  let previous = Buffer.alloc(stride);

  for (let y = 0; y < height; y += 1) {
    const filter = raw[y * (stride + 1)];
    const line = Buffer.from(raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1)));
    for (let x = 0; x < stride; x += 1) {
      const left = x >= channels ? line[x - channels] : 0;
      const up = previous[x];
      const upLeft = x >= channels ? previous[x - channels] : 0;
      if (filter === 0) continue;
      if (filter === 1) line[x] = (line[x] + left) & 255;
      else if (filter === 2) line[x] = (line[x] + up) & 255;
      else if (filter === 3) line[x] = (line[x] + ((left + up) >> 1)) & 255;
      else if (filter === 4) {
        const p = left + up - upLeft;
        const pa = Math.abs(p - left);
        const pb = Math.abs(p - up);
        const pc = Math.abs(p - upLeft);
        line[x] = (line[x] + (pa <= pb && pa <= pc ? left : pb <= pc ? up : upLeft)) & 255;
      } else throw new Error(`unsupported PNG filter ${filter}`);
    }
    line.copy(out, y * stride);
    previous = line;
  }

  return { width, height, channels, data: out };
}

function compare(before, after) {
  if (before.width !== after.width || before.height !== after.height) {
    return { changed: 1, reason: `size ${before.width}×${before.height} → ${after.width}×${after.height}` };
  }
  const { channels } = before;
  const pixels = before.width * before.height;
  let changed = 0;
  for (let i = 0; i < pixels; i += 1) {
    const at = i * channels;
    let delta = 0;
    for (let c = 0; c < Math.min(3, channels); c += 1) {
      delta = Math.max(delta, Math.abs(before.data[at + c] - after.data[at + c]));
    }
    if (delta > CHANNEL_TOLERANCE) changed += 1;
  }
  return { changed: changed / pixels };
}

if (!existsSync(RENDERS)) {
  console.log(`SKIP  no renders in ${RENDERS} — run \`npm run render:console\` first`);
  process.exit(0);
}

const shots = readdirSync(RENDERS).filter((file) => file.endsWith(".png"));
if (!shots.length) {
  console.log(`SKIP  ${RENDERS} holds no screenshots`);
  process.exit(0);
}

mkdirSync(BASELINE, { recursive: true });

if (update) {
  for (const file of shots) copyFileSync(join(RENDERS, file), join(BASELINE, file));
  writeFileSync(
    join(BASELINE, "README.md"),
    [
      "# Visual baseline",
      "",
      "Committed renders of the light console, one per route and width. Written by",
      "`npm run check:visual -- --update` after `npm run render:console`.",
      "",
      "These exist because nothing on the light-theme branch was ever rendered: a",
      "token or font change can pass every other check and still wreck a screen.",
      "",
      "`npm run check:visual` compares the current renders against these and fails",
      "when more than 0.2% of a screen's pixels move.",
      "",
      "A render needs a running dashboard and a signed-in account, so regenerate",
      "them rather than committing stale ones:",
      "",
      "```bash",
      "CONSOLE_EMAIL=… CONSOLE_PASSWORD=… npm run render:console",
      "npm run check:visual -- --update",
      "```",
      "",
    ].join("\n"),
  );
  console.log(`Baseline updated with ${shots.length} screenshot(s) in ${BASELINE}.`);
  process.exit(0);
}

const failures = [];
const missing = [];
for (const file of shots) {
  const baseline = join(BASELINE, file);
  if (!existsSync(baseline)) {
    missing.push(file);
    continue;
  }
  const { changed, reason } = compare(decodePng(readFileSync(baseline)), decodePng(readFileSync(join(RENDERS, file))));
  const ok = changed <= PIXEL_BUDGET;
  if (!ok) failures.push({ file, changed, reason });
  console.log(`${ok ? "pass" : "FAIL"}  ${file.padEnd(34)} ${(changed * 100).toFixed(2)}% changed${reason ? ` (${reason})` : ""}`);
}

if (missing.length) console.log(`\nNo baseline yet for ${missing.length} screen(s): ${missing.join(", ")}`);
if (failures.length) {
  console.error(`\n${failures.length} screen(s) drifted. Look at ${RENDERS}, then re-baseline if the change was intended.`);
  process.exit(1);
}
if (!shots.length) {
  console.log("SKIP  nothing to compare");
  process.exit(0);
}
console.log("\nEvery screen matches its baseline.");
