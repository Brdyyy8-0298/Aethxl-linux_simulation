// App Pack 1: neovim, nano, micro, tmux, screen, zsh, fish

import { runTUI } from './tui.js';
import { runVim } from './vim.js';
import { clearScreen, moveTo, inverse, cyan, green, yellow, bold, gray } from '../core/ansi.js';
import { normalizePath } from '../core/vfs.js';

export async function runNano(args, ctx, { micro = false } = {}) {
  const fileArg = args[0] || '';
  const abs = fileArg ? normalizePath(fileArg, ctx.cwd) : '';
  let lines = [''];
  if (abs && ctx.sys.vfs.exists(abs, '/')) {
    try {
      lines = ctx.sys.vfs.readFile(abs, ctx.user, '/').split('\n');
      if (lines.length > 1 && lines[lines.length - 1] === '') lines.pop();
    } catch {}
  }
  let row = 0, col = 0, scroll = 0, dirty = false;
  let status = micro ? 'Ctrl+S Save  Ctrl+Q Quit  (micro 2.0.14)' : '';

  const render = (api) => {
    const h = api.rows - 3;
    if (row < scroll) scroll = row;
    if (row >= scroll + h) scroll = row - h + 1;
    let out = clearScreen() + moveTo(1, 1);
    const title = micro ? `micro 2.0.14 — ${fileArg || '[untitled]'}` : `  GNU nano 8.2   ${fileArg || 'New Buffer'}${dirty ? '  Modified' : ''}`;
    out += inverse(title.padEnd(api.cols));
    for (let i = 0; i < h; i++) {
      const li = scroll + i;
      out += moveTo(2 + i, 1) + (li < lines.length ? lines[li].slice(0, api.cols) : '');
    }
    out += moveTo(api.rows - 1, 1) + (status || '');
    out += moveTo(api.rows, 1) + inverse((micro ? ' ^S Save   ^Q Quit ' : ' ^O Write Out   ^X Exit   ^K Cut Line ').padEnd(api.cols));
    out += moveTo(2 + (row - scroll), 1 + Math.min(col, api.cols - 1));
    api.write(out);
  };

  const save = () => {
    const p = abs || normalizePath('unnamed.txt', ctx.cwd);
    try {
      ctx.sys.vfs.writeFile(p, lines.join('\n') + '\n', ctx.user, '/');
      dirty = false;
      status = green(`[ Wrote ${lines.length} lines to ${p} ]`);
    } catch (err) {
      status = `[ Error writing ${p}: ${err.message} ]`;
    }
  };

  return runTUI(ctx.tty, {
    hideCur: false,
    onInit: render,
    onResize: render,
    onKey: (d, api) => {
      status = '';
      if (d === '\x18' || d === '\x11') { api.quit(0); return; } // Ctrl+X / Ctrl+Q
      if (d === '\x0f' || d === '\x13') { save(); render(api); return; } // Ctrl+O / Ctrl+S
      if (d === '\x0b') { lines.splice(row, 1); if (!lines.length) lines = ['']; dirty = true; } // Ctrl+K
      else if (d === '\x1b[A') { row = Math.max(0, row - 1); col = Math.min(col, lines[row].length); }
      else if (d === '\x1b[B') { row = Math.min(lines.length - 1, row + 1); col = Math.min(col, lines[row].length); }
      else if (d === '\x1b[D') { if (col > 0) col--; }
      else if (d === '\x1b[C') { if (col < lines[row].length) col++; }
      else if (d === '\r' || d === '\n') {
        const a = lines[row].slice(0, col), b = lines[row].slice(col);
        lines.splice(row, 1, a, b); row++; col = 0; dirty = true;
      } else if (d === '\x7f' || d === '\b') {
        if (col > 0) { lines[row] = lines[row].slice(0, col - 1) + lines[row].slice(col); col--; dirty = true; }
        else if (row > 0) { const pl = lines[row - 1].length; lines[row - 1] += lines[row]; lines.splice(row, 1); row--; col = pl; dirty = true; }
      } else if (d >= ' ') {
        lines[row] = lines[row].slice(0, col) + d + lines[row].slice(col); col += d.length; dirty = true;
      }
      render(api);
    },
  });
}

export async function runMultiplexer(args, ctx, { name = 'tmux', prefixKey = '\x02' } = {}) {
  const panes = [
    { id: 0, cwd: ctx.cwd, log: [`[${name}] pane 0 ready — type shell commands, prefix+${name === 'tmux' ? 'c' : 'c'} new pane, prefix+n next, exit to quit`] },
  ];
  let active = 0;
  let input = '';
  let awaitingPrefix = false;

  const render = (api) => {
    const bodyH = api.rows - 2;
    let out = clearScreen();
    const p = panes[active];
    const start = Math.max(0, p.log.length - bodyH);
    p.log.slice(start).forEach((l, i) => { out += moveTo(1 + i, 1) + l.slice(0, api.cols); });
    out += moveTo(api.rows - 1, 1) + `${ctx.user.name}@${ctx.sys.hostname}:${p.cwd}$ ${input}`;
    const tabs = panes.map((x, i) => (i === active ? `[${i}:sh*]` : ` ${i}:sh `)).join(' ');
    const bar = ` [${name}] ${tabs}  |  Prefix: ${name === 'tmux' ? 'Ctrl+B' : 'Ctrl+A'} (c=new, n=next, d=detach)`;
    out += moveTo(api.rows, 1) + inverse(bar.padEnd(api.cols));
    api.write(out);
  };

  return runTUI(ctx.tty, {
    hideCur: false,
    onInit: render,
    onResize: render,
    onKey: async (d, api) => {
      if (awaitingPrefix) {
        awaitingPrefix = false;
        if (d === 'd' || d === 'q') { api.quit(0); return; }
        if (d === 'c') { panes.push({ id: panes.length, cwd: ctx.cwd, log: [`[${name}] pane ${panes.length} created`] }); active = panes.length - 1; }
        else if (d === 'n') { active = (active + 1) % panes.length; }
        else if (d === 'p') { active = (active - 1 + panes.length) % panes.length; }
        render(api);
        return;
      }
      if (d === prefixKey) { awaitingPrefix = true; return; }
      if (d === '\x03') { input = ''; render(api); return; }
      if (d === '\x7f' || d === '\b') { input = input.slice(0, -1); render(api); return; }
      if (d === '\r' || d === '\n') {
        const cmd = input.trim(); input = '';
        const p = panes[active];
        p.log.push(`$ ${cmd}`);
        if (cmd === 'exit' || cmd === 'quit') { api.quit(0); return; }
        if (cmd) {
          let buf = '';
          const sub = ctx.env.cloneForSubshell();
          sub.cwd = p.cwd;
          await sub.execute(cmd, { stdin: '', stdout: (s) => { buf += s; }, stderr: (s) => { buf += s; }, interactive: false });
          p.cwd = sub.cwd;
          for (const l of buf.replace(/\n$/, '').split('\n')) if (l) p.log.push(l);
        }
        render(api);
        return;
      }
      if (d >= ' ') input += d;
      render(api);
    },
  });
}

export function registerPack1(registry) {
  registry.registerPackageCmd('vim', 'vim', (args, ctx) => runVim(args, ctx, { neovim: false }));
  registry.registerPackageCmd('vi', 'vim', (args, ctx) => runVim(args, ctx, { neovim: false }));
  registry.registerPackageCmd('neovim', 'neovim', (args, ctx) => runVim(args, ctx, { neovim: true }));
  registry.registerPackageCmd('nvim', 'neovim', (args, ctx) => runVim(args, ctx, { neovim: true }));
  registry.registerPackageCmd('nano', 'nano', (args, ctx) => runNano(args, ctx, { micro: false }));
  registry.registerPackageCmd('micro', 'micro', (args, ctx) => runNano(args, ctx, { micro: true }));
  registry.registerPackageCmd('tmux', 'tmux', (args, ctx) => runMultiplexer(args, ctx, { name: 'tmux', prefixKey: '\x02' }));
  registry.registerPackageCmd('screen', 'screen', (args, ctx) => runMultiplexer(args, ctx, { name: 'screen', prefixKey: '\x01' }));

  const altShell = (shellName, promptChar) => async (args, ctx) => {
    if (args[0] === '-c' && args[1]) return await ctx.env.execute(args[1], ctx);
    ctx.stdout(bold(cyan(`${shellName} — Aethxl interactive shell (type 'exit' to return)\n`)));
    while (true) {
      const r = await ctx.sys.promptLine(ctx.tty, shellName === 'fish' ? green(`${ctx.cwd} ${promptChar} `) : yellow(`% ${ctx.cwd} ${promptChar} `), false);
      if (r.signal === 'EOF' || (r.line || '').trim() === 'exit') return 0;
      if ((r.line || '').trim()) await ctx.env.execute(r.line, ctx);
    }
  };
  registry.registerPackageCmd('zsh', 'zsh', altShell('zsh', '%'));
  registry.registerPackageCmd('fish', 'fish', altShell('fish', '>'));
}
