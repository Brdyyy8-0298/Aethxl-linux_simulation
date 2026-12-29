// App Pack 8 (Batch 2): cbonsai, pipes, asciiquarium, aafire, tty-clock
// All animations use the shared diff-based TUI engine, handle resize, and quit cleanly with q or Ctrl+C.

import { runTUI } from './tui.js';
import { SGR, fg256 } from '../core/ansi.js';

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

// ---------- 1. cbonsai ----------
export function generateBonsaiSteps(width, height, seed = 42) {
  const rng = mulberry32(seed);
  const steps = [];
  const baseR = Math.max(8, height - 5);
  const baseC = Math.floor(width / 2);

  // Draw original pot
  const potLines = [
    ':___________./~~~\\.___________:',
    ' \\                           / ',
    '  \\_________________________/  ',
    '  (_)                     (_)  ',
  ];
  potLines.forEach((line, i) => {
    const r = baseR + i;
    const startC = baseC - Math.floor(line.length / 2);
    for (let k = 0; k < line.length; k++) {
      const ch = line[k];
      if (ch === ' ') continue;
      const st = i === 0 && (ch === '.' || ch === '/' || ch === '~' || ch === '\\')
        ? SGR.green
        : SGR.gray;
      steps.push({ r, c: startC + k, ch, st });
    }
  });

  const maxDepth = Math.min(height - 7, 16);
  const leafChars = ['&', '*', '%', '@', '#', 'o'];
  const leafStyles = [fg256(34), fg256(40), fg256(70), fg256(76), fg256(112), fg256(148)];

  const addLeaves = (r, c, radius = 3) => {
    for (let dy = -Math.ceil(radius * 0.6); dy <= Math.ceil(radius * 0.5); dy++) {
      for (let dx = -radius; dx <= radius; dx++) {
        if ((dx * dx) / (radius * radius) + (dy * dy) / ((radius * 0.65) ** 2) > 1.0) continue;
        if (rng() < 0.35) continue;
        const ch = leafChars[Math.floor(rng() * leafChars.length)];
        const st = leafStyles[Math.floor(rng() * leafStyles.length)];
        steps.push({ r: r + dy, c: c + dx, ch, st });
      }
    }
  };

  const grow = (r, c, dirX, life, kind) => {
    if (life <= 0 || r < 1 || r >= baseR) return;
    let cr = r;
    let cc = c;
    let dx = dirX;
    for (let i = 0; i < life; i++) {
      const roll = rng();
      if (kind === 'trunk' && i > 1 && i < life - 1 && roll < 0.28) {
        const bDir = rng() < 0.5 ? -1 : 1;
        grow(cr, cc, bDir * (0.7 + rng() * 0.6), Math.max(4, Math.floor((life - i) * 0.75)), 'branch');
      } else if (kind === 'branch' && i > 1 && roll < 0.22) {
        const sDir = dx >= 0 ? 1 : -1;
        grow(cr, cc, sDir * (0.8 + rng() * 0.5), Math.max(3, Math.floor(life * 0.55)), 'shoot');
      }
      const stepX = dx + (rng() - 0.5) * 0.9;
      cc += stepX > 0.35 ? 1 : stepX < -0.35 ? -1 : 0;
      if (kind === 'trunk' || rng() < 0.78) cr--;
      cc = Math.max(2, Math.min(width - 3, cc));
      cr = Math.max(2, Math.min(baseR - 1, cr));
      const ch = kind === 'trunk'
        ? (stepX > 0.3 ? '/' : stepX < -0.3 ? '\\' : '|')
        : (stepX > 0.4 ? '_' : stepX < -0.4 ? '\\' : '/');
      const st = kind === 'trunk' ? fg256(130) : fg256(136);
      steps.push({ r: cr, c: cc, ch, st });
      if (kind === 'trunk') steps.push({ r: cr, c: cc + 1, ch: '|', st: fg256(94) });
      if (i >= life - 2 || kind === 'shoot') addLeaves(cr, cc, kind === 'trunk' ? 4 : 3);
      if (dx > 0.8) dx *= 0.85;
      if (dx < -0.8) dx *= 0.85;
    }
    addLeaves(cr, cc, 4);
  };

  grow(baseR - 1, baseC, (rng() - 0.5) * 0.6, Math.max(7, Math.min(maxDepth, 12)), 'trunk');
  return steps;
}

// ---------- 2. pipes ----------
const PIPE_SETS = [
  // thin
  { v: '│', h: '─', ur: '└', ul: '┘', dr: '┌', dl: '┐' },
  // heavy
  { v: '┃', h: '━', ur: '┗', ul: '┛', dr: '┏', dl: '┓' },
  // double
  { v: '║', h: '═', ur: '╚', ul: '╝', dr: '╔', dl: '╗' },
];
// dirs: 0=up, 1=right, 2=down, 3=left
const PIPE_DX = [0, 1, 0, -1];
const PIPE_DY = [-1, 0, 1, 0];
function pipeGlyph(set, oldDir, newDir) {
  if (oldDir === newDir) return (newDir === 0 || newDir === 2) ? set.v : set.h;
  if ((oldDir === 0 && newDir === 1) || (oldDir === 3 && newDir === 2)) return set.dr;
  if ((oldDir === 0 && newDir === 3) || (oldDir === 1 && newDir === 2)) return set.dl;
  if ((oldDir === 2 && newDir === 1) || (oldDir === 3 && newDir === 0)) return set.ur;
  if ((oldDir === 2 && newDir === 3) || (oldDir === 1 && newDir === 0)) return set.ul;
  return set.h;
}

// ---------- 3. asciiquarium ----------
const FISH_ART = [
  { dir: 1, color: fg256(214), rows: ['  __ ', '><_ >'] },
  { dir: 1, color: fg256(39), rows: ['><((o>'] },
  { dir: 1, color: fg256(204), rows: ['  /\\  ', '>((o)>', '  \\/  '] },
  { dir: -1, color: fg256(220), rows: [' __  ', '< _><'] },
  { dir: -1, color: fg256(51), rows: ['<o))><'] },
  { dir: -1, color: fg256(177), rows: ['  /\\  ', '<(o))<', '  \\/  '] },
];

const SUB_ART = [
  '      _|_      ',
  '  ___/___\\___  ',
  ' (  o  o  o  )=',
  '  \\_________/  ',
];

// ---------- 4. aafire ----------
const FIRE_RAMP = ' .:-=+*#%@';
const FIRE_PALETTES = {
  fire: [0, 52, 88, 124, 160, 196, 202, 208, 214, 220, 226, 231],
  blue: [0, 17, 18, 19, 20, 26, 32, 38, 45, 81, 159, 231],
  green: [0, 22, 28, 34, 40, 46, 82, 118, 154, 190, 228, 231],
  mono: [0, 234, 236, 238, 240, 242, 245, 248, 250, 253, 255, 231],
};

export function stepFireGrid(grid, w, h) {
  for (let x = 0; x < w; x++) {
    grid[(h - 1) * w + x] = Math.random() < 0.72 ? FIRE_PALETTES.fire.length - 1 : Math.floor(Math.random() * 6);
  }
  for (let y = 0; y < h - 1; y++) {
    for (let x = 0; x < w; x++) {
      const a = grid[(y + 1) * w + x];
      const b = grid[(y + 1) * w + ((x + 1) % w)];
      const c = grid[(y + 1) * w + ((x - 1 + w) % w)];
      const d = grid[Math.min(h - 1, y + 2) * w + x];
      const decay = Math.random() < 0.55 ? 0 : 1;
      grid[y * w + x] = Math.max(0, Math.floor((a + b + c + d) / 4) - decay);
    }
  }
  return grid;
}

// ---------- 5. tty-clock ----------
const DIGITS = {
  '0': ['██████', '██  ██', '██  ██', '██  ██', '██████'],
  '1': ['    ██', '    ██', '    ██', '    ██', '    ██'],
  '2': ['██████', '    ██', '██████', '██    ', '██████'],
  '3': ['██████', '    ██', '██████', '    ██', '██████'],
  '4': ['██  ██', '██  ██', '██████', '    ██', '    ██'],
  '5': ['██████', '██    ', '██████', '    ██', '██████'],
  '6': ['██████', '██    ', '██████', '██  ██', '██████'],
  '7': ['██████', '    ██', '    ██', '    ██', '    ██'],
  '8': ['██████', '██  ██', '██████', '██  ██', '██████'],
  '9': ['██████', '██  ██', '██████', '    ██', '██████'],
  ':': ['      ', '  ██  ', '      ', '  ██  ', '      '],
};
const CLOCK_COLORS = [SGR.green, SGR.cyan, SGR.yellow, SGR.magenta, SGR.red, SGR.blue, SGR.brightWhite];

export function formatClockString(date, { showSeconds = true, twelveHour = false } = {}) {
  let h = date.getHours();
  let suffix = '';
  if (twelveHour) {
    suffix = h >= 12 ? ' PM' : ' AM';
    h = h % 12 || 12;
  }
  const mm = String(date.getMinutes()).padStart(2, '0');
  const ss = String(date.getSeconds()).padStart(2, '0');
  const time = `${String(h).padStart(2, '0')}:${mm}${showSeconds ? `:${ss}` : ''}`;
  return { time, suffix };
}

export function registerPack8Batch2(registry) {
  // 1. cbonsai
  registry.registerPackageCmd('cbonsai', 'cbonsai', (args, ctx) => {
    if (args.includes('--help') || args.includes('-h')) {
      ctx.stdout([
        'Usage: cbonsai [-l] [-i] [-m message] [-s seed] [-t ms]',
        'Grow an original ASCII bonsai tree in the terminal.',
        '  -l         live growing animation',
        '  -i         infinite loop (regrow continuously)',
        '  -m <text>  display message plaque beneath pot',
        '  -s <num>   random seed',
        '  -t <ms>    frame delay in milliseconds (default: 35)',
        'Controls: r regrow, q / Ctrl+C quit',
        '',
      ].join('\n'));
      return 0;
    }
    const live = args.includes('-l') || args.includes('-i');
    const infinite = args.includes('-i');
    let seed = Math.floor(Math.random() * 100000);
    let msg = '';
    let delay = 35;
    for (let i = 0; i < args.length; i++) {
      if (args[i] === '-s' && args[i + 1]) seed = Number(args[++i]) || seed;
      else if (args[i] === '-m' && args[i + 1]) msg = args[++i];
      else if (args[i] === '-t' && args[i + 1]) delay = Math.max(10, Number(args[++i]) || 35);
    }

    if (!ctx.interactive) {
      const steps = generateBonsaiSteps(60, 22, seed);
      const grid = Array.from({ length: 22 }, () => Array(60).fill(' '));
      for (const s of steps) {
        if (s.r >= 0 && s.r < 22 && s.c >= 0 && s.c < 60) grid[s.r][s.c] = s.ch;
      }
      ctx.stdout(grid.map((row) => row.join('').trimEnd()).join('\n') + '\n');
      return 0;
    }

    return runTUI(ctx.tty, {
      onInit: (api) => {
        let steps = generateBonsaiSteps(api.cols, api.rows, seed);
        let idx = live ? 0 : steps.length;
        let pauseTicks = 0;

        const drawMessage = (buf) => {
          if (msg) {
            const label = ` [ ${msg} ] `;
            buf.text(api.rows - 1, Math.max(1, Math.floor((api.cols - label.length) / 2)), label, SGR.yellow);
          } else {
            buf.text(api.rows - 1, 1, ' cbonsai — r regrow  q quit ', SGR.gray);
          }
        };

        const renderStep = () => {
          const buf = api.frame();
          const upto = Math.min(idx, steps.length);
          for (let i = 0; i < upto; i++) {
            const s = steps[i];
            buf.set(s.r, s.c, s.ch, s.st);
          }
          drawMessage(buf);
          api.flush();
        };

        renderStep();
        if (live) {
          api.setInterval(() => {
            if (idx < steps.length) {
              idx = Math.min(steps.length, idx + 4);
              renderStep();
            } else if (infinite) {
              pauseTicks++;
              if (pauseTicks > 40) {
                pauseTicks = 0;
                seed = Math.floor(Math.random() * 100000);
                steps = generateBonsaiSteps(api.cols, api.rows, seed);
                idx = 0;
              }
            }
          }, delay);
        }
        api._regrow = () => {
          seed = Math.floor(Math.random() * 100000);
          steps = generateBonsaiSteps(api.cols, api.rows, seed);
          idx = live ? 0 : steps.length;
          renderStep();
        };
      },
      onResize: (api) => api._regrow?.(),
      onKey: (d, api) => {
        if (d === 'q' || d === '\x03' || d === '\x1b') api.quit(0);
        else if (d === 'r') api._regrow?.();
      },
    });
  });

  // 2. pipes
  const pipesFn = (args, ctx) => {
    if (args.includes('--help') || args.includes('-h')) {
      ctx.stdout([
        'Usage: pipes [-p count] [-t 0|1|2] [-f fps] [-r limit]',
        'Animated Unicode pipes screensaver.',
        '  -p <num>   number of simultaneous pipes (default: 4)',
        '  -t <type>  0=thin, 1=heavy, 2=double (default: 1)',
        '  -f <fps>   frames per second (default: 24)',
        '  -r <num>   clear screen after N steps (default: 1400)',
        'Controls: c clear, q / Ctrl+C quit',
        '',
      ].join('\n'));
      return 0;
    }
    let count = 4;
    let typeIdx = 1;
    let fps = 24;
    let limit = 1400;
    for (let i = 0; i < args.length; i++) {
      if (args[i] === '-p' && args[i + 1]) count = Math.max(1, Math.min(12, Number(args[++i]) || 4));
      else if (args[i] === '-t' && args[i + 1]) typeIdx = Math.max(0, Math.min(2, Number(args[++i]) || 0));
      else if (args[i] === '-f' && args[i + 1]) fps = Math.max(4, Math.min(60, Number(args[++i]) || 24));
      else if (args[i] === '-r' && args[i + 1]) limit = Math.max(100, Number(args[++i]) || 1400);
    }
    const set = PIPE_SETS[typeIdx];
    const palette = [SGR.green, SGR.cyan, SGR.yellow, SGR.magenta, SGR.red, SGR.brightBlue];

    return runTUI(ctx.tty, {
      onInit: (api) => {
        let drawn = 0;
        const makePipe = (i) => ({
          r: Math.floor(Math.random() * api.rows),
          c: Math.floor(Math.random() * api.cols),
          dir: Math.floor(Math.random() * 4),
          st: palette[i % palette.length],
        });
        let pipes = Array.from({ length: count }, (_, i) => makePipe(i));
        let buf = api.frame();
        api.flush();

        const reset = () => {
          buf = api.frame();
          pipes = Array.from({ length: count }, (_, i) => makePipe(i));
          drawn = 0;
          api.flush();
        };
        api._reset = reset;

        api.setInterval(() => {
          if (buf.rows !== api.rows || buf.cols !== api.cols) {
            reset();
            return;
          }
          for (const p of pipes) {
            const oldDir = p.dir;
            if (Math.random() < 0.24) {
              const turn = Math.random() < 0.5 ? 1 : 3;
              p.dir = (oldDir + turn) % 4;
            }
            buf.set(p.r, p.c, pipeGlyph(set, oldDir, p.dir), p.st);
            p.r = (p.r + PIPE_DY[p.dir] + api.rows) % api.rows;
            p.c = (p.c + PIPE_DX[p.dir] + api.cols) % api.cols;
            drawn++;
          }
          buf.text(api.rows - 1, 1, ' pipes — c clear  q quit ', SGR.gray);
          api.flush();
          if (drawn >= limit) reset();
        }, Math.round(1000 / fps));
      },
      onResize: (api) => api._reset?.(),
      onKey: (d, api) => {
        if (d === 'q' || d === '\x03' || d === '\x1b') api.quit(0);
        else if (d === 'c') api._reset?.();
      },
    });
  };
  registry.registerPackageCmd('pipes', 'pipes', pipesFn);
  registry.registerPackageCmd('pipes.sh', 'pipes', pipesFn);

  // 3. asciiquarium
  registry.registerPackageCmd('asciiquarium', 'asciiquarium', (args, ctx) => {
    if (args.includes('--help') || args.includes('-h')) {
      ctx.stdout([
        'Usage: asciiquarium',
        'Original animated ASCII underwater aquarium.',
        'Controls: q / Ctrl+C quit',
        '',
      ].join('\n'));
      return 0;
    }
    return runTUI(ctx.tty, {
      onInit: (api) => {
        let tick = 0;
        const makeFish = () => {
          const art = FISH_ART[Math.floor(Math.random() * FISH_ART.length)];
          return {
            art,
            c: art.dir > 0 ? -6 : api.cols + 2,
            r: 4 + Math.floor(Math.random() * Math.max(4, api.rows - 10)),
            speed: 0.4 + Math.random() * 0.7,
            x: 0,
          };
        };
        const fishes = Array.from({ length: 7 }, () => {
          const f = makeFish();
          f.c = Math.floor(Math.random() * api.cols);
          f.x = f.c;
          return f;
        });
        const bubbles = Array.from({ length: 10 }, () => ({
          r: 4 + Math.floor(Math.random() * Math.max(4, api.rows - 6)),
          c: 2 + Math.floor(Math.random() * Math.max(4, api.cols - 4)),
        }));
        const sub = { x: -20, r: Math.max(5, Math.floor(api.rows * 0.35)), active: false };
        const seaweedCols = Array.from({ length: Math.max(5, Math.floor(api.cols / 10)) }, (_, i) => ({
          c: 3 + i * 10 + (i % 3),
          h: 3 + (i % 4),
        }));

        const render = () => {
          tick++;
          const buf = api.frame();
          const W = api.cols;
          const H = api.rows;

          // Surface ripples
          for (let c = 0; c < W; c++) {
            buf.set(2, c, ((c + tick) % 6 < 3) ? '~' : '-', fg256(39));
            buf.set(1, c, ((c + tick) % 11 === 0) ? '.' : ' ', fg256(81));
          }

          // Sandy seabed
          for (let c = 0; c < W; c++) {
            buf.set(H - 2, c, (c % 5 === 0) ? '.' : '_', fg256(180));
          }

          // Swaying seaweed
          for (const sw of seaweedCols) {
            if (sw.c >= W - 1) continue;
            for (let i = 0; i < sw.h; i++) {
              const r = H - 3 - i;
              const sway = ((Math.floor(tick / 4) + i + sw.c) % 2 === 0) ? '(' : ')';
              buf.set(r, sw.c, sway, fg256(34));
            }
          }

          // Rising bubbles
          for (const b of bubbles) {
            buf.set(Math.floor(b.r), b.c, (Math.floor(b.r) % 2 === 0) ? 'o' : '°', fg256(159));
            b.r -= 0.35;
            if (b.r <= 3) {
              b.r = H - 3;
              b.c = 2 + Math.floor(Math.random() * Math.max(4, W - 4));
            }
          }

          // Occasional submarine
          if (!sub.active && tick % 120 === 20) {
            sub.active = true;
            sub.x = -16;
            sub.r = Math.max(5, Math.floor(H * 0.35));
          }
          if (sub.active) {
            sub.x += 0.5;
            SUB_ART.forEach((line, dy) => buf.text(sub.r + dy, Math.floor(sub.x), line, fg256(226)));
            if (sub.x > W + 4) sub.active = false;
          }

          // Swimming fish
          for (const f of fishes) {
            f.x += f.art.dir * f.speed;
            const col = Math.floor(f.x);
            f.art.rows.forEach((line, dy) => buf.text(f.r + dy, col, line, f.art.color));
            if ((f.art.dir > 0 && col > W + 2) || (f.art.dir < 0 && col < -10)) {
              Object.assign(f, makeFish());
              f.x = f.c;
            }
          }

          buf.text(H - 1, 1, ' asciiquarium — Aethxl Reef (q quit) ', SGR.gray);
          api.flush();
        };

        render();
        api.setInterval(render, 95);
      },
      onResize: (api) => api.invalidate(),
      onKey: (d, api) => { if (d === 'q' || d === '\x03' || d === '\x1b') api.quit(0); },
    });
  });

  // 4. aafire
  registry.registerPackageCmd('aafire', 'aafire', (args, ctx) => {
    if (args.includes('--help') || args.includes('-h')) {
      ctx.stdout([
        'Usage: aafire [-c fire|blue|green|mono]',
        'Cellular heat-diffusion ASCII fire animation.',
        'Controls: c cycle color, q / Ctrl+C quit',
        '',
      ].join('\n'));
      return 0;
    }
    const modeNames = Object.keys(FIRE_PALETTES);
    let modeIdx = 0;
    const cFlag = args.indexOf('-c');
    if (cFlag >= 0 && args[cFlag + 1]) {
      const found = modeNames.indexOf(args[cFlag + 1]);
      if (found >= 0) modeIdx = found;
    }

    return runTUI(ctx.tty, {
      onInit: (api) => {
        let w = api.cols;
        let h = Math.max(6, api.rows - 1);
        let grid = new Array(w * h).fill(0);

        const render = () => {
          if (w !== api.cols || h !== Math.max(6, api.rows - 1)) {
            w = api.cols;
            h = Math.max(6, api.rows - 1);
            grid = new Array(w * h).fill(0);
          }
          stepFireGrid(grid, w, h);
          const pal = FIRE_PALETTES[modeNames[modeIdx]];
          const buf = api.frame();
          for (let r = 0; r < h; r++) {
            for (let c = 0; c < w; c++) {
              const v = grid[r * w + c];
              if (v <= 0) continue;
              const ch = FIRE_RAMP[Math.min(FIRE_RAMP.length - 1, Math.floor((v / (pal.length - 1)) * (FIRE_RAMP.length - 1)))];
              buf.set(r, c, ch, fg256(pal[Math.min(pal.length - 1, v)]));
            }
          }
          buf.text(api.rows - 1, 1, ` aafire (${modeNames[modeIdx]}) — c color  q quit `, SGR.gray);
          api.flush();
        };

        render();
        api.setInterval(render, 55);
        api._cycle = () => { modeIdx = (modeIdx + 1) % modeNames.length; };
      },
      onResize: (api) => api.invalidate(),
      onKey: (d, api) => {
        if (d === 'q' || d === '\x03' || d === '\x1b') api.quit(0);
        else if (d === 'c') api._cycle?.();
      },
    });
  });

  // 5. tty-clock
  registry.registerPackageCmd('tty-clock', 'tty-clock', (args, ctx) => {
    if (args.includes('--help') || args.includes('-h')) {
      ctx.stdout([
        'Usage: tty-clock [-s] [-t] [-d] [-C 0-6]',
        'Large block digital terminal clock.',
        '  -s         show seconds (default: on)',
        '  -t         12-hour format',
        '  -d         show date below clock (default: on)',
        '  -C <0-6>   color index',
        'Controls: s seconds, t 12/24h, c color, q / Ctrl+C quit',
        '',
      ].join('\n'));
      return 0;
    }
    let showSeconds = true;
    let twelveHour = args.includes('-t');
    let showDate = true;
    let colorIdx = 0;
    const cFlag = args.indexOf('-C');
    if (cFlag >= 0 && args[cFlag + 1]) colorIdx = Math.abs(Number(args[cFlag + 1]) || 0) % CLOCK_COLORS.length;

    return runTUI(ctx.tty, {
      onInit: (api) => {
        const render = () => {
          const now = new Date();
          const { time, suffix } = formatClockString(now, { showSeconds, twelveHour });
          const color = CLOCK_COLORS[colorIdx];
          const glyphWidth = time.length * 7;
          const startR = Math.max(1, Math.floor((api.rows - 7) / 2));
          const startC = Math.max(1, Math.floor((api.cols - glyphWidth) / 2));
          const buf = api.frame();

          for (let i = 0; i < time.length; i++) {
            const g = DIGITS[time[i]] || DIGITS[':'];
            for (let r = 0; r < 5; r++) {
              buf.text(startR + r, startC + i * 7, g[r], color);
            }
          }
          if (suffix) buf.text(startR + 4, startC + glyphWidth, suffix, color);
          if (showDate) {
            const dStr = now.toISOString().slice(0, 10) + '  ' + now.toDateString().slice(0, 3);
            buf.text(startR + 6, Math.max(1, Math.floor((api.cols - dStr.length) / 2)), dStr, SGR.brightWhite);
          }
          buf.text(api.rows - 1, 1, ' tty-clock — s sec  t 12/24h  c color  q quit ', SGR.gray);
          api.flush();
        };

        api._render = render;
        render();
        api.setInterval(render, 250);
      },
      onResize: (api) => api._render?.(),
      onKey: (d, api) => {
        if (d === 'q' || d === '\x03' || d === '\x1b') { api.quit(0); return; }
        if (d === 's') showSeconds = !showSeconds;
        else if (d === 't') twelveHour = !twelveHour;
        else if (d === 'c') colorIdx = (colorIdx + 1) % CLOCK_COLORS.length;
        else if (d === 'd') showDate = !showDate;
        api._render?.();
      },
    });
  });
}
