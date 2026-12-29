// Coreutils: ls, cp, mv, rm, mkdir, rmdir, touch, cat, echo, printf, head, tail, tee, ln, readlink, basename, dirname, stat, file, diff, seq, yes, sleep, date, id, whoami, who, uname, hostname, env, printenv, expr, clear, reset, less, more

import { normalizePath, dirname, basename, formatMode } from '../../core/vfs.js';
import { blue, green, cyan, yellow, clearScreen } from '../../core/ansi.js';

function humanSize(bytes) {
  if (bytes < 1024) return `${bytes}`;
  if (bytes < 1024 * 1024) {
    const k = bytes / 1024;
    return k >= 10 ? `${Math.round(k)}K` : `${k.toFixed(1).replace(/\.0$/, '')}K`;
  }
  if (bytes < 1024 * 1024 * 1024) {
    const m = bytes / (1024 * 1024);
    return m >= 10 ? `${Math.round(m)}M` : `${m.toFixed(1).replace(/\.0$/, '')}M`;
  }
  const g = bytes / (1024 * 1024 * 1024);
  return g >= 10 ? `${Math.round(g)}G` : `${g.toFixed(1).replace(/\.0$/, '')}G`;
}

function fmtDate(ms) {
  const d = new Date(ms || Date.now());
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `${months[d.getMonth()]} ${String(d.getDate()).padStart(2, ' ')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

export function registerCoreutils(map) {
  map.set('ls', (args, ctx) => {
    let showAll = false, showAlmost = false, longFmt = false, human = false, onePerLine = false, classify = false, recursive = false, color = true;
    const paths = [];
    for (const a of args) {
      if (a.startsWith('--')) {
        if (a === '--all') showAll = true;
        else if (a === '--color=never') color = false;
        else if (a === '--human-readable') human = true;
        else if (a === '--recursive') recursive = true;
      } else if (a.startsWith('-') && a.length > 1) {
        for (const ch of a.slice(1)) {
          if (ch === 'a') showAll = true;
          else if (ch === 'A') showAlmost = true;
          else if (ch === 'l') longFmt = true;
          else if (ch === 'h') human = true;
          else if (ch === '1') onePerLine = true;
          else if (ch === 'F') classify = true;
          else if (ch === 'R') recursive = true;
        }
      } else paths.push(a);
    }
    if (paths.length === 0) paths.push(ctx.cwd);
    const useColor = color && ctx.interactive;

    const colorName = (name, st) => {
      const suffix = classify ? (st.type === 'dir' ? '/' : st.type === 'symlink' ? '@' : (st.mode & 0o111) ? '*' : '') : '';
      if (!useColor) return name + suffix;
      if (st.type === 'dir') return blue(name) + suffix;
      if (st.type === 'symlink') return cyan(name) + suffix;
      if (st.type === 'char' || st.type === 'block') return yellow(name) + suffix;
      if (st.mode & 0o111) return green(name) + suffix;
      return name + suffix;
    };

    const listDir = (target, header = null) => {
      try {
        const st = ctx.sys.vfs.lstat(target, ctx.cwd);
        if (st.type !== 'dir') {
          if (longFmt) {
            const modeStr = formatMode(st.type, st.mode);
            const u = ctx.sys.users.uidToName(st.uid);
            const g = ctx.sys.users.gidToName(st.gid);
            const sz = human ? humanSize(st.size) : String(st.size);
            const arrow = st.type === 'symlink' ? ` -> ${st.target}` : '';
            ctx.stdout(`${modeStr} ${String(st.nlink || 1).padStart(2)} ${u.padEnd(6)} ${g.padEnd(6)} ${sz.padStart(6)} ${fmtDate(st.mtime)} ${colorName(target, st)}${arrow}\n`);
          } else {
            ctx.stdout(`${colorName(target, st)}\n`);
          }
          return;
        }
        if (header) ctx.stdout(`${header}:\n`);
        let names = ctx.sys.vfs.readdir(target, ctx.user, ctx.cwd);
        if (showAll) names = ['.', '..', ...names];
        else if (!showAlmost) names = names.filter((n) => !n.startsWith('.'));

        const subdirs = [];
        if (longFmt) {
          const rows = [];
          let totalBlocks = 0;
          for (const n of names) {
            const full = target === '/' ? `/${n}` : `${normalizePath(target, ctx.cwd)}/${n}`;
            try {
              const est = (n === '.' || n === '..') ? ctx.sys.vfs.stat(full, '/') : ctx.sys.vfs.lstat(full, '/');
              totalBlocks += est.type === 'dir' ? 4 : (est.size > 0 ? Math.ceil(est.size / 4096) * 4 : 0);
              const modeStr = formatMode(est.type, est.mode);
              const u = ctx.sys.users.uidToName(est.uid);
              const g = ctx.sys.users.gidToName(est.gid);
              const sz = human ? humanSize(est.size) : String(est.size);
              const arrow = est.type === 'symlink' ? ` -> ${est.target}` : '';
              rows.push(`${modeStr} ${String(est.nlink || 1).padStart(2)} ${u.padEnd(6)} ${g.padEnd(6)} ${sz.padStart(6)} ${fmtDate(est.mtime)} ${colorName(n, est)}${arrow}\n`);
              if (recursive && est.type === 'dir' && n !== '.' && n !== '..') subdirs.push(full);
            } catch {}
          }
          ctx.stdout(`total ${totalBlocks}\n`);
          for (const r of rows) ctx.stdout(r);
        } else {
          const items = names.map((n) => {
            const full = target === '/' ? `/${n}` : `${normalizePath(target, ctx.cwd)}/${n}`;
            try {
              const est = ctx.sys.vfs.lstat(full, '/');
              if (recursive && est.type === 'dir' && n !== '.' && n !== '..') subdirs.push(full);
              return colorName(n, est);
            } catch {
              return n;
            }
          });
          if (items.length > 0) ctx.stdout(items.join(onePerLine ? '\n' : '  ') + '\n');
        }
        if (recursive) {
          for (const sd of subdirs) {
            ctx.stdout('\n');
            listDir(sd, sd);
          }
        }
      } catch (err) {
        ctx.stderr(`ls: cannot access '${target}': ${err.message}\n`);
        return 1;
      }
      return 0;
    };

    let code = 0;
    for (let i = 0; i < paths.length; i++) {
      const r = listDir(paths[i], paths.length > 1 || recursive ? paths[i] : null);
      if (r) code = r;
    }
    return code;
  });

  map.set('echo', (args, ctx) => {
    let newline = true, interpret = false;
    let i = 0;
    while (i < args.length && (args[i] === '-n' || args[i] === '-e' || args[i] === '-E' || args[i] === '-ne' || args[i] === '-en')) {
      if (args[i].includes('n')) newline = false;
      if (args[i].includes('e')) interpret = true;
      if (args[i].includes('E')) interpret = false;
      i++;
    }
    let out = args.slice(i).join(' ');
    if (interpret) {
      out = out.replace(/\\n/g, '\n').replace(/\\t/g, '\t').replace(/\\r/g, '\r').replace(/\\e/g, '\x1b').replace(/\\\\/g, '\\');
    }
    ctx.stdout(out + (newline ? '\n' : ''));
    return 0;
  });

  map.set('printf', (args, ctx) => {
    if (!args.length) return 0;
    let fmt = args[0]
      .replace(/\\n/g, '\n')
      .replace(/\\t/g, '\t')
      .replace(/\\r/g, '\r')
      .replace(/\\e/g, '\x1b')
      .replace(/\\\\/g, '\\');
    let idx = 1;
    const out = fmt.replace(/%(-?\d+)?(?:\.(\d+))?([sdfxX%])/g, (_, width, prec, spec) => {
      if (spec === '%') return '%';
      const val = args[idx++] ?? '';
      let s = '';
      if (spec === 's') s = prec ? val.slice(0, Number(prec)) : val;
      else if (spec === 'd') s = String(parseInt(val, 10) || 0);
      else if (spec === 'f') s = (parseFloat(val) || 0).toFixed(prec ? Number(prec) : 6);
      else if (spec === 'x') s = (parseInt(val, 10) || 0).toString(16);
      else if (spec === 'X') s = (parseInt(val, 10) || 0).toString(16).toUpperCase();
      if (width) {
        const w = Number(width);
        if (w < 0) s = s.padEnd(-w);
        else s = s.padStart(w, ' ');
      }
      return s;
    });
    ctx.stdout(out);
    return 0;
  });

  map.set('cat', (args, ctx) => {
    let number = false;
    const files = [];
    for (const a of args) {
      if (a === '-n') number = true;
      else if (a === '-b' || a === '-E' || a === '-T') { /* accepted */ }
      else files.push(a);
    }
    const emit = (text) => {
      if (!number) { ctx.stdout(text); return; }
      const lines = text.split('\n');
      if (lines[lines.length - 1] === '') lines.pop();
      ctx.stdout(lines.map((l, i) => `${String(i + 1).padStart(6)}\t${l}`).join('\n') + '\n');
    };
    if (files.length === 0) { emit(ctx.stdin || ''); return 0; }
    let code = 0;
    for (const f of files) {
      if (f === '-') { emit(ctx.stdin || ''); continue; }
      try {
        emit(ctx.sys.vfs.readFile(f, ctx.user, ctx.cwd));
      } catch (err) {
        ctx.stderr(`cat: ${f}: ${err.message}\n`);
        code = 1;
      }
    }
    return code;
  });

  map.set('touch', (args, ctx) => {
    let code = 0;
    for (const a of args) {
      if (a.startsWith('-')) continue;
      try { ctx.sys.vfs.touch(a, ctx.user, ctx.cwd); }
      catch (err) { ctx.stderr(`touch: cannot touch '${a}': ${err.message}\n`); code = 1; }
    }
    return code;
  });

  map.set('mkdir', (args, ctx) => {
    let parents = false, mode = 0o755;
    const dirs = [];
    for (let i = 0; i < args.length; i++) {
      const a = args[i];
      if (a === '-p' || a === '--parents') parents = true;
      else if (a === '-m' && args[i + 1]) mode = parseInt(args[++i], 8);
      else if (!a.startsWith('-')) dirs.push(a);
    }
    let code = 0;
    for (const d of dirs) {
      try { ctx.sys.vfs.mkdir(d, ctx.user, ctx.cwd, { parents, mode }); }
      catch (err) { ctx.stderr(`mkdir: cannot create directory '${d}': ${err.message}\n`); code = 1; }
    }
    return code;
  });

  map.set('rmdir', (args, ctx) => {
    let code = 0;
    for (const d of args.filter((a) => !a.startsWith('-'))) {
      try { ctx.sys.vfs.unlink(d, ctx.user, ctx.cwd, { rmdir: true }); }
      catch (err) { ctx.stderr(`rmdir: failed to remove '${d}': ${err.message}\n`); code = 1; }
    }
    return code;
  });

  map.set('rm', (args, ctx) => {
    let recursive = false, force = false;
    const targets = [];
    for (const a of args) {
      if (a.startsWith('-') && a.length > 1) {
        if (a.includes('r') || a.includes('R')) recursive = true;
        if (a.includes('f')) force = true;
      } else targets.push(a);
    }
    let code = 0;
    for (const t of targets) {
      try { ctx.sys.vfs.unlink(t, ctx.user, ctx.cwd, { recursive }); }
      catch (err) {
        if (!force || err.code !== 'ENOENT') {
          ctx.stderr(`rm: cannot remove '${t}': ${err.message}\n`);
          code = 1;
        }
      }
    }
    return code;
  });

  map.set('cp', async (args, ctx) => {
    let recursive = false, noDeref = false;
    const paths = [];
    for (const a of args) {
      if (a.startsWith('-') && a.length > 1) {
        if (a.includes('r') || a.includes('R') || a.includes('a')) recursive = true;
        if (a.includes('d') || a.includes('P') || a.includes('a')) noDeref = true;
      } else paths.push(a);
    }
    if (paths.length < 2) { ctx.stderr('cp: missing destination file operand\n'); return 1; }
    const dst = paths.pop();
    const disk = ctx.sys.hardware?.disks?.[0];
    const rwMBps = Math.max(1, Math.min(Number(disk?.readMBps) || 500, Number(disk?.writeMBps) || 400));
    let code = 0;
    for (const src of paths) {
      try {
        const sSize = (() => {
          try { return ctx.sys.vfs.stat(src, ctx.user, ctx.cwd).size || 0; } catch { return 0; }
        })();
        ctx.sys.vfs.copy(src, dst, ctx.user, ctx.cwd, { recursive, noDeref });
        if (sSize >= 1024 * 1024 && ctx.sys.simSpeed !== 'instant') {
          const mb = sSize / (1024 * 1024);
          const delayMs = Math.min(4000, Math.round((mb / rwMBps) * 1000 * (ctx.sys.simSpeed === 'fast' ? 0.1 : 1)));
          if (delayMs > 15) await new Promise((r) => setTimeout(r, delayMs));
        }
      } catch (err) {
        ctx.stderr(`cp: cannot copy '${src}' to '${dst}': ${err.message}\n`);
        code = 1;
      }
    }
    return code;
  });

  const parseCmdBytes = (raw) => {
    const m = String(raw || '').trim().match(/^(\d+(?:\.\d+)?)([kKmMgGtTbB]?)(?:i?[bB])?$/);
    if (!m) return null;
    const n = Number(m[1]);
    const u = (m[2] || '').toUpperCase();
    const mult = u === 'T' ? 1024 ** 4 : u === 'G' ? 1024 ** 3 : u === 'M' ? 1024 ** 2 : u === 'K' ? 1024 : 1;
    return Math.round(n * mult);
  };

  map.set('fallocate', (args, ctx) => {
    let sizeStr = null;
    let file = null;
    for (let i = 0; i < args.length; i++) {
      if ((args[i] === '-l' || args[i] === '--length') && args[i + 1]) sizeStr = args[++i];
      else if (args[i].startsWith('-l') && args[i].length > 2) sizeStr = args[i].slice(2);
      else if (!args[i].startsWith('-')) file = args[i];
    }
    if (!sizeStr || !file) { ctx.stderr('usage: fallocate -l <size[K|M|G|T]> <file>\n'); return 1; }
    const bytes = parseCmdBytes(sizeStr);
    if (bytes === null) { ctx.stderr(`fallocate: invalid length value '${sizeStr}'\n`); return 1; }
    try {
      ctx.sys.vfs.reserveVirtualFile(file, bytes, ctx.user, ctx.cwd);
      return 0;
    } catch (err) {
      ctx.stderr(`fallocate: ${err.message}\n`);
      return 1;
    }
  });

  map.set('truncate', (args, ctx) => {
    let sizeStr = null;
    let file = null;
    for (let i = 0; i < args.length; i++) {
      if ((args[i] === '-s' || args[i] === '--size') && args[i + 1]) sizeStr = args[++i];
      else if (args[i].startsWith('-s') && args[i].length > 2) sizeStr = args[i].slice(2);
      else if (!args[i].startsWith('-')) file = args[i];
    }
    if (!sizeStr || !file) { ctx.stderr('usage: truncate -s <size[K|M|G|T]> <file>\n'); return 1; }
    const bytes = parseCmdBytes(sizeStr);
    if (bytes === null) { ctx.stderr(`truncate: invalid number: '${sizeStr}'\n`); return 1; }
    try {
      ctx.sys.vfs.reserveVirtualFile(file, bytes, ctx.user, ctx.cwd);
      return 0;
    } catch (err) {
      ctx.stderr(`truncate: ${err.message}\n`);
      return 1;
    }
  });

  map.set('dd', async (args, ctx) => {
    let outFile = null;
    let bs = 512;
    let count = 1;
    for (const a of args) {
      if (a.startsWith('of=')) outFile = a.slice(3);
      else if (a.startsWith('bs=')) bs = parseCmdBytes(a.slice(3)) ?? 512;
      else if (a.startsWith('count=')) count = Math.max(0, Number(a.slice(6)) || 0);
    }
    if (!outFile) { ctx.stderr('usage: dd if=/dev/zero of=<file> bs=<size> count=<N>\n'); return 1; }
    const totalBytes = Math.round(bs * count);
    const disk = ctx.sys.hardware?.disks?.[0];
    const writeMBps = Math.max(1, Number(disk?.writeMBps) || 400);
    const mb = totalBytes / (1024 * 1024);
    const realSec = Math.max(0.001, mb / writeMBps);
    try {
      ctx.sys.vfs.reserveVirtualFile(outFile, totalBytes, ctx.user, ctx.cwd);
      if (ctx.sys.simSpeed !== 'instant' && mb >= 1) {
        const delayMs = Math.min(4000, Math.round(realSec * 1000 * (ctx.sys.simSpeed === 'fast' ? 0.1 : 1)));
        if (delayMs > 15) await new Promise((r) => setTimeout(r, delayMs));
      }
      ctx.stdout(`${count}+0 records in\n${count}+0 records out\n${totalBytes} bytes (${mb >= 1 ? mb.toFixed(1) + ' MiB' : Math.round(totalBytes / 1024) + ' KiB'}) copied, ${realSec.toFixed(3)} s, ${writeMBps} MB/s\n`);
      return 0;
    } catch (err) {
      ctx.stderr(`dd: error writing '${outFile}': ${err.message}\n`);
      return 1;
    }
  });

  map.set('mv', (args, ctx) => {
    const paths = args.filter((a) => !a.startsWith('-'));
    if (paths.length < 2) { ctx.stderr('mv: missing destination file operand\n'); return 1; }
    const dst = paths.pop();
    let code = 0;
    for (const src of paths) {
      try { ctx.sys.vfs.rename(src, dst, ctx.user, ctx.cwd); }
      catch (err) { ctx.stderr(`mv: cannot move '${src}' to '${dst}': ${err.message}\n`); code = 1; }
    }
    return code;
  });

  map.set('ln', (args, ctx) => {
    let sym = false, force = false;
    const paths = [];
    for (const a of args) {
      if (a.startsWith('-') && a.length > 1) {
        if (a.includes('s')) sym = true;
        if (a.includes('f')) force = true;
      } else paths.push(a);
    }
    if (paths.length < 2) { ctx.stderr('ln: missing file operand\n'); return 1; }
    try {
      if (force && ctx.sys.vfs.exists(paths[1], ctx.cwd)) ctx.sys.vfs.unlink(paths[1], ctx.user, ctx.cwd);
      if (sym) ctx.sys.vfs.symlink(paths[0], paths[1], ctx.user, ctx.cwd);
      else ctx.sys.vfs.copy(paths[0], paths[1], ctx.user, ctx.cwd);
      return 0;
    } catch (err) {
      ctx.stderr(`ln: ${err.message}\n`);
      return 1;
    }
  });

  map.set('readlink', (args, ctx) => {
    let canon = false;
    const files = [];
    for (const a of args) {
      if (a === '-f') canon = true;
      else files.push(a);
    }
    let code = 0;
    for (const f of files) {
      try {
        ctx.stdout((canon ? ctx.sys.vfs.resolve(f, ctx.cwd, true) : ctx.sys.vfs.readlink(f, ctx.cwd)) + '\n');
      } catch {
        code = 1;
      }
    }
    return code;
  });

  map.set('basename', (args, ctx) => {
    if (!args[0]) return 1;
    ctx.stdout(basename(args[0], args[1] || '') + '\n');
    return 0;
  });

  map.set('dirname', (args, ctx) => {
    if (!args[0]) return 1;
    ctx.stdout(dirname(args[0]) + '\n');
    return 0;
  });

  map.set('head', (args, ctx) => {
    let n = 10;
    const files = [];
    for (let i = 0; i < args.length; i++) {
      if (args[i] === '-n' && args[i + 1]) n = Number(args[++i]);
      else if (/^-\d+$/.test(args[i])) n = Number(args[i].slice(1));
      else files.push(args[i]);
    }
    const show = (text) => {
      const lines = text.split('\n');
      ctx.stdout(lines.slice(0, n).join('\n') + (text.endsWith('\n') || lines.length > n ? '\n' : ''));
    };
    if (!files.length) { show(ctx.stdin || ''); return 0; }
    for (const f of files) {
      try { show(ctx.sys.vfs.readFile(f, ctx.user, ctx.cwd)); }
      catch (err) { ctx.stderr(`head: ${f}: ${err.message}\n`); return 1; }
    }
    return 0;
  });

  map.set('tail', (args, ctx) => {
    let n = 10;
    const files = [];
    for (let i = 0; i < args.length; i++) {
      if (args[i] === '-n' && args[i + 1]) n = Number(args[++i]);
      else if (/^-\d+$/.test(args[i])) n = Number(args[i].slice(1));
      else if (args[i] === '-f') { /* simulated static snapshot */ }
      else files.push(args[i]);
    }
    const show = (text) => {
      const lines = text.replace(/\n$/, '').split('\n');
      ctx.stdout(lines.slice(-n).join('\n') + '\n');
    };
    if (!files.length) { show(ctx.stdin || ''); return 0; }
    for (const f of files) {
      try { show(ctx.sys.vfs.readFile(f, ctx.user, ctx.cwd)); }
      catch (err) { ctx.stderr(`tail: ${f}: ${err.message}\n`); return 1; }
    }
    return 0;
  });

  map.set('tee', (args, ctx) => {
    let append = false;
    const files = [];
    for (const a of args) {
      if (a === '-a') append = true;
      else files.push(a);
    }
    const data = ctx.stdin || '';
    ctx.stdout(data);
    for (const f of files) {
      try { ctx.sys.vfs.writeFile(f, data, ctx.user, ctx.cwd, { append }); }
      catch (err) { ctx.stderr(`tee: ${f}: ${err.message}\n`); return 1; }
    }
    return 0;
  });

  map.set('stat', (args, ctx) => {
    let code = 0;
    for (const f of args.filter((a) => !a.startsWith('-'))) {
      try {
        const st = ctx.sys.vfs.lstat(f, ctx.cwd);
        ctx.stdout([
          `  File: ${f}${st.type === 'symlink' ? ` -> ${st.target}` : ''}`,
          `  Size: ${st.size}\tType: ${st.type}`,
          `Access: (${(st.mode & 0o7777).toString(8).padStart(4, '0')}/${formatMode(st.type, st.mode)})  Uid: (${st.uid}/${ctx.sys.users.uidToName(st.uid)})  Gid: (${st.gid}/${ctx.sys.users.gidToName(st.gid)})`,
          `Modify: ${new Date(st.mtime).toISOString()}`,
          '',
        ].join('\n'));
      } catch (err) { ctx.stderr(`stat: ${f}: ${err.message}\n`); code = 1; }
    }
    return code;
  });

  map.set('file', (args, ctx) => {
    for (const f of args) {
      try {
        const st = ctx.sys.vfs.lstat(f, ctx.cwd);
        if (st.type === 'dir') ctx.stdout(`${f}: directory\n`);
        else if (st.type === 'symlink') ctx.stdout(`${f}: symbolic link to ${st.target}\n`);
        else if (st.type === 'char') ctx.stdout(`${f}: character special\n`);
        else if (st.type === 'block') ctx.stdout(`${f}: block special\n`);
        else {
          const c = st.content || '';
          if (c.startsWith('#!')) ctx.stdout(`${f}: script text executable (${c.split('\n')[0]})\n`);
          else if (f.endsWith('.json')) ctx.stdout(`${f}: JSON data\n`);
          else if (f.endsWith('.c')) ctx.stdout(`${f}: C source, ASCII text\n`);
          else if (f.endsWith('.py')) ctx.stdout(`${f}: Python script, ASCII text\n`);
          else if (f.endsWith('.md')) ctx.stdout(`${f}: Markdown document, UTF-8 text\n`);
          else ctx.stdout(`${f}: ASCII text\n`);
        }
      } catch (err) { ctx.stderr(`file: ${f}: ${err.message}\n`); return 1; }
    }
    return 0;
  });

  map.set('diff', (args, ctx) => {
    const files = args.filter((a) => !a.startsWith('-'));
    if (files.length < 2) { ctx.stderr('diff: missing operand\n'); return 2; }
    try {
      const a = ctx.sys.vfs.readFile(files[0], ctx.user, ctx.cwd).split('\n');
      const b = ctx.sys.vfs.readFile(files[1], ctx.user, ctx.cwd).split('\n');
      let diffs = 0;
      const max = Math.max(a.length, b.length);
      for (let i = 0; i < max; i++) {
        if (a[i] !== b[i]) {
          diffs++;
          ctx.stdout(`${i + 1}c${i + 1}\n`);
          if (a[i] !== undefined) ctx.stdout(`< ${a[i]}\n`);
          ctx.stdout('---\n');
          if (b[i] !== undefined) ctx.stdout(`> ${b[i]}\n`);
        }
      }
      return diffs > 0 ? 1 : 0;
    } catch (err) { ctx.stderr(`diff: ${err.message}\n`); return 2; }
  });

  map.set('seq', (args, ctx) => {
    let first = 1, inc = 1, last = 1;
    if (args.length === 1) last = Number(args[0]);
    else if (args.length === 2) { first = Number(args[0]); last = Number(args[1]); }
    else if (args.length >= 3) { first = Number(args[0]); inc = Number(args[1]); last = Number(args[2]); }
    const out = [];
    let guard = 0;
    for (let i = first; inc > 0 ? i <= last : i >= last; i += inc) {
      out.push(String(i));
      if (++guard > 10000) break;
    }
    ctx.stdout(out.join('\n') + '\n');
    return 0;
  });

  map.set('yes', (args, ctx) => {
    const s = args.length ? args.join(' ') : 'y';
    ctx.stdout((s + '\n').repeat(50));
    return 0;
  });

  map.set('sleep', async (args) => {
    const sec = Math.min(30, parseFloat(args[0]) || 0);
    await new Promise((r) => setTimeout(r, sec * 1000));
    return 0;
  });

  map.set('date', (args, ctx) => {
    const now = new Date();
    const tz = ctx.sys?.timezone || 'UTC';
    const safeTz = (() => {
      try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); return tz; }
      catch { return 'UTC'; }
    })();
    if (args[0] && args[0].startsWith('+')) {
      const parts = Object.fromEntries(
        new Intl.DateTimeFormat('en-GB', {
          timeZone: safeTz,
          year: 'numeric',
          month: '2-digit',
          day: '2-digit',
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
          hour12: false,
          timeZoneName: 'short',
        }).formatToParts(now).map((p) => [p.type, p.value])
      );
      const fmt = args[0].slice(1)
        .replace(/%Y/g, parts.year || String(now.getUTCFullYear()))
        .replace(/%m/g, parts.month || String(now.getUTCMonth() + 1).padStart(2, '0'))
        .replace(/%d/g, parts.day || String(now.getUTCDate()).padStart(2, '0'))
        .replace(/%H/g, parts.hour === '24' ? '00' : (parts.hour || '00'))
        .replace(/%M/g, parts.minute || '00')
        .replace(/%S/g, parts.second || '00')
        .replace(/%Z/g, parts.timeZoneName || safeTz)
        .replace(/%s/g, String(Math.floor(now.getTime() / 1000)));
      ctx.stdout(fmt + '\n');
      return 0;
    }
    const formatted = new Intl.DateTimeFormat('en-US', {
      timeZone: safeTz,
      weekday: 'short',
      year: 'numeric',
      month: 'short',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
      timeZoneName: 'short',
    }).format(now);
    ctx.stdout(`${formatted} (${safeTz})\n`);
    return 0;
  });

  map.set('id', (args, ctx) => {
    const u = args[0] ? ctx.sys.users.getUser(args[0]) : ctx.user;
    if (!u) { ctx.stderr(`id: '${args[0]}': no such user\n`); return 1; }
    const grp = ctx.sys.users.gidToName(u.gid);
    const groups = (u.groups || [u.gid]).map((g) => `${g}(${ctx.sys.users.gidToName(g)})`).join(',');
    ctx.stdout(`uid=${u.uid}(${u.name}) gid=${u.gid}(${grp}) groups=${groups}\n`);
    return 0;
  });

  map.set('whoami', (args, ctx) => {
    ctx.stdout((ctx.user?.name || 'root') + '\n');
    return 0;
  });

  map.set('who', (args, ctx) => {
    const lines = [];
    for (let i = 1; i <= 4; i++) {
      const t = ctx.sys.ttys?.get(i);
      if (t && t.user) lines.push(`${t.user.name.padEnd(10)} ${t.name.padEnd(8)} ${new Date().toISOString().slice(0, 16).replace('T', ' ')}`);
    }
    ctx.stdout(lines.join('\n') + (lines.length ? '\n' : ''));
    return 0;
  });
  map.set('w', map.get('who'));

  map.set('uname', (args, ctx) => {
    const all = args.includes('-a');
    if (all) {
      ctx.stdout(`Linux ${ctx.sys.hostname} 6.18.4-aethxl-lts #1 SMP PREEMPT_DYNAMIC x86_64 Aethxl Linux\n`);
      return 0;
    }
    const parts = [];
    if (args.length === 0 || args.includes('-s')) parts.push('Linux');
    if (args.includes('-n')) parts.push(ctx.sys.hostname);
    if (args.includes('-r')) parts.push('6.18.4-aethxl-lts');
    if (args.includes('-v')) parts.push('#1 SMP PREEMPT_DYNAMIC');
    if (args.includes('-m') || args.includes('-p') || args.includes('-i')) parts.push('x86_64');
    if (args.includes('-o')) parts.push('Aethxl Linux');
    ctx.stdout(parts.join(' ') + '\n');
    return 0;
  });

  map.set('hostname', (args, ctx) => {
    if (args[0] && !args[0].startsWith('-')) {
      if (ctx.user.uid !== 0) { ctx.stderr('hostname: you must be root to change the host name\n'); return 1; }
      ctx.sys.hostname = args[0];
      ctx.env.vars.HOSTNAME = args[0];
      ctx.sys.vfs.writeFile('/etc/hostname', args[0] + '\n', null, '/');
      return 0;
    }
    ctx.stdout((ctx.sys.hostname || 'aethxl') + '\n');
    return 0;
  });

  map.set('env', (args, ctx) => {
    for (const [k, v] of Object.entries(ctx.env.vars).sort()) {
      ctx.stdout(`${k}=${v}\n`);
    }
    return 0;
  });
  map.set('printenv', (args, ctx) => {
    if (args[0]) {
      if (ctx.env.vars[args[0]] !== undefined) { ctx.stdout(ctx.env.vars[args[0]] + '\n'); return 0; }
      return 1;
    }
    return map.get('env')(args, ctx);
  });

  map.set('expr', (args, ctx) => {
    if (args.length === 3) {
      const a = Number(args[0]), op = args[1], b = Number(args[2]);
      let r = 0;
      if (op === '+') r = a + b;
      else if (op === '-') r = a - b;
      else if (op === '*') r = a * b;
      else if (op === '/') r = b ? Math.trunc(a / b) : 0;
      else if (op === '%') r = b ? a % b : 0;
      ctx.stdout(String(r) + '\n');
      return r === 0 ? 1 : 0;
    }
    ctx.stdout(args.join(' ') + '\n');
    return 0;
  });

  map.set('clear', (args, ctx) => {
    if (ctx.tty) ctx.tty.clear();
    else ctx.stdout(clearScreen());
    return 0;
  });
  map.set('reset', map.get('clear'));

  const pagerFn = (args, ctx) => {
    let text = ctx.stdin || '';
    if (args[0]) {
      try { text = ctx.sys.vfs.readFile(args[0], ctx.user, ctx.cwd); }
      catch (err) { ctx.stderr(`less: ${args[0]}: ${err.message}\n`); return 1; }
    }
    ctx.stdout(text);
    return 0;
  };
  map.set('less', pagerFn);
  map.set('more', pagerFn);

  map.set('uptime', (args, ctx) => {
    const up = Math.max(1, Math.floor((Date.now() - ctx.sys.bootTime) / 1000));
    const h = Math.floor(up / 3600);
    const m = Math.floor((up % 3600) / 60);
    const load = ctx.sys.vfs.readFile('/proc/loadavg', null, '/').split(' ').slice(0, 3).join(', ');
    ctx.stdout(` ${new Date().toTimeString().slice(0, 8)} up ${h}:${String(m).padStart(2, '0')},  1 user,  load average: ${load}\n`);
    return 0;
  });

  map.set('cal', (args, ctx) => {
    const now = new Date();
    const year = Number(args[1]) || now.getFullYear();
    const month = args[0] ? Number(args[0]) - 1 : now.getMonth();
    const monthNames = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
    const title = `${monthNames[month]} ${year}`;
    const pad = Math.max(0, Math.floor((20 - title.length) / 2));
    ctx.stdout(' '.repeat(pad) + title + '\nSu Mo Tu We Th Fr Sa\n');
    const firstDay = new Date(year, month, 1).getDay();
    const days = new Date(year, month + 1, 0).getDate();
    let line = '   '.repeat(firstDay);
    for (let d = 1; d <= days; d++) {
      line += String(d).padStart(2, ' ') + ' ';
      if ((firstDay + d) % 7 === 0) { ctx.stdout(line.trimEnd() + '\n'); line = ''; }
    }
    if (line.trim()) ctx.stdout(line.trimEnd() + '\n');
    return 0;
  });
}
