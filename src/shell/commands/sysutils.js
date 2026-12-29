// System utilities: find, tar, gzip/gunzip, chmod, chown, chgrp, df, du, free, ps, kill, mount, umount, lsblk, fdisk, mkfs, ip, ping, ss, curl, wget, nslookup, useradd, userdel, usermod, groupadd, passwd, doas, sudo, su, dmesg, lspci, lsusb, lsmod, modprobe, rmmod, sysctl, man, watch, cron, crontab, rc-service, rc-update, rc-status, reboot, poweroff, halt, shutdown, chvt, panic

import { normalizePath } from '../../core/vfs.js';
import { globToRegex } from '../evaluator.js';
import { green, red, yellow, bold } from '../../core/ansi.js';
import { MANPAGES } from '../manpages.js';
import { getRecipe } from '../../eth/recipes.js';

export function formatLsblkSize(value) {
  if (value === null || value === undefined) return '0B';
  let bytes = 0;
  if (typeof value === 'number') {
    bytes = value;
  } else {
    const s = String(value).trim().toUpperCase();
    const m = s.match(/^(\d+(?:\.\d+)?)\s*([BKMGT]?)(?:I?B)?$/);
    if (!m) return s;
    const n = parseFloat(m[1]);
    const u = m[2];
    const mult = u === 'T' ? 1024 ** 4 : u === 'G' ? 1024 ** 3 : u === 'M' ? 1024 ** 2 : u === 'K' ? 1024 : 1;
    bytes = n * mult;
  }
  const TiB = 1024 ** 4;
  const GiB = 1024 ** 3;
  const MiB = 1024 ** 2;
  const KiB = 1024;
  if (bytes >= TiB) {
    const t = bytes / TiB;
    return Number.isInteger(Math.round(t * 10) / 10) || t >= 10 ? `${Math.floor(t + 0.01)}T` : `${t.toFixed(1)}T`;
  }
  if (bytes >= GiB) {
    const g = bytes / GiB;
    const nearInt = Math.abs(g - Math.round(g)) < 0.02;
    if (nearInt) return `${Math.round(g)}G`;
    if (g >= 10) return `${Math.floor(g)}G`;
    return `${g.toFixed(1).replace(/\.0$/, '')}G`;
  }
  if (bytes >= MiB) {
    const mb = Math.round(bytes / MiB);
    if (mb > 0 && mb % 1024 === 0) return `${mb / 1024}G`;
    return `${mb}M`;
  }
  if (bytes >= KiB) return `${Math.round(bytes / KiB)}K`;
  return `${Math.round(bytes)}B`;
}

function formatProcTime(startedAt) {
  const sec = Math.max(0, Math.floor((Date.now() - (startedAt || Date.now())) / 1000));
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  if (h > 0) return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  return `00:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function formatProcTimeShort(startedAt) {
  const sec = Math.max(0, Math.floor((Date.now() - (startedAt || Date.now())) / 1000));
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

function formatStartClock(startedAt) {
  const d = new Date(startedAt || Date.now());
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function calcBroadcast(ip, cidr) {
  const parts = String(ip || '').split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n))) return null;
  const mask = cidr === 0 ? 0 : (~0 << (32 - cidr)) >>> 0;
  const ipInt = (((parts[0] << 24) | (parts[1] << 16) | (parts[2] << 8) | parts[3]) >>> 0);
  const brd = (ipInt | (~mask >>> 0)) >>> 0;
  return [(brd >>> 24) & 255, (brd >>> 16) & 255, (brd >>> 8) & 255, brd & 255].join('.');
}

function isDaemonAlive(procs, procSpec) {
  if (!procs || !procSpec) return true;
  const [pidStr, name] = String(procSpec).split('/');
  const pid = Number(pidStr);
  if (pid && procs.get(pid)) return true;
  if (name && procs.list().some((p) => p.cmd.includes(name))) return true;
  return false;
}

export function registerSysutils(map) {
  map.set('find', (args, ctx) => {
    let root = '.';
    let namePat = null, typeFilter = null, maxDepth = Infinity;
    let i = 0;
    if (args[0] && !args[0].startsWith('-')) root = args[i++];
    for (; i < args.length; i++) {
      if (args[i] === '-name' && args[i + 1]) namePat = args[++i];
      else if (args[i] === '-type' && args[i + 1]) typeFilter = args[++i];
      else if (args[i] === '-maxdepth' && args[i + 1]) maxDepth = Number(args[++i]);
    }
    const start = normalizePath(root, ctx.cwd);
    const re = namePat ? globToRegex(namePat) : null;
    try {
      ctx.sys.vfs.walk(start, (p, node, depth) => {
        if (depth > maxDepth) return;
        const base = p === '/' ? '/' : p.slice(p.lastIndexOf('/') + 1);
        if (re && !re.test(base)) return;
        if (typeFilter === 'f' && node.type !== 'file') return;
        if (typeFilter === 'd' && node.type !== 'dir') return;
        if (typeFilter === 'l' && node.type !== 'symlink') return;
        ctx.stdout(p + '\n');
      });
      return 0;
    } catch (err) {
      ctx.stderr(`find: ${root}: ${err.message}\n`);
      return 1;
    }
  });

  map.set('tar', (args, ctx) => {
    const flags = args[0] || '';
    let archive = null;
    let idx = 1;
    if (flags.includes('f') && args[1]) { archive = args[1]; idx = 2; }
    const targets = args.slice(idx);
    if (flags.includes('c')) {
      const files = {};
      for (const t of targets) {
        const abs = normalizePath(t, ctx.cwd);
        ctx.sys.vfs.walk(abs, (p, n) => {
          if (n.type === 'file' && !n.dynamic) {
            files[p] = { mode: n.mode, content: n.content };
          }
        });
      }
      const payload = JSON.stringify({ format: 'aethxl-tar-v1', files });
      if (archive) {
        ctx.sys.vfs.writeFile(archive, payload, ctx.user, ctx.cwd);
        if (flags.includes('v')) for (const k of Object.keys(files)) ctx.stdout(k + '\n');
      } else ctx.stdout(payload);
      return 0;
    }
    if (flags.includes('t') || flags.includes('x')) {
      try {
        const raw = archive ? ctx.sys.vfs.readFile(archive, ctx.user, ctx.cwd) : ctx.stdin;
        const parsed = JSON.parse(raw);
        for (const [p, meta] of Object.entries(parsed.files || {})) {
          if (flags.includes('t')) ctx.stdout(p + '\n');
          if (flags.includes('x')) {
            const rel = p.startsWith('/') ? p.slice(1) : p;
            const dst = normalizePath(rel, ctx.cwd);
            const parent = dst.slice(0, dst.lastIndexOf('/')) || '/';
            ctx.sys.vfs.mkdir(parent, ctx.user, '/', { parents: true });
            ctx.sys.vfs.writeFile(dst, meta.content, ctx.user, '/', { mode: meta.mode || 0o644 });
            if (flags.includes('v')) ctx.stdout(rel + '\n');
          }
        }
        return 0;
      } catch (err) { ctx.stderr(`tar: ${err.message}\n`); return 1; }
    }
    ctx.stderr('usage: tar -czf|-tzf|-xzf <archive> [files...]\n');
    return 1;
  });

  map.set('gzip', (args, ctx) => {
    const files = args.filter((a) => !a.startsWith('-'));
    for (const f of files) {
      try {
        const content = ctx.sys.vfs.readFile(f, ctx.user, ctx.cwd);
        ctx.sys.vfs.writeFile(`${f}.gz`, 'AETHGZ1:' + btoa(unescape(encodeURIComponent(content))), ctx.user, ctx.cwd);
        if (!args.includes('-k')) ctx.sys.vfs.unlink(f, ctx.user, ctx.cwd);
      } catch (err) { ctx.stderr(`gzip: ${f}: ${err.message}\n`); return 1; }
    }
    return 0;
  });

  map.set('gunzip', (args, ctx) => {
    const files = args.filter((a) => !a.startsWith('-'));
    for (const f of files) {
      try {
        const content = ctx.sys.vfs.readFile(f, ctx.user, ctx.cwd);
        const decoded = content.startsWith('AETHGZ1:') ? decodeURIComponent(escape(atob(content.slice(8)))) : content;
        const out = f.endsWith('.gz') ? f.slice(0, -3) : `${f}.out`;
        ctx.sys.vfs.writeFile(out, decoded, ctx.user, ctx.cwd);
        if (!args.includes('-k')) ctx.sys.vfs.unlink(f, ctx.user, ctx.cwd);
      } catch (err) { ctx.stderr(`gunzip: ${f}: ${err.message}\n`); return 1; }
    }
    return 0;
  });

  map.set('chmod', (args, ctx) => {
    const positional = args.filter((a) => !a.startsWith('-') || a === '+x');
    if (positional.length < 2) { ctx.stderr('chmod: missing operand\n'); return 1; }
    const modeSpec = args[0] === '-R' ? args[1] : args[0];
    const files = args[0] === '-R' ? args.slice(2) : args.slice(1);
    const apply = (path) => {
      const st = ctx.sys.vfs.stat(path, ctx.cwd);
      let mode = st.mode;
      if (/^[0-7]{3,4}$/.test(modeSpec)) mode = parseInt(modeSpec, 8);
      else if (modeSpec.includes('+x')) mode |= 0o111;
      else if (modeSpec.includes('-x')) mode &= ~0o111;
      else if (modeSpec.includes('+w')) mode |= 0o222;
      else if (modeSpec.includes('-w')) mode &= ~0o222;
      else if (modeSpec.includes('+r')) mode |= 0o444;
      else if (modeSpec.includes('-r')) mode &= ~0o444;
      ctx.sys.vfs.chmod(path, mode, ctx.user, ctx.cwd);
    };
    let code = 0;
    for (const f of files) {
      try {
        if (args.includes('-R')) ctx.sys.vfs.walk(normalizePath(f, ctx.cwd), (p) => apply(p));
        else apply(f);
      } catch (err) { ctx.stderr(`chmod: ${f}: ${err.message}\n`); code = 1; }
    }
    return code;
  });

  map.set('chown', (args, ctx) => {
    const filtered = args.filter((a) => a !== '-R');
    if (filtered.length < 2) { ctx.stderr('chown: missing operand\n'); return 1; }
    const [ownerSpec, ...files] = filtered;
    const [uName, gName] = ownerSpec.split(':');
    const u = uName ? ctx.sys.users.getUser(uName) : null;
    const g = gName ? ctx.sys.users.getGroup(gName) : null;
    const uid = u ? u.uid : (uName && /^\d+$/.test(uName) ? Number(uName) : null);
    const gid = g ? g.gid : (gName && /^\d+$/.test(gName) ? Number(gName) : null);
    for (const f of files) {
      try { ctx.sys.vfs.chown(f, uid, gid, ctx.user, ctx.cwd); }
      catch (err) { ctx.stderr(`chown: ${f}: ${err.message}\n`); return 1; }
    }
    return 0;
  });

  map.set('chgrp', (args, ctx) => {
    if (args.length < 2) { ctx.stderr('chgrp: missing operand\n'); return 1; }
    const g = ctx.sys.users.getGroup(args[0]);
    if (!g) { ctx.stderr(`chgrp: invalid group: '${args[0]}'\n`); return 1; }
    for (const f of args.slice(1)) {
      try { ctx.sys.vfs.chown(f, null, g.gid, ctx.user, ctx.cwd); }
      catch (err) { ctx.stderr(`chgrp: ${f}: ${err.message}\n`); return 1; }
    }
    return 0;
  });

  map.set('df', (args, ctx) => {
    const human = args.includes('-h');
    ctx.stdout(human
      ? 'Filesystem      Size  Used Avail Use% Mounted on\n'
      : 'Filesystem     1K-blocks    Used Available Use% Mounted on\n');
    const diskUsage = ctx.sys.vfs.getDiskUsage ? ctx.sys.vfs.getDiskUsage() : { totalBytes: 16 * 1024 ** 3, usedBytes: ctx.sys.vfs.totalSize('/') + 18 * 1024 ** 2 };
    let pkgKB = 0;
    if (ctx.sys.eth?.installed) {
      for (const name of ctx.sys.eth.installed.keys()) {
        const rec = getRecipe(name);
        if (rec) pkgKB += Number(rec.sizeKB) || 0;
      }
    }
    const rootUsedKB = Math.max(0, Math.round(diskUsage.usedBytes / 1024) + pkgKB * 2);
    const fmt = (kb) => {
      if (kb >= 1024 ** 3) {
        const t = kb / (1024 ** 3);
        return t >= 10 ? `${Math.round(t)}T` : `${t.toFixed(1).replace(/\.0$/, '')}T`;
      }
      if (kb >= 1024 * 1024) {
        const g = kb / (1024 * 1024);
        return g >= 10 ? `${Math.round(g)}G` : `${g.toFixed(1).replace(/\.0$/, '')}G`;
      }
      if (kb >= 1024) return `${Math.round(kb / 1024)}M`;
      return `${Math.max(0, Math.round(kb))}K`;
    };
    for (const m of ctx.sys.vfs.mounts) {
      if (m.totalKB === 0 && !args.includes('-a')) continue;
      const totKB = m.target === '/' ? Math.round(diskUsage.totalBytes / 1024) : (m.totalKB || 512 * 1024);
      let uKB = 0;
      if (m.target === '/') uKB = Math.min(totKB, rootUsedKB);
      else if (m.target === '/boot/efi') uKB = Math.min(totKB, 68 * 1024);
      else if (m.type === 'tmpfs') uKB = Math.min(totKB, 412);
      else if (m.type === 'devtmpfs') uKB = 0;
      else uKB = Math.min(totKB, Math.round(totKB * 0.01));
      const availKB = Math.max(0, totKB - uKB);
      const pct = totKB > 0 ? Math.min(100, Math.max(uKB > 0 ? 1 : 0, Math.round((uKB / totKB) * 100))) : 0;
      if (human) {
        ctx.stdout(`${m.fs.padEnd(15)} ${fmt(totKB).padStart(4)}  ${fmt(uKB).padStart(4)}  ${fmt(availKB).padStart(5)} ${String(pct).padStart(3)}% ${m.target}\n`);
      } else {
        ctx.stdout(`${m.fs.padEnd(14)} ${String(totKB).padStart(9)} ${String(uKB).padStart(7)} ${String(availKB).padStart(9)} ${String(pct).padStart(3)}% ${m.target}\n`);
      }
    }
    return 0;
  });

  map.set('du', (args, ctx) => {
    const human = args.includes('-h');
    const targets = args.filter((a) => !a.startsWith('-'));
    for (const t of (targets.length ? targets : ['.'])) {
      const sz = ctx.sys.vfs.totalSize(normalizePath(t, ctx.cwd));
      const kb = Math.max(4, Math.ceil(sz / 1024));
      const label = human ? (kb >= 1024 ? `${(kb / 1024).toFixed(1).replace(/\.0$/, '')}M` : `${kb}K`) : String(kb);
      ctx.stdout(`${label}\t${t}\n`);
    }
    return 0;
  });

  map.set('free', (args, ctx) => {
    const human = args.includes('-h');
    const mb = args.includes('-m');
    const snap = ctx.sys.procs.getSnapshot ? ctx.sys.procs.getSnapshot(ctx.sys) : null;
    const totalKB = snap ? snap.totalMemKB : ctx.sys.hardware.memory.totalMB * 1024;
    const usedKB = snap ? snap.usedMemKB : ctx.sys.procs.totalMemKB();
    const buffKB = snap ? snap.buffKB : Math.min(Math.max(0, totalKB - usedKB), 142320);
    const cachedKB = snap ? snap.cachedKB : Math.min(Math.max(0, totalKB - usedKB - buffKB), 1098 * 1024);
    const buffCacheKB = buffKB + cachedKB;
    const freeKB = snap ? snap.freeKB : Math.max(0, totalKB - usedKB - buffCacheKB);
    const availKB = snap ? snap.availKB : freeKB + Math.round(buffCacheKB * 0.85);
    const sharedKB = Math.min(usedKB, 32768);
    const fmt = (kb) => {
      if (human) {
        if (kb >= 1024 ** 3) return `${(kb / (1024 ** 3)).toFixed(1).replace(/\.0$/, '')}Ti`;
        if (kb >= 1048576) return `${(kb / 1048576).toFixed(1).replace(/\.0$/, '')}Gi`;
        if (kb >= 1024) return `${Math.round(kb / 1024)}Mi`;
        return `${kb}Ki`;
      }
      if (mb) return String(Math.round(kb / 1024));
      return String(kb);
    };
    ctx.stdout('               total        used        free      shared  buff/cache   available\n');
    ctx.stdout(`Mem:      ${fmt(totalKB).padStart(10)}  ${fmt(usedKB).padStart(10)}  ${fmt(freeKB).padStart(10)}  ${fmt(sharedKB).padStart(10)}  ${fmt(buffCacheKB).padStart(10)}  ${fmt(availKB).padStart(10)}\n`);
    const swapKB = snap ? snap.swapTotalKB : (ctx.sys.swapMB || 0) * 1024;
    const swapUsedKB = snap ? snap.swapUsedKB : 0;
    const swapFreeKB = Math.max(0, swapKB - swapUsedKB);
    ctx.stdout(`Swap:     ${fmt(swapKB).padStart(10)}  ${fmt(swapUsedKB).padStart(10)}  ${fmt(swapFreeKB).padStart(10)}\n`);
    return 0;
  });

  map.set('ps', (args, ctx) => {
    const aux = args.some((a) => a.includes('a') || a.includes('u') || a.includes('x') || a === '-ef');
    const procs = ctx.sys.procs.list();
    const totalKB = ctx.sys.hardware.memory.totalMB * 1024;
    if (aux) {
      ctx.stdout('USER       PID %CPU %MEM    VSZ   RSS TTY      STAT START   TIME COMMAND\n');
      for (const p of procs) {
        const memPct = ((p.memKB / totalKB) * 100).toFixed(1);
        const vsz = p.memKB > 0 ? p.memKB * 2 + 4096 : 0;
        const start = formatStartClock(p.startedAt);
        const t = formatProcTimeShort(p.startedAt);
        ctx.stdout(`${p.user.padEnd(8)} ${String(p.pid).padStart(5)} ${p.cpu.toFixed(1).padStart(4)} ${memPct.padStart(4)} ${String(vsz).padStart(6)} ${String(p.memKB).padStart(5)} ${p.tty.padEnd(8)} ${p.state.padEnd(4)} ${start.padEnd(5)} ${t.padStart(6)} ${p.cmd}\n`);
      }
    } else {
      ctx.stdout('  PID TTY          TIME CMD\n');
      for (const p of procs.filter((x) => x.tty === ctx.tty?.name || x.pid === 1)) {
        const baseCmd = p.cmd.split(' ')[0].split('/').pop();
        ctx.stdout(`${String(p.pid).padStart(5)} ${p.tty.padEnd(8)} ${formatProcTime(p.startedAt)} ${baseCmd}\n`);
      }
    }
    return 0;
  });

  map.set('kill', (args, ctx) => {
    let sig = 'TERM';
    const pids = [];
    for (const a of args) {
      if (a === '-9' || a === '-KILL') sig = 'KILL';
      else if (a === '-15' || a === '-TERM') sig = 'TERM';
      else if (a === '-2' || a === '-INT') sig = 'INT';
      else if (a === '-1' || a === '-HUP') sig = 'HUP';
      else if (a.startsWith('-')) sig = a.slice(1).toUpperCase();
      else pids.push(Number(a));
    }
    let code = 0;
    for (const pid of pids) {
      if (!ctx.sys.procs.kill(pid, sig)) {
        ctx.stderr(`kill: (${pid}) - No such process or operation not permitted\n`);
        code = 1;
      }
    }
    return code;
  });

  map.set('pkill', (args, ctx) => {
    const pat = args.find((a) => !a.startsWith('-'));
    if (!pat) return 1;
    let found = false;
    for (const p of ctx.sys.procs.list()) {
      if (p.cmd.includes(pat) && p.pid !== 1) { ctx.sys.procs.kill(p.pid, 'TERM'); found = true; }
    }
    return found ? 0 : 1;
  });
  map.set('killall', map.get('pkill'));

  map.set('mount', (args, ctx) => {
    if (args.length === 0) {
      for (const m of ctx.sys.vfs.mounts) ctx.stdout(`${m.fs} on ${m.target} type ${m.type} (${m.options})\n`);
      return 0;
    }
    const dev = args[0], target = args[1];
    if (!target) { ctx.stderr('usage: mount <device> <mountpoint>\n'); return 1; }
    if (ctx.user.uid !== 0) { ctx.stderr('mount: must be superuser to use mount\n'); return 1; }
    ctx.sys.vfs.addMount({ fs: dev, target: normalizePath(target, ctx.cwd), type: 'ext4', options: 'rw,relatime', totalKB: 64 * 1024 * 1024 });
    return 0;
  });

  map.set('umount', (args, ctx) => {
    if (ctx.user.uid !== 0) { ctx.stderr('umount: must be superuser\n'); return 1; }
    return ctx.sys.vfs.removeMount(args[0] || '') ? 0 : 1;
  });

  map.set('lsblk', (args, ctx) => {
    ctx.stdout('NAME          MAJ:MIN RM  SIZE RO TYPE  MOUNTPOINTS\n');
    for (const d of ctx.sys.hardware.disks) {
      const maj = d.transport === 'nvme' ? '259' : '  8';
      const diskSize = formatLsblkSize(d.sizeBytes || `${d.sizeGB}G`);
      ctx.stdout(`${d.name.padEnd(13)} ${maj}:0    0 ${diskSize.padStart(5)}  0 disk\n`);
      for (let i = 0; i < (d.partitions || []).length; i++) {
        const pt = d.partitions[i];
        const prefix = i === d.partitions.length - 1 ? '└─' : '├─';
        const ptSize = formatLsblkSize(pt.size);
        const mp = pt.encrypted ? '' : (pt.mount || '');
        ctx.stdout(`${(prefix + pt.name).padEnd(13)} ${maj}:${String(i + 1).padEnd(3)}  0 ${ptSize.padStart(5)}  0 part  ${mp}\n`);
        if (pt.encrypted) {
          const cname = pt.cryptName || 'cryptroot';
          const cPrefix = i === d.partitions.length - 1 ? '  └─' : '│ └─';
          ctx.stdout(`${(cPrefix + cname).padEnd(13)} 253:0    0 ${ptSize.padStart(5)}  0 crypt ${pt.mount || '/'}\n`);
        }
      }
    }
    if (ctx.sys.swapType === 'zram' && (ctx.sys.swapMB || 0) > 0) {
      const zLabel = formatLsblkSize(`${ctx.sys.swapMB}M`);
      ctx.stdout(`${'zram0'.padEnd(13)} 252:0    0 ${zLabel.padStart(5)}  0 disk  [SWAP]\n`);
    }
    if (ctx.sys.hardware.cdrom) {
      const cLabel = formatLsblkSize(`${ctx.sys.hardware.cdrom.sizeMB || 842}M`);
      ctx.stdout(`${'sr0'.padEnd(13)}  11:0    1 ${cLabel.padStart(5)}  1 rom   /run/media/iso\n`);
    }
    return 0;
  });

  map.set('lscpu', (args, ctx) => {
    const hw = ctx.sys.hardware;
    const c = hw.cpu;
    const sockets = Math.max(1, Number(c.sockets) || 1);
    const cps = Math.max(1, Number(c.coresPerSocket) || Math.round(c.cores / sockets) || 1);
    const tpc = Math.max(1, Number(c.threadsPerCore) || Math.round(c.threads / Math.max(1, c.cores)) || 1);
    const totalThreads = sockets * cps * tpc;
    const cacheStr = c.cacheKB >= 1024 * 1024
      ? `${(c.cacheKB / (1024 * 1024)).toFixed(c.cacheKB % (1024 * 1024) ? 1 : 0)} GiB`
      : c.cacheKB >= 1024
        ? `${(c.cacheKB / 1024).toFixed(c.cacheKB % 1024 ? 1 : 0)} MiB`
        : `${c.cacheKB} KiB`;
    ctx.stdout([
      `Architecture:                         x86_64`,
      `CPU op-mode(s):                       32-bit, 64-bit`,
      `Byte Order:                           Little Endian`,
      `CPU(s):                               ${totalThreads}`,
      `Vendor ID:                            ${c.vendorId}`,
      `Model name:                           ${c.model}`,
      `Thread(s) per core:                   ${tpc}`,
      `Core(s) per socket:                   ${cps}`,
      `Socket(s):                            ${sockets}`,
      `CPU max MHz:                          ${c.boostMhz.toFixed(4)}`,
      `CPU min MHz:                          ${c.baseMhz.toFixed(4)}`,
      `Hypervisor vendor:                    ${hw.hypervisor || 'KVM'}`,
      `Virtualization type:                  full`,
      `L3 cache:                             ${cacheStr}`,
      `Flags:                                ${c.flags}`,
      '',
    ].join('\n'));
    return 0;
  });

  map.set('nproc', (args, ctx) => {
    const c = ctx.sys.hardware.cpu;
    const sockets = Math.max(1, Number(c.sockets) || 1);
    const cps = Math.max(1, Number(c.coresPerSocket) || Math.round(c.cores / sockets) || 1);
    const tpc = Math.max(1, Number(c.threadsPerCore) || Math.round(c.threads / Math.max(1, c.cores)) || 1);
    ctx.stdout(`${sockets * cps * tpc}\n`);
    return 0;
  });

  map.set('vm-manager', async (args, ctx) => {
    if (ctx.sys.openVMManager) {
      await ctx.sys.openVMManager();
      return 0;
    }
    ctx.stderr('vm-manager: unavailable in this environment\n');
    return 1;
  });

  map.set('fdisk', (args, ctx) => {
    if (args.includes('-l') || args.length === 0) {
      for (const d of ctx.sys.hardware.disks) {
        const sectors = Math.floor(d.sizeBytes / d.sectorSize);
        ctx.stdout(`Disk ${d.path}: ${formatLsblkSize(d.sizeBytes)}iB, ${d.sizeBytes} bytes, ${sectors} sectors\n`);
        ctx.stdout(`Disk model: ${d.model}\n`);
        ctx.stdout(`Sector size (logical/physical): ${d.sectorSize} bytes / ${d.sectorSize} bytes\n`);
        ctx.stdout(`Disklabel type: ${d.partitions?.length ? 'gpt' : 'none'}\n`);
        if (d.partitions?.length) {
          ctx.stdout('Device           Size  Type             Mount\n');
          for (const p of d.partitions) ctx.stdout(`/dev/${p.name.padEnd(11)} ${formatLsblkSize(p.size).padStart(5)} ${(p.fs || 'linux').padEnd(16)} ${p.mount || ''}\n`);
        }
        ctx.stdout('\n');
      }
      return 0;
    }
    ctx.stdout('fdisk: interactive partitioning is handled cleanly in `aethxl-install`.\n');
    return 0;
  });

  const makeMkfs = (fsType) => (args, ctx) => {
    if (ctx.user.uid !== 0) { ctx.stderr(`mkfs.${fsType}: permission denied\n`); return 1; }
    const dev = args[args.length - 1];
    const clean = String(dev || '').replace(/^\/dev\//, '');
    for (const d of ctx.sys.hardware.disks) {
      const p = (d.partitions || []).find((pt) => pt.name === clean || `/dev/${pt.name}` === dev);
      if (p) {
        p.fs = fsType;
        const lblIdx = args.indexOf('-L');
        if (lblIdx >= 0 && args[lblIdx + 1]) p.label = args[lblIdx + 1];
        p.uuid = `${fsType}-${Math.random().toString(16).slice(2, 10)}`;
        if (ctx.sys.save) ctx.sys.save();
        break;
      }
    }
    ctx.stdout(`mkfs.${fsType}: creating ${fsType} filesystem on ${dev} ... done\n`);
    return 0;
  };
  map.set('mkfs', makeMkfs('ext4'));
  map.set('mkfs.ext4', makeMkfs('ext4'));
  map.set('mkfs.btrfs', makeMkfs('btrfs'));
  map.set('mkfs.xfs', makeMkfs('xfs'));
  map.set('mkfs.f2fs', makeMkfs('f2fs'));
  map.set('mkfs.bcachefs', makeMkfs('bcachefs'));
  map.set('mkfs.vfat', makeMkfs('vfat'));
  map.set('swapon', (args, ctx) => { ctx.stdout(`swapon: ${args[0] || ''} enabled\n`); return 0; });

  map.set('ip', (args, ctx) => {
    const sub = args[0] || 'addr';
    const flagsFor = (iface) => {
      if (iface.name === 'lo') return iface.state === 'UP' ? '<LOOPBACK,UP,LOWER_UP>' : '<LOOPBACK>';
      if (iface.state === 'UP') return '<BROADCAST,MULTICAST,UP,LOWER_UP>';
      return '<NO-CARRIER,BROADCAST,MULTICAST,UP>';
    };
    const stateFor = (iface) => iface.name === 'lo' ? 'UNKNOWN' : iface.state;
    if (sub.startsWith('a')) {
      let i = 1;
      for (const iface of Object.values(ctx.sys.network.interfaces)) {
        const qdisc = iface.name === 'lo' ? 'noqueue' : 'fq_codel';
        ctx.stdout(`${i++}: ${iface.name}: ${flagsFor(iface)} mtu ${iface.mtu} qdisc ${qdisc} state ${stateFor(iface)} group default qlen 1000\n`);
        ctx.stdout(`    link/${iface.name === 'lo' ? 'loopback' : 'ether'} ${iface.mac} brd ${iface.name === 'lo' ? '00:00:00:00:00:00' : 'ff:ff:ff:ff:ff:ff'}\n`);
        if (iface.ip) {
          const brd = iface.name === 'lo' ? '' : ` brd ${calcBroadcast(iface.ip, iface.cidr) || '255.255.255.255'}`;
          ctx.stdout(`    inet ${iface.ip}/${iface.cidr}${brd} scope ${iface.name === 'lo' ? 'host' : 'global'} ${iface.name}\n`);
          ctx.stdout(`       valid_lft forever preferred_lft forever\n`);
        }
      }
      return 0;
    }
    if (sub.startsWith('r')) {
      const active = Object.values(ctx.sys.network.interfaces).find((x) => x.name !== 'lo' && x.state === 'UP' && x.gateway);
      if (active) {
        const netPrefix = active.ip.split('.').slice(0, 3).join('.');
        ctx.stdout(`default via ${active.gateway} dev ${active.name} proto ${active.mode} metric 100\n`);
        ctx.stdout(`${netPrefix}.0/${active.cidr} dev ${active.name} proto kernel scope link src ${active.ip} metric 100\n`);
      }
      return 0;
    }
    if (sub.startsWith('l')) {
      let i = 1;
      for (const iface of Object.values(ctx.sys.network.interfaces)) {
        const qdisc = iface.name === 'lo' ? 'noqueue' : 'fq_codel';
        ctx.stdout(`${i++}: ${iface.name}: ${flagsFor(iface)} mtu ${iface.mtu} qdisc ${qdisc} state ${stateFor(iface)} mode DEFAULT group default qlen 1000\n`);
        ctx.stdout(`    link/${iface.name === 'lo' ? 'loopback' : 'ether'} ${iface.mac} brd ${iface.name === 'lo' ? '00:00:00:00:00:00' : 'ff:ff:ff:ff:ff:ff'}\n`);
      }
      return 0;
    }
    return 0;
  });
  map.set('ifconfig', (args, ctx) => map.get('ip')(['addr'], ctx));

  map.set('ping', async (args, ctx) => {
    let count = 4;
    let host = null;
    for (let i = 0; i < args.length; i++) {
      if (args[i] === '-c' && args[i + 1]) count = Math.max(1, Math.min(20, Number(args[++i])));
      else if (!args[i].startsWith('-')) host = args[i];
    }
    if (!host) { ctx.stderr('ping: usage error: Destination address required\n'); return 1; }
    const isLocal = host === 'localhost' || host === '127.0.0.1';
    if (!ctx.sys.network.isOnline() && !isLocal) {
      ctx.stderr(`ping: connect: Network is unreachable\n`);
      return 2;
    }
    const np = ctx.sys.hardware?.netProfile;
    const baseLat = isLocal ? 0.04 : Math.max(0.2, Number(np?.latencyMs ?? 14));
    const lossPct = isLocal ? 0 : Math.max(0, Math.min(100, Number(np?.lossPct ?? 0)));
    const ip = ctx.sys.network.resolve(host);
    ctx.stdout(`PING ${host} (${ip}) 56(84) bytes of data.\n`);
    const samples = [];
    let received = 0;
    const stepDelay = ctx.sys.simSpeed === 'instant' ? 0 : ctx.sys.simSpeed === 'fast' ? 12 : Math.min(280, Math.max(40, Math.round(baseLat)));
    for (let s = 1; s <= count; s++) {
      const dropped = !isLocal && lossPct > 0 && (Math.random() * 100 < lossPct);
      if (dropped) {
        ctx.stdout(`Request timeout for icmp_seq ${s}\n`);
      } else {
        const jitter = isLocal ? Math.random() * 0.04 : (Math.random() - 0.3) * Math.max(0.6, baseLat * 0.22);
        const val = Math.max(0.02, baseLat + jitter);
        samples.push(val);
        received++;
        ctx.stdout(`64 bytes from ${ip}: icmp_seq=${s} ttl=64 time=${val.toFixed(isLocal ? 3 : 2)} ms\n`);
      }
      if (s < count && stepDelay > 0) await new Promise((r) => setTimeout(r, stepDelay));
    }
    const realLoss = Math.round(((count - received) / count) * 100);
    const totalMs = Math.round((count - 1) * stepDelay + (samples[0] || baseLat));
    ctx.stdout(`\n--- ${host} ping statistics ---\n`);
    ctx.stdout(`${count} packets transmitted, ${received} received, ${realLoss}% packet loss, time ${totalMs}ms\n`);
    if (samples.length > 0) {
      const min = Math.min(...samples);
      const max = Math.max(...samples);
      const avg = samples.reduce((a, b) => a + b, 0) / samples.length;
      const variance = samples.reduce((a, b) => a + (b - avg) ** 2, 0) / samples.length;
      const mdev = Math.sqrt(variance);
      ctx.stdout(`rtt min/avg/max/mdev = ${min.toFixed(3)}/${avg.toFixed(3)}/${max.toFixed(3)}/${mdev.toFixed(3)} ms\n`);
    }
    return received > 0 ? 0 : 1;
  });

  map.set('ss', (args, ctx) => {
    ctx.stdout('Netid  State   Recv-Q  Send-Q  Local Address:Port   Peer Address:Port  Process\n');
    for (const p of ctx.sys.network.ports) {
      if (!isDaemonAlive(ctx.sys.procs, p.proc)) continue;
      const [pidStr, name] = p.proc.split('/');
      ctx.stdout(`${p.proto.padEnd(6)} ${p.state.padEnd(7)} 0       0       ${p.local.padEnd(20)} *:*                    users:(("${name}",pid=${pidStr}))\n`);
    }
    return 0;
  });
  map.set('netstat', map.get('ss'));

  map.set('nslookup', (args, ctx) => {
    const h = args[0];
    if (!h) { ctx.stderr('nslookup: missing host\n'); return 1; }
    ctx.stdout(`Server:\t\t${ctx.sys.network.dns[0]}\nAddress:\t${ctx.sys.network.dns[0]}#53\n\nName:\t${h}\nAddress: ${ctx.sys.network.resolve(h)} (simulated)\n`);
    return 0;
  });
  map.set('dig', map.get('nslookup'));

  map.set('curl', async (args, ctx) => {
    const url = args.find((a) => !a.startsWith('-'));
    if (!url) { ctx.stderr('curl: try \'curl --help\'\n'); return 2; }
    const isLocal = url.includes('localhost') || url.includes('127.0.0.1');
    if (!isLocal && !ctx.sys.network.isOnline()) {
      ctx.stderr(`curl: (6) Could not resolve host / network unreachable\n`);
      return 6;
    }
    const np = ctx.sys.hardware?.netProfile;
    if (!isLocal && np?.lossPct >= 99) {
      ctx.stderr(`curl: (28) Connection timed out (100% packet loss)\n`);
      return 28;
    }
    if (!isLocal && ctx.sys.simSpeed !== 'instant') {
      const lat = Math.min(2000, Math.round((np?.latencyMs || 14) * (ctx.sys.simSpeed === 'fast' ? 0.1 : 1)));
      if (lat > 0) await new Promise((r) => setTimeout(r, lat));
    }
    const norm = url.startsWith('http') ? url : `http://${url}`;
    const page = ctx.sys.network.offlinePages[norm] || ctx.sys.network.offlinePages[norm + '/'];
    if (page) {
      ctx.stdout(page.lines.join('\n') + '\n');
      return 0;
    }
    ctx.stdout(`<!-- Simulated offline response for ${norm} (${np?.speedLabel || '1Gbps'}, ${np?.latencyMs || 14}ms) -->\nAethxl Linux offline curl: no local cache entry for ${norm}\n`);
    return 0;
  });
  map.set('wget', map.get('curl'));

  map.set('useradd', (args, ctx) => {
    if (ctx.user.uid !== 0) { ctx.stderr('useradd: Permission denied.\n'); return 1; }
    let createHome = true, groups = [], shell = '/bin/sh', name = null;
    for (let i = 0; i < args.length; i++) {
      if (args[i] === '-m') createHome = true;
      else if (args[i] === '-M') createHome = false;
      else if (args[i] === '-G' && args[i + 1]) groups = args[++i].split(',');
      else if (args[i] === '-s' && args[i + 1]) shell = args[++i];
      else if (!args[i].startsWith('-')) name = args[i];
    }
    if (!name) { ctx.stderr('usage: useradd [-m] [-G groups] [-s shell] <username>\n'); return 1; }
    try {
      ctx.sys.users.addUser({ name, shell, groups, createHome });
      return 0;
    } catch (err) { ctx.stderr(`useradd: ${err.message}\n`); return 1; }
  });

  map.set('userdel', (args, ctx) => {
    if (ctx.user.uid !== 0) { ctx.stderr('userdel: Permission denied.\n'); return 1; }
    const remHome = args.includes('-r');
    const name = args.find((a) => !a.startsWith('-'));
    if (!name) return 1;
    try { ctx.sys.users.deleteUser(name, remHome); return 0; }
    catch (err) { ctx.stderr(`userdel: ${err.message}\n`); return 1; }
  });

  map.set('usermod', (args, ctx) => {
    if (ctx.user.uid !== 0) { ctx.stderr('usermod: Permission denied.\n'); return 1; }
    const gIdx = args.indexOf('-G');
    const name = args[args.length - 1];
    if (gIdx >= 0 && args[gIdx + 1]) {
      for (const g of args[gIdx + 1].split(',')) {
        try { ctx.sys.users.addUserToGroup(name, g); }
        catch (err) { ctx.stderr(`usermod: ${err.message}\n`); return 1; }
      }
    }
    return 0;
  });

  map.set('groupadd', (args, ctx) => {
    if (ctx.user.uid !== 0) { ctx.stderr('groupadd: Permission denied.\n'); return 1; }
    if (!args[0]) return 1;
    try { ctx.sys.users.addGroup(args[0]); return 0; }
    catch (err) { ctx.stderr(`groupadd: ${err.message}\n`); return 1; }
  });

  map.set('passwd', async (args, ctx) => {
    const target = args[0] || ctx.user.name;
    if (ctx.user.uid !== 0 && target !== ctx.user.name) {
      ctx.stderr('passwd: You may not view or modify password information for ' + target + '.\n');
      return 1;
    }
    if (!ctx.sys.users.getUser(target)) {
      ctx.stderr(`passwd: user '${target}' does not exist\n`);
      return 1;
    }
    if (!ctx.interactive || !ctx.sys.promptLine) {
      ctx.stderr('passwd: requires interactive terminal\n');
      return 1;
    }
    const p1 = await ctx.sys.promptLine(ctx.tty, 'New password: ', true);
    if (p1.signal) return 1;
    const p2 = await ctx.sys.promptLine(ctx.tty, 'Retype new password: ', true);
    if (p2.signal) return 1;
    if (p1.line !== p2.line) { ctx.stderr('passwd: passwords do not match\n'); return 1; }
    ctx.sys.users.setPassword(target, p1.line);
    ctx.stdout('passwd: password updated successfully\n');
    return 0;
  });

  map.set('doas', async (args, ctx) => {
    let targetName = 'root';
    let checkConfig = null;
    let nonInteractive = false;
    let clearPersist = false;
    let i = 0;
    while (i < args.length) {
      const a = args[i];
      if (a === '--') { i++; break; }
      if (a === '-u' && args[i + 1]) { targetName = args[++i]; i++; }
      else if (a === '-C' && args[i + 1]) { checkConfig = args[++i]; i++; }
      else if (a === '-n') { nonInteractive = true; i++; }
      else if (a === '-L') { clearPersist = true; i++; }
      else if (a === '-s') { i++; }
      else if (a.startsWith('-')) {
        ctx.stderr(`doas: unknown option -- ${a}\nusage: doas [-Lns] [-C config] [-u user] command [args]\n`);
        return 1;
      } else break;
    }

    const ttyName = ctx.tty?.name || 'tty1';
    if (clearPersist) {
      ctx.sys.users.clearDoasPersist(ctx.user.name, ttyName);
      if (i >= args.length && !checkConfig) return 0;
    }

    if (checkConfig !== null) {
      try {
        const content = ctx.sys.vfs.readFile(checkConfig, ctx.user, ctx.cwd);
        const parsed = ctx.sys.users.parseDoasConf(content);
        if (parsed && parsed.error) {
          ctx.stderr(`${parsed.error}\n`);
          return 1;
        }
        return 0;
      } catch (err) {
        ctx.stderr(`doas: ${checkConfig}: ${err.message}\n`);
        return 1;
      }
    }

    const cmdParts = args.slice(i);
    if (!cmdParts.length) {
      ctx.stderr('usage: doas [-Lns] [-C config] [-u user] command [args]\n');
      return 1;
    }

    const targetUser = ctx.sys.users.getUser(targetName);
    if (!targetUser) {
      ctx.stderr(`doas: ${targetName}: no such user\n`);
      return 1;
    }

    const cmdName = cmdParts[0];
    const cmdArgs = cmdParts.slice(1);
    const verdict = ctx.sys.users.checkDoas(ctx.user.name, targetName, cmdName, cmdArgs);
    if (!verdict.allowed) {
      ctx.stderr('doas: Operation not permitted\n');
      return 1;
    }

    const needAuth = ctx.user.uid !== 0
      && !verdict.nopass
      && ctx.sys.users.hasPassword(ctx.user.name)
      && !(verdict.persist && ctx.sys.users.hasDoasPersist(ctx.user.name, ttyName));

    if (needAuth) {
      if (nonInteractive || !ctx.interactive || !ctx.sys.promptLine) {
        ctx.stderr('doas: a password is required\n');
        return 1;
      }
      const pw = await ctx.sys.promptLine(ctx.tty, `doas (${ctx.user.name}@${ctx.sys.hostname}) password: `, true);
      if (pw.signal || !ctx.sys.users.verifyPassword(ctx.user.name, pw.line)) {
        ctx.stderr('doas: Authentication failed\n');
        return 1;
      }
      if (verdict.persist) {
        ctx.sys.users.setDoasPersist(ctx.user.name, ttyName);
      }
    }

    const prevUser = ctx.env.user;
    ctx.env.user = targetUser;
    try {
      const cmdStr = cmdParts.map((a) => (/[\s"'$`\\]/.test(a) ? `'${a.replace(/'/g, `'\\''`)}'` : a)).join(' ');
      return await ctx.env.execute(cmdStr, { stdin: ctx.stdin, stdout: ctx.stdout, stderr: ctx.stderr, interactive: ctx.interactive });
    } finally {
      ctx.env.user = prevUser;
    }
  });

  map.set('sudo', async (args, ctx) => {
    let targetName = 'root';
    let nonInteractive = false;
    let i = 0;
    while (i < args.length) {
      const a = args[i];
      if (a === '--') { i++; break; }
      if (a === '-u' && args[i + 1]) { targetName = args[++i]; i++; }
      else if (a === '-n') { nonInteractive = true; i++; }
      else if (a === '-k' || a === '-v' || a === '-E' || a === '-H') { i++; }
      else break;
    }
    const cmdParts = args.slice(i);
    if (!cmdParts.length) { ctx.stderr('usage: sudo [-n] [-u user] <command> [args...]\n'); return 1; }
    const targetUser = ctx.sys.users.getUser(targetName);
    if (!targetUser) { ctx.stderr(`sudo: unknown user ${targetName}\n`); return 1; }
    if (!ctx.sys.users.canSudo(ctx.user.name)) {
      ctx.stderr(`${ctx.user.name} is not allowed to run sudo on ${ctx.sys.hostname}.\n`);
      return 1;
    }
    if (ctx.user.uid !== 0 && ctx.sys.users.hasPassword(ctx.user.name)) {
      if (nonInteractive || !ctx.interactive || !ctx.sys.promptLine) {
        ctx.stderr('sudo: a password is required\n');
        return 1;
      }
      const pw = await ctx.sys.promptLine(ctx.tty, `[sudo] password for ${ctx.user.name}: `, true);
      if (pw.signal || !ctx.sys.users.verifyPassword(ctx.user.name, pw.line)) {
        ctx.stderr('Sorry, try again.\n');
        return 1;
      }
    }
    const prevUser = ctx.env.user;
    ctx.env.user = targetUser;
    try {
      const cmdStr = cmdParts.map((a) => (/[\s"'$`\\]/.test(a) ? `'${a.replace(/'/g, `'\\''`)}'` : a)).join(' ');
      return await ctx.env.execute(cmdStr, { stdin: ctx.stdin, stdout: ctx.stdout, stderr: ctx.stderr, interactive: ctx.interactive });
    } finally {
      ctx.env.user = prevUser;
    }
  });

  map.set('su', async (args, ctx) => {
    let targetName = 'root';
    let loginShell = false;
    for (const a of args) {
      if (a === '-' || a === '-l') loginShell = true;
      else targetName = a;
    }
    const target = ctx.sys.users.getUser(targetName);
    if (!target) { ctx.stderr(`su: user ${targetName} does not exist\n`); return 1; }
    if (ctx.user.uid !== 0 && ctx.sys.users.hasPassword(targetName) && ctx.interactive && ctx.sys.promptLine) {
      const pw = await ctx.sys.promptLine(ctx.tty, 'Password: ', true);
      if (pw.signal || !ctx.sys.users.verifyPassword(targetName, pw.line)) {
        ctx.stderr('su: Authentication failure\n');
        return 1;
      }
    }
    ctx.env.user = target;
    ctx.env.vars.USER = target.name;
    ctx.env.vars.LOGNAME = target.name;
    ctx.env.vars.HOME = target.home;
    ctx.env.vars.UID = String(target.uid);
    if (loginShell) {
      ctx.env.cwd = target.home;
      ctx.env.vars.PWD = target.home;
    }
    if (ctx.tty) {
      ctx.tty.user = target;
      ctx.tty.cwd = ctx.env.cwd;
    }
    return 0;
  });

  map.set('dmesg', (args, ctx) => {
    const lines = ctx.sys.kernel.dmesg;
    ctx.stdout(lines.join('\n') + (lines.length ? '\n' : ''));
    return 0;
  });

  map.set('lspci', (args, ctx) => {
    for (const p of ctx.sys.hardware.pci) {
      ctx.stdout(`${p.slot} ${p.class}: ${p.name}\n`);
      if (args.includes('-k')) ctx.stdout(`\tKernel driver in use: ${p.driver}\n`);
    }
    return 0;
  });

  map.set('lsusb', (args, ctx) => {
    for (const u of ctx.sys.hardware.usb) {
      ctx.stdout(`Bus ${u.bus} Device ${u.dev}: ID ${u.id} ${u.name}\n`);
    }
    return 0;
  });

  map.set('lsmod', (args, ctx) => {
    ctx.stdout('Module                  Size  Used by\n');
    for (const m of ctx.sys.kernel.loadedModules) {
      ctx.stdout(`${m.name.padEnd(21)} ${String(m.size).padStart(7)}  ${m.usedBy.length} ${m.usedBy.join(',')}\n`);
    }
    return 0;
  });

  map.set('modprobe', (args, ctx) => {
    if (ctx.user.uid !== 0) { ctx.stderr('modprobe: Permission denied\n'); return 1; }
    const name = args.find((a) => !a.startsWith('-'));
    if (!name) return 1;
    const r = args.includes('-r') ? ctx.sys.kernel.rmmod(name) : ctx.sys.kernel.modprobe(name);
    if (!r.ok) { ctx.stderr(r.error + '\n'); return 1; }
    return 0;
  });

  map.set('rmmod', (args, ctx) => {
    if (ctx.user.uid !== 0) { ctx.stderr('rmmod: Permission denied\n'); return 1; }
    const r = ctx.sys.kernel.rmmod(args[0] || '');
    if (!r.ok) { ctx.stderr(r.error + '\n'); return 1; }
    return 0;
  });

  map.set('sysctl', (args, ctx) => {
    if (args.includes('-a') || args.length === 0) {
      for (const [k, v] of Object.entries(ctx.sys.kernel.sysctl)) ctx.stdout(`${k} = ${v}\n`);
      return 0;
    }
    if (args[0] === '-w' && args[1]) {
      const [k, v] = args[1].split('=');
      if (ctx.user.uid !== 0) { ctx.stderr('sysctl: permission denied\n'); return 1; }
      ctx.sys.kernel.sysctl[k] = v;
      ctx.stdout(`${k} = ${v}\n`);
      return 0;
    }
    const val = ctx.sys.kernel.sysctl[args[0]];
    if (val === undefined) { ctx.stderr(`sysctl: cannot stat ${args[0]}: No such file or directory\n`); return 1; }
    ctx.stdout(`${args[0]} = ${val}\n`);
    return 0;
  });

  map.set('man', (args, ctx) => {
    const page = args[0] || 'aethxl';
    const content = MANPAGES[page];
    if (!content) {
      ctx.stderr(`No manual entry for ${page}\n`);
      return 16;
    }
    ctx.stdout(content + '\n');
    return 0;
  });

  map.set('watch', async (args, ctx) => {
    let interval = 2;
    let i = 0;
    if (args[0] === '-n' && args[1]) { interval = Math.max(0.5, Number(args[1])); i = 2; }
    const cmd = args.slice(i).join(' ');
    if (!cmd) { ctx.stderr('usage: watch [-n sec] <command>\n'); return 1; }
    let runs = 0;
    const maxRuns = ctx.interactive ? 3 : 1;
    while (runs < maxRuns) {
      runs++;
      let out = '';
      await ctx.env.execute(cmd, { stdin: '', stdout: (s) => { out += s; }, stderr: (s) => { out += s; }, interactive: false });
      ctx.stdout(`Every ${interval}s: ${cmd}  (${new Date().toTimeString().slice(0, 8)})\n\n${out}`);
      if (runs < maxRuns) await new Promise((r) => setTimeout(r, interval * 1000));
    }
    return 0;
  });

  map.set('crontab', (args, ctx) => {
    const path = `/var/spool/cron-${ctx.user.name}`;
    if (args.includes('-l')) {
      try { ctx.stdout(ctx.sys.vfs.readFile(path, null, '/')); return 0; }
      catch { ctx.stderr(`no crontab for ${ctx.user.name}\n`); return 1; }
    }
    if (args.includes('-r')) {
      try { ctx.sys.vfs.unlink(path, null, '/'); return 0; }
      catch { return 1; }
    }
    if (args[0] && !args[0].startsWith('-')) {
      try {
        const content = ctx.sys.vfs.readFile(args[0], ctx.user, ctx.cwd);
        ctx.sys.vfs.writeFile(path, content, null, '/');
        return 0;
      } catch (err) { ctx.stderr(`crontab: ${err.message}\n`); return 1; }
    }
    ctx.stdout('usage: crontab [-l|-r|file]\n');
    return 0;
  });

  map.set('cron', (args, ctx) => {
    ctx.stdout('crond: daemon managed by OpenRC (use `rc-service cron status`)\n');
    return 0;
  });

  map.set('rc-status', (args, ctx) => {
    const rls = args[0] ? [args[0]] : ['sysinit', 'boot', 'default'];
    for (const rl of rls) {
      ctx.stdout(`${bold(`Runlevel: ${rl}`)}\n`);
      for (const name of ctx.sys.openrc.listForRunlevel(rl)) {
        const s = ctx.sys.openrc.services[name];
        const badge = s.status === 'started' ? green('[  started  ]') : s.status === 'crashed' ? red('[  crashed  ]') : yellow('[  stopped  ]');
        ctx.stdout(` ${name.padEnd(20)} ${badge}\n`);
      }
    }
    return 0;
  });

  map.set('rc-service', (args, ctx) => {
    const [svc, action] = args;
    if (!svc || !action) { ctx.stderr('usage: rc-service <service> start|stop|restart|status\n'); return 1; }
    if (ctx.user.uid !== 0 && action !== 'status') { ctx.stderr('rc-service: must be root\n'); return 1; }
    const rc = ctx.sys.openrc;
    let r;
    if (action === 'start') r = rc.start(svc);
    else if (action === 'stop') r = rc.stop(svc);
    else if (action === 'restart') r = rc.restart(svc);
    else if (action === 'status') r = rc.status(svc);
    else { ctx.stderr(`rc-service: unknown action '${action}'\n`); return 1; }
    const badge = r.ok ? green('[ ok ]') : red('[ !! ]');
    ctx.stdout(`${r.message} ${action !== 'status' ? badge : ''}\n`);
    return r.ok ? 0 : 1;
  });

  map.set('rc-update', (args, ctx) => {
    const [action, svc, rl] = args;
    if (action === 'show' || !action) {
      for (const [name, s] of Object.entries(ctx.sys.openrc.services)) {
        if (s.runlevels.length) ctx.stdout(`${name.padStart(20)} | ${s.runlevels.join(' ')}\n`);
      }
      return 0;
    }
    if (ctx.user.uid !== 0) { ctx.stderr('rc-update: must be root\n'); return 1; }
    let r;
    if (action === 'add') r = ctx.sys.openrc.addToRunlevel(svc, rl || 'default');
    else if (action === 'del' || action === 'delete') r = ctx.sys.openrc.delFromRunlevel(svc, rl || 'default');
    else { ctx.stderr('usage: rc-update add|del|show <service> [runlevel]\n'); return 1; }
    ctx.stdout(r.message + '\n');
    return r.ok ? 0 : 1;
  });

  map.set('chvt', (args, ctx) => {
    const n = Number(args[0]);
    if (n >= 1 && n <= 4 && ctx.sys.ttys) {
      ctx.sys.ttys.switchTo(n);
      return 0;
    }
    ctx.stderr('chvt: specify tty number 1..4\n');
    return 1;
  });

  map.set('reboot', async (args, ctx) => {
    if (ctx.user.uid !== 0) { ctx.stderr('reboot: must be root\n'); return 1; }
    if (ctx.sys.reboot) await ctx.sys.reboot();
    return 0;
  });

  map.set('poweroff', async (args, ctx) => {
    if (ctx.user.uid !== 0) { ctx.stderr('poweroff: must be root\n'); return 1; }
    if (ctx.sys.poweroff) await ctx.sys.poweroff();
    return 0;
  });
  map.set('halt', map.get('poweroff'));
  map.set('shutdown', async (args, ctx) => {
    if (ctx.user.uid !== 0) { ctx.stderr('shutdown: must be root\n'); return 1; }
    if (args.includes('-r')) { if (ctx.sys.reboot) await ctx.sys.reboot(); }
    else { if (ctx.sys.poweroff) await ctx.sys.poweroff(); }
    return 0;
  });

  // Trigger a simulated kernel panic with recovery instructions
  map.set('kernel-panic', (args, ctx) => {
    if (ctx.user.uid !== 0) { ctx.stderr('kernel-panic: must be root\n'); return 1; }
    if (ctx.sys.triggerPanic) ctx.sys.triggerPanic('SysRq-triggered simulated kernel panic');
    return 0;
  });
}
