// App Pack 8 (Batch 3): cava, no-more-secrets (nms), hollywood, genact, tldr
// Animations use the shared diff-based TUI engine, handle resize, and quit cleanly with q or Ctrl+C.

import { runTUI } from './tui.js';
import { SGR, fg256, fgRGB, bold, cyan, green, gray, stripAnsi } from '../core/ansi.js';

// ---------- 1. cava ----------
const CAVA_BLOCKS = [' ', '▁', '▂', '▃', '▄', '▅', '▆', '▇', '█'];
const CAVA_THEMES = [
  { name: 'spectrum', fn: (ratio, x, total) => fg256(ratio > 0.78 ? 196 : ratio > 0.55 ? 214 : ratio > 0.32 ? 226 : 46) },
  { name: 'cyan', fn: (ratio) => fg256(ratio > 0.75 ? 231 : ratio > 0.48 ? 51 : ratio > 0.25 ? 39 : 27) },
  { name: 'rainbow', fn: (_r, x, total) => {
    const p = (x / Math.max(1, total)) * Math.PI * 2;
    return fgRGB(Math.round(Math.sin(p) * 127 + 128), Math.round(Math.sin(p + 2.094) * 127 + 128), Math.round(Math.sin(p + 4.188) * 127 + 128));
  } },
  { name: 'fire', fn: (ratio) => fg256(ratio > 0.78 ? 231 : ratio > 0.55 ? 220 : ratio > 0.3 ? 208 : 160) },
];

export function computeCavaBars(numBars, t, sensitivity = 1.0) {
  const out = [];
  for (let i = 0; i < numBars; i++) {
    const norm = i / Math.max(1, numBars - 1);
    const bass = Math.exp(-norm * 3.5) * (0.5 + 0.5 * Math.sin(t * 2.7 + norm * 3));
    const mid = Math.exp(-((norm - 0.45) ** 2) * 14) * (0.5 + 0.5 * Math.sin(t * 4.3 + i * 0.45));
    const hi = Math.exp(-((norm - 0.85) ** 2) * 18) * (0.45 + 0.55 * Math.abs(Math.sin(t * 6.8 + i * 0.9)));
    const ripple = 0.08 + 0.12 * Math.abs(Math.sin(t * 1.9 + i * 0.6));
    const val = Math.max(0.02, Math.min(1, (bass * 0.85 + mid * 0.75 + hi * 0.6 + ripple) * sensitivity));
    out.push(val);
  }
  return out;
}

// ---------- 2. no-more-secrets (nms) ----------
const NMS_GLYPHS = '!@#$%^&*()-_=+[]{}|;:,.<>?/~`0123456789ABCDEF§¶¤¥¢£';
const NMS_DEFAULT_TEXT = [
  'AETHXL LINUX — CLASSIFIED SYSTEM BRIEF',
  '--------------------------------------',
  'CODENAME:   KESTREL-6.18',
  'BUILD HOST: devbox.aethxl.local',
  'INIT:       OpenRC 0.55.1 (default runlevel)',
  'MIRROR:     sg-sin-1 (Singapore) / id-cgk-1 (Jakarta)',
  'STATUS:     All source recipes verified with SHA256.',
  '',
  'NOTE: Press q or Ctrl+C to return to your shell.',
].join('\n');

// ---------- 4. genact ----------
const GENACT_MODULES = ['compile', 'cargo', 'memdump', 'weblog', 'download', 'botnet'];
const GEN_FILES = ['kernel/sched.c', 'net/tcp_in.c', 'fs/ext4/inode.c', 'mm/vmalloc.c', 'drivers/nvme/core.c', 'lib/rbtree.c', 'crypto/sha256.c'];
const GEN_CRATES = ['aeth-core', 'lex-parse', 'tty-diff', 'vfs-node', 'eth-fetch', 'rc-graph', 'net-wire', 'ring-buf'];
const GEN_PATHS = ['/api/v2/recipes', '/distfiles/linux-6.18.tar.xz', '/index.html', '/mirrors/sg-sin-1', '/var/db/eth/manifest'];

function nextGenactLine(mod, tick) {
  const hex = (n) => Math.floor(Math.random() * n).toString(16).padStart(8, '0');
  if (mod === 'compile') {
    const f = GEN_FILES[tick % GEN_FILES.length];
    return { text: `  CC      -O2 -pipe -march=x86-64 ${f} -> ${f.replace('.c', '.o')}`, st: tick % 9 === 0 ? SGR.yellow : SGR.green };
  }
  if (mod === 'cargo') {
    const c = GEN_CRATES[tick % GEN_CRATES.length];
    return { text: `   Compiling ${c} v${1 + (tick % 4)}.${tick % 10}.${tick % 7} (target/release)`, st: SGR.cyan };
  }
  if (mod === 'memdump') {
    const words = Array.from({ length: 6 }, () => hex(0xffffffff)).join(' ');
    return { text: `0x${hex(0x7fffffff)}  ${words}`, st: SGR.gray };
  }
  if (mod === 'weblog') {
    const ip = `10.0.${tick % 20}.${1 + (tick * 13) % 250}`;
    const p = GEN_PATHS[tick % GEN_PATHS.length];
    const code = tick % 11 === 0 ? 304 : tick % 17 === 0 ? 404 : 200;
    return { text: `${ip} "GET ${p} HTTP/2" ${code} ${400 + (tick * 97) % 12000}B`, st: code === 200 ? SGR.brightWhite : SGR.yellow };
  }
  if (mod === 'download') {
    const mb = ((tick * 17) % 420) + 12;
    const spd = (18 + (tick * 7) % 48).toFixed(1);
    return { text: `Fetching aethxl-src-${2026}.${tick % 12}.tar.xz  ${mb}/512 MiB  ${spd} MB/s`, st: SGR.brightCyan };
  }
  return { text: `[node-${String(tick % 64).padStart(2, '0')}] Handshake OK  latency=${4 + (tick * 3) % 29}ms  cipher=chacha20`, st: SGR.magenta };
}

// ---------- 5. tldr ----------
export const TLDR_PAGES = {
  eth: {
    desc: 'Source-only package manager for Aethxl Linux.',
    ex: [
      ['Sync recipe tree from active mirror', 'eth sync'],
      ['Search source recipes', 'eth search <keyword>'],
      ['Build and install a package with full gcc output', 'eth pull <pkg> --verbose'],
      ['Test mirror latency and throughput', 'eth mirror test'],
      ['Open Linux 6.18-LTS menuconfig', 'eth kernel'],
    ],
  },
  doas: {
    desc: 'Execute a command as another user (configured in /etc/doas.conf).',
    ex: [
      ['Run a command as root', 'doas <command>'],
      ['Run a command as a specific user', 'doas -u <user> <command>'],
      ['Validate /etc/doas.conf syntax', 'doas -C /etc/doas.conf'],
      ['Clear cached persist credentials on this TTY', 'doas -L'],
    ],
  },
  sudo: {
    desc: 'Execute a command as another user (kept alongside doas).',
    ex: [
      ['Run a command as root', 'sudo <command>'],
      ['Run a command as another user', 'sudo -u <user> <command>'],
      ['Fail instead of prompting for a password', 'sudo -n <command>'],
    ],
  },
  vim: {
    desc: 'Modal terminal text editor.',
    ex: [
      ['Open or create a file', 'vim <file>'],
      ['Enter insert mode', 'i'],
      ['Save and quit', ':wq'],
      ['Quit without saving', ':q!'],
      ['Horizontal / vertical split (navigate with Ctrl+S or Alt+W)', ':sp | :vsp'],
    ],
  },
  aethsh: {
    desc: 'Aethxl POSIX-style shell interpreter.',
    ex: [
      ['Chain commands with a pipe', 'fortune | cowsay | lolcat'],
      ['Reverse search history interactively', 'Ctrl+R'],
      ['Switch between TTY1..TTY4', 'Alt+F1 .. Alt+F4'],
    ],
  },
  ls: {
    desc: 'List directory contents.',
    ex: [
      ['Long listing with human-readable sizes', 'ls -lh'],
      ['Include hidden dotfiles', 'ls -la'],
      ['Recursive listing', 'ls -R <dir>'],
    ],
  },
  find: {
    desc: 'Search for files and directories.',
    ex: [
      ['Find files by glob pattern', 'find /etc -name "*.conf"'],
      ['Find only directories', 'find . -type d -maxdepth 2'],
    ],
  },
  grep: {
    desc: 'Search text using regular expressions.',
    ex: [
      ['Case-insensitive search with line numbers', 'grep -in "error" /var/log/eth/eth.log'],
      ['Invert match', 'grep -v "^#" /etc/doas.conf'],
    ],
  },
  tar: {
    desc: 'Create, list, and extract archives.',
    ex: [
      ['Create archive', 'tar -czf backup.tar.gz <dir>'],
      ['List archive contents', 'tar -tzf backup.tar.gz'],
      ['Extract archive', 'tar -xzf backup.tar.gz'],
    ],
  },
  ps: {
    desc: 'Report snapshot of current processes.',
    ex: [
      ['List processes on current TTY', 'ps'],
      ['Detailed list of all processes', 'ps aux'],
    ],
  },
  ip: {
    desc: 'Show and inspect network interfaces and routing.',
    ex: [
      ['Show IP addresses and link flags', 'ip addr'],
      ['Show routing table', 'ip route'],
      ['Show link state only', 'ip link'],
    ],
  },
  ping: {
    desc: 'Send ICMP echo requests to a host.',
    ex: [
      ['Send 4 echo requests', 'ping -c 4 localhost'],
      ['Ping a simulated host', 'ping -c 2 aethxl.org'],
    ],
  },
  'rc-service': {
    desc: 'Control OpenRC services.',
    ex: [
      ['Check service status', 'rc-service sshd status'],
      ['Restart a service', 'doas rc-service sshd restart'],
    ],
  },
  'rc-update': {
    desc: 'Manage OpenRC runlevel assignments.',
    ex: [
      ['Show enabled services', 'rc-update show'],
      ['Add a service to default runlevel', 'doas rc-update add cron default'],
    ],
  },
  fortune: {
    desc: 'Print a random adage.',
    ex: [
      ['Print any fortune', 'fortune'],
      ['Pipe into cowsay and lolcat', 'fortune | cowsay | lolcat'],
      ['Pick from a specific category', 'fortune aethxl'],
    ],
  },
  lolcat: {
    desc: 'Colorize text streams with a rainbow gradient.',
    ex: [
      ['Rainbow-color a file', 'lolcat README.md'],
      ['Color piped output', 'figlet AETHXL | lolcat'],
    ],
  },
  figlet: {
    desc: 'Generate large ASCII banner text.',
    ex: [
      ['Default font banner', 'figlet AETHXL'],
      ['Slant font centered', 'figlet -f slant -c HI'],
      ['List fonts', 'figlet --list'],
    ],
  },
  toilet: {
    desc: 'Generate colorful Unicode block banner text.',
    ex: [
      ['Rainbow bordered block banner', 'toilet -f block -F border --gay HI'],
      ['Metallic finish', 'toilet --metal LINUX'],
    ],
  },
  cbonsai: {
    desc: 'Grow a procedural ASCII bonsai tree.',
    ex: [
      ['Live growing bonsai with message', 'cbonsai -l -m "Aethxl"'],
      ['Infinite regrow mode', 'cbonsai -i'],
    ],
  },
  pipes: {
    desc: 'Animated Unicode pipes screensaver.',
    ex: [
      ['Launch 6 heavy pipes', 'pipes -p 6 -t 1'],
      ['Double-line pipes at 30 fps', 'pipes -t 2 -f 30'],
    ],
  },
  cava: {
    desc: 'Animated multi-band audio spectrum visualizer.',
    ex: [
      ['Start spectrum visualizer', 'cava'],
      ['Use rainbow theme', 'cava -t rainbow'],
    ],
  },
  nms: {
    desc: 'Decrypt piped text with a classic glyph-reveal effect.',
    ex: [
      ['Decrypt directory listing automatically', 'ls -la | nms -a'],
      ['Interactive decrypt on keypress', 'fortune | nms'],
    ],
  },
  hollywood: {
    desc: 'Split-screen multi-pane terminal dashboard.',
    ex: [
      ['Start split-screen dashboard', 'hollywood'],
    ],
  },
  genact: {
    desc: 'Nonsense terminal activity generator.',
    ex: [
      ['Run random mixed modules', 'genact'],
      ['Run specific module', 'genact -m cargo'],
    ],
  },
  tldr: {
    desc: 'Simplified, example-focused command cheat sheets.',
    ex: [
      ['Show examples for a command', 'tldr tar'],
      ['List all available tldr pages', 'tldr --list'],
    ],
  },
};

export function registerPack8Batch3(registry) {
  // 1. cava
  registry.registerPackageCmd('cava', 'cava', (args, ctx) => {
    if (args.includes('--help') || args.includes('-h')) {
      ctx.stdout([
        'Usage: cava [-t spectrum|cyan|rainbow|fire] [-s sensitivity]',
        'Animated multi-band console audio spectrum visualizer.',
        'Controls: c theme, Space pause, +/- sensitivity, q / Ctrl+C quit',
        '',
      ].join('\n'));
      return 0;
    }
    let themeIdx = 0;
    let sensitivity = 1.0;
    const tFlag = args.indexOf('-t');
    if (tFlag >= 0 && args[tFlag + 1]) {
      const found = CAVA_THEMES.findIndex((th) => th.name === args[tFlag + 1]);
      if (found >= 0) themeIdx = found;
    }
    const sFlag = args.indexOf('-s');
    if (sFlag >= 0 && args[sFlag + 1]) sensitivity = Math.max(0.3, Math.min(2.0, parseFloat(args[sFlag + 1]) || 1.0));

    return runTUI(ctx.tty, {
      onInit: (api) => {
        let t = 0;
        let paused = false;
        let peaks = [];
        const render = () => {
          const buf = api.frame();
          const barWidth = 2;
          const gap = 1;
          const usableH = Math.max(4, api.rows - 2);
          const numBars = Math.max(6, Math.floor((api.cols - 2) / (barWidth + gap)));
          if (peaks.length !== numBars) peaks = new Array(numBars).fill(0);
          const vals = paused ? (api._lastVals || new Array(numBars).fill(0)) : computeCavaBars(numBars, t, sensitivity);
          api._lastVals = vals;
          const theme = CAVA_THEMES[themeIdx];

          for (let i = 0; i < numBars; i++) {
            const v = vals[i] || 0;
            if (v >= peaks[i]) peaks[i] = v;
            else peaks[i] = Math.max(0, peaks[i] - 0.025);
            const hFloat = v * usableH;
            const fullRows = Math.floor(hFloat);
            const frac = hFloat - fullRows;
            const baseCol = 1 + i * (barWidth + gap);

            for (let r = 0; r < fullRows; r++) {
              const rowY = api.rows - 2 - r;
              const st = theme.fn((r + 1) / usableH, i, numBars);
              for (let w = 0; w < barWidth; w++) buf.set(rowY, baseCol + w, '█', st);
            }
            if (fullRows < usableH && frac > 0.1) {
              const glyph = CAVA_BLOCKS[Math.min(8, Math.ceil(frac * 8))];
              const st = theme.fn((fullRows + 1) / usableH, i, numBars);
              for (let w = 0; w < barWidth; w++) buf.set(api.rows - 2 - fullRows, baseCol + w, glyph, st);
            }
            const peakRow = api.rows - 2 - Math.min(usableH - 1, Math.floor(peaks[i] * usableH));
            if (peaks[i] > 0.08 && peakRow >= 0) {
              for (let w = 0; w < barWidth; w++) buf.set(peakRow, baseCol + w, '▔', SGR.brightWhite);
            }
          }
          const status = ` cava [${theme.name}]${paused ? ' PAUSED' : ''} sens=${sensitivity.toFixed(1)} — c theme  Space pause  +/- sens  q quit `;
          buf.text(api.rows - 1, 1, status, SGR.gray);
          api.flush();
          if (!paused) t += 0.14;
        };
        api._togglePause = () => { paused = !paused; };
        api._render = render;
        render();
        api.setInterval(render, 60);
      },
      onResize: (api) => api.invalidate(),
      onKey: (d, api) => {
        if (d === 'q' || d === '\x03' || d === '\x1b') { api.quit(0); return; }
        if (d === 'c') themeIdx = (themeIdx + 1) % CAVA_THEMES.length;
        else if (d === ' ') api._togglePause?.();
        else if (d === '+' || d === '=') sensitivity = Math.min(2.0, sensitivity + 0.15);
        else if (d === '-') sensitivity = Math.max(0.3, sensitivity - 0.15);
        api._render?.();
      },
    });
  });

  // 2. no-more-secrets (nms)
  const nmsFn = (args, ctx) => {
    if (args.includes('--help') || args.includes('-h')) {
      ctx.stdout([
        'Usage: nms [-a] [file]',
        'Display piped text scrambled, then decrypt it smoothly on keypress.',
        '  -a         auto-decrypt without waiting for a keypress',
        'Controls: any key decrypts, q / Ctrl+C quit',
        '',
      ].join('\n'));
      return 0;
    }
    const auto = args.includes('-a');
    const fileArg = args.find((a) => !a.startsWith('-'));
    let raw = ctx.stdin || '';
    if (!raw && fileArg) {
      try { raw = ctx.sys.vfs.readFile(fileArg, ctx.user, ctx.cwd); }
      catch (err) { ctx.stderr(`nms: ${fileArg}: ${err.message}\n`); return 1; }
    }
    if (!raw) raw = NMS_DEFAULT_TEXT;
    const lines = stripAnsi(raw).replace(/\r\n/g, '\n').split('\n');

    if (!ctx.interactive) {
      ctx.stdout(lines.join('\n') + '\n');
      return 0;
    }

    return runTUI(ctx.tty, {
      onInit: (api) => {
        const cells = [];
        for (let r = 0; r < Math.min(lines.length, api.rows - 2); r++) {
          const line = lines[r].slice(0, api.cols);
          for (let c = 0; c < line.length; c++) {
            const ch = line[c];
            if (ch === ' ' || ch === '\t') continue;
            cells.push({
              r: r + 1,
              c,
              target: ch,
              mask: NMS_GLYPHS[Math.floor(Math.random() * NMS_GLYPHS.length)],
              revealAt: 10 + Math.floor(Math.random() * 40),
              resolved: false,
            });
          }
        }
        let state = auto ? 'decrypting' : 'scrambled';
        let tick = 0;

        const render = () => {
          const buf = api.frame();
          for (const cell of cells) {
            if (state === 'scrambled') {
              buf.set(cell.r, cell.c, cell.mask, SGR.cyan);
            } else if (state === 'decrypting') {
              if (tick >= cell.revealAt) {
                cell.resolved = true;
                buf.set(cell.r, cell.c, cell.target, SGR.brightWhite);
              } else if (tick % 2 === 0) {
                cell.mask = NMS_GLYPHS[Math.floor(Math.random() * NMS_GLYPHS.length)];
                buf.set(cell.r, cell.c, cell.mask, tick > cell.revealAt - 5 ? SGR.brightCyan : SGR.cyan);
              } else {
                buf.set(cell.r, cell.c, cell.mask, SGR.blue);
              }
            } else {
              buf.set(cell.r, cell.c, cell.target, SGR.brightWhite);
            }
          }
          const hint = state === 'scrambled'
            ? ' nms — press any key to decrypt (q quit) '
            : state === 'decrypting'
              ? ' nms — decrypting... (q quit) '
              : ' nms — decrypted (q quit) ';
          buf.text(api.rows - 1, 1, hint, SGR.gray);
          api.flush();
          if (state === 'decrypting') {
            tick++;
            if (cells.every((c) => c.resolved)) state = 'done';
          }
        };

        api._startDecrypt = () => { if (state === 'scrambled') state = 'decrypting'; };
        api._render = render;
        render();
        api.setInterval(render, 50);
      },
      onResize: (api) => api.invalidate(),
      onKey: (d, api) => {
        if (d === 'q' || d === '\x03' || d === '\x1b') { api.quit(0); return; }
        api._startDecrypt?.();
        api._render?.();
      },
    });
  };
  registry.registerPackageCmd('no-more-secrets', 'no-more-secrets', nmsFn);
  registry.registerPackageCmd('nms', 'no-more-secrets', nmsFn);

  // 3. hollywood
  registry.registerPackageCmd('hollywood', 'hollywood', (args, ctx) => {
    if (args.includes('--help') || args.includes('-h')) {
      ctx.stdout([
        'Usage: hollywood',
        'Split-screen multi-pane terminal activity dashboard.',
        'Controls: r reshuffle panes, q / Ctrl+C quit',
        '',
      ].join('\n'));
      return 0;
    }
    return runTUI(ctx.tty, {
      onInit: (api) => {
        let tick = 0;
        const paneLogs = [[], [], [], []];
        let paneMods = ['memdump', 'compile', 'weblog', 'botnet'];
        const drawBox = (buf, r0, c0, h, w, title, st) => {
          if (h < 3 || w < 6) return;
          buf.set(r0, c0, '┌', st);
          buf.set(r0, c0 + w - 1, '┐', st);
          buf.set(r0 + h - 1, c0, '└', st);
          buf.set(r0 + h - 1, c0 + w - 1, '┘', st);
          for (let c = c0 + 1; c < c0 + w - 1; c++) {
            buf.set(r0, c, '─', st);
            buf.set(r0 + h - 1, c, '─', st);
          }
          for (let r = r0 + 1; r < r0 + h - 1; r++) {
            buf.set(r, c0, '│', st);
            buf.set(r, c0 + w - 1, '│', st);
          }
          buf.text(r0, c0 + 2, ` ${title} `.slice(0, w - 4), st);
        };

        const render = () => {
          tick++;
          const buf = api.frame();
          const W = api.cols;
          const H = api.rows - 1;
          const midC = Math.floor(W / 2);
          const midR = Math.floor(H / 2);
          const rects = [
            { r: 0, c: 0, h: midR, w: midC, st: SGR.green },
            { r: 0, c: midC, h: midR, w: W - midC, st: SGR.cyan },
            { r: midR, c: 0, h: H - midR, w: midC, st: SGR.yellow },
            { r: midR, c: midC, h: H - midR, w: W - midC, st: SGR.magenta },
          ];
          rects.forEach((box, idx) => {
            const mod = paneMods[idx];
            const entry = nextGenactLine(mod, tick + idx * 7);
            paneLogs[idx].push(entry);
            const maxLines = Math.max(1, box.h - 2);
            while (paneLogs[idx].length > maxLines) paneLogs[idx].shift();
            drawBox(buf, box.r, box.c, box.h, box.w, mod.toUpperCase(), box.st);
            paneLogs[idx].forEach((ln, li) => {
              buf.text(box.r + 1 + li, box.c + 1, ln.text.slice(0, box.w - 2), ln.st);
            });
          });
          buf.text(api.rows - 1, 1, ' hollywood — r reshuffle  q quit ', SGR.gray);
          api.flush();
        };

        api._shuffle = () => {
          paneMods = paneMods.slice(1).concat(paneMods[0]);
          paneLogs.forEach((l) => { l.length = 0; });
        };
        render();
        api.setInterval(render, 120);
      },
      onResize: (api) => api.invalidate(),
      onKey: (d, api) => {
        if (d === 'q' || d === '\x03' || d === '\x1b') api.quit(0);
        else if (d === 'r') api._shuffle?.();
      },
    });
  });

  // 4. genact
  registry.registerPackageCmd('genact', 'genact', (args, ctx) => {
    if (args.includes('--help') || args.includes('-h')) {
      ctx.stdout([
        'Usage: genact [-m module|all] [--list]',
        'Generate realistic-looking terminal activity.',
        `Modules: ${GENACT_MODULES.join(', ')}, all`,
        'Controls: Tab next module, q / Ctrl+C quit',
        '',
      ].join('\n'));
      return 0;
    }
    if (args.includes('--list')) {
      ctx.stdout(GENACT_MODULES.join('\n') + '\n');
      return 0;
    }
    const mFlag = args.indexOf('-m');
    let modIdx = mFlag >= 0 && GENACT_MODULES.includes(args[mFlag + 1])
      ? GENACT_MODULES.indexOf(args[mFlag + 1])
      : 0;
    const cycleAll = !(mFlag >= 0 && GENACT_MODULES.includes(args[mFlag + 1]));

    if (!ctx.interactive) {
      for (let i = 0; i < 8; i++) {
        ctx.stdout(nextGenactLine(GENACT_MODULES[modIdx], i).text + '\n');
      }
      return 0;
    }

    return runTUI(ctx.tty, {
      onInit: (api) => {
        let tick = 0;
        const lines = [];
        const render = () => {
          tick++;
          if (cycleAll && tick % 25 === 0) modIdx = (modIdx + 1) % GENACT_MODULES.length;
          const mod = GENACT_MODULES[modIdx];
          lines.push(nextGenactLine(mod, tick));
          const maxRows = Math.max(2, api.rows - 2);
          while (lines.length > maxRows) lines.shift();
          const buf = api.frame();
          buf.text(0, 1, `genact — active module: ${mod}`, SGR.bold + SGR.cyan);
          lines.forEach((ln, i) => buf.text(1 + i, 1, ln.text.slice(0, api.cols - 2), ln.st));
          buf.text(api.rows - 1, 1, ' genact — Tab switch module  q quit ', SGR.gray);
          api.flush();
        };
        api._nextMod = () => { modIdx = (modIdx + 1) % GENACT_MODULES.length; lines.length = 0; };
        render();
        api.setInterval(render, 140);
      },
      onResize: (api) => api.invalidate(),
      onKey: (d, api) => {
        if (d === 'q' || d === '\x03' || d === '\x1b') api.quit(0);
        else if (d === '\t') api._nextMod?.();
      },
    });
  });

  // 5. tldr
  registry.registerPackageCmd('tldr', 'tldr', (args, ctx) => {
    if (args.includes('--help') || args.includes('-h')) {
      ctx.stdout([
        'Usage: tldr [--list] <command>',
        'Show concise, practical example cheat sheets for commands.',
        '',
      ].join('\n'));
      return 0;
    }
    if (args.includes('--list') || !args.length) {
      ctx.stdout(Object.keys(TLDR_PAGES).sort().join('  ') + '\n');
      return 0;
    }
    const name = args[0].toLowerCase();
    const page = TLDR_PAGES[name];
    if (!page) {
      ctx.stderr(`tldr: no page found for '${name}' (try: tldr --list)\n`);
      return 1;
    }
    ctx.stdout(`\n  ${bold(cyan(name))}\n  ${page.desc}\n\n`);
    for (const [label, cmd] of page.ex) {
      ctx.stdout(`  ${gray('-')} ${label}:\n`);
      ctx.stdout(`      ${green(cmd)}\n\n`);
    }
    return 0;
  });
}
