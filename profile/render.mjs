#!/usr/bin/env node
// Renders every card twice (light + dark) into profile/cards/ and writes README.md.
// Pure SVG + inline CSS keyframes: no JavaScript, no hover, no outside files in the SVGs.

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import sharp from 'sharp';
import subsetFont from 'subset-font';
import * as simpleIcons from 'simple-icons';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.dirname(here);
const cardDir = path.join(here, 'cards');
const fontPath = path.join(here, 'assets', 'JetBrainsMono-Variable.ttf');
const fontBuffer = await readFile(fontPath);
const config = JSON.parse(await readFile(path.join(here, 'config.json'), 'utf8'));

let fetched = null;
try {
  fetched = JSON.parse(await readFile(path.join(here, 'data', 'github.json'), 'utf8'));
} catch {
  fetched = null;
}
const SAMPLE = !fetched;
const data = SAMPLE ? sampleData() : fetched;
const LABEL = SAMPLE ? 'Sample data' : '';

const PALETTE = {
  light: {
    card: '#FBF3EC', border: '#EAD3CC', text: '#1E0B0C', secondary: '#7A5E5A',
    squares: ['#F1E2DD', '#F7C6BF', '#F08A80', '#E1141A', '#9A0B10'],
  },
  dark: {
    card: '#140A0B', border: '#2E1A1C', text: '#FBF3EC', secondary: '#A98F8B',
    squares: ['#24100F', '#5A0D12', '#9A1218', '#E1141A', '#FF5A5E'],
  },
};

// ---------------------------------------------------------------------------
// Sample data (used when no GitHub data was fetched)
// ---------------------------------------------------------------------------

function hash7(text) {
  let h = 0x811c9dc5;
  for (const ch of String(text)) {
    h ^= ch.charCodeAt(0);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(7, '0').slice(0, 7);
}

function mulberry32(seed) {
  let a = seed;
  return function random() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function computeStreaks(days) {
  let current = 0;
  for (let i = days.length - 1; i >= 0; i -= 1) {
    if (days[i].count > 0) current += 1; else break;
  }
  let longest = 0;
  let longestStart = null;
  let longestEnd = null;
  let run = 0;
  let runStart = null;
  for (const day of days) {
    if (day.count > 0) {
      if (run === 0) runStart = day.date;
      run += 1;
      if (run > longest) {
        longest = run;
        longestStart = runStart;
        longestEnd = day.date;
      }
    } else {
      run = 0;
      runStart = null;
    }
  }
  return { current, longest, longestStart, longestEnd };
}

function sampleData() {
  const today = new Date();
  today.setHours(12, 0, 0, 0);
  const days = [];
  for (let i = 364; i >= 0; i -= 1) {
    const date = new Date(today.getTime() - i * 86400000).toISOString().slice(0, 10);
    days.push({ date, count: 0 });
  }
  const rand = mulberry32(20261220);
  for (let i = 0; i < days.length; i += 1) {
    const d = new Date(`${days[i].date}T12:00:00Z`);
    if (d >= new Date(`${days[364 - 11].date}T12:00:00Z`)) days[i].count = 1 + Math.floor(rand() * 8);
    else days[i].count = rand() < 0.2 ? 0 : 1 + Math.floor(rand() * 9);
  }
  // longest streak: last 47 non-zero days
  const activeIdx = [];
  for (let i = days.length - 1; i >= 0; i -= 1) {
    if (days[i].count > 0) activeIdx.push(i);
  }
  for (let k = 0; k < 47 && k < activeIdx.length; k += 1) {
    const i = activeIdx[activeIdx.length - 1 - k];
    days[i].count = 2 + Math.floor(rand() * 12);
  }
  const about = config.about.length ? [...config.about] : ['Minecraft Java Launcher for Android.'];
  const extra = [
    'polish: glass theme for landscape screens',
    'feat: one-click FPS mod pack',
    'fix: modrinth dependency resolution',
    'refactor: instance manager state',
    'docs: update setup notes',
  ];
  const commits = [...about, ...extra].slice(0, 6).map((message, i) => {
    const d = new Date(today.getTime() - (i + 1) * (2 + i) * 86400000);
    return { hash: hash7(message), message, date: d.toISOString().slice(0, 10) };
  });
  const languages = [
    { name: 'Kotlin', color: '#A97BFF', percent: 38 },
    { name: 'Java', color: '#B07219', percent: 24 },
    { name: 'XML', color: '#0060AC', percent: 14 },
    { name: 'C++', color: '#F34B7D', percent: 11 },
    { name: 'TypeScript', color: '#3178C6', percent: 8 },
    { name: 'Other', color: '#7A5E5A', percent: 5 },
  ];
  return {
    source: 'sample',
    login: config.githubUsername,
    name: config.headerName,
    totals: { commits: 1284, prs: 86, issues: 41, stars: 312, repos: 24 },
    contributions: {
      total: days.reduce((s, d) => s + d.count, 0),
      ...computeStreaks(days),
      days,
    },
    languages,
    commits,
  };
}

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

const esc = (s) => String(s)
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;')
  .replace(/'/g, '&apos;');

const fmt = (n) => new Intl.NumberFormat('en-US').format(n ?? 0);

const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));

function wrap(text, maxChars) {
  const words = String(text).split(/\s+/).filter(Boolean);
  const lines = [];
  let line = '';
  for (const word of words) {
    const candidate = line ? `${line} ${word}` : word;
    if (candidate.length > maxChars && line) {
      lines.push(line);
      line = word;
    } else {
      line = candidate;
    }
  }
  if (line) lines.push(line);
  return lines.slice(0, 4);
}

function delayMs(i, step, cap) {
  return Math.min(i * step, cap);
}

// ctx collects the characters used in text nodes so the font can be subsetted.
function txt(ctx, x, y, s, o = {}) {
  const {
    size = 16, fill = '#1E0B0C', anchor = 'start', anim = 'fx', delay = 0,
  } = o;
  for (const ch of String(s)) ctx.chars.add(ch);
  const cls = anim === 'fx' ? 't fx' : 't';
  return `<text x="${x}" y="${y}" class="${cls}" font-size="${size}" text-anchor="${anchor}" fill="${fill}" style="--d:${delay}ms">${esc(s)}</text>`;
}

function sq(ctx, x, y, size, fill, i, step = 5) {
  return `<rect x="${x}" y="${y}" width="${size}" height="${size}" rx="${Math.round(size * 0.18)}" fill="${fill}" class="sq" style="--d:${delayMs(i, step, 1800)}ms"/>`;
}

function flipGroup(children, i, step = 70) {
  return `<g class="flip" style="--d:${delayMs(i, step, 1800)}ms">${children}</g>`;
}

function iconEl(key, x, y, size, color, mode) {
  const iconData = simpleIcons[key];
  if (iconData) {
    return `<svg x="${x}" y="${y}" width="${size}" height="${size}" viewBox="0 0 24 24" fill="${color}" class="flip" style="--d:0ms"><path d="${esc(iconData.path)}"/></svg>`;
  }
  // Line icon fallback for logos simple-icons no longer ships (Java, LinkedIn, email).
  let shape = '';
  if (key === 'line-java') {
    shape = '<path d="M7 4v9a3 3 0 0 0 6 0V4M13 7h3a2 2 0 0 1 0 4h-3M5 20h14"/>';
  } else if (key === 'line-linkedin') {
    shape = '<rect x="3" y="3" width="18" height="18" rx="3"/><path d="M8 10v7M8 7.2v.1M12 17v-4a2 2 0 0 1 4 0v4"/>';
  } else if (key === 'line-email') {
    shape = '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3.5 6.5 12 13l8.5-6.5"/>';
  } else {
    shape = '<rect x="4" y="4" width="16" height="16" rx="3"/><path d="M8 12h8"/>';
  }
  return `<svg x="${x}" y="${y}" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="${color}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" class="flip" style="--d:0ms">${shape}</svg>`;
}

function languageColor(name) {
  const found = data.languages.find((l) => l.name.toLowerCase() === String(name).toLowerCase());
  return found ? found.color : PALETTE.light.squares[3];
}

// ---------------------------------------------------------------------------
// Shared SVG CSS: animation keyframes, reduced-motion handling
// ---------------------------------------------------------------------------

const ANIM_CSS = `
@keyframes sqPop{
  0%{opacity:0}5%{opacity:1}75%{opacity:1}80%{opacity:0}88%{opacity:0}95%{opacity:1}100%{opacity:1}
}
@keyframes fxIn{
  0%{opacity:0}8%{opacity:1}78%{opacity:1}82%{opacity:0}90%{opacity:1}100%{opacity:1}
}
@keyframes flipIn{
  0%{transform:scaleX(0)}6%{transform:scaleX(1)}76%{transform:scaleX(1)}80%{transform:scaleX(0)}88%{transform:scaleX(0)}94%{transform:scaleX(1)}100%{transform:scaleX(1)}
}
@keyframes drawStroke{
  0%{stroke-dashoffset:620}20%{stroke-dashoffset:0}78%{stroke-dashoffset:0}86%{stroke-dashoffset:620}100%{stroke-dashoffset:620}
}
@keyframes sweepX{
  0%{transform:translateX(-260px)}22%{transform:translateX(660px)}100%{transform:translateX(660px)}
}
.sq{opacity:1;animation:sqPop 12s infinite both;animation-delay:var(--d,0ms)}
.fx{opacity:1;animation:fxIn 12s infinite both;animation-delay:var(--d,0ms)}
.flip{transform-box:fill-box;transform-origin:center;animation:flipIn 12s infinite both;animation-delay:var(--d,0ms)}
.branch{stroke-dasharray:620;stroke-dashoffset:620;animation:drawStroke 12s infinite both;animation-delay:var(--d,0ms)}
.sweep{animation:sweepX 12s infinite both}
@media (prefers-reduced-motion:reduce){
  .sq,.fx,.flip,.branch{animation:none!important;opacity:1!important;transform:none!important;stroke-dashoffset:0!important}
  .sweep{display:none}
}
`;

// ---------------------------------------------------------------------------
// Face extraction: crop the avatar to the face and reduce it to a 40x40 grid
// ---------------------------------------------------------------------------

let faceCells = [];
async function buildFaceGrid() {
  const meta = await sharp(path.join(root, config.photo)).metadata();
  const left = Math.round(meta.width * 0.635);
  const top = Math.round(meta.height * 0.37);
  const width = Math.round(meta.width * 0.162);
  const height = Math.round(meta.height * 0.335);
  const { data } = await sharp(path.join(root, config.photo))
    .extract({ left, top, width, height })
    .resize(40, 40, { fit: 'fill' })
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  faceCells = [];
  for (let i = 0; i < 1600; i += 1) {
    const r = data[i * 3];
    const g = data[i * 3 + 1];
    const b = data[i * 3 + 2];
    const brightness = 0.299 * r + 0.587 * g + 0.114 * b;
    const background = (b >= r - 6 && brightness > 150) || brightness > 238;
    faceCells.push(background ? -1 : clamp(Math.floor((brightness / 256) * 5), 0, 4));
  }
}

// 5x7 pixel font for the letters used in the header name
const GLYPHS = {
  ' ': ['00000', '00000', '00000', '00000', '00000', '00000', '00000'],
  E: ['11111', '10000', '10000', '11110', '10000', '10000', '11111'],
  L: ['10000', '10000', '10000', '10000', '10000', '10000', '11111'],
  e: ['01110', '10001', '11111', '10000', '10001', '01110', '00000'],
  l: ['00100', '00100', '00100', '00100', '00100', '00100', '01100'],
  n: ['10001', '10001', '10001', '11111', '10001', '10001', '10001'],
  j: ['00100', '00010', '00010', '00010', '00010', '10010', '01100'],
  o: ['01110', '10001', '10001', '10001', '10001', '01110', '00000'],
};
for (const key of Object.keys(GLYPHS)) {
  while (GLYPHS[key].length < 7) GLYPHS[key].push('00000');
}
function headerDefs(ctx, mode) {
  const p = PALETTE[mode];
  const nX = 700;
  const nY = 70;
  const totalCols = config.headerName.length * 5;
  const totalRows = 7;
  return `
<clipPath id="sweepClip"><rect x="${nX}" y="${nY}" width="${totalCols * 9}" height="${totalRows * 9}"/></clipPath>
<linearGradient id="sweepGrad" x1="0" y1="0" x2="1" y2="0">
  <stop offset="0" stop-color="#FFFFFF" stop-opacity="0"/>
  <stop offset="0.5" stop-color="#FFFFFF" stop-opacity="0.55"/>
  <stop offset="1" stop-color="#FFFFFF" stop-opacity="0"/>
</linearGradient>`;
}

function buildHeader(ctx, mode) {
  const p = PALETTE[mode];
  let b = '';
  b += txt(ctx, 52, 34, 'PROFILE', { size: 16, fill: p.secondary, anim: 'none', delay: 0 });
  // Left: avatar as a 40x40 grid of small rounded squares.
  const faceX = 56;
  const faceY = 44;
  const cell = 9;
  const pitch = 9.6;
  for (let r = 0; r < 40; r += 1) {
    for (let c = 0; c < 40; c += 1) {
      const bucket = faceCells[r * 40 + c];
      const shade = bucket < 0 ? 0 : bucket;
      b += sq(ctx, faceX + c * pitch, faceY + r * pitch, cell, p.squares[shade], r * 40 + c);
    }
  }
  // Right: name in a 5x7 pixel font on top of a random contribution graph.
  const name = config.headerName;
  const colsPerChar = 5;
  const totalCols = name.length * colsPerChar;
  const nX = 700;
  const nY = 70;
  const nCell = 8;
  const nPitch = 9;
  const rand = mulberry32(4242);
  for (let ci = 0; ci < totalCols; ci += 1) {
    const char = name[Math.floor(ci / colsPerChar)] || ' ';
    const glyph = GLYPHS[char] || GLYPHS[' '];
    for (let r = 0; r < 7; r += 1) {
      const lit = glyph[r][ci % colsPerChar] === '1';
      const x = nX + ci * nPitch;
      const y = nY + r * nPitch;
      if (lit) {
        // name squares light up from left to right (later delay)
        b += sq(ctx, x, y, nCell, p.squares[4], ci * 7 + r + 300);
      } else {
        const shade = Math.floor(rand() * 5);
        b += sq(ctx, x, y, nCell, p.squares[shade], ci * 7 + r);
      }
    }
  }
  // Soft light sweeping across the name grid.
  b += `<g clip-path="url(#sweepClip)" class="sweep"><rect x="${nX}" y="${nY}" width="260" height="63" fill="url(#sweepGrad)"/></g>`;
  // Role and location underneath the name grid.
  b += txt(ctx, nX, nY + 7 * nPitch + 18, `// ${config.role}`, { size: 18, fill: p.text, anim: 'none' });
  b += txt(ctx, nX, nY + 7 * nPitch + 42, `@ ${config.location}`, { size: 14, fill: p.secondary, anim: 'none' });
  return b;
}

// ---------------------------------------------------------------------------
// About: a git log --graph panel
// ---------------------------------------------------------------------------

function buildAbout(ctx, mode) {
  const p = PALETTE[mode];
  let b = '';
  b += txt(ctx, 52, 44, 'git log --graph --oneline', { size: 16, fill: p.secondary, anim: 'none' });
  if (LABEL) b += txt(ctx, 1228, 44, LABEL, { size: 12, fill: p.secondary, anchor: 'end', anim: 'none' });
  const commits = data.commits.slice(0, 6);
  const n = commits.length;
  const x0 = 80;
  const yTop = 64;
  const yBot = 84 + n * 56 - 20;
  b += `<path class="branch" pathLength="620" d="M${x0} ${yTop} V${yBot}" fill="none" stroke="${p.squares[4]}" stroke-width="3"/>`;
  commits.forEach((commit, i) => {
    const y = 84 + i * 56;
    b += txt(ctx, 104, y + 14, commit.hash, { size: 15, fill: p.secondary, anim: 'none' });
    if (i === 0) b += txt(ctx, 196, y + 14, '(HEAD -> main)', { size: 15, fill: p.squares[4], anim: 'none' });
    for (const line of wrap(commit.message, 50)) {
      b += txt(ctx, 260, y + 14, line, { size: 17, fill: p.text, anim: 'none' });
    }
    b += txt(ctx, 1220, y + 14, commit.date, { size: 14, fill: p.secondary, anchor: 'end', anim: 'none' });
  });
  return b;
}

// ---------------------------------------------------------------------------
// Stack: square tiles that flip in one by one
// ---------------------------------------------------------------------------

function buildStack(ctx, mode) {
  const p = PALETTE[mode];
  let b = '';
  b += txt(ctx, 52, 44, 'STACK // built with squares', { size: 16, fill: p.secondary, anim: 'none' });
  if (LABEL) b += txt(ctx, 1228, 44, LABEL, { size: 12, fill: p.secondary, anchor: 'end', anim: 'none' });
  const tile = 110;
  const gap = 24;
  const x0 = 144;
  const y1 = 100;
  config.stack.forEach((item, i) => {
    const x = x0 + (i % 8) * (tile + gap);
    const y = y1 + Math.floor(i / 8) * (tile + gap);
    const inner = `<rect x="${x}" y="${y}" width="${tile}" height="${tile}" rx="14" fill="${p.squares[0]}" stroke="${p.border}" stroke-width="2"/>`
      + iconEl(item.icon, x + (tile - 44) / 2, y + 34, 44, p.squares[4], mode)
      + txt(ctx, x + tile / 2, y + 78, item.name, { size: 14, fill: p.text, anchor: 'middle', anim: 'none' });
    b += flipGroup(inner, i);
  });
  return b;
}

// ---------------------------------------------------------------------------
// Stats: block towers on a log scale
// ---------------------------------------------------------------------------

function buildStats(ctx, mode) {
  const p = PALETTE[mode];
  let b = '';
  b += txt(ctx, 34, 44, 'ACTIVITY // log scale', { size: 15, fill: p.secondary, anim: 'none' });
  if (LABEL) b += txt(ctx, 596, 44, LABEL, { size: 12, fill: p.secondary, anchor: 'end', anim: 'none' });
  const metrics = [
    ['commits', data.totals.commits],
    ['PRs', data.totals.prs],
    ['issues', data.totals.issues],
    ['stars', data.totals.stars],
    ['repos', data.totals.repos],
  ];
  metrics.forEach(([label, value], m) => {
    const x = 34 + m * 116;
    const cx = x + 28;
    b += txt(ctx, cx, 68, fmt(value), { size: 24, fill: p.text, anchor: 'middle', anim: 'fx', delay: delayMs(m * 3, 45, 8100) });
    b += txt(ctx, cx, 94, label, { size: 13, fill: p.secondary, anchor: 'middle', anim: 'fx', delay: delayMs(m * 3 + 1, 45, 8100) });
    const n = clamp(Math.round(Math.log10((value || 0) + 1) * 4), 1, 12);
    for (let j = 0; j < n; j += 1) {
      const y = 330 - (j + 1) * 18 - j * 4;
      const shade = j < 3 ? 1 : j < 6 ? 2 : j < 9 ? 3 : 4;
      b += sq(ctx, x + 6, y, 56, p.squares[shade], m * 20 + j);
    }
  });
  return b;
}

// ---------------------------------------------------------------------------
// Languages: a 10x10 grid, 1 square = 1%
// ---------------------------------------------------------------------------

function buildLanguages(ctx, mode) {
  const p = PALETTE[mode];
  let b = '';
  b += txt(ctx, 34, 44, 'LANGUAGES // 1 square = 1%', { size: 15, fill: p.secondary, anim: 'none' });
  if (LABEL) b += txt(ctx, 596, 44, LABEL, { size: 12, fill: p.secondary, anchor: 'end', anim: 'none' });
  const langs = data.languages.slice(0, 6);
  const colors = [];
  for (const lang of langs) {
    for (let k = 0; k < lang.percent && colors.length < 100; k += 1) colors.push(lang.color);
  }
  while (colors.length < 100) colors.push(p.squares[0]);
  const cell = 20;
  const gap = 3;
  const pitch = cell + gap;
  const gx = 34;
  const gy = 80;
  for (let i = 0; i < 100; i += 1) {
    b += sq(ctx, gx + (i % 10) * pitch, gy + Math.floor(i / 10) * pitch, cell, colors[i], i);
  }
  langs.forEach((lang, i) => {
    const y = 100 + i * 26;
    b += `<rect x="320" y="${y - 4}" width="14" height="14" rx="3" fill="${lang.color}"/>`;
    b += txt(ctx, 350, y, lang.name, { size: 14, fill: p.text, anim: 'none' });
    b += txt(ctx, 596, y, `${Math.round(lang.percent)}%`, { size: 14, fill: p.secondary, anchor: 'end', anim: 'none' });
  });
  return b;
}

// ---------------------------------------------------------------------------
// Streak: full year graph + stats
// ---------------------------------------------------------------------------

function buildStreak(ctx, mode) {
  const p = PALETTE[mode];
  let b = '';
  b += txt(ctx, 52, 44, 'CONTRIBUTION STREAK // last 365 days', { size: 15, fill: p.secondary, anim: 'none' });
  if (LABEL) b += txt(ctx, 1228, 44, LABEL, { size: 12, fill: p.secondary, anchor: 'end', anim: 'none' });
  const days = data.contributions.days;
  const longestSet = new Set();
  if (data.contributions.longestStart && data.contributions.longestEnd) {
    const a = new Date(`${data.contributions.longestStart}T12:00:00Z`).getTime();
    const z = new Date(`${data.contributions.longestEnd}T12:00:00Z`).getTime();
    for (const day of days) {
      const t = new Date(`${day.date}T12:00:00Z`).getTime();
      if (t >= a && t <= z) longestSet.add(day.date);
    }
  }
  const cell = 13;
  const gap = 3;
  const pitch = cell + gap;
  const gx = 56;
  const gy = 70;
  days.forEach((day, i) => {
    const x = gx + Math.floor(i / 7) * pitch;
    const y = gy + (i % 7) * pitch;
    let shade = 0;
    if (day.count > 0) shade = day.count <= 1 ? 1 : day.count <= 3 ? 2 : day.count <= 6 ? 3 : 4;
    b += sq(ctx, x, y, cell, p.squares[shade], i);
    if (longestSet.has(day.date)) {
      b += `<rect x="${x - 2}" y="${y - 2}" width="${cell + 4}" height="${cell + 4}" rx="4" fill="none" stroke="${p.text}" stroke-width="2"/>`;
    }
  });
  const stats = [
    ['TOTAL CONTRIBUTIONS', fmt(data.contributions.total)],
    ['CURRENT STREAK', `${data.contributions.current} days`],
    ['LONGEST STREAK', `${data.contributions.longest} days`],
  ];
  stats.forEach(([label, value], i) => {
    const y = 100 + i * 80;
    b += txt(ctx, 950, y, label, { size: 13, fill: p.secondary, anim: 'none' });
    b += txt(ctx, 950, y + 36, value, { size: 28, fill: p.squares[4], anim: 'fx', delay: delayMs(i * 3, 45, 8100) });
  });
  b += txt(ctx, 950, 100 + 2 * 80 + 40, data.contributions.longestStart || '', { size: 13, fill: p.secondary, anim: 'none' });
  b += txt(ctx, 1228, 100 + 2 * 80 + 40, data.contributions.longestEnd || '', { size: 13, fill: p.secondary, anchor: 'end', anim: 'none' });
  return b;
}

// ---------------------------------------------------------------------------
// Projects heading, project cards, link cards, footer
// ---------------------------------------------------------------------------

function buildProjectsHeading(ctx, mode) {
  const p = PALETTE[mode];
  let b = '';
  b += txt(ctx, 52, 110, 'PROJECTS', { size: 44, fill: p.text, anim: 'fx', delay: 0 });
  b += txt(ctx, 52, 142, '// four repos', { size: 16, fill: p.secondary, anim: 'none' });
  if (LABEL) b += txt(ctx, 1228, 110, LABEL, { size: 12, fill: p.secondary, anchor: 'end', anim: 'none' });
  return b;
}

function buildProject(ctx, mode, project) {
  const p = PALETTE[mode];
  let b = '';
  b += txt(ctx, 34, 50, project.name, { size: 24, fill: p.text, anim: 'fx', delay: 0 });
  if (LABEL) b += txt(ctx, 596, 50, LABEL, { size: 12, fill: p.secondary, anchor: 'end', anim: 'none' });
  const lines = wrap(project.description, 46);
  lines.forEach((line, i) => {
    b += txt(ctx, 34, 78 + i * 22, line, { size: 14, fill: p.secondary, anim: 'none' });
  });
  const ly = 78 + lines.length * 22 + 8;
  b += `<circle cx="40" cy="${ly - 5}" r="6" fill="${languageColor(project.language)}"/>`;
  b += txt(ctx, 58, ly, project.language, { size: 14, fill: p.text, anim: 'none' });
  let tx = 34;
  project.tags.forEach((tag) => {
    const w = tag.length * 8 + 24;
    b += `<rect x="${tx}" y="${ly + 16}" width="${w}" height="26" rx="8" fill="${p.squares[0]}" stroke="${p.border}" stroke-width="1.5"/>`;
    b += txt(ctx, tx + w / 2, ly + 36, tag, { size: 12, fill: p.secondary, anchor: 'middle', anim: 'none' });
    tx += w + 10;
  });
  return b;
}

function buildLink(ctx, mode, link) {
  const p = PALETTE[mode];
  let b = '';
  b += iconEl(link.icon, 24, 26, 42, p.squares[4], mode);
  b += txt(ctx, 80, 56, link.label, { size: 18, fill: p.text, anim: 'fx', delay: 0 });
  if (LABEL) b += txt(ctx, 240, 44, LABEL, { size: 12, fill: p.secondary, anchor: 'end', anim: 'none' });
  for (let i = 0; i < 4; i += 1) {
    b += sq(ctx, 80 + i * 18, 78, 14, p.squares[i % 4 === 3 ? 4 : 1], i);
  }
  return b;
}

function buildFooter(ctx, mode) {
  const p = PALETTE[mode];
  let b = '';
  b += txt(ctx, 52, 64, '$ git push origin main', { size: 22, fill: p.text, anim: 'fx', delay: 0 });
  const cell = 14;
  const gap = 4;
  const count = 56;
  const bx = (1280 - count * (cell + gap)) / 2;
  const by = 104;
  for (let i = 0; i < count; i += 1) {
    b += sq(ctx, bx + i * (cell + gap), by, cell, p.squares[(i % 4) + 1], i);
  }
  b += txt(ctx, 52, 150, 'Everything up-to-date', { size: 20, fill: p.squares[3], anim: 'fx', delay: 0 });
  return b;
}

// ---------------------------------------------------------------------------
// Card pipeline
// ---------------------------------------------------------------------------

const CARD_SPECS = [
  { id: 'header', width: 1280, height: 420, build: buildHeader, defs: () => headerDefs() },
  { id: 'about', width: 1280, height: 420, build: buildAbout },
  { id: 'stack', width: 1280, height: 420, build: buildStack },
  { id: 'stats', width: 630, height: 420, build: buildStats },
  { id: 'languages', width: 630, height: 420, build: buildLanguages },
  { id: 'streak', width: 1280, height: 420, build: buildStreak },
  { id: 'projects-heading', width: 1280, height: 160, build: buildProjectsHeading },
  { id: 'footer', width: 1280, height: 180, build: buildFooter },
];

for (const [i, project] of config.projects.entries()) {
  CARD_SPECS.push({
    id: `project-${i}`,
    width: 630,
    height: 330,
    build: (ctx, mode) => buildProject(ctx, mode, project),
  });
}
for (const [i, link] of config.links.entries()) {
  CARD_SPECS.push({
    id: `link-${i}`,
    width: 280,
    height: 110,
    build: (ctx, mode) => buildLink(ctx, mode, link),
  });
}

async function finishCard(ctx, spec, mode, body, defs) {
  const chars = [...ctx.chars].join('');
  const subset = await subsetFont(fontBuffer, chars || ' ', {
    targetFormat: 'woff2',
    variationAxes: { wght: 700 },
  });
  const b64 = subset.toString('base64');
  const p = PALETTE[mode];
  const style = `@font-face{font-family:'JetBrainsMono';src:url(data:font/woff2;base64,${b64}) format('woff2');font-weight:100 900}
.t{font-family:'JetBrainsMono',monospace;font-weight:700}
${ANIM_CSS}
${defs || ''}`;
  return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${spec.width}" height="${spec.height}" viewBox="0 0 ${spec.width} ${spec.height}" role="img" aria-label="${esc(spec.id)}">
<defs><style>${style}</style></defs>
<rect x="1" y="1" width="${spec.width - 2}" height="${spec.height - 2}" rx="18" fill="${p.card}" stroke="${p.border}" stroke-width="2"/>
${body}
</svg>`;
}

async function writeCard(spec, mode) {
  const ctx = { chars: new Set() };
  let body = '';
  if (typeof spec.build === 'function') body = spec.build(ctx, mode);
  else body = '';
  const defs = spec.defs ? spec.defs(ctx, mode) : '';
  const svg = await finishCard(ctx, spec, mode, body, defs);
  const file = path.join(cardDir, `${spec.id}-${mode}.svg`);
  await writeFile(file, svg);
  return file;
}

// ---------------------------------------------------------------------------
// README
// ---------------------------------------------------------------------------

function picture(id, alt, width) {
  return `<picture>
  <source media="(prefers-color-scheme: dark)" srcset="profile/cards/${id}-dark.svg">
  <source media="(prefers-color-scheme: light)" srcset="profile/cards/${id}-light.svg">
  <img src="profile/cards/${id}-light.svg" alt="${esc(alt)}" width="${width}">
</picture>`;
}

function linkPicture(url, id, alt, width) {
  return `<a href="${esc(url)}">${picture(id, alt, width)}</a>`;
}

function buildReadme() {
  const pair = (ids, alts) => `<p>${ids.map((id, i) => picture(id, alts[i], '49%')).join('')}</p>`;
  const blocks = [
    picture('header', 'Ellen joe — pixel avatar, name, role and location', '100%'),
    picture('about', 'git log of commit messages on main', '100%'),
    picture('stack', 'Technology stack shown as flipping square tiles', '100%'),
    pair(['stats', 'languages'], ['Commits, PRs, issues, stars and repos as block towers', 'Language breakdown as a 10x10 square grid with legend']),
    picture('streak', 'Full year contribution graph with the longest streak highlighted', '100%'),
    picture('projects-heading', 'Projects section heading', '100%'),
    pair(['project-0', 'project-1'], ['Project ellen-joe-launcher', 'Project amber-ui-kit']),
    pair(['project-2', 'project-3'], ['Project modrinth-sync', 'Project pixel-avatar']),
    `<p>${config.links.map((link, i) => linkPicture(link.url, `link-${i}`, `${link.label} link button`, '23%')).join('')}</p>`,
    picture('footer', 'git push origin main — everything up-to-date', '100%'),
  ];
  return `<!-- Generated by profile/render.mjs. Edit profile/config.json, not this file. -->\n${blocks.join('\n\n')}\n`;
}

// ---------------------------------------------------------------------------
// Preview page
// ---------------------------------------------------------------------------

function buildPreview() {
  const ids = CARD_SPECS.map((s) => s.id);
  const widths = (id) => {
    if (id.startsWith('project-') || id === 'stats' || id === 'languages') return '49%';
    if (id.startsWith('link-')) return '23%';
    return '100%';
  };
  let body = '';
  for (const mode of ['light', 'dark']) {
    body += `<h2>${mode === 'light' ? 'Light' : 'Dark'}</h2>`;
    for (const id of ids) {
      body += `  <h3>${id}</h3>\n  <p><img src="profile/cards/${id}-${mode}.svg" alt="${esc(id)} (${mode})" style="width:${widths(id)}"></p>\n`;
    }
  }
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Ellen joe — profile cards preview</title>
<style>
  body{margin:0;font:14px ui-monospace,monospace;background:#0d0909;color:#fbf3ec}
  h2{font-size:16px;margin:24px 0 8px}
  h3{font-size:13px;opacity:.7;margin:16px 0 4px}
  p{margin:0 0 12px}
  img.display{width:100%;height:auto}
</style></head><body>
<h1>Ellen joe · profile cards preview</h1>
<p>Rendered at GitHub README width. README.md switches these with &lt;picture&gt; + prefers-color-scheme.</p>
${body}
</body></html>
`;
}

// ---------------------------------------------------------------------------
// Run
// ---------------------------------------------------------------------------

await mkdir(cardDir, { recursive: true });
await buildFaceGrid();
for (const spec of CARD_SPECS) {
  await writeCard(spec, 'light');
  await writeCard(spec, 'dark');
}
await writeFile(path.join(root, 'README.md'), buildReadme());
await writeFile(path.join(root, 'preview.html'), buildPreview());
console.log(`${SAMPLE ? 'Sample data' : 'GitHub data'}: wrote ${CARD_SPECS.length * 2} SVGs, README.md and preview.html.`);
