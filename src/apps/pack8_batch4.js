// App Pack 8 (Batch 4): eza, zoxide (z), ttyper, asciinema, aethrogue
// Real VFS integration, diff-based TUI engine, resize handling, clean q / Ctrl+C exit.

import { runTUI } from './tui.js';
import { Readline } from '../shell/readline.js';
import { normalizePath } from '../core/vfs.js';
import { SGR, bold, cyan, green, yellow, red, magenta, blue, gray, enterAltScreen, exitAltScreen, clearScreen, moveTo, hideCursor, showCursor } from '../core/ansi.js';

// ---------- 1. eza ----------
function formatHumanSize(bytes) {
  if (bytes < 1024) return `${bytes}B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes >= 10 * 1024 ? 0 : 1)}K`;
  if (bytes < 1024 ** 3) return `${(bytes / (1024 * 1024)).toFixed(1)}M`;
  return `${(bytes / (1024 ** 3)).toFixed(1)}G`;
}

function formatMode(type, mode) {
  const lead = type === 'dir' ? 'd' : type === 'symlink' ? 'l' : '·';
  const bits = ['r', 'w', 'x'];
  let out = lead;
  for (let shift = 6; shift >= 0; shift -= 3) {
    const seg = (mode >> shift) & 7;
    for (let i = 0; i < 3; i++) {
      out += (seg & (1 << (2 - i))) ? bits[i] : '-';
    }
  }
  return out;
}

function ezaIcon(name, st) {
  if (st.type === 'dir') return '▸ ';
  if (st.type === 'symlink') return '◈ ';
  const ext = name.includes('.') ? name.slice(name.lastIndexOf('.') + 1).toLowerCase() : '';
  if (['tar', 'gz', 'xz', 'zip', 'bz2', 'zst'].includes(ext)) return '◆ ';
  if (['sh', 'py', 'lua', 'js', 'mjs', 'rs', 'c', 'h', 'rb', 'php'].includes(ext)) return '✦ ';
  if (['conf', 'cfg', 'ini', 'json', 'toml', 'yaml', 'yml', 'md', 'txt', 'cast'].includes(ext)) return '≡ ';
  if ((st.mode & 0o111) !== 0) return '● ';
  return '· ';
}

function colorEzaName(name, st, noColor) {
  if (noColor) return st.type === 'dir' ? `${name}/` : name;
  if (st.type === 'dir') return bold(blue(`${name}/`));
  if (st.type === 'symlink') return cyan(name);
  if ((st.mode & 0o111) !== 0) return bold(green(name));
  if (/\.(tar|gz|xz|zip|bz2|zst)$/i.test(name)) return magenta(name);
  if (/\.(conf|json|toml|yaml|yml|md|cast|recipe)$/i.test(name)) return yellow(name);
  return name;
}

function formatDateShort(ts) {
  const d = new Date(ts || Date.now());
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${String(d.getDate()).padStart(2, '0')} ${months[d.getMonth()]} ${hh}:${mm}`;
}

function listEzaDir(ctx, dirPath, opts, prefix = '', depth = 0) {
  const vfs = ctx.sys.vfs;
  let names;
  try {
    names = vfs.readdir(dirPath, ctx.user, '/');
  } catch (err) {
    ctx.stderr(`eza: ${dirPath}: ${err.message}\n`);
    return 1;
  }
  if (!opts.all) names = names.filter((n) => !n.startsWith('.'));
  const hasGit = vfs.exists(dirPath === '/' ? '/.git' : `${dirPath}/.git`, '/');
  const entries = [];
  for (const name of names) {
    const full = dirPath === '/' ? `/${name}` : `${dirPath}/${name}`;
    try {
      const st = vfs.lstat(full, '/');
      if (opts.onlyDirs && st.type !== 'dir') continue;
      entries.push({ name, full, st });
    } catch { /* skip broken */ }
  }
  entries.sort((a, b) => {
    if (a.st.type === 'dir' && b.st.type !== 'dir') return -1;
    if (a.st.type !== 'dir' && b.st.type === 'dir') return 1;
    return a.name.localeCompare(b.name);
  });

  if (opts.tree) {
    entries.forEach((e, idx) => {
      const isLast = idx === entries.length - 1;
      const branch = isLast ? '└── ' : '├── ';
      const icon = opts.icons ? ezaIcon(e.name, e.st) : '';
      const label = colorEzaName(e.name, e.st, opts.noColor);
      const target = e.st.type === 'symlink' ? ` -> ${e.st.target || ''}` : '';
      const ownerName = ctx.sys.users?.uidToName ? ctx.sys.users.uidToName(e.st.uid) : 'root';
      const meta = opts.long
        ? `${opts.noColor ? formatMode(e.st.type, e.st.mode) : gray(formatMode(e.st.type, e.st.mode))} ${String(e.st.type === 'dir' ? '-' : formatHumanSize(e.st.size || 0)).padStart(5)} ${ownerName} `
        : '';
      ctx.stdout(`${meta}${opts.noColor ? prefix + branch : gray(prefix + branch)}${icon}${label}${gray(target)}\n`);
      if (e.st.type === 'dir' && depth + 1 < opts.level) {
        const nextPrefix = prefix + (isLast ? '    ' : '│   ');
        listEzaDir(ctx, e.full, opts, nextPrefix, depth + 1);
      }
    });
    return 0;
  }

  if (opts.long) {
    for (const e of entries) {
      const mode = formatMode(e.st.type, e.st.mode);
      const size = e.st.type === 'dir' ? '   -' : formatHumanSize(e.st.size || 0).padStart(4);
      const ownerName = ctx.sys.users?.uidToName ? ctx.sys.users.uidToName(e.st.uid) : 'root';
      const owner = ownerName.padEnd(6);
      const dt = formatDateShort(e.st.mtime);
      const icon = opts.icons ? ezaIcon(e.name, e.st) : '';
      const label = colorEzaName(e.name, e.st, opts.noColor);
      const gitCol = opts.git ? (hasGit ? green(' -') : '  ') : '';
      const target = e.st.type === 'symlink' ? (opts.noColor ? ` -> ${e.st.target || ''}` : gray(` -> ${e.st.target || ''}`)) : '';
      if (opts.noColor) {
        ctx.stdout(`${mode} ${size} ${owner} ${dt}${gitCol} ${icon}${label}${target}\n`);
      } else {
        ctx.stdout(`${gray(mode)} ${yellow(size)} ${cyan(owner)} ${gray(dt)}${gitCol} ${icon}${label}${target}\n`);
      }
    }
    return 0;
  }

  if (opts.oneLine || !ctx.interactive) {
    for (const e of entries) {
      ctx.stdout(`${opts.icons ? ezaIcon(e.name, e.st) : ''}${colorEzaName(e.name, e.st, opts.noColor)}\n`);
    }
    return 0;
  }

  const cols = ctx.tty?.cols || 80;
  const maxLen = Math.max(8, ...entries.map((e) => e.name.length + (opts.icons ? 2 : 0) + (e.st.type === 'dir' ? 1 : 0))) + 2;
  const perRow = Math.max(1, Math.floor(cols / maxLen));
  for (let i = 0; i < entries.length; i += perRow) {
    const row = entries.slice(i, i + perRow).map((e) => {
      const icon = opts.icons ? ezaIcon(e.name, e.st) : '';
      const plainLen = e.name.length + (opts.icons ? 2 : 0) + (e.st.type === 'dir' ? 1 : 0);
      const pad = ' '.repeat(Math.max(1, maxLen - plainLen));
      return `${icon}${colorEzaName(e.name, e.st, opts.noColor)}${pad}`;
    });
    ctx.stdout(row.join('').trimEnd() + '\n');
  }
  return 0;
}

// ---------- 2. zoxide / z ----------
function zoxideDbPath(ctx) {
  const home = ctx.env?.vars?.HOME || (ctx.user?.name === 'root' ? '/root' : `/home/${ctx.user?.name || 'root'}`);
  return `${home}/.local/share/zoxide/db.json`;
}

function loadZoxideDb(vfs, dbPath) {
  try {
    const raw = vfs.readFile(dbPath, null, '/');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveZoxideDb(vfs, dbPath, entries, user) {
  const dir = dbPath.slice(0, dbPath.lastIndexOf('/'));
  try {
    vfs.mkdir(dir, user || null, '/', { parents: true });
    vfs.writeFile(dbPath, JSON.stringify(entries, null, 2) + '\n', user || null, '/');
  } catch { /* ignore read-only */ }
}

export function rankZoxideEntries(entries, queryTerms = [], now = Date.now()) {
  const terms = queryTerms.map((t) => t.toLowerCase()).filter(Boolean);
  const scored = [];
  for (const e of entries) {
    if (!e || typeof e.path !== 'string') continue;
    const lower = e.path.toLowerCase();
    const base = lower.slice(lower.lastIndexOf('/') + 1);
    let ok = true;
    let bonus = 0;
    for (const term of terms) {
      if (!lower.includes(term)) { ok = false; break; }
      if (base === term) bonus += 25;
      else if (base.includes(term)) bonus += 10;
    }
    if (!ok) continue;
    const ageHours = Math.max(0, (now - (e.lastUsed || now)) / 3600000);
    const weight = ageHours < 1 ? 4 : ageHours < 24 ? 2 : ageHours < 168 ? 1 : 0.5;
    scored.push({ ...e, frecency: (e.score || 1) * weight + bonus });
  }
  scored.sort((a, b) => b.frecency - a.frecency || (b.lastUsed || 0) - (a.lastUsed || 0));
  return scored;
}

export function recordZoxideVisit(sys, user, homeDir, path) {
  if (!path || path === '/') return;
  const dbPath = `${homeDir || '/root'}/.local/share/zoxide/db.json`;
  const hasDb = sys.vfs.exists(dbPath, '/');
  if (!hasDb && !(sys.eth && sys.eth.isInstalled('zoxide'))) return;
  const entries = loadZoxideDb(sys.vfs, dbPath);
  const now = Date.now();
  const existing = entries.find((e) => e.path === path);
  if (existing) {
    existing.score = (existing.score || 0) + 1;
    existing.lastUsed = now;
  } else {
    entries.push({ path, score: 1, lastUsed: now });
  }
  saveZoxideDb(sys.vfs, dbPath, entries, user);
}

// ---------- 3. ttyper ----------
const TTYPER_PASSAGES = {
  linux: [
    'openrc resolves service dependencies cleanly across the boot, default, and sysinit runlevels.',
    'every source recipe in /var/db/eth declares its checksum, dependencies, use flags, and build system.',
    'pipes, redirects, subshells, and exit codes compose small utilities into sharp automation tools.',
  ],
  code: [
    'const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));',
    'for (const entry of entries) { if (entry.score > best.score) best = entry; }',
    'export function diffBuffers(prev, curr) { return prev.rows === curr.rows ? patch : full; }',
  ],
  prose: [
    'the quick brown fox jumps over the lazy dog while testing terminal latency and typing rhythm.',
    'good software feels quiet, predictable, and fast enough that the interface disappears beneath your hands.',
    'patience and curiosity turn intimidating command prompts into comfortable workshops for building ideas.',
  ],
};

export function computeTypingStats(target, typed, elapsedMs) {
  let correct = 0;
  let errors = 0;
  for (let i = 0; i < typed.length; i++) {
    if (typed[i] === target[i]) correct++;
    else errors++;
  }
  const minutes = Math.max(1 / 60, elapsedMs / 60000);
  const wpm = Math.round((correct / 5) / minutes);
  const rawWpm = Math.round((typed.length / 5) / minutes);
  const accuracy = typed.length === 0 ? 100 : Math.round((correct / typed.length) * 100);
  return { correct, errors, wpm, rawWpm, accuracy };
}

// ---------- 4. asciinema ----------
export function parseAsciicast(raw) {
  const lines = String(raw || '').split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length === 0) throw new Error('empty asciicast file');
  const header = JSON.parse(lines[0]);
  if (header.version !== 2) throw new Error(`unsupported asciicast version: ${header.version}`);
  const events = [];
  for (let i = 1; i < lines.length; i++) {
    const ev = JSON.parse(lines[i]);
    if (Array.isArray(ev) && ev.length >= 3 && typeof ev[0] === 'number') {
      events.push([ev[0], ev[1], String(ev[2])]);
    }
  }
  return { header, events };
}

// ---------- 5. aethrogue ----------
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function generateDungeon(width = 64, height = 20, floor = 1, seed = Date.now()) {
  const rng = mulberry32(seed + floor * 7919);
  const W = Math.max(36, Math.min(90, width));
  const H = Math.max(14, Math.min(28, height));
  const grid = Array.from({ length: H }, () => Array(W).fill('#'));
  const rooms = [];

  for (let attempt = 0; attempt < 40 && rooms.length < 7; attempt++) {
    const rw = 5 + Math.floor(rng() * 7);
    const rh = 4 + Math.floor(rng() * 4);
    const rx = 1 + Math.floor(rng() * Math.max(1, W - rw - 2));
    const ry = 1 + Math.floor(rng() * Math.max(1, H - rh - 2));
    const overlap = rooms.some((r) => rx - 1 < r.x + r.w && rx + rw + 1 > r.x && ry - 1 < r.y + r.h && ry + rh + 1 > r.y);
    if (overlap) continue;
    rooms.push({ x: rx, y: ry, w: rw, h: rh, cx: Math.floor(rx + rw / 2), cy: Math.floor(ry + rh / 2) });
    for (let y = ry; y < ry + rh; y++) {
      for (let x = rx; x < rx + rw; x++) grid[y][x] = '.';
    }
  }

  // Fallback room if RNG ever got tight
  if (rooms.length < 2) {
    rooms.push({ x: 2, y: 2, w: 8, h: 5, cx: 6, cy: 4 });
    rooms.push({ x: W - 12, y: H - 8, w: 8, h: 5, cx: W - 8, cy: H - 5 });
    for (const r of rooms) {
      for (let y = r.y; y < r.y + r.h; y++) for (let x = r.x; x < r.x + r.w; x++) grid[y][x] = '.';
    }
  }

  // Connect consecutive rooms with L-shaped corridors
  for (let i = 1; i < rooms.length; i++) {
    const a = rooms[i - 1];
    const b = rooms[i];
    let x = a.cx, y = a.cy;
    while (x !== b.cx) { grid[y][x] = '.'; x += x < b.cx ? 1 : -1; }
    while (y !== b.cy) { grid[y][x] = '.'; y += y < b.cy ? 1 : -1; }
    grid[b.cy][b.cx] = '.';
  }

  const start = rooms[0];
  const end = rooms[rooms.length - 1];
  const monsters = [];
  const items = [];
  const templates = [
    { ch: 'g', name: 'Goblin Scout', hp: 7 + floor * 2, atk: 2 + floor, def: 0, xp: 10, st: SGR.green },
    { ch: 's', name: 'Mire Slime', hp: 9 + floor * 2, atk: 1 + floor, def: 1, xp: 12, st: SGR.cyan },
    { ch: 'w', name: 'Ash Wraith', hp: 11 + floor * 3, atk: 3 + floor, def: 1, xp: 18, st: SGR.magenta },
    { ch: 'K', name: 'Vault Keeper', hp: 16 + floor * 4, atk: 4 + floor, def: 2, xp: 28, st: SGR.red },
  ];

  for (let i = 1; i < rooms.length; i++) {
    const r = rooms[i];
    const count = 1 + (rng() > 0.55 ? 1 : 0);
    for (let m = 0; m < count; m++) {
      const mx = r.x + 1 + Math.floor(rng() * Math.max(1, r.w - 2));
      const my = r.y + 1 + Math.floor(rng() * Math.max(1, r.h - 2));
      if ((mx === end.cx && my === end.cy) || monsters.some((o) => o.x === mx && o.y === my)) continue;
      const tier = Math.min(templates.length - 1, Math.floor(rng() * Math.min(templates.length, 1 + floor)));
      const tpl = templates[tier];
      monsters.push({ ...tpl, x: mx, y: my, maxHp: tpl.hp });
    }
    const ix = r.x + 1 + Math.floor(rng() * Math.max(1, r.w - 2));
    const iy = r.y + 1 + Math.floor(rng() * Math.max(1, r.h - 2));
    if (!(ix === end.cx && iy === end.cy) && !items.some((it) => it.x === ix && it.y === iy)) {
      const roll = rng();
      if (roll < 0.45) items.push({ x: ix, y: iy, ch: '!', kind: 'potion', name: 'Herbal Draught', val: 10 + floor * 3, st: SGR.brightRed });
      else if (roll < 0.7) items.push({ x: ix, y: iy, ch: ')', kind: 'weapon', name: `Forged Blade +${floor}`, val: 1 + Math.floor(floor / 2), st: SGR.brightCyan });
      else items.push({ x: ix, y: iy, ch: '$', kind: 'gold', name: 'Relic Coins', val: 10 + Math.floor(rng() * 18 * floor), st: SGR.yellow });
    }
  }

  return {
    width: W,
    height: H,
    grid,
    rooms,
    playerStart: { x: start.cx, y: start.cy },
    stairs: { x: end.cx, y: end.cy },
    monsters,
    items,
  };
}

export function registerPack8Batch4(registry) {
  // 1. eza
  registry.registerPackageCmd('eza', 'eza', (args, ctx) => {
    if (args.includes('--help') || args.includes('-h')) {
      ctx.stdout([
        'Usage: eza [-l] [-a] [-T] [-L depth] [--icons] [--git] [-d] [-1] [--no-color] [path...]',
        'Modern replacement for ls with colors, icons, permissions, and tree view.',
        '',
      ].join('\n'));
      return 0;
    }
    const opts = { long: false, all: false, tree: false, level: 3, icons: false, git: false, onlyDirs: false, oneLine: false, noColor: false };
    const paths = [];
    for (let i = 0; i < args.length; i++) {
      const a = args[i];
      if (a === '--all') opts.all = true;
      else if (a === '--long') opts.long = true;
      else if (a === '--tree') opts.tree = true;
      else if (a === '--icons') opts.icons = true;
      else if (a === '--git') opts.git = true;
      else if (a === '--only-dirs') opts.onlyDirs = true;
      else if (a === '--no-color') opts.noColor = true;
      else if (a === '-L' || a === '--level') { opts.level = Math.max(1, parseInt(args[++i], 10) || 2); }
      else if (a.startsWith('-') && a.length > 1 && !a.startsWith('--')) {
        for (const ch of a.slice(1)) {
          if (ch === 'l') opts.long = true;
          else if (ch === 'a') opts.all = true;
          else if (ch === 'T') opts.tree = true;
          else if (ch === 'd') opts.onlyDirs = true;
          else if (ch === '1') opts.oneLine = true;
        }
      } else {
        paths.push(a);
      }
    }
    if (paths.length === 0) paths.push(ctx.cwd);
    let rc = 0;
    for (let i = 0; i < paths.length; i++) {
      const target = normalizePath(paths[i], ctx.cwd);
      if (paths.length > 1) ctx.stdout(`${opts.noColor ? paths[i] : bold(cyan(paths[i]))}:\n`);
      let st;
      try { st = ctx.sys.vfs.lstat(target, '/'); }
      catch (err) { ctx.stderr(`eza: ${paths[i]}: ${err.message}\n`); rc = 1; continue; }
      if (st.type === 'dir') {
        if (listEzaDir(ctx, target, opts) !== 0) rc = 1;
      } else {
        const name = target.slice(target.lastIndexOf('/') + 1);
        ctx.stdout(`${opts.icons ? ezaIcon(name, st) : ''}${colorEzaName(name, st, opts.noColor)}\n`);
      }
      if (i < paths.length - 1) ctx.stdout('\n');
    }
    return rc;
  });

  // 2. zoxide (+ z jumper)
  registry.registerPackageCmd('zoxide', 'zoxide', (args, ctx) => {
    if (args.includes('--help') || args.includes('-h')) {
      ctx.stdout([
        'Usage: zoxide <add|query|remove|init> [args...]',
        'Smarter cd command that learns your most-used directories.',
        '  add <path...>            record directory visit(s)',
        '  query [-l] [-s] [terms]  find matching directories by frecency',
        '  remove <path>            remove a directory from the database',
        '  init <shell>             print shell integration snippet',
        '',
      ].join('\n'));
      return 0;
    }
    const sub = args[0] || 'query';
    const dbPath = zoxideDbPath(ctx);
    const entries = loadZoxideDb(ctx.sys.vfs, dbPath);

    if (sub === 'add') {
      const targets = args.slice(1);
      if (!targets.length) { ctx.stderr('zoxide add: missing path\n'); return 1; }
      const now = Date.now();
      for (const t of targets) {
        const abs = normalizePath(t, ctx.cwd);
        try {
          if (ctx.sys.vfs.stat(abs, '/', true).type !== 'dir') continue;
        } catch { continue; }
        const hit = entries.find((e) => e.path === abs);
        if (hit) { hit.score = (hit.score || 0) + 1; hit.lastUsed = now; }
        else entries.push({ path: abs, score: 1, lastUsed: now });
      }
      saveZoxideDb(ctx.sys.vfs, dbPath, entries, ctx.user);
      return 0;
    }

    if (sub === 'remove') {
      const target = args[1] ? normalizePath(args[1], ctx.cwd) : '';
      const filtered = entries.filter((e) => e.path !== target);
      saveZoxideDb(ctx.sys.vfs, dbPath, filtered, ctx.user);
      return 0;
    }

    if (sub === 'init') {
      ctx.stdout([
        '# zoxide is built in via the z command on Aethxl Linux',
        'z() { command z "$@"; }',
        '',
      ].join('\n'));
      return 0;
    }

    if (sub === 'query') {
      const rest = args.slice(1);
      const listAll = rest.includes('-l') || rest.includes('--list');
      const showScore = rest.includes('-s') || rest.includes('--score');
      const terms = rest.filter((a) => !a.startsWith('-'));
      const ranked = rankZoxideEntries(entries, terms);
      if (ranked.length === 0) {
        if (!listAll) ctx.stderr('zoxide: no match found\n');
        return listAll ? 0 : 1;
      }
      const out = listAll ? ranked : [ranked[0]];
      for (const e of out) {
        ctx.stdout(showScore ? `${e.frecency.toFixed(1).padStart(6)} ${e.path}\n` : `${e.path}\n`);
      }
      return 0;
    }

    ctx.stderr(`zoxide: unknown subcommand '${sub}'\n`);
    return 1;
  });

  registry.registerPackageCmd('z', 'zoxide', (args, ctx) => {
    if (args.includes('--help') || args.includes('-h')) {
      ctx.stdout('Usage: z [dir|query...]\nJump to the highest-ranked matching directory tracked by zoxide.\n');
      return 0;
    }
    const home = ctx.env?.vars?.HOME || '/root';
    let target = null;
    if (args.length === 0) {
      target = home;
    } else if (args.length === 1 && args[0] === '-') {
      target = ctx.env.vars.OLDPWD || ctx.cwd;
    } else if (args.length === 1) {
      const maybe = normalizePath(args[0], ctx.cwd);
      try {
        if (ctx.sys.vfs.stat(maybe, '/', true).type === 'dir') target = maybe;
      } catch { /* fall back to frecency query */ }
    }
    const dbPath = zoxideDbPath(ctx);
    const entries = loadZoxideDb(ctx.sys.vfs, dbPath);
    if (!target) {
      const ranked = rankZoxideEntries(entries, args);
      if (!ranked.length) {
        ctx.stderr(`z: no match found for '${args.join(' ')}'\n`);
        return 1;
      }
      target = ranked[0].path;
    }
    ctx.env.vars.OLDPWD = ctx.cwd;
    ctx.env.cwd = target;
    ctx.env.vars.PWD = target;
    if (ctx.tty) ctx.tty.cwd = target;
    recordZoxideVisit(ctx.sys, ctx.user, home, target);
    return 0;
  });

  // 3. ttyper
  registry.registerPackageCmd('ttyper', 'ttyper', (args, ctx) => {
    if (args.includes('--help') || args.includes('-h')) {
      ctx.stdout([
        'Usage: ttyper [-t linux|code|prose] [--list]',
        'Interactive terminal typing speed and accuracy test.',
        'Controls: type passage, Backspace fix, Tab switch set, Ctrl+R restart, Esc / Ctrl+C quit',
        '',
      ].join('\n'));
      return 0;
    }
    const cats = Object.keys(TTYPER_PASSAGES);
    if (args.includes('--list')) {
      ctx.stdout(cats.join('\n') + '\n');
      return 0;
    }
    let catIdx = 0;
    const tFlag = args.indexOf('-t');
    if (tFlag >= 0 && cats.includes(args[tFlag + 1])) catIdx = cats.indexOf(args[tFlag + 1]);

    return runTUI(ctx.tty, {
      hideCur: true,
      onInit: (api) => {
        let passIdx = 0;
        let typed = '';
        let startedAt = null;
        let finishedAt = null;

        const targetText = () => TTYPER_PASSAGES[cats[catIdx]][passIdx % TTYPER_PASSAGES[cats[catIdx]].length];
        const reset = () => { typed = ''; startedAt = null; finishedAt = null; render(); };
        const wrapLines = (text, maxW) => {
          const out = [];
          let start = 0;
          while (start < text.length) {
            if (text.length - start <= maxW) { out.push({ start, str: text.slice(start) }); break; }
            let cut = text.lastIndexOf(' ', start + maxW);
            if (cut <= start) cut = start + maxW;
            out.push({ start, str: text.slice(start, cut) });
            start = cut + (text[cut] === ' ' ? 1 : 0);
          }
          return out;
        };

        const render = () => {
          const buf = api.frame();
          const target = targetText();
          const W = Math.min(72, Math.max(28, api.cols - 8));
          const left = Math.max(2, Math.floor((api.cols - W) / 2));
          const top = Math.max(2, Math.floor((api.rows - 10) / 2));
          const elapsed = startedAt ? ((finishedAt || Date.now()) - startedAt) : 0;
          const stats = computeTypingStats(target, typed, elapsed);

          buf.text(top, left, `ttyper  [${cats[catIdx]}]`, SGR.bold + SGR.cyan);
          const hud = `WPM ${stats.wpm}   ACC ${stats.accuracy}%   ERR ${stats.errors}   ${(elapsed / 1000).toFixed(1)}s`;
          buf.text(top, left + Math.max(0, W - hud.length), hud, SGR.yellow);

          // Progress bar
          const pct = target.length ? typed.length / target.length : 0;
          const fill = Math.round(pct * W);
          buf.text(top + 1, left, '━'.repeat(fill), SGR.green);
          buf.text(top + 1, left + fill, '─'.repeat(Math.max(0, W - fill)), SGR.gray);

          if (finishedAt) {
            buf.text(top + 3, left, '✓ Completed!', SGR.bold + SGR.green);
            buf.text(top + 5, left, `Net WPM:   ${stats.wpm}`, SGR.brightWhite);
            buf.text(top + 6, left, `Raw WPM:   ${stats.rawWpm}`, SGR.cyan);
            buf.text(top + 7, left, `Accuracy:  ${stats.accuracy}% (${stats.correct}/${target.length} chars, ${stats.errors} errors)`, SGR.yellow);
            buf.text(top + 9, left, 'Press Enter/r to retry, Tab for next set, q/Esc to quit.', SGR.gray);
          } else {
            const lines = wrapLines(target, W);
            lines.forEach((ln, li) => {
              const rowY = top + 3 + li * 2;
              for (let i = 0; i < ln.str.length; i++) {
                const idx = ln.start + i;
                const ch = ln.str[i];
                let st = SGR.gray;
                let outCh = ch;
                if (idx < typed.length) {
                  if (typed[idx] === ch) st = SGR.brightWhite;
                  else { st = SGR.red + SGR.underline; outCh = typed[idx] === ' ' ? '·' : ch; }
                } else if (idx === typed.length) {
                  st = SGR.reverse + SGR.yellow;
                }
                buf.set(rowY, left + i, outCh, st);
              }
            });
          }
          buf.text(api.rows - 1, 1, ' ttyper — Tab switch set  Ctrl+R restart  Esc / Ctrl+C quit ', SGR.gray);
          api.flush();
        };

        api._handleKey = (d) => {
          if (d === '\x03' || d === '\x1b') { api.quit(0); return; }
          if (finishedAt && (d === 'q' || d === 'Q')) { api.quit(0); return; }
          if (d === '\t') { catIdx = (catIdx + 1) % cats.length; passIdx++; reset(); return; }
          if (d === '\x12' || (finishedAt && (d === 'r' || d === '\r'))) { passIdx++; reset(); return; }
          if (finishedAt) return;
          if (d === '\x7f' || d === '\b') {
            if (typed.length > 0) typed = typed.slice(0, -1);
            render();
            return;
          }
          if (d.length === 1 && d >= ' ' && d <= '~') {
            if (!startedAt) startedAt = Date.now();
            typed += d;
            if (typed.length >= targetText().length) finishedAt = Date.now();
            render();
          }
        };
        render();
        api.setInterval(() => { if (startedAt && !finishedAt) render(); }, 150);
      },
      onResize: (api) => api.invalidate(),
      onKey: (d, api) => api._handleKey?.(d),
    });
  });

  // 4. asciinema
  registry.registerPackageCmd('asciinema', 'asciinema', async (args, ctx) => {
    if (args.includes('--help') || args.includes('-h') || args.length === 0) {
      ctx.stdout([
        'Usage: asciinema <rec|play|cat> [options] <file.cast>',
        'Record and replay terminal sessions in asciicast v2 format.',
        '  rec [-c cmd] [file.cast]    record session (exit or Ctrl+D stops)',
        '  play [-s speed] <file.cast> replay session (Space pause, +/- speed, q quit)',
        '  cat <file.cast>             print raw recorded output stream',
        '',
      ].join('\n'));
      return args.length === 0 ? 1 : 0;
    }

    const sub = args[0];
    if (sub === 'cat') {
      const file = args[1];
      if (!file) { ctx.stderr('asciinema cat: missing file\n'); return 1; }
      try {
        const cast = parseAsciicast(ctx.sys.vfs.readFile(file, ctx.user, ctx.cwd));
        for (const [, type, data] of cast.events) {
          if (type === 'o') ctx.stdout(data.replace(/\r\n/g, '\n'));
        }
        return 0;
      } catch (err) {
        ctx.stderr(`asciinema cat: ${err.message}\n`);
        return 1;
      }
    }

    if (sub === 'rec') {
      let cmdStr = null;
      let fileArg = null;
      for (let i = 1; i < args.length; i++) {
        if (args[i] === '-c' && args[i + 1]) cmdStr = args[++i];
        else if (!args[i].startsWith('-')) fileArg = args[i];
      }
      const target = fileArg || `session-${Date.now().toString(36)}.cast`;
      const startTime = Date.now();
      const header = {
        version: 2,
        width: ctx.tty?.cols || 80,
        height: ctx.tty?.rows || 24,
        timestamp: Math.floor(startTime / 1000),
        env: { SHELL: '/bin/aethsh', TERM: 'xterm-256color' },
      };
      const events = [];
      const pushEvent = (data) => {
        if (!data) return;
        const elapsed = Number(((Date.now() - startTime) / 1000).toFixed(4));
        events.push([elapsed, 'o', String(data)]);
      };

      if (cmdStr !== null) {
        await ctx.env.execute(cmdStr, {
          stdin: '',
          stdout: (s) => { const str = String(s).replace(/\r?\n/g, '\r\n'); pushEvent(str); ctx.stdout(s); },
          stderr: (s) => { const str = String(s).replace(/\r?\n/g, '\r\n'); pushEvent(str); ctx.stderr(s); },
          interactive: false,
        });
      } else if (ctx.interactive && ctx.tty) {
        ctx.stdout(`asciinema: recording to ${target} — type "exit" or press Ctrl+D to stop.\n`);
        const prevHook = ctx.tty._recordHook;
        ctx.tty._recordHook = (data) => pushEvent(data);
        try {
          const rl = new Readline(ctx.tty);
          while (true) {
            const p = `${green(`${ctx.user?.name || 'root'}@${ctx.sys.hostname}`)}:${blue(ctx.env.cwd)}${ctx.user?.name === 'root' ? '#' : '$'} `;
            const { line, eof, interrupted } = await rl.readLine(p);
            if (eof) { ctx.tty.writeln(''); break; }
            if (interrupted) continue;
            const trimmed = line.trim();
            if (trimmed === 'exit') break;
            if (!trimmed) continue;
            await ctx.env.execute(trimmed, {
              stdin: '',
              stdout: (s) => ctx.tty.write(String(s).replace(/\r?\n/g, '\r\n')),
              stderr: (s) => ctx.tty.write(String(s).replace(/\r?\n/g, '\r\n')),
              interactive: true,
            });
          }
        } finally {
          ctx.tty._recordHook = prevHook;
        }
      } else {
        ctx.stderr('asciinema rec: use -c <cmd> in non-interactive mode\n');
        return 1;
      }

      const content = [JSON.stringify(header), ...events.map((e) => JSON.stringify(e))].join('\n') + '\n';
      try {
        ctx.sys.vfs.writeFile(target, content, ctx.user, ctx.cwd);
        ctx.stdout(`asciinema: saved ${events.length} events to ${target}\n`);
        return 0;
      } catch (err) {
        ctx.stderr(`asciinema rec: ${err.message}\n`);
        return 1;
      }
    }

    if (sub === 'play') {
      let speed = 1.0;
      let file = null;
      for (let i = 1; i < args.length; i++) {
        if (args[i] === '-s' && args[i + 1]) speed = Math.max(0.25, Math.min(8, parseFloat(args[++i]) || 1));
        else if (!args[i].startsWith('-')) file = args[i];
      }
      if (!file) { ctx.stderr('asciinema play: missing file\n'); return 1; }
      let cast;
      try { cast = parseAsciicast(ctx.sys.vfs.readFile(file, ctx.user, ctx.cwd)); }
      catch (err) { ctx.stderr(`asciinema play: ${err.message}\n`); return 1; }
      if (!ctx.interactive || !ctx.tty) {
        for (const [, t, d] of cast.events) if (t === 'o') ctx.stdout(d.replace(/\r\n/g, '\n'));
        return 0;
      }
      return new Promise((resolve) => {
        const tty = ctx.tty;
        const prevData = tty.onData;
        let idx = 0;
        let paused = false;
        let closed = false;
        let timer = null;
        const finish = () => {
          if (closed) return;
          closed = true;
          if (timer) clearTimeout(timer);
          tty.onData = prevData;
          tty.mode = 'shell';
          tty.write(SGR.reset + showCursor() + exitAltScreen());
          resolve(0);
        };
        const scheduleNext = () => {
          if (closed || paused) return;
          if (idx >= cast.events.length) {
            tty.write(moveTo(tty.rows, 1) + SGR.gray + ' [asciinema: playback finished — press q to close] ' + SGR.reset);
            return;
          }
          const prevT = idx === 0 ? 0 : cast.events[idx - 1][0];
          const [t, type, data] = cast.events[idx];
          const delayMs = Math.min(2000, Math.max(8, ((t - prevT) * 1000) / speed));
          timer = setTimeout(() => {
            if (closed || paused) return;
            idx++;
            if (type === 'o') tty.write(data);
            scheduleNext();
          }, delayMs);
        };
        tty.mode = 'app';
        tty.write(enterAltScreen() + clearScreen() + moveTo(1, 1) + hideCursor());
        tty.onData = (d) => {
          if (d === 'q' || d === '\x03' || d === '\x1b') { finish(); return; }
          if (d === ' ') {
            paused = !paused;
            if (!paused) scheduleNext();
          } else if (d === '+' || d === '=') speed = Math.min(8, speed * 1.5);
          else if (d === '-') speed = Math.max(0.25, speed / 1.5);
        };
        scheduleNext();
      });
    }

    ctx.stderr(`asciinema: unknown subcommand '${sub}'\n`);
    return 1;
  });

  // 5. aethrogue
  registry.registerPackageCmd('aethrogue', 'aethrogue', (args, ctx) => {
    if (args.includes('--help') || args.includes('-h')) {
      ctx.stdout([
        'Usage: aethrogue',
        'Original turn-based roguelike dungeon crawler with fog-of-war.',
        'Controls: Arrows / WASD / hjkl move & attack, > descend stairs, r restart, q / Ctrl+C quit',
        '',
      ].join('\n'));
      return 0;
    }

    return runTUI(ctx.tty, {
      onInit: (api) => {
        let floor = 1;
        let dead = false;
        let player = { x: 0, y: 0, hp: 28, maxHp: 28, atk: 5, def: 1, lvl: 1, xp: 0, gold: 0, kills: 0 };
        let dungeon = null;
        let explored = null;
        let logs = ['Welcome to the Vaults of Aethxl. Find > to descend.'];

        const addLog = (msg) => {
          logs.push(msg);
          if (logs.length > 2) logs.shift();
        };

        const initFloor = (resetPlayer = false) => {
          if (resetPlayer) {
            floor = 1;
            dead = false;
            player = { x: 0, y: 0, hp: 28, maxHp: 28, atk: 5, def: 1, lvl: 1, xp: 0, gold: 0, kills: 0 };
            logs = ['A fresh descent begins. Beware the Vault Keepers.'];
          }
          const dw = Math.min(72, Math.max(38, api.cols - 2));
          const dh = Math.min(22, Math.max(14, api.rows - 4));
          dungeon = generateDungeon(dw, dh, floor, Date.now() & 0xffff);
          player.x = dungeon.playerStart.x;
          player.y = dungeon.playerStart.y;
          explored = Array.from({ length: dungeon.height }, () => Array(dungeon.width).fill(false));
          reveal();
        };

        const reveal = () => {
          const R = 7;
          for (let y = Math.max(0, player.y - R); y <= Math.min(dungeon.height - 1, player.y + R); y++) {
            for (let x = Math.max(0, player.x - R); x <= Math.min(dungeon.width - 1, player.x + R); x++) {
              if ((x - player.x) ** 2 + (y - player.y) ** 2 <= R * R) explored[y][x] = true;
            }
          }
        };

        const enemyTurn = () => {
          for (const m of dungeon.monsters) {
            const dx = player.x - m.x;
            const dy = player.y - m.y;
            const dist = Math.abs(dx) + Math.abs(dy);
            if (dist === 1) {
              const dmg = Math.max(1, m.atk - player.def);
              player.hp -= dmg;
              addLog(`${m.name} hits you for ${dmg} dmg.`);
              if (player.hp <= 0) {
                player.hp = 0;
                dead = true;
                addLog('You fell in the vaults. Press r to retry or q to quit.');
                return;
              }
            } else if (dist > 1 && dist <= 7) {
              const sx = Math.abs(dx) >= Math.abs(dy) ? Math.sign(dx) : 0;
              const sy = sx === 0 ? Math.sign(dy) : 0;
              const nx = m.x + sx, ny = m.y + sy;
              if (dungeon.grid[ny]?.[nx] === '.' && !(nx === player.x && ny === player.y) && !dungeon.monsters.some((o) => o !== m && o.x === nx && o.y === ny)) {
                m.x = nx; m.y = ny;
              }
            }
          }
        };

        const movePlayer = (dx, dy) => {
          if (dead) return;
          const nx = player.x + dx, ny = player.y + dy;
          if (!dungeon.grid[ny] || dungeon.grid[ny][nx] === '#') return;
          const foeIdx = dungeon.monsters.findIndex((m) => m.x === nx && m.y === ny);
          if (foeIdx >= 0) {
            const foe = dungeon.monsters[foeIdx];
            const dmg = Math.max(1, player.atk - foe.def);
            foe.hp -= dmg;
            if (foe.hp <= 0) {
              dungeon.monsters.splice(foeIdx, 1);
              player.xp += foe.xp;
              player.kills++;
              addLog(`You slay ${foe.name}! (+${foe.xp} XP)`);
              if (player.xp >= player.lvl * 30) {
                player.lvl++;
                player.maxHp += 6;
                player.hp = player.maxHp;
                player.atk += 2;
                addLog(`Level up! Now LVL ${player.lvl} (ATK ${player.atk}, HP full).`);
              }
            } else {
              addLog(`You strike ${foe.name} for ${dmg} (${foe.hp}/${foe.maxHp}).`);
            }
            enemyTurn();
            render();
            return;
          }
          player.x = nx;
          player.y = ny;
          const itemIdx = dungeon.items.findIndex((it) => it.x === nx && it.y === ny);
          if (itemIdx >= 0) {
            const it = dungeon.items.splice(itemIdx, 1)[0];
            if (it.kind === 'potion') {
              player.hp = Math.min(player.maxHp, player.hp + it.val);
              addLog(`Drank ${it.name} (+${it.val} HP).`);
            } else if (it.kind === 'weapon') {
              player.atk += it.val;
              addLog(`Equipped ${it.name} (+${it.val} ATK).`);
            } else {
              player.gold += it.val;
              addLog(`Collected ${it.val} ${it.name}.`);
            }
          }
          reveal();
          enemyTurn();
          render();
        };

        const render = () => {
          const buf = api.frame();
          const ox = Math.max(0, Math.floor((api.cols - dungeon.width) / 2));
          const oy = 1;
          const R2 = 49;

          const hud = ` AETHROGUE  FLR ${floor}  HP ${player.hp}/${player.maxHp}  ATK ${player.atk}  LVL ${player.lvl}  XP ${player.xp}  GOLD ${player.gold}  KILLS ${player.kills} `;
          buf.text(0, 0, hud.slice(0, api.cols), SGR.bold + SGR.cyan);

          for (let y = 0; y < dungeon.height; y++) {
            for (let x = 0; x < dungeon.width; x++) {
              if (!explored[y][x]) continue;
              const vis = (x - player.x) ** 2 + (y - player.y) ** 2 <= R2;
              const cell = dungeon.grid[y][x];
              buf.set(oy + y, ox + x, cell, vis ? (cell === '#' ? SGR.brightWhite : SGR.gray) : SGR.dim + SGR.gray);
            }
          }
          if (explored[dungeon.stairs.y][dungeon.stairs.x]) {
            buf.set(oy + dungeon.stairs.y, ox + dungeon.stairs.x, '>', SGR.bold + SGR.brightCyan);
          }
          for (const it of dungeon.items) {
            if ((it.x - player.x) ** 2 + (it.y - player.y) ** 2 <= R2) buf.set(oy + it.y, ox + it.x, it.ch, it.st);
          }
          for (const m of dungeon.monsters) {
            if ((m.x - player.x) ** 2 + (m.y - player.y) ** 2 <= R2) buf.set(oy + m.y, ox + m.x, m.ch, m.st);
          }
          buf.set(oy + player.y, ox + player.x, dead ? 'X' : '@', dead ? SGR.bold + SGR.red : SGR.bold + SGR.yellow);

          logs.forEach((ln, i) => buf.text(api.rows - 3 + i, 1, ln.slice(0, api.cols - 2), i === logs.length - 1 ? SGR.brightWhite : SGR.gray));
          buf.text(api.rows - 1, 1, ' Arrows/WASD/hjkl move  > stairs  r restart  q quit ', SGR.gray);
          api.flush();
        };

        api._handleKey = (d) => {
          if (d === 'q' || d === '\x03' || d === '\x1b') { api.quit(0); return; }
          if (d === 'r' || d === 'R') { initFloor(true); render(); return; }
          if (d === '>' || (d === '\r' && player.x === dungeon.stairs.x && player.y === dungeon.stairs.y)) {
            if (player.x === dungeon.stairs.x && player.y === dungeon.stairs.y) {
              floor++;
              initFloor(false);
              addLog(`Descended to Floor ${floor}.`);
              render();
            }
            return;
          }
          if (d === '\x1b[A' || d === 'w' || d === 'k') movePlayer(0, -1);
          else if (d === '\x1b[B' || d === 's' || d === 'j') movePlayer(0, 1);
          else if (d === '\x1b[C' || d === 'd' || d === 'l') movePlayer(1, 0);
          else if (d === '\x1b[D' || d === 'a' || d === 'h') movePlayer(-1, 0);
        };
        initFloor(true);
        render();
      },
      onResize: (api) => api.invalidate(),
      onKey: (d, api) => api._handleKey?.(d),
    });
  });
}
