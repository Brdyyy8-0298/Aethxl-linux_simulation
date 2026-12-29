// App Pack 3: ranger, mc, fzf, ripgrep (rg), bat, tree, zip/unzip

import { runTUI } from './tui.js';
import { clearScreen, moveTo, inverse, blue, green, cyan, yellow, bold, gray, red } from '../core/ansi.js';
import { normalizePath } from '../core/vfs.js';

export function registerPack3(registry) {
  registry.registerPackageCmd('ranger', 'ranger', (args, ctx) => {
    let dir = normalizePath(args[0] || ctx.cwd, ctx.cwd);
    let idx = 0;

    const entries = () => {
      try {
        return ctx.sys.vfs.readdir(dir, ctx.user, '/').map((n) => {
          const full = dir === '/' ? `/${n}` : `${dir}/${n}`;
          return { name: n, full, isDir: ctx.sys.vfs.isDir(full, '/') };
        });
      } catch { return []; }
    };

    const render = (api) => {
      const list = entries();
      idx = Math.max(0, Math.min(idx, Math.max(0, list.length - 1)));
      const midW = Math.floor(api.cols * 0.4);
      let out = clearScreen() + moveTo(1, 1) + bold(cyan(`${ctx.user.name}@${ctx.sys.hostname}:${dir}`)) + '\r\n';
      const bodyH = api.rows - 3;

      const sel = list[idx];
      let preview = [];
      if (sel) {
        if (sel.isDir) {
          try { preview = ctx.sys.vfs.readdir(sel.full, ctx.user, '/'); } catch { preview = ['(permission denied)']; }
        } else {
          try { preview = ctx.sys.vfs.readFile(sel.full, ctx.user, '/').split('\n'); } catch { preview = ['(unreadable)']; }
        }
      }

      for (let r = 0; r < bodyH; r++) {
        const it = list[r];
        const left = it ? (it.isDir ? `${it.name}/` : it.name).slice(0, midW - 2) : '';
        const lStr = r === idx && it ? inverse(left.padEnd(midW - 1)) : (it?.isDir ? blue(left.padEnd(midW - 1)) : left.padEnd(midW - 1));
        const right = (preview[r] || '').slice(0, api.cols - midW - 2);
        out += moveTo(2 + r, 1) + lStr + gray(' │ ') + right;
      }
      out += moveTo(api.rows, 1) + inverse(' j/k Move  l/Enter Open  h Back  q Quit '.padEnd(api.cols));
      api.write(out);
    };

    return runTUI(ctx.tty, {
      onInit: render,
      onResize: render,
      onKey: (d, api) => {
        const list = entries();
        if (d === 'q' || d === '\x03') { api.quit(0); return; }
        if (d === 'j' || d === '\x1b[B') idx++;
        else if (d === 'k' || d === '\x1b[A') idx--;
        else if (d === 'h' || d === '\x1b[D') { if (dir !== '/') { dir = dir.slice(0, dir.lastIndexOf('/')) || '/'; idx = 0; } }
        else if ((d === 'l' || d === '\r' || d === '\x1b[C') && list[idx]?.isDir) {
          dir = list[idx].full; idx = 0;
        }
        render(api);
      },
    });
  });

  registry.registerPackageCmd('mc', 'mc', (args, ctx) => {
    const panels = [
      { dir: normalizePath(ctx.cwd, ctx.cwd), idx: 0 },
      { dir: '/etc', idx: 0 },
    ];
    let active = 0;
    const listOf = (d) => {
      try { return ['..', ...ctx.sys.vfs.readdir(d, ctx.user, '/')]; } catch { return ['..']; }
    };
    const render = (api) => {
      const w = Math.floor(api.cols / 2) - 1;
      let out = clearScreen();
      const bodyH = api.rows - 3;
      for (let p = 0; p < 2; p++) {
        const col = p === 0 ? 1 : w + 2;
        const items = listOf(panels[p].dir);
        panels[p].idx = Math.max(0, Math.min(panels[p].idx, items.length - 1));
        out += moveTo(1, col) + (p === active ? inverse(` ${panels[p].dir} `.padEnd(w)) : ` ${panels[p].dir} `.padEnd(w));
        for (let r = 0; r < bodyH; r++) {
          const name = (items[r] || '').slice(0, w - 2);
          const line = ` ${name}`.padEnd(w);
          out += moveTo(2 + r, col) + (p === active && r === panels[p].idx ? inverse(line) : line);
        }
      }
      out += moveTo(api.rows, 1) + inverse(' Tab Switch Panel  Enter Open  q/F10 Quit '.padEnd(api.cols));
      api.write(out);
    };
    return runTUI(ctx.tty, {
      onInit: render,
      onResize: render,
      onKey: (d, api) => {
        if (d === 'q' || d === '\x03' || d === '\x1b[21~') { api.quit(0); return; }
        if (d === '\t') active = active === 0 ? 1 : 0;
        else if (d === '\x1b[A' || d === 'k') panels[active].idx--;
        else if (d === '\x1b[B' || d === 'j') panels[active].idx++;
        else if (d === '\r') {
          const items = listOf(panels[active].dir);
          const sel = items[panels[active].idx];
          if (sel === '..') { panels[active].dir = panels[active].dir.slice(0, panels[active].dir.lastIndexOf('/')) || '/'; panels[active].idx = 0; }
          else if (sel) {
            const full = panels[active].dir === '/' ? `/${sel}` : `${panels[active].dir}/${sel}`;
            if (ctx.sys.vfs.isDir(full, '/')) { panels[active].dir = full; panels[active].idx = 0; }
          }
        }
        render(api);
      },
    });
  });

  registry.registerPackageCmd('fzf', 'fzf', (args, ctx) => {
    let items = (ctx.stdin || '').split('\n').filter(Boolean);
    if (!items.length) {
      ctx.sys.vfs.walk(ctx.cwd, (p, n) => { if (!n.dynamic) items.push(p); });
    }
    let query = '';
    let idx = 0;
    const filtered = () => items.filter((s) => s.toLowerCase().includes(query.toLowerCase()));
    const render = (api) => {
      const m = filtered();
      idx = Math.max(0, Math.min(idx, Math.max(0, m.length - 1)));
      let out = clearScreen();
      const maxH = api.rows - 2;
      m.slice(0, maxH).forEach((s, i) => {
        out += moveTo(api.rows - 2 - i, 1) + (i === idx ? inverse(`> ${s}`.slice(0, api.cols).padEnd(api.cols)) : `  ${s}`.slice(0, api.cols));
      });
      out += moveTo(api.rows, 1) + cyan('> ') + query;
      api.write(out);
    };
    return runTUI(ctx.tty, {
      hideCur: false,
      onInit: render,
      onResize: render,
      onKey: (d, api) => {
        if (d === '\x1b' || d === '\x03') { api.quit(130); return; }
        if (d === '\x1b[A') idx++;
        else if (d === '\x1b[B') idx--;
        else if (d === '\r') {
          const sel = filtered()[idx];
          api.quit(0);
          if (sel) ctx.stdout(sel + '\n');
          return;
        } else if (d === '\x7f' || d === '\b') query = query.slice(0, -1);
        else if (d >= ' ') query += d;
        render(api);
      },
    });
  });

  const rgFn = (args, ctx) => {
    const pat = args.find((a) => !a.startsWith('-'));
    if (!pat) { ctx.stderr('usage: rg <pattern> [path]\n'); return 1; }
    const root = normalizePath(args.filter((a) => !a.startsWith('-'))[1] || ctx.cwd, ctx.cwd);
    const re = new RegExp(pat, args.includes('-i') ? 'ig' : 'g');
    let hits = 0;
    ctx.sys.vfs.walk(root, (p, n) => {
      if (n.type !== 'file' || n.dynamic) return;
      const lines = (n.content || '').split('\n');
      lines.forEach((l, i) => {
        re.lastIndex = 0;
        if (re.test(l)) {
          hits++;
          re.lastIndex = 0;
          ctx.stdout(`${cyan(p)}:${green(i + 1)}:${l.replace(re, (m) => red(m))}\n`);
        }
      });
    });
    return hits > 0 ? 0 : 1;
  };
  registry.registerPackageCmd('rg', 'ripgrep', rgFn);
  registry.registerPackageCmd('ripgrep', 'ripgrep', rgFn);

  registry.registerPackageCmd('bat', 'bat', (args, ctx) => {
    const files = args.filter((a) => !a.startsWith('-'));
    const print = (name, text) => {
      ctx.stdout(bold(`───────┬─ ${name} `) + '─'.repeat(30) + '\n');
      const lines = text.replace(/\n$/, '').split('\n');
      lines.forEach((l, i) => {
        ctx.stdout(`${gray(String(i + 1).padStart(6))} │ ${l}\n`);
      });
    };
    if (!files.length) { print('STDIN', ctx.stdin || ''); return 0; }
    for (const f of files) {
      try { print(f, ctx.sys.vfs.readFile(f, ctx.user, ctx.cwd)); }
      catch (err) { ctx.stderr(`bat: ${f}: ${err.message}\n`); return 1; }
    }
    return 0;
  });

  registry.registerPackageCmd('tree', 'tree', (args, ctx) => {
    const root = normalizePath(args.find((a) => !a.startsWith('-')) || ctx.cwd, ctx.cwd);
    let dirs = 0, files = 0;
    const walk = (p, prefix, depth) => {
      if (depth > 4) return;
      let children = [];
      try { children = ctx.sys.vfs.readdir(p, ctx.user, '/'); } catch { return; }
      children.forEach((ch, i) => {
        const isLast = i === children.length - 1;
        const full = p === '/' ? `/${ch}` : `${p}/${ch}`;
        const isDir = ctx.sys.vfs.isDir(full, '/');
        ctx.stdout(`${prefix}${isLast ? '└── ' : '├── '}${isDir ? blue(ch) : ch}\n`);
        if (isDir) { dirs++; walk(full, prefix + (isLast ? '    ' : '│   '), depth + 1); }
        else files++;
      });
    };
    ctx.stdout(blue(root) + '\n');
    walk(root, '', 0);
    ctx.stdout(`\n${dirs} directories, ${files} files\n`);
    return 0;
  });

  registry.registerPackageCmd('zip', 'zip', (args, ctx) => {
    const archive = args[0];
    const files = args.slice(1);
    if (!archive || !files.length) { ctx.stderr('usage: zip <archive.zip> <files...>\n'); return 1; }
    const data = {};
    for (const f of files) {
      try { data[f] = ctx.sys.vfs.readFile(f, ctx.user, ctx.cwd); ctx.stdout(`  adding: ${f}\n`); }
      catch (err) { ctx.stderr(`zip warning: ${f}: ${err.message}\n`); }
    }
    ctx.sys.vfs.writeFile(archive, 'AETHZIP1:' + JSON.stringify(data), ctx.user, ctx.cwd);
    return 0;
  });

  registry.registerPackageCmd('unzip', 'zip', (args, ctx) => {
    const archive = args[0];
    if (!archive) { ctx.stderr('usage: unzip <archive.zip>\n'); return 1; }
    try {
      const raw = ctx.sys.vfs.readFile(archive, ctx.user, ctx.cwd);
      const data = JSON.parse(raw.startsWith('AETHZIP1:') ? raw.slice(9) : raw);
      for (const [k, v] of Object.entries(data)) {
        ctx.sys.vfs.writeFile(k, v, ctx.user, ctx.cwd);
        ctx.stdout(`  inflating: ${k}\n`);
      }
      return 0;
    } catch (err) { ctx.stderr(`unzip: ${err.message}\n`); return 1; }
  });
}
