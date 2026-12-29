// App Pack 2: htop, btop, ncdu, fastfetch, lsof, iotop
// All live monitors use the shared diff-based TUI buffer and read from sys.procs.getSnapshot().

import { runTUI } from './tui.js';
import { SGR, cyan, bold } from '../core/ansi.js';
import { normalizePath } from '../core/vfs.js';

function fmtUptime(bootTime) {
  const s = Math.max(1, Math.floor((Date.now() - bootTime) / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
}

function fmtCpuTime(ms = 0) {
  const totalSec = Math.floor(ms / 1000);
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  const cs = Math.floor((ms % 1000) / 10);
  return `${m}:${String(s).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
}

function drawMeter(buf, r, c, label, ratio, width, textRight, barStyle) {
  const clamped = Math.max(0, Math.min(1, ratio || 0));
  buf.text(r, c, label, SGR.bold + SGR.cyan);
  const bx = c + label.length;
  buf.text(r, bx, '[', SGR.brightWhite);
  const inner = Math.max(12, width - label.length - 2);
  const filled = Math.round(clamped * inner);
  for (let i = 0; i < inner; i++) {
    buf.set(r, bx + 1 + i, i < filled ? '|' : ' ', i < filled ? barStyle : SGR.gray);
  }
  const rt = textRight.slice(0, inner);
  buf.text(r, bx + 1 + inner - rt.length, rt, SGR.brightWhite);
  buf.text(r, bx + 1 + inner, ']', SGR.brightWhite);
}

function buildProcTree(procs) {
  const byParent = new Map();
  const pids = new Set(procs.map((p) => p.pid));
  for (const p of procs) {
    const key = pids.has(p.ppid) && p.ppid !== p.pid ? p.ppid : 0;
    if (!byParent.has(key)) byParent.set(key, []);
    byParent.get(key).push(p);
  }
  for (const list of byParent.values()) list.sort((a, b) => a.pid - b.pid);
  const out = [];
  const walk = (pid, depth, prefix) => {
    const kids = byParent.get(pid) || [];
    kids.forEach((p, idx) => {
      const last = idx === kids.length - 1;
      const branch = depth === 0 ? '' : `${prefix}${last ? '└─ ' : '├─ '}`;
      out.push({ proc: p, treePrefix: branch });
      walk(p.pid, depth + 1, depth === 0 ? '' : `${prefix}${last ? '   ' : '│  '}`);
    });
  };
  walk(0, 0, '');
  return out;
}

export function registerPack2(registry) {
  registry.registerPackageCmd('htop', 'htop', (args, ctx) => {
    let sortBy = 'cpu';
    let treeView = false;
    let selected = 0;
    let scroll = 0;
    let mode = 'normal'; // normal | search | filter | signal
    let searchQuery = '';
    let filterQuery = '';
    let inputBuf = '';
    let signalIdx = 0;
    const signals = [
      { code: 15, name: 'SIGTERM' },
      { code: 9, name: 'SIGKILL' },
      { code: 1, name: 'SIGHUP' },
      { code: 2, name: 'SIGINT' },
      { code: 19, name: 'SIGSTOP' },
      { code: 18, name: 'SIGCONT' },
    ];
    let selfProc = null;

    const getVisibleProcs = () => {
      let list = ctx.sys.procs.list();
      if (filterQuery) {
        const fq = filterQuery.toLowerCase();
        list = list.filter((p) => p.cmd.toLowerCase().includes(fq) || p.user.toLowerCase().includes(fq) || String(p.pid).includes(fq));
      }
      if (treeView) return buildProcTree(list);
      list.sort((a, b) => {
        if (sortBy === 'mem') return (b.memKB - a.memKB) || (a.pid - b.pid);
        if (sortBy === 'pid') return a.pid - b.pid;
        if (sortBy === 'time') return ((b.cpuTimeMs || 0) - (a.cpuTimeMs || 0)) || (a.pid - b.pid);
        return (b.cpu - a.cpu) || (a.pid - b.pid);
      });
      return list.map((p) => ({ proc: p, treePrefix: '' }));
    };

    const render = (api) => {
      const buf = api.frame();
      const cols = api.cols;
      const rows = api.rows;
      const snap = ctx.sys.procs.getSnapshot(ctx.sys);
      const half = Math.max(24, Math.floor((cols - 2) / 2));
      const cores = snap.coreLoads;
      const corePairs = Math.min(4, Math.ceil(cores.length / 2));

      // Top CPU core bars (left/right columns)
      for (let i = 0; i < corePairs; i++) {
        const c1 = i;
        const c2 = i + corePairs;
        const l1 = `${String(c1 + 1).padStart(2)} `;
        drawMeter(buf, i, 1, l1, (cores[c1] || 0) / 100, half - 1, `${(cores[c1] || 0).toFixed(1)}%`, (cores[c1] || 0) > 65 ? SGR.red : (cores[c1] || 0) > 30 ? SGR.yellow : SGR.green);
        if (c2 < cores.length) {
          const l2 = `${String(c2 + 1).padStart(2)} `;
          drawMeter(buf, i, half + 1, l2, (cores[c2] || 0) / 100, cols - half - 2, `${(cores[c2] || 0).toFixed(1)}%`, (cores[c2] || 0) > 65 ? SGR.red : (cores[c2] || 0) > 30 ? SGR.yellow : SGR.green);
        }
      }

      const memRow = corePairs;
      const fmtHtopRam = (kb) => {
        const m = kb / 1024;
        if (m >= 10240) return `${(m / 1024).toFixed(1)}G`;
        return `${m.toFixed(0)}M`;
      };
      drawMeter(buf, memRow, 1, 'Mem', snap.usedMemKB / Math.max(1, snap.totalMemKB), half - 1, `${fmtHtopRam(snap.usedMemKB)}/${fmtHtopRam(snap.totalMemKB)}`, SGR.green);
      drawMeter(buf, memRow + 1, 1, 'Swp', snap.swapTotalKB > 0 ? snap.swapUsedKB / snap.swapTotalKB : 0, half - 1, `${fmtHtopRam(snap.swapUsedKB)}/${fmtHtopRam(snap.swapTotalKB)}`, SGR.red);

      // Right-hand summary info
      const cpuInfo = ctx.sys.hardware?.cpu || {};
      const cpuSummary = cores.length > 8 ? `  CPUs: ${cpuInfo.cores || '?'}C/${cores.length}T` : '';
      buf.text(memRow, half + 2, `Tasks: ${snap.tasks}, ${snap.running} running${cpuSummary}`, SGR.brightWhite);
      buf.text(memRow + 1, half + 2, `Load: ${snap.loadAvg.map((x) => x.toFixed(2)).join(' ')}  Up: ${fmtUptime(ctx.sys.bootTime)}`, SGR.brightWhite);

      const hdrRow = memRow + 3;
      const hdrText = `  PID USER     PRI  NI   RES   S CPU% MEM%   TIME+  Command ${treeView ? '[TREE]' : `[${sortBy.toUpperCase()}]`}${filterQuery ? ` filter:${filterQuery}` : ''}`;
      buf.text(hdrRow, 0, hdrText.padEnd(cols), SGR.bgGreen + SGR.black);

      const entries = getVisibleProcs();
      const maxRows = Math.max(2, rows - hdrRow - 2);
      selected = Math.max(0, Math.min(selected, Math.max(0, entries.length - 1)));
      if (selected < scroll) scroll = selected;
      if (selected >= scroll + maxRows) scroll = selected - maxRows + 1;

      for (let i = 0; i < maxRows; i++) {
        const entry = entries[scroll + i];
        if (!entry) break;
        const p = entry.proc;
        const resStr = p.memKB >= 1048576 ? `${(p.memKB / 1048576).toFixed(1)}G` : `${Math.round(p.memKB / 1024)}M`;
        const memPct = ((p.memKB / Math.max(1, snap.totalMemKB)) * 100).toFixed(1);
        const cmdText = `${entry.treePrefix}${p.cmd}`;
        const rowStr = `${String(p.pid).padStart(5)} ${p.user.slice(0, 8).padEnd(8)}  20 ${String(p.nice || 0).padStart(3)} ${resStr.padStart(5)}   ${p.state} ${p.cpu.toFixed(1).padStart(4)} ${memPct.padStart(4)} ${fmtCpuTime(p.cpuTimeMs).padStart(8)} ${cmdText}`.slice(0, cols).padEnd(cols);
        const isMatch = searchQuery && p.cmd.toLowerCase().includes(searchQuery.toLowerCase());
        const st = (scroll + i) === selected
          ? SGR.bgCyan + SGR.black
          : isMatch
            ? SGR.bold + SGR.yellow
            : p.cpu >= 25
              ? SGR.brightRed
              : p.state === 'R'
                ? SGR.brightGreen
                : '';
        buf.text(hdrRow + 1 + i, 0, rowStr, st);
      }

      // Optional modal prompt / signal picker
      if (mode === 'search' || mode === 'filter') {
        const label = mode === 'search' ? `Search: ${inputBuf}_` : `Filter: ${inputBuf}_`;
        buf.text(rows - 1, 0, ` ${label}  (Enter apply, Esc cancel)`.padEnd(cols), SGR.bgBlue + SGR.brightWhite);
      } else if (mode === 'signal') {
        const target = entries[selected]?.proc;
        const boxW = 24;
        const bx = Math.max(1, Math.min(cols - boxW - 1, 2));
        const by = Math.max(hdrRow + 1, rows - signals.length - 3);
        buf.text(by, bx, ` Send signal PID ${target?.pid || '?'} `.padEnd(boxW), SGR.bgRed + SGR.brightWhite);
        signals.forEach((sg, idx) => {
          const line = ` ${String(sg.code).padStart(2)} ${sg.name}`.padEnd(boxW);
          buf.text(by + 1 + idx, bx, line, idx === signalIdx ? SGR.bgCyan + SGR.black : SGR.bgBlack + SGR.white);
        });
        buf.text(rows - 1, 0, ' ↑/↓ Pick signal   Enter Send   Esc Cancel '.padEnd(cols), SGR.bgCyan + SGR.black);
      } else {
        const footer = ' F3/ Search  F4\\ Filter  F5/t Tree  F6/s Sort  F9/k Kill  F10/q Quit ';
        buf.text(rows - 1, 0, footer.padEnd(cols), SGR.bgCyan + SGR.black);
      }

      api.flush();
    };

    return runTUI(ctx.tty, {
      onInit: (api) => {
        selfProc = ctx.sys.procs.spawn({ ppid: 410, user: ctx.user.name, cmd: 'htop', state: 'R', cpu: 1.4, memKB: 11200, tty: ctx.tty?.name || 'tty1' });
        if (ctx.sys.procs.tick) ctx.sys.procs.tick(ctx.sys);
        render(api);
        api.setInterval(() => {
          // Ensure metrics advance every second even if host tab throttled the global ticker
          if (Date.now() - (ctx.sys.procs.lastTickAt || 0) >= 850 && ctx.sys.procs.tick) {
            ctx.sys.procs.tick(ctx.sys);
          }
          render(api);
        }, 1000);
      },
      onResize: render,
      onKey: (d, api) => {
        if (mode === 'search' || mode === 'filter') {
          if (d === '\x1b') { mode = 'normal'; inputBuf = ''; render(api); return; }
          if (d === '\r') {
            if (mode === 'search') {
              searchQuery = inputBuf;
              if (searchQuery) {
                const entries = getVisibleProcs();
                const found = entries.findIndex((e) => e.proc.cmd.toLowerCase().includes(searchQuery.toLowerCase()));
                if (found >= 0) selected = found;
              }
            } else {
              filterQuery = inputBuf;
              selected = 0;
              scroll = 0;
            }
            mode = 'normal';
            inputBuf = '';
            render(api);
            return;
          }
          if (d === '\x7f' || d === '\b') inputBuf = inputBuf.slice(0, -1);
          else if (d.length === 1 && d >= ' ' && d <= '~') inputBuf += d;
          render(api);
          return;
        }

        if (mode === 'signal') {
          if (d === '\x1b' || d === 'q') { mode = 'normal'; render(api); return; }
          if (d === '\x1b[A' || d === 'k') signalIdx = (signalIdx - 1 + signals.length) % signals.length;
          else if (d === '\x1b[B' || d === 'j') signalIdx = (signalIdx + 1) % signals.length;
          else if (d === '\r') {
            const entries = getVisibleProcs();
            const target = entries[selected]?.proc;
            if (target && target.pid !== 1) {
              ctx.sys.procs.kill(target.pid, signals[signalIdx].name.replace(/^SIG/, ''));
            }
            mode = 'normal';
          }
          render(api);
          return;
        }

        if (d === 'q' || d === 'Q' || d === '\x03' || d === '\x1b[21~') {
          if (selfProc) ctx.sys.procs.remove(selfProc.pid);
          api.quit(0);
          return;
        }
        if (d === '\x1b[A' || d === 'u') selected--;
        else if (d === '\x1b[B' || d === 'j') selected++;
        else if (d === '\x1b[5~') selected -= 8;
        else if (d === '\x1b[6~') selected += 8;
        else if (d === '/' || d === '\x1bOR') { mode = 'search'; inputBuf = searchQuery; }
        else if (d === '\\' || d === '\x1bOS') { mode = 'filter'; inputBuf = filterQuery; }
        else if (d === 't' || d === 'T' || d === '\x1b[15~') treeView = !treeView;
        else if (d === 's' || d === 'S' || d === '\x1b[17~') {
          const order = ['cpu', 'mem', 'pid', 'time'];
          sortBy = order[(order.indexOf(sortBy) + 1) % order.length];
          treeView = false;
        } else if (d === 'k' || d === 'K' || d === '\x1b[20~') {
          mode = 'signal';
          signalIdx = 0;
        }
        render(api);
      },
    }).finally(() => {
      if (selfProc) ctx.sys.procs.remove(selfProc.pid);
    });
  });

  registry.registerPackageCmd('btop', 'btop', (args, ctx) => {
    const history = Array(32).fill(1);
    const spark = '▁▂▃▄▅▆▇█';
    let selfProc = null;

    const render = (api) => {
      const buf = api.frame();
      const cols = api.cols;
      const rows = api.rows;
      const snap = ctx.sys.procs.getSnapshot(ctx.sys);
      history.push(snap.cpuPct);
      const histW = Math.max(12, Math.min(48, cols - 20));
      while (history.length > histW) history.shift();
      const graph = history.map((v) => spark[Math.min(7, Math.floor((Math.max(0, v) / 100) * 8))]).join('');

      const w = Math.min(cols - 2, 78);
      const top = `┌─ btop++ 1.4.0 (${ctx.sys.hostname}) `.padEnd(w, '─') + '┐';
      buf.text(0, 0, top, SGR.bold + SGR.cyan);
      const paintRow = (rowIdx, innerText, style) => {
        const body = innerText.slice(0, w - 1).padEnd(w - 1);
        buf.text(rowIdx, 0, '│', SGR.gray);
        buf.text(rowIdx, 1, body, style);
        buf.text(rowIdx, w, '│', SGR.gray);
      };
      paintRow(1, ` CPU: ${graph.padEnd(histW)} ${snap.cpuPct.toFixed(1).padStart(5)}%`, SGR.brightGreen);
      const memRatio = snap.usedMemKB / Math.max(1, snap.totalMemKB);
      const barW = Math.min(28, Math.max(10, w - 34));
      const filled = Math.round(memRatio * barW);
      const bar = '█'.repeat(filled) + '░'.repeat(Math.max(0, barW - filled));
      paintRow(2, ` Mem: [${bar}] ${(snap.usedMemKB / 1024).toFixed(0)}/${(snap.totalMemKB / 1024).toFixed(0)} MiB`, SGR.yellow);
      paintRow(3, ` I/O: Rd ${snap.diskReadKBs.toFixed(1)}K/s  Wr ${snap.diskWriteKBs.toFixed(1)}K/s   Net: ↓${snap.netRxKBs.toFixed(1)}K/s ↑${snap.netTxKBs.toFixed(1)}K/s`, SGR.cyan);
      buf.text(4, 0, `├${'─'.repeat(w - 1)}┤`, SGR.gray);
      const procs = [...ctx.sys.procs.list()].sort((a, b) => b.cpu - a.cpu);
      const maxP = Math.max(3, rows - 8);
      for (let i = 0; i < maxP && i < procs.length; i++) {
        const p = procs[i];
        const line = `│ ${String(p.pid).padStart(5)}  ${p.user.slice(0, 7).padEnd(7)}  ${p.cpu.toFixed(1).padStart(4)}%  ${String(Math.round(p.memKB / 1024)).padStart(4)}M  ${p.cmd.slice(0, Math.max(8, w - 31)).padEnd(Math.max(8, w - 31))} │`;
        buf.text(5 + i, 0, line.slice(0, w + 1), p.cpu >= 20 ? SGR.brightRed : '');
      }
      buf.text(5 + Math.min(maxP, procs.length), 0, `└${'─'.repeat(w - 1)}┘`, SGR.gray);
      buf.text(rows - 1, 0, ` Load: ${snap.loadAvg.map((x) => x.toFixed(2)).join(' ')}  Up: ${fmtUptime(ctx.sys.bootTime)}  Press q to quit `.padEnd(cols), SGR.bgCyan + SGR.black);
      api.flush();
    };

    return runTUI(ctx.tty, {
      onInit: (api) => {
        selfProc = ctx.sys.procs.spawn({ ppid: 410, user: ctx.user.name, cmd: 'btop', state: 'R', cpu: 1.8, memKB: 18400, tty: ctx.tty?.name || 'tty1' });
        if (ctx.sys.procs.tick) ctx.sys.procs.tick(ctx.sys);
        render(api);
        api.setInterval(() => {
          if (Date.now() - (ctx.sys.procs.lastTickAt || 0) >= 850 && ctx.sys.procs.tick) ctx.sys.procs.tick(ctx.sys);
          render(api);
        }, 1000);
      },
      onResize: render,
      onKey: (d, api) => {
        if (d === 'q' || d === '\x03' || d === '\x1b') {
          if (selfProc) ctx.sys.procs.remove(selfProc.pid);
          api.quit(0);
        }
      },
    }).finally(() => {
      if (selfProc) ctx.sys.procs.remove(selfProc.pid);
    });
  });

  registry.registerPackageCmd('ncdu', 'ncdu', (args, ctx) => {
    let dir = normalizePath(args[0] || ctx.cwd, ctx.cwd);
    let cursor = 0;

    const getItems = () => {
      try {
        const names = ctx.sys.vfs.readdir(dir, ctx.user, '/');
        const items = names.map((n) => {
          const full = dir === '/' ? `/${n}` : `${dir}/${n}`;
          const st = ctx.sys.vfs.lstat(full, '/');
          const bytes = st.type === 'dir' ? ctx.sys.vfs.totalSize(full) : (st.size || 0);
          return { name: n, full, type: st.type, bytes };
        });
        items.sort((a, b) => b.bytes - a.bytes);
        if (dir !== '/') items.unshift({ name: '..', full: dir.slice(0, dir.lastIndexOf('/')) || '/', type: 'dir', bytes: 0 });
        return items;
      } catch { return []; }
    };

    const render = (api) => {
      const buf = api.frame();
      const items = getItems();
      const maxB = Math.max(1, ...items.map((x) => x.bytes));
      cursor = Math.max(0, Math.min(cursor, Math.max(0, items.length - 1)));
      buf.text(0, 0, ` ncdu 2.6 — ${dir} `.padEnd(api.cols), SGR.reverse);
      for (let i = 0; i < Math.min(items.length, api.rows - 3); i++) {
        const it = items[i];
        const sz = it.bytes >= 1024 ? `${(it.bytes / 1024).toFixed(1)}K` : `${it.bytes}B`;
        const filled = Math.round((it.bytes / maxB) * 10);
        const bar = '#'.repeat(filled) + ' '.repeat(10 - filled);
        const row = ` ${sz.padStart(7)} [${bar}] ${it.type === 'dir' ? '/' : ' '}${it.name}`.padEnd(api.cols);
        buf.text(1 + i, 0, row, i === cursor ? SGR.reverse : '');
      }
      buf.text(api.rows - 1, 0, ' Enter Open  Backspace Up  q Quit '.padEnd(api.cols), SGR.reverse);
      api.flush();
    };

    return runTUI(ctx.tty, {
      onInit: render,
      onResize: render,
      onKey: (d, api) => {
        const items = getItems();
        if (d === 'q' || d === '\x03') { api.quit(0); return; }
        if (d === '\x1b[A' || d === 'k') cursor--;
        else if (d === '\x1b[B' || d === 'j') cursor++;
        else if (d === '\r' || d === '\x1b[C' || d === 'l') {
          const it = items[cursor];
          if (it && it.type === 'dir') { dir = it.full; cursor = 0; }
        } else if (d === '\x7f' || d === '\x1b[D' || d === 'h') {
          if (dir !== '/') { dir = dir.slice(0, dir.lastIndexOf('/')) || '/'; cursor = 0; }
        }
        render(api);
      },
    });
  });

  registry.registerPackageCmd('fastfetch', 'fastfetch', (args, ctx) => {
    const up = Math.max(1, Math.floor((Date.now() - ctx.sys.bootTime) / 1000));
    const snap = ctx.sys.procs.getSnapshot ? ctx.sys.procs.getSnapshot(ctx.sys) : { usedMemKB: ctx.sys.procs.totalMemKB(), totalMemKB: ctx.sys.hardware.memory.totalMB * 1024 };
    const memUsed = Math.round(snap.usedMemKB / 1024);
    const logo = [
      cyan('        /\\        '),
      cyan('       /  \\       '),
      cyan('      / /\\ \\      '),
      cyan('     / /__\\ \\     '),
      cyan('    / ______ \\    '),
      cyan('   /_/      \\_\\   '),
      cyan('   AETHXL LINUX   '),
    ];
    const info = [
      bold(`${ctx.user.name}@${ctx.sys.hostname}`),
      '-----------------',
      `${cyan('OS')}: Aethxl Linux 2.4.0 (Kestrel) x86_64`,
      `${cyan('Kernel')}: Linux ${ctx.sys.kernel.release} (${ctx.sys.kernel.profile})`,
      `${cyan('Uptime')}: ${Math.floor(up / 60)}m ${up % 60}s`,
      `${cyan('Packages')}: ${ctx.sys.eth.installed.size} (eth source)`,
      `${cyan('Init')}: OpenRC 0.55.1`,
      `${cyan('CPU')}: ${ctx.sys.hardware.cpu.model} (${ctx.sys.hardware.cpu.sockets || 1}S/${ctx.sys.hardware.cpu.coresPerSocket || ctx.sys.hardware.cpu.cores}C/${ctx.sys.hardware.cpu.threads}T) @ ${(ctx.sys.hardware.cpu.baseMhz / 1000).toFixed(2)}-${(ctx.sys.hardware.cpu.boostMhz / 1000).toFixed(2)} GHz`,
      `${cyan('GPU')}: ${ctx.sys.hardware.gpu?.name || 'Virtual GPU'} (${ctx.sys.hardware.gpu?.vramMB >= 1024 ? Math.round(ctx.sys.hardware.gpu.vramMB / 1024) + ' GiB' : (ctx.sys.hardware.gpu?.vramMB || 64) + ' MiB'})`,
      `${cyan('Display')}: ${ctx.sys.hardware.resolution || '1920x1080'} @ ${ctx.sys.hardware.refreshHz || 60}Hz`,
      `${cyan('Hypervisor')}: ${ctx.sys.hardware.hypervisor || 'KVM'}`,
      `${cyan('Memory')}: ${memUsed} MiB / ${Math.round(snap.totalMemKB / 1024)} MiB (${ctx.sys.hardware.memory.type || 'DDR5'})`,
      `${cyan('Shell')}: aethsh 2.4`,
    ];
    const n = Math.max(logo.length, info.length);
    for (let i = 0; i < n; i++) {
      ctx.stdout(`${(logo[i] || ' '.repeat(18))}  ${info[i] || ''}\n`);
    }
    return 0;
  });

  registry.registerPackageCmd('lsof', 'lsof', (args, ctx) => {
    ctx.stdout('COMMAND     PID   USER   FD   TYPE NAME\n');
    for (const p of ctx.sys.procs.list()) {
      for (const f of p.openFiles || ['/dev/null']) {
        ctx.stdout(`${p.cmd.split(' ')[0].slice(0, 10).padEnd(10)} ${String(p.pid).padStart(5)} ${p.user.padEnd(6)}   1w   CHR ${f}\n`);
      }
    }
    return 0;
  });

  registry.registerPackageCmd('iotop', 'iotop', (args, ctx) => {
    const render = (api) => {
      const buf = api.frame();
      const snap = ctx.sys.procs.getSnapshot(ctx.sys);
      buf.text(0, 0, `Total DISK READ: ${snap.diskReadKBs.toFixed(1).padStart(7)} K/s | Total DISK WRITE: ${snap.diskWriteKBs.toFixed(1).padStart(7)} K/s`.padEnd(api.cols), SGR.bold + SGR.cyan);
      buf.text(1, 0, '   PID  USER     DISK READ   DISK WRITE  COMMAND'.padEnd(api.cols), SGR.reverse);
      const procs = [...ctx.sys.procs.list()].sort((a, b) => ((b.readKBs || 0) + (b.writeKBs || 0)) - ((a.readKBs || 0) + (a.writeKBs || 0)));
      for (let i = 0; i < Math.min(procs.length, api.rows - 4); i++) {
        const p = procs[i];
        const line = `${String(p.pid).padStart(6)}  ${p.user.slice(0, 7).padEnd(7)}  ${(p.readKBs || 0).toFixed(1).padStart(6)} K/s  ${(p.writeKBs || 0).toFixed(1).padStart(7)} K/s  ${p.cmd}`.slice(0, api.cols);
        buf.text(2 + i, 0, line, ((p.readKBs || 0) + (p.writeKBs || 0)) > 20 ? SGR.yellow : '');
      }
      buf.text(api.rows - 1, 0, ' iotop 1.26 — q to quit '.padEnd(api.cols), SGR.bgCyan + SGR.black);
      api.flush();
    };
    return runTUI(ctx.tty, {
      onInit: (api) => {
        if (ctx.sys.procs.tick) ctx.sys.procs.tick(ctx.sys);
        render(api);
        api.setInterval(() => {
          if (Date.now() - (ctx.sys.procs.lastTickAt || 0) >= 850 && ctx.sys.procs.tick) ctx.sys.procs.tick(ctx.sys);
          render(api);
        }, 1000);
      },
      onResize: render,
      onKey: (d, api) => { if (d === 'q' || d === '\x03') api.quit(0); },
    });
  });
}
