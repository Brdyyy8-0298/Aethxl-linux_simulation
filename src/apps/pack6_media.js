// App Pack 6: music player (mpv/music), image viewer (ANSI art), markdown reader, spreadsheet (sc), calendar (calcurse), todo

import { runTUI } from './tui.js';
import { clearScreen, moveTo, inverse, cyan, green, yellow, bold, gray, renderBar, fg256, SGR } from '../core/ansi.js';

export function registerPack6(registry) {
  // Music player (simulated tracker + optional Web Audio chime)
  const musicFn = (args, ctx) => {
    const tracks = [
      { title: '01. Kestrel Boot Theme (chip)', dur: 94 },
      { title: '02. Midnight Compile (ambient)', dur: 142 },
      { title: '03. Source Tree Wind (synth)', dur: 118 },
    ];
    let idx = 0, playing = true, pos = 12;
    const render = (api) => {
      let out = clearScreen() + moveTo(1, 1) + inverse(` mpv — Aethxl Audio Player [simulated] `.padEnd(api.cols));
      tracks.forEach((t, i) => {
        const prefix = i === idx ? (playing ? '▶ ' : '❚❚') : '  ';
        out += moveTo(3 + i, 2) + (i === idx ? bold(cyan(`${prefix} ${t.title}`)) : `${prefix} ${t.title}`);
      });
      const cur = tracks[idx];
      out += moveTo(8, 2) + `[${renderBar(pos / cur.dur, Math.min(40, api.cols - 20), '=', ' ', '\x1b[32m')}] ${pos}s / ${cur.dur}s`;
      out += moveTo(api.rows, 1) + inverse(' Space Play/Pause  n/p Track  q Quit '.padEnd(api.cols));
      api.write(out);
    };
    return runTUI(ctx.tty, {
      onInit: (api) => {
        render(api);
        api.setInterval(() => { if (playing) { pos++; if (pos >= tracks[idx].dur) { pos = 0; idx = (idx + 1) % tracks.length; } render(api); } }, 1000);
      },
      onResize: render,
      onKey: (d, api) => {
        if (d === 'q' || d === '\x03') { api.quit(0); return; }
        if (d === ' ') playing = !playing;
        else if (d === 'n') { idx = (idx + 1) % tracks.length; pos = 0; }
        else if (d === 'p') { idx = (idx - 1 + tracks.length) % tracks.length; pos = 0; }
        render(api);
      },
    });
  };
  registry.registerPackageCmd('mpv', 'mpv', musicFn);
  registry.registerPackageCmd('music', 'mpv', musicFn);

  // ANSI Art image viewer
  const imgFn = (args, ctx) => {
    const artName = args[0] || 'mountain';
    const render = (api) => {
      let out = clearScreen() + moveTo(1, 1) + inverse(` imgview — ANSI Art (${artName}) `.padEnd(api.cols));
      const h = Math.min(18, api.rows - 4);
      const w = Math.min(56, api.cols - 4);
      for (let y = 0; y < h; y++) {
        let line = '';
        for (let x = 0; x < w; x++) {
          const ridge = Math.sin(x * 0.14) * 3 + Math.cos(x * 0.06) * 2 + h * 0.55;
          const color = y > ridge + 2 ? 22 : y > ridge ? 238 : y < h * 0.25 ? 17 : 24;
          line += `${fg256(color)}██${SGR.reset}`;
        }
        out += moveTo(2 + y, 2) + line.slice(0, api.cols * 4);
      }
      out += moveTo(api.rows, 1) + inverse(' q Quit '.padEnd(api.cols));
      api.write(out);
    };
    return runTUI(ctx.tty, {
      onInit: render,
      onResize: render,
      onKey: (d, api) => { if (d === 'q' || d === '\x03' || d === '\x1b') api.quit(0); },
    });
  };
  registry.registerPackageCmd('imgview', 'imgview', imgFn);
  registry.registerPackageCmd('feh', 'imgview', imgFn);

  // Markdown reader
  const mdFn = (args, ctx) => {
    const file = args[0] || 'notes.md';
    let raw = '';
    try { raw = ctx.sys.vfs.readFile(file, ctx.user, ctx.cwd); }
    catch (err) { ctx.stderr(`mdview: ${file}: ${err.message}\n`); return 1; }
    const lines = raw.split('\n').map((l) => {
      if (l.startsWith('# ')) return bold(cyan(l.slice(2).toUpperCase()));
      if (l.startsWith('## ')) return bold(yellow(l.slice(3)));
      if (l.startsWith('- ')) return `  • ${l.slice(2)}`;
      return l.replace(/`([^`]+)`/g, (_, c) => green(c));
    });
    let scroll = 0;
    const render = (api) => {
      let out = clearScreen() + moveTo(1, 1) + inverse(` mdview — ${file} `.padEnd(api.cols));
      lines.slice(scroll, scroll + api.rows - 2).forEach((l, i) => { out += moveTo(2 + i, 1) + l; });
      out += moveTo(api.rows, 1) + inverse(' j/k Scroll  q Quit '.padEnd(api.cols));
      api.write(out);
    };
    return runTUI(ctx.tty, {
      onInit: render,
      onResize: render,
      onKey: (d, api) => {
        if (d === 'q' || d === '\x03') { api.quit(0); return; }
        if (d === 'j' || d === '\x1b[B') scroll = Math.min(Math.max(0, lines.length - 5), scroll + 1);
        else if (d === 'k' || d === '\x1b[A') scroll = Math.max(0, scroll - 1);
        render(api);
      },
    });
  };
  registry.registerPackageCmd('mdview', 'mdview', mdFn);
  registry.registerPackageCmd('glow', 'mdview', mdFn);

  // Spreadsheet (sc / calc)
  const scFn = (args, ctx) => {
    const file = args[0] || 'budget.csv';
    let rows = [['Item', 'Qty', 'Price', 'Total'], ['NVMe', '1', '68', '=B2*C2']];
    try {
      const txt = ctx.sys.vfs.readFile(file, ctx.user, ctx.cwd);
      rows = txt.trim().split('\n').map((l) => l.split(','));
    } catch {}
    let cr = 0, cc = 0;
    const evalCell = (v) => {
      if (!String(v).startsWith('=')) return String(v);
      const expr = String(v).slice(1).toUpperCase();
      const sumM = expr.match(/^SUM\(([A-Z])(\d+):([A-Z])(\d+)\)$/);
      if (sumM) {
        const col = sumM[1].charCodeAt(0) - 65;
        let tot = 0;
        for (let r = Number(sumM[2]) - 1; r <= Number(sumM[4]) - 1; r++) tot += Number(evalCell(rows[r]?.[col] || 0)) || 0;
        return String(tot);
      }
      const mulM = expr.match(/^([A-Z])(\d+)\*([A-Z])(\d+)$/);
      if (mulM) {
        const a = Number(evalCell(rows[Number(mulM[2]) - 1]?.[mulM[1].charCodeAt(0) - 65] || 0)) || 0;
        const b = Number(evalCell(rows[Number(mulM[4]) - 1]?.[mulM[3].charCodeAt(0) - 65] || 0)) || 0;
        return String(a * b);
      }
      return v;
    };
    const render = (api) => {
      let out = clearScreen() + moveTo(1, 1) + inverse(` sc — ${file} `.padEnd(api.cols));
      out += moveTo(2, 1) + gray('     A               B               C               D');
      rows.forEach((row, r) => {
        out += moveTo(3 + r, 1) + gray(String(r + 1).padStart(3) + ' ');
        for (let c = 0; c < 4; c++) {
          const val = evalCell(row[c] ?? '').slice(0, 14).padEnd(15);
          out += (r === cr && c === cc) ? inverse(val) : val;
          out += ' ';
        }
      });
      out += moveTo(api.rows - 1, 1) + cyan(`Cell ${String.fromCharCode(65 + cc)}${cr + 1}: ${rows[cr]?.[cc] ?? ''}`);
      out += moveTo(api.rows, 1) + inverse(' Arrows Move  q Quit '.padEnd(api.cols));
      api.write(out);
    };
    return runTUI(ctx.tty, {
      onInit: render,
      onResize: render,
      onKey: (d, api) => {
        if (d === 'q' || d === '\x03') { api.quit(0); return; }
        if (d === '\x1b[A' || d === 'k') cr = Math.max(0, cr - 1);
        else if (d === '\x1b[B' || d === 'j') cr = Math.min(rows.length - 1, cr + 1);
        else if (d === '\x1b[C' || d === 'l') cc = Math.min(3, cc + 1);
        else if (d === '\x1b[D' || d === 'h') cc = Math.max(0, cc - 1);
        render(api);
      },
    });
  };
  registry.registerPackageCmd('sc', 'sc', scFn);
  registry.registerPackageCmd('calc', 'sc', scFn);

  // Calendar (calcurse)
  registry.registerPackageCmd('calcurse', 'calcurse', (args, ctx) => {
    const now = new Date();
    const render = (api) => {
      let out = clearScreen() + moveTo(1, 1) + inverse(` calcurse — ${now.toDateString()} `.padEnd(api.cols));
      const days = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];
      out += moveTo(3, 2) + bold(days.join('  '));
      const first = new Date(now.getFullYear(), now.getMonth(), 1).getDay();
      const total = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
      let r = 4, c = first;
      for (let d = 1; d <= total; d++) {
        const s = String(d).padStart(2, ' ');
        out += moveTo(r, 2 + c * 4) + (d === now.getDate() ? inverse(s) : s);
        c++; if (c === 7) { c = 0; r++; }
      }
      out += moveTo(11, 2) + cyan('Appointments: (none scheduled)');
      out += moveTo(api.rows, 1) + inverse(' q Quit '.padEnd(api.cols));
      api.write(out);
    };
    return runTUI(ctx.tty, {
      onInit: render,
      onResize: render,
      onKey: (d, api) => { if (d === 'q' || d === '\x03') api.quit(0); },
    });
  });

  // Todo manager
  registry.registerPackageCmd('todo', 'todo', (args, ctx) => {
    const file = `${ctx.user.home}/todo.txt`;
    let items = [];
    try { items = ctx.sys.vfs.readFile(file, ctx.user, '/').split('\n').filter(Boolean); }
    catch { items = ['[ ] Add your first task']; }
    let idx = 0;
    const save = () => { try { ctx.sys.vfs.writeFile(file, items.join('\n') + '\n', ctx.user, '/'); } catch {} };
    const render = (api) => {
      let out = clearScreen() + moveTo(1, 1) + inverse(` todo — ${file} `.padEnd(api.cols));
      items.forEach((it, i) => {
        const done = it.startsWith('[x]');
        const line = ` ${done ? green(it) : it}`;
        out += moveTo(3 + i, 1) + (i === idx ? inverse(it.slice(0, api.cols).padEnd(api.cols)) : line);
      });
      out += moveTo(api.rows, 1) + inverse(' Space Toggle  d Delete  q Quit '.padEnd(api.cols));
      api.write(out);
    };
    return runTUI(ctx.tty, {
      onInit: render,
      onResize: render,
      onKey: (d, api) => {
        if (d === 'q' || d === '\x03') { save(); api.quit(0); return; }
        if (d === 'j' || d === '\x1b[B') idx = Math.min(Math.max(0, items.length - 1), idx + 1);
        else if (d === 'k' || d === '\x1b[A') idx = Math.max(0, idx - 1);
        else if (d === ' ' && items[idx]) {
          items[idx] = items[idx].startsWith('[x]') ? items[idx].replace('[x]', '[ ]') : items[idx].replace('[ ]', '[x]');
          save();
        } else if (d === 'd' && items[idx]) { items.splice(idx, 1); save(); }
        render(api);
      },
    });
  });
}
