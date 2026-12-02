'use strict';
// Remakes the team logos in data/logos/<league>.json. Run by hand: node generator/make-logos.js [league...]
//
// Each logo is fetched from the same ESPN API the sports pages use. Its empty border is trimmed,
// then the WHOLE logo is shrunk to fit the box (never cut to fill it), and drawn with half blocks
// as a stencil: the logo is solid, with a dark line wherever two of its colours meet.
// The stencil is the same as the Builder's logo converter (logoToBlocks in its model.js).
const fs = require('fs');
const path = require('path');
const sharp = require('sharp');

const API = 'https://site.api.espn.com/apis/site/v2/sports/';
const LEAGUES = { nhl: 'hockey/nhl', nba: 'basketball/nba', mlb: 'baseball/mlb', nfl: 'football/nfl', mls: 'soccer/usa.1', epl: 'soccer/eng.1', wnba: 'basketball/wnba' };
const MAX_W = 36;          // characters (one dot each across)
const MAX_DOTS_H = 34;     // dots down (two per row): at most 17 rows
const S = 4;               // pixels of the source per dot

function logoToBlocks(data, w, rows, opts = {}) {
  const scale = opts.scale || 4, line = opts.line || 1, edge = opts.edge || 110;
  const bw = w * scale, bh = rows * 2 * scale;
  const on = new Float32Array(w * rows * 2);
  const at = (x, y) => (y * bw + x) * 4;
  const solid = (x, y) => x >= 0 && y >= 0 && x < bw && y < bh && data[at(x, y) + 3] >= 128;
  const NEAR = [[line, 0], [0, line], [-line, 0], [0, -line]];
  for (let y = 0; y < bh; y++) {
    for (let x = 0; x < bw; x++) {
      if (!solid(x, y)) continue;
      const i = at(x, y);
      const isEdge = NEAR.some(([dx, dy]) => {
        if (!solid(x + dx, y + dy)) return false;
        const j = at(x + dx, y + dy);
        return Math.abs(data[i] - data[j]) + Math.abs(data[i + 1] - data[j + 1]) + Math.abs(data[i + 2] - data[j + 2]) > edge;
      });
      if (!isEdge) on[Math.floor(y / scale) * w + Math.floor(x / scale)] += 1 / (scale * scale);
    }
  }
  const lit = (x, y) => on[y * w + x] > 0.45;
  const lines = [];
  for (let y = 0; y < rows; y++) {
    let s = '';
    for (let x = 0; x < w; x++) {
      const top = lit(x, y * 2), bottom = lit(x, y * 2 + 1);
      s += top && bottom ? '█' : top ? '▀' : bottom ? '▄' : ' ';
    }
    lines.push(s.replace(/\s+$/, ''));
  }
  while (lines.length && !lines[0]) lines.shift();
  while (lines.length && !lines[lines.length - 1]) lines.pop();
  return lines;
}

async function logoArt(href) {
  const res = await fetch(href, { headers: { 'User-Agent': 'TerminalWebSites/1.0' }, signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw new Error('HTTP ' + res.status);
  // trim the empty border, so the logo itself fills the box
  const trimmed = await sharp(Buffer.from(await res.arrayBuffer())).ensureAlpha().trim().png().toBuffer();
  const { width, height } = await sharp(trimmed).metadata();
  // the biggest size that fits inside MAX_W x MAX_DOTS_H dots, keeping the shape
  const k = Math.min(MAX_W / width, MAX_DOTS_H / height);
  const dotsW = Math.max(4, Math.round(width * k)), dotsH = Math.max(2, Math.round(height * k));
  const rows = Math.ceil(dotsH / 2);
  const { data } = await sharp(trimmed).resize(dotsW * S, dotsH * S, { fit: 'fill' })
    .extend({ bottom: rows * 2 * S - dotsH * S, background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .raw().toBuffer({ resolveWithObject: true });
  return logoToBlocks(data, dotsW, rows, { scale: S, edge: +(process.env.EDGE || 60), line: +(process.env.LINE || 2) });
}

async function league(id) {
  const res = await fetch(API + LEAGUES[id] + '/teams', { signal: AbortSignal.timeout(20000) });
  const teams = (await res.json()).sports[0].leagues[0].teams.map(t => t.team);
  const file = path.join(__dirname, '..', 'data', 'logos', id + '.json');
  const out = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
  let made = 0;
  for (const t of teams) {
    const logo = (t.logos || []).find(l => (l.rel || []).includes('default')) || (t.logos || [])[0];
    if (!logo) continue;
    try { out[t.id] = await logoArt(logo.href); made++; } catch (e) { console.log('  ' + id + ' ' + t.displayName + ': kept the old logo (' + e.message + ')'); }
  }
  fs.writeFileSync(file, JSON.stringify(out, null, 1) + '\n');
  console.log(id + ': ' + made + ' of ' + teams.length + ' logos made');
}

(async () => {
  const ids = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(LEAGUES);
  for (const id of ids) await league(id);
})().catch(e => { console.error(e); process.exit(1); });
