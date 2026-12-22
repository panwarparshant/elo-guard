/* Rebuilds data/drills/*.json, the puzzles behind the Drills page:  node tools/build-drills.js [cache-folder]
 * Samples the Lichess puzzle database (CC0) through the Hugging Face dataset viewer, in rating bands of 100,
 * and keeps up to PER_BAND well-tested puzzles per tactic and band. Takes a few minutes; with a cache folder
 * an interrupted run picks up where it stopped. Each puzzle is stored as [id, rating, fen, moves]. */
const fs = require('fs'), path = require('path');
const THEMES = ['fork', 'pin', 'skewer', 'discoveredAttack', 'capturingDefender', 'deflection', 'trappedPiece', 'hangingPiece', 'backRankMate'];
const LO = 500, HI = 2700, STEP = 100, PAGES = 24, PER_BAND = 30, WORKERS = 3;
const HF = 'https://datasets-server.huggingface.co/filter?dataset=Lichess/chess-puzzles&config=default&split=train';
const cache = process.argv[2], outDir = path.join(__dirname, '..', 'data', 'drills');
const wait = ms => new Promise(r => setTimeout(r, ms));

async function get(where, offset, length) {
  const url = HF + '&where=' + encodeURIComponent(where) + '&offset=' + offset + '&length=' + length;
  for (let n = 0; n < 6; n++) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(30000) });
      if (r.ok) return await r.json();
      if (r.status === 429) await wait(20000);
    } catch (e) { /* try again */ }
    await wait(2000 * (n + 1));
  }
  throw new Error('No answer for ' + where + ' at ' + offset);
}
async function band(lo) {
  const file = cache && path.join(cache, 'band-' + lo + '.json');
  if (file && fs.existsSync(file)) return JSON.parse(fs.readFileSync(file, 'utf8'));
  const where = `"Rating">=${lo} AND "Rating"<${lo + STEP} AND "Popularity">=88 AND "NbPlays">=500 AND "RatingDeviation"<=90`;
  const total = (await get(where, 0, 1)).num_rows_total, rows = [], pages = Math.ceil(total / 100);
  const picks = new Set();
  while (picks.size < Math.min(PAGES, pages)) picks.add(Math.floor(Math.random() * pages));
  for (const p of picks) { rows.push(...(await get(where, p * 100, 100)).rows.map(r => r.row)); await wait(250); }
  if (file) fs.writeFileSync(file, JSON.stringify(rows));
  console.log(lo, 'of', total, 'got', rows.length);
  return rows;
}
(async () => {
  const los = [], out = {};
  for (let lo = LO; lo < HI; lo += STEP) los.push(lo);
  THEMES.forEach(t => { out[t] = []; });
  const work = los.slice(), got = {};
  await Promise.all(Array.from({ length: WORKERS }, async () => { while (work.length) { const lo = work.shift(); got[lo] = await band(lo); } }));
  for (const lo of los) for (const t of THEMES) {
    const seen = new Set();
    out[t].push(...got[lo].filter(r => {
      const n = r.Moves.split(' ').length; // the opponent's move, then ours and the replies: at most 4 of ours
      return n >= 2 && n <= 8 && r.Themes.includes(t) && !seen.has(r.PuzzleId) && seen.add(r.PuzzleId);
    }).slice(0, PER_BAND).map(r => [r.PuzzleId, r.Rating, r.FEN, r.Moves]));
  }
  fs.mkdirSync(outDir, { recursive: true });
  for (const t of THEMES) {
    fs.writeFileSync(path.join(outDir, t + '.json'), '[\n' + out[t].map(x => JSON.stringify(x)).join(',\n') + '\n]\n');
    const per = los.map(lo => out[t].filter(x => x[1] >= lo && x[1] < lo + STEP).length);
    console.log(t, out[t].length, 'per band', per.join(' '));
  }
})().catch(e => { console.error(e.message); process.exit(1); });
