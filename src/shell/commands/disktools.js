// Disk & partition utilities acting on the shared virtual disks (sys.hardware.disks):
//   fdisk, cfdisk (TUI), sfdisk, parted, gparted (TUI), blkid, wipefs, smartctl
// Plus live `top` monitor sharing sys.procs.getSnapshot(sys).

import { runTUI } from '../../apps/tui.js';
import { SGR, bold, green, yellow, red, cyan } from '../../core/ansi.js';
import { formatLsblkSize } from './sysutils.js';

function detHex(seed, len = 8) {
  let h = 0x811c9dc5;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619) >>> 0;
  let out = '';
  for (let i = 0; out.length < len; i++) {
    h = (Math.imul(h ^ (i * 0x9e3779b9), 0x85ebca6b) >>> 0);
    out += h.toString(16).padStart(8, '0');
  }
  return out.slice(0, len);
}

export function makeUuid(seed) {
  const h = detHex(seed, 32);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}`;
}

function makePartUuid(seed) {
  return makeUuid(`part:${seed}`);
}

function makeFatSerial(seed) {
  const h = detHex(`vfat:${seed}`, 8).toUpperCase();
  return `${h.slice(0, 4)}-${h.slice(4, 8)}`;
}

export function findDisk(sys, devPath) {
  if (!devPath) return null;
  const clean = devPath.replace(/^\/dev\//, '');
  return sys.hardware.disks.find((d) => d.path === devPath || d.name === clean) || null;
}

export function findPartition(sys, devPath) {
  const clean = String(devPath || '').replace(/^\/dev\//, '');
  for (const d of sys.hardware.disks) {
    const p = (d.partitions || []).find((pt) => pt.name === clean || `/dev/${pt.name}` === devPath);
    if (p) return { disk: d, part: p };
  }
  return null;
}

function parseSizeToGB(raw, defaultGB = 10) {
  const m = String(raw || '').trim().match(/^(\d+(?:\.\d+)?)([MGT]?)(?:i?B)?$/i);
  if (!m) return defaultGB;
  const n = Number(m[1]);
  const u = (m[2] || 'G').toUpperCase();
  if (u === 'M') return Math.max(0.05, n / 1024);
  if (u === 'T') return n * 1024;
  return n;
}

function formatSizeLabel(gb) {
  if (gb < 1) return `${Math.max(1, Math.round(gb * 1024))}M`;
  return `${Math.max(1, Math.round(gb))}G`;
}

function nextPartName(disk) {
  const sep = disk.transport === 'nvme' ? 'p' : '';
  const used = new Set((disk.partitions || []).map((p) => {
    const m = p.name.match(/(\d+)$/);
    return m ? Number(m[1]) : 0;
  }));
  let n = 1;
  while (used.has(n)) n++;
  return `${disk.name}${sep}${n}`;
}

function isPartMounted(sys, part) {
  const dev = `/dev/${part.name}`;
  return (sys.vfs?.mounts || []).some((m) => m.fs === dev || (part.cryptName && m.fs === `/dev/mapper/${part.cryptName}`));
}

function diskUsedGB(disk) {
  return (disk.partitions || []).reduce((acc, p) => acc + parseSizeToGB(p.size, 0), 0);
}

function ensureDiskLabel(disk) {
  if (!disk.label) disk.label = (disk.partitions && disk.partitions.length) ? 'gpt' : 'none';
}

function persist(sys) {
  if (sys.save) sys.save();
}

function printDiskDetail(disk, stdout) {
  ensureDiskLabel(disk);
  const sectors = Math.floor(disk.sizeBytes / disk.sectorSize);
  const totalLabel = formatLsblkSize(disk.sizeBytes);
  stdout(`Disk ${disk.path}: ${totalLabel}iB, ${disk.sizeBytes} bytes, ${sectors} sectors\n`);
  stdout(`Disk model: ${disk.model}\n`);
  stdout(`Units: sectors of 1 * ${disk.sectorSize} = ${disk.sectorSize} bytes\n`);
  stdout(`Sector size (logical/physical): ${disk.sectorSize} bytes / ${disk.sectorSize} bytes\n`);
  stdout(`Disklabel type: ${disk.label}\n`);
  stdout(`Disk identifier: ${disk.diskUuid || makeUuid(disk.path).toUpperCase()}\n`);
  const parts = disk.partitions || [];
  if (parts.length) {
    stdout('\nDevice             Start       End   Sectors   Size Type             FS        Mount\n');
    let cur = 2048;
    for (const p of parts) {
      const szGB = parseSizeToGB(p.size, 1);
      const pSectors = Math.max(2048, Math.floor((szGB * 1024 * 1024 * 1024) / disk.sectorSize));
      const start = cur;
      const end = Math.min(sectors - 1, start + pSectors - 1);
      cur = end + 1;
      const typeLabel = p.type || (p.fs === 'vfat' ? 'EFI System' : p.fs === 'swap' ? 'Linux swap' : 'Linux filesystem');
      stdout(`/dev/${p.name.padEnd(11)} ${String(start).padStart(9)} ${String(end).padStart(9)} ${String(pSectors).padStart(9)} ${formatLsblkSize(p.size).padStart(6)} ${typeLabel.padEnd(16)} ${(p.fs || '-').padEnd(9)} ${p.mount || ''}\n`);
    }
  }
  stdout('\n');
}

export function registerDiskTools(map) {
  // ---- blkid ----
  map.set('blkid', (args, ctx) => {
    let target = null;
    let outMode = 'full';
    let matchTag = null;
    for (let i = 0; i < args.length; i++) {
      const a = args[i];
      if (a === '-o' && args[i + 1]) outMode = args[++i];
      else if (a === '-s' && args[i + 1]) matchTag = args[++i].toUpperCase();
      else if (!a.startsWith('-')) target = a;
    }

    const entries = [];
    for (const d of ctx.sys.hardware.disks) {
      ensureDiskLabel(d);
      if (d.label && d.label !== 'none') {
        entries.push({
          dev: d.path,
          tags: { PTUUID: d.diskUuid || makeUuid(d.path), PTTYPE: d.label },
        });
      }
      for (const p of d.partitions || []) {
        const uuid = p.uuid || (p.fs === 'vfat' ? makeFatSerial(p.name) : makeUuid(p.name));
        const tags = {};
        if (p.label) tags.LABEL = p.label;
        tags.UUID = uuid;
        tags.TYPE = p.encrypted ? 'crypto_LUKS' : (p.fs || 'ext4');
        tags.PARTUUID = p.partUuid || makePartUuid(p.name);
        if (p.name) tags.PARTLABEL = p.mount === '/boot/efi' ? 'EFI' : (p.mount || p.type || 'primary');
        entries.push({ dev: `/dev/${p.name}`, tags });
        if (p.encrypted) {
          const cn = p.cryptName || 'cryptroot';
          entries.push({
            dev: `/dev/mapper/${cn}`,
            tags: { UUID: makeUuid(`crypt:${cn}`), TYPE: ctx.sys.rootFs || 'ext4' },
          });
        }
      }
    }
    if (ctx.sys.swapType === 'zram' && (ctx.sys.swapMB || 0) > 0) {
      entries.push({ dev: '/dev/zram0', tags: { UUID: makeUuid('zram0'), TYPE: 'swap', LABEL: 'zram0' } });
    }

    const filtered = target ? entries.filter((e) => e.dev === target || e.dev.endsWith('/' + target)) : entries;
    for (const e of filtered) {
      if (outMode === 'value' && matchTag) {
        if (e.tags[matchTag] !== undefined) ctx.stdout(`${e.tags[matchTag]}\n`);
        continue;
      }
      const pairs = Object.entries(e.tags)
        .filter(([k]) => !matchTag || k === matchTag)
        .map(([k, v]) => `${k}="${v}"`)
        .join(' ');
      if (pairs) ctx.stdout(`${e.dev}: ${pairs}\n`);
    }
    return filtered.length || !target ? 0 : 2;
  });

  // ---- wipefs ----
  map.set('wipefs', (args, ctx) => {
    const all = args.includes('-a') || args.includes('--all');
    const dryRun = args.includes('-n') || args.includes('--no-act');
    const force = args.includes('-f') || args.includes('--force');
    const target = args.find((a) => !a.startsWith('-'));
    if (!target) { ctx.stderr('usage: wipefs [-a] [-n] [-f] <device>\n'); return 1; }

    const disk = findDisk(ctx.sys, target);
    const partMatch = !disk ? findPartition(ctx.sys, target) : null;
    if (!disk && !partMatch) { ctx.stderr(`wipefs: error: ${target}: No such file or directory\n`); return 1; }

    if (all && ctx.user.uid !== 0) { ctx.stderr(`wipefs: ${target}: Permission denied (must be root)\n`); return 1; }

    if (disk) {
      ensureDiskLabel(disk);
      if (all && !force && (disk.partitions || []).some((p) => isPartMounted(ctx.sys, p))) {
        ctx.stderr(`wipefs: error: ${disk.path}: probing initialization failed: Device or resource busy (mounted)\n`);
        return 1;
      }
      if (disk.label === 'none' && !(disk.partitions || []).length) return 0;
      if (!all) {
        ctx.stdout('DEVICE    OFFSET  TYPE  UUID                                  LABEL\n');
        ctx.stdout(`${disk.name.padEnd(9)} 0x200   ${(disk.label || 'gpt').padEnd(5)} ${(disk.diskUuid || makeUuid(disk.path)).padEnd(37)} \n`);
        return 0;
      }
      const erasedType = disk.label || 'gpt';
      ctx.stdout(`${disk.path}: 8 bytes were erased at offset 0x00000200 (${erasedType}): 45 46 49 20 50 41 52 54\n`);
      ctx.stdout(`${disk.path}: 2 bytes were erased at offset 0x000001fe (PMBR): 55 aa\n`);
      if (!dryRun) {
        disk.partitions = [];
        disk.label = 'none';
        disk.diskUuid = null;
        persist(ctx.sys);
      }
      return 0;
    }

    const { part } = partMatch;
    if (all && !force && isPartMounted(ctx.sys, part)) {
      ctx.stderr(`wipefs: error: /dev/${part.name}: Device or resource busy (mounted)\n`);
      return 1;
    }
    const type = part.encrypted ? 'crypto_LUKS' : (part.fs || 'ext4');
    if (!all) {
      ctx.stdout('DEVICE     OFFSET  TYPE   UUID\n');
      ctx.stdout(`${part.name.padEnd(10)} 0x438   ${type.padEnd(6)} ${part.uuid || makeUuid(part.name)}\n`);
      return 0;
    }
    ctx.stdout(`/dev/${part.name}: 2 bytes were erased at offset 0x00000438 (${type}): 53 ef\n`);
    if (!dryRun) {
      part.fs = 'raw';
      part.uuid = null;
      part.label = '';
      part.encrypted = false;
      persist(ctx.sys);
    }
    return 0;
  });

  // ---- smartctl ----
  map.set('smartctl', (args, ctx) => {
    const devArg = args.find((a) => !a.startsWith('-'));
    const disk = findDisk(ctx.sys, devArg || '/dev/nvme0n1');
    if (!disk) { ctx.stderr(`smartctl: Open device '${devArg}' failed: No such device\n`); return 2; }
    const showAll = args.includes('-a') || args.includes('--all') || args.length <= 1;
    const showInfo = showAll || args.includes('-i');
    const showHealth = showAll || args.includes('-H');
    const showAttrs = showAll || args.includes('-A');
    const showErr = showAll || (args.includes('-l') && args[args.indexOf('-l') + 1] === 'error');
    const testIdx = args.indexOf('-t');

    ctx.stdout('smartctl 7.4 (Aethxl Linux x86_64)\n');
    ctx.stdout('Copyright (C) 2002-23, Bruce Allen, Christian Franke\n\n');

    if (testIdx >= 0) {
      const kind = args[testIdx + 1] || 'short';
      ctx.stdout(`=== START OF OFFLINE IMMEDIATE AND SELF-TEST SECTION ===\n`);
      ctx.stdout(`Sending command: "Execute SMART ${kind === 'long' ? 'Extended' : 'Short'} self-test routine"\n`);
      ctx.stdout(`Self-test execution status: completed without error (00% remaining)\n`);
      return 0;
    }

    if (showInfo) {
      ctx.stdout('=== START OF INFORMATION SECTION ===\n');
      ctx.stdout(`Model Number:                       ${disk.model}\n`);
      ctx.stdout(`Serial Number:                      ${disk.serial || 'AX-0001'}\n`);
      ctx.stdout(`Total Capacity:                     ${disk.sizeBytes.toLocaleString()} bytes [${formatLsblkSize(disk.sizeBytes)}]\n`);
      ctx.stdout(`Sector Size:                        ${disk.sectorSize} bytes\n`);
      ctx.stdout(`Transport:                          ${disk.transport.toUpperCase()}\n`);
      ctx.stdout(`SMART support is:                   Enabled\n\n`);
    }
    if (showHealth) {
      ctx.stdout('=== START OF READ SMART DATA SECTION ===\n');
      ctx.stdout(disk.transport === 'nvme'
        ? `SMART overall-health self-assessment test result: ${green('PASSED')}\n\n`
        : `SMART overall-health self-assessment test result: ${green('PASSED')}\n\n`);
    }
    if (showAttrs) {
      const tempC = disk.transport === 'nvme' ? 37 + (ctx.sys.procs.tickCount % 5) : 31 + (ctx.sys.procs.tickCount % 4);
      const poh = 1420 + Math.floor((Date.now() - ctx.sys.bootTime) / 3600000);
      if (disk.transport === 'nvme') {
        ctx.stdout('SMART/Health Information (NVMe Log 0x02)\n');
        ctx.stdout(`Critical Warning:                   0x00\n`);
        ctx.stdout(`Temperature:                        ${tempC} Celsius\n`);
        ctx.stdout(`Available Spare:                    100%\n`);
        ctx.stdout(`Available Spare Threshold:          10%\n`);
        ctx.stdout(`Percentage Used:                    2%\n`);
        ctx.stdout(`Data Units Read:                    1,842,109 [943 GB]\n`);
        ctx.stdout(`Data Units Written:                 912,440 [467 GB]\n`);
        ctx.stdout(`Power Cycles:                       184\n`);
        ctx.stdout(`Power On Hours:                     ${poh}\n`);
        ctx.stdout(`Unsafe Shutdowns:                   4\n`);
        ctx.stdout(`Media and Data Integrity Errors:    0\n\n`);
      } else {
        ctx.stdout('Vendor Specific SMART Attributes with Thresholds:\n');
        ctx.stdout('ID# ATTRIBUTE_NAME          FLAG     VALUE WORST THRESH RAW_VALUE\n');
        ctx.stdout(`  5 Reallocated_Sector_Ct   0x0033   100   100   036    0\n`);
        ctx.stdout(`  9 Power_On_Hours          0x0032   098   098   000    ${poh}\n`);
        ctx.stdout(` 12 Power_Cycle_Count       0x0032   100   100   020    112\n`);
        ctx.stdout(`194 Temperature_Celsius     0x0022   ${String(tempC).padStart(3)}   042   000    ${tempC}\n`);
        ctx.stdout(`197 Current_Pending_Sector  0x0012   100   100   000    0\n\n`);
      }
    }
    if (showErr) {
      ctx.stdout('Error Information Log Entries: 0\n');
    }
    return 0;
  });

  // ---- sfdisk ----
  map.set('sfdisk', (args, ctx) => {
    const dump = args.includes('-d') || args.includes('--dump');
    const list = args.includes('-l') || args.includes('--list');
    const devArg = args.find((a) => !a.startsWith('-'));

    if (list || (!dump && !ctx.stdin.trim() && !devArg)) {
      const disks = devArg ? [findDisk(ctx.sys, devArg)].filter(Boolean) : ctx.sys.hardware.disks;
      for (const d of disks) printDiskDetail(d, ctx.stdout);
      return 0;
    }

    const disk = findDisk(ctx.sys, devArg);
    if (!disk) { ctx.stderr(`sfdisk: cannot open ${devArg || '(none)'}: No such device\n`); return 1; }
    ensureDiskLabel(disk);

    if (dump || (!ctx.stdin.trim() && devArg)) {
      ctx.stdout(`label: ${disk.label === 'none' ? 'gpt' : disk.label}\n`);
      ctx.stdout(`label-id: ${(disk.diskUuid || makeUuid(disk.path)).toUpperCase()}\n`);
      ctx.stdout(`device: ${disk.path}\n`);
      ctx.stdout(`unit: sectors\n`);
      ctx.stdout(`sector-size: ${disk.sectorSize}\n\n`);
      let cur = 2048;
      for (const p of disk.partitions || []) {
        const secs = Math.max(2048, Math.floor((parseSizeToGB(p.size, 1) * 1024 * 1024 * 1024) / disk.sectorSize));
        ctx.stdout(`/dev/${p.name} : start=${cur}, size=${secs}, type=${p.fs === 'vfat' ? 'C12A7328-F81F-11D2-BA4B-00A0C93EC93B' : p.fs === 'swap' ? '0657FD6D-A4AB-43C4-84E5-0933C84B4F4F' : '0FC63DAF-8483-4772-8E79-3D69D8477DE4'}\n`);
        cur += secs;
      }
      return 0;
    }

    if (ctx.user.uid !== 0) { ctx.stderr('sfdisk: must be root to write partition table\n'); return 1; }
    // Parse scripted stdin lines: e.g. "size=10G, type=linux" or "label: gpt"
    const newParts = [];
    let label = disk.label === 'none' ? 'gpt' : disk.label;
    const sep = disk.transport === 'nvme' ? 'p' : '';
    const lines = ctx.stdin.split('\n').map((l) => l.trim()).filter(Boolean);
    for (const ln of lines) {
      if (ln.toLowerCase().startsWith('label:')) {
        label = ln.split(':')[1].trim().toLowerCase();
        continue;
      }
      if (ln.startsWith('#') || ln.startsWith('device:') || ln.startsWith('unit:') || ln.startsWith('sector-size:') || ln.startsWith('label-id:')) continue;
      const szMatch = ln.match(/size\s*=\s*([0-9.]+[MGT]?)/i);
      const fsMatch = ln.match(/(?:type|fs)\s*=\s*([a-z0-9_-]+)/i);
      const mntMatch = ln.match(/mount\s*=\s*(\S+)/i);
      const rawType = (fsMatch ? fsMatch[1].toLowerCase() : 'ext4');
      const fs = rawType === 'efi' || rawType === 'esp' ? 'vfat' : rawType === 'linux' ? 'ext4' : rawType;
      const usedSoFar = newParts.reduce((a, p) => a + parseSizeToGB(p.size, 0), 0);
      const sizeGB = szMatch ? parseSizeToGB(szMatch[1], 10) : Math.max(1, disk.sizeGB - usedSoFar);
      newParts.push({
        name: `${disk.name}${sep}${newParts.length + 1}`,
        size: formatSizeLabel(sizeGB),
        fs,
        mount: mntMatch ? mntMatch[1] : (fs === 'vfat' ? '/boot/efi' : fs === 'swap' ? '[SWAP]' : ''),
        uuid: fs === 'vfat' ? makeFatSerial(`${disk.name}${newParts.length + 1}`) : makeUuid(`${disk.name}${newParts.length + 1}:${Date.now()}`),
      });
    }
    if (!newParts.length) { ctx.stderr('sfdisk: no valid partition definitions read from stdin\n'); return 1; }
    disk.label = label;
    disk.diskUuid = disk.diskUuid || makeUuid(disk.path);
    disk.partitions = newParts;
    persist(ctx.sys);
    ctx.stdout(`Checking that no-one is using this disk right now ... OK\n`);
    ctx.stdout(`Created a new ${label.toUpperCase()} disklabel on ${disk.path} with ${newParts.length} partition(s).\n`);
    ctx.stdout(`The partition table has been altered. Syncing disks.\n`);
    return 0;
  });

  // ---- fdisk (list + real interactive menu) ----
  map.set('fdisk', async (args, ctx) => {
    const devArg = args.find((a) => !a.startsWith('-'));
    if (args.includes('-l') || (!devArg && args.length === 0)) {
      const disks = devArg ? [findDisk(ctx.sys, devArg)].filter(Boolean) : ctx.sys.hardware.disks;
      for (const d of disks) printDiskDetail(d, ctx.stdout);
      return 0;
    }

    const disk = findDisk(ctx.sys, devArg);
    if (!disk) { ctx.stderr(`fdisk: cannot open ${devArg}: No such file or directory\n`); return 1; }
    if (!ctx.interactive) { printDiskDetail(disk, ctx.stdout); return 0; }
    if (ctx.user.uid !== 0) { ctx.stderr(`fdisk: cannot open ${devArg}: Permission denied\n`); return 1; }

    // Clone working copy so 'q' discards without mutating disk
    const draft = {
      ...disk,
      label: disk.label && disk.label !== 'none' ? disk.label : 'gpt',
      partitions: (disk.partitions || []).map((p) => ({ ...p })),
    };

    ctx.stdout(`\nWelcome to fdisk (Aethxl util-linux 2.40.2).\nChanges will remain in memory only, until you decide to write them.\n\n`);
    while (true) {
      const res = await ctx.sys.promptLine(ctx.tty, 'Command (m for help): ', false);
      if (res.signal === 'SIGINT' || res.signal === 'EOF') return 0;
      const cmd = (res.line || '').trim().toLowerCase();
      if (cmd === 'm') {
        ctx.stdout([
          'Help:',
          '  p   print the partition table',
          '  n   add a new partition',
          '  d   delete a partition',
          '  t   change a partition type/filesystem',
          '  g   create a new empty GPT partition table',
          '  o   create a new empty DOS/MBR partition table',
          '  w   write table to disk and exit',
          '  q   quit without saving changes',
          '',
        ].join('\n'));
      } else if (cmd === 'p') {
        printDiskDetail(draft, ctx.stdout);
      } else if (cmd === 'g' || cmd === 'o') {
        draft.label = cmd === 'g' ? 'gpt' : 'dos';
        draft.partitions = [];
        ctx.stdout(`Created a new ${draft.label.toUpperCase()} disklabel.\n`);
      } else if (cmd === 'n') {
        const rem = Math.max(0, draft.sizeGB - diskUsedGB(draft));
        if (rem < 0.1) { ctx.stdout('No free space available on disk.\n'); continue; }
        const szRes = await ctx.sys.promptLine(ctx.tty, `Size (e.g. 20G, 512M, blank for ${formatSizeLabel(rem)}): `, false);
        const sizeGB = Math.min(rem, parseSizeToGB(szRes.line, rem));
        const fsRes = await ctx.sys.promptLine(ctx.tty, 'Filesystem/type [ext4]: ', false);
        const fs = (fsRes.line || '').trim() || 'ext4';
        const name = nextPartName(draft);
        draft.partitions.push({ name, size: formatSizeLabel(sizeGB), fs, mount: '', uuid: makeUuid(`${name}:${Date.now()}`) });
        ctx.stdout(`Created a new partition /dev/${name} of type '${fs}' and of size ${formatSizeLabel(sizeGB)}.\n`);
      } else if (cmd === 'd') {
        if (!draft.partitions.length) { ctx.stdout('No partition is defined yet!\n'); continue; }
        const numRes = await ctx.sys.promptLine(ctx.tty, `Partition number (1-${draft.partitions.length}): `, false);
        const idx = Number(numRes.line) - 1;
        if (idx >= 0 && idx < draft.partitions.length) {
          const [removed] = draft.partitions.splice(idx, 1);
          ctx.stdout(`Partition /dev/${removed.name} has been deleted.\n`);
        } else {
          ctx.stdout('Value out of range.\n');
        }
      } else if (cmd === 't') {
        if (!draft.partitions.length) { ctx.stdout('No partition is defined yet!\n'); continue; }
        const numRes = await ctx.sys.promptLine(ctx.tty, `Partition number (1-${draft.partitions.length}): `, false);
        const idx = Number(numRes.line) - 1;
        if (idx < 0 || idx >= draft.partitions.length) { ctx.stdout('Value out of range.\n'); continue; }
        const fsRes = await ctx.sys.promptLine(ctx.tty, 'New filesystem/type (ext4/btrfs/xfs/vfat/swap/zfs): ', false);
        draft.partitions[idx].fs = (fsRes.line || '').trim() || draft.partitions[idx].fs;
        ctx.stdout(`Changed type of partition /dev/${draft.partitions[idx].name} to '${draft.partitions[idx].fs}'.\n`);
      } else if (cmd === 'w') {
        disk.label = draft.label;
        disk.diskUuid = disk.diskUuid || makeUuid(disk.path);
        disk.partitions = draft.partitions;
        persist(ctx.sys);
        ctx.stdout('The partition table has been altered.\nCalling ioctl() to re-read partition table.\nSyncing disks.\n');
        return 0;
      } else if (cmd === 'q') {
        return 0;
      } else if (cmd) {
        ctx.stdout(`${cmd}: unknown command (press 'm' for help)\n`);
      }
    }
  });

  // ---- parted (CLI & interactive REPL) ----
  map.set('parted', async (args, ctx) => {
    if (args.includes('-l') || args.includes('--list')) {
      for (const d of ctx.sys.hardware.disks) printDiskDetail(d, ctx.stdout);
      return 0;
    }
    const clean = args.filter((a) => a !== '-s' && a !== '--script');
    const devArg = clean[0];
    const disk = findDisk(ctx.sys, devArg || '/dev/nvme0n1');
    if (!disk) { ctx.stderr(`Error: Could not stat device ${devArg} - No such file or directory.\n`); return 1; }

    const runPartedCmd = (tokens) => {
      const op = (tokens[0] || '').toLowerCase();
      if (!op || op === 'print' || op === 'p') {
        printDiskDetail(disk, ctx.stdout);
        return true;
      }
      if (op === 'quit' || op === 'q') return false;
      if (op === 'help') {
        ctx.stdout('Commands: print | mklabel gpt|msdos | mkpart <name> <fs> <start> <end> | rm <num> | resizepart <num> <end> | quit\n');
        return true;
      }
      if (ctx.user.uid !== 0) { ctx.stderr('parted: must be root to modify disk\n'); return true; }
      if (op === 'mklabel' || op === 'mktable') {
        const lbl = (tokens[1] || 'gpt').toLowerCase();
        disk.label = lbl === 'msdos' ? 'dos' : lbl;
        disk.diskUuid = makeUuid(`${disk.path}:${Date.now()}`);
        disk.partitions = [];
        persist(ctx.sys);
        ctx.stdout(`Information: Created new ${disk.label.toUpperCase()} disklabel on ${disk.path}\n`);
      } else if (op === 'mkpart') {
        const label = tokens[1] || 'primary';
        const fs = tokens[2] || 'ext4';
        const startGB = parseSizeToGB(tokens[3], diskUsedGB(disk));
        const endGB = parseSizeToGB(tokens[4], Math.min(disk.sizeGB, startGB + 10));
        const szGB = Math.max(0.25, endGB - startGB);
        const name = nextPartName(disk);
        disk.label = disk.label === 'none' || !disk.label ? 'gpt' : disk.label;
        disk.partitions.push({ name, label, size: formatSizeLabel(szGB), fs: fs === 'fat32' ? 'vfat' : fs, mount: '', uuid: makeUuid(`${name}:${Date.now()}`) });
        persist(ctx.sys);
        ctx.stdout(`Created partition /dev/${name} (${formatSizeLabel(szGB)}, ${fs})\n`);
      } else if (op === 'rm') {
        const idx = Number(tokens[1]) - 1;
        if (idx >= 0 && idx < disk.partitions.length) {
          const [rm] = disk.partitions.splice(idx, 1);
          persist(ctx.sys);
          ctx.stdout(`Removed partition /dev/${rm.name}\n`);
        } else ctx.stderr(`Error: Partition doesn't exist.\n`);
      } else if (op === 'resizepart') {
        const idx = Number(tokens[1]) - 1;
        const newSz = parseSizeToGB(tokens[2], 0);
        if (idx >= 0 && idx < disk.partitions.length && newSz > 0) {
          disk.partitions[idx].size = formatSizeLabel(newSz);
          persist(ctx.sys);
          ctx.stdout(`Resized /dev/${disk.partitions[idx].name} to ${disk.partitions[idx].size}\n`);
        } else ctx.stderr('parted: invalid resizepart arguments\n');
      } else if (op === 'set') {
        const idx = Number(tokens[1]) - 1;
        if (idx >= 0 && idx < disk.partitions.length) {
          disk.partitions[idx].flag = `${tokens[2] || 'boot'}=${tokens[3] || 'on'}`;
          persist(ctx.sys);
          ctx.stdout(`Set flag ${disk.partitions[idx].flag} on /dev/${disk.partitions[idx].name}\n`);
        }
      } else {
        ctx.stdout(`parted: unknown command '${op}' (try: help)\n`);
      }
      return true;
    };

    if (clean.length > 1) {
      runPartedCmd(clean.slice(1));
      return 0;
    }
    if (!ctx.interactive) { printDiskDetail(disk, ctx.stdout); return 0; }
    ctx.stdout(`GNU Parted 3.6\nUsing ${disk.path} (${disk.model})\n`);
    while (true) {
      const r = await ctx.sys.promptLine(ctx.tty, '(parted) ', false);
      if (r.signal === 'SIGINT' || r.signal === 'EOF') return 0;
      const keepGoing = runPartedCmd((r.line || '').trim().split(/\s+/).filter(Boolean));
      if (!keepGoing) return 0;
    }
  });

  // ---- cfdisk (full-screen TUI partition editor) ----
  map.set('cfdisk', (args, ctx) => {
    const devArg = args.find((a) => !a.startsWith('-'));
    const disk = findDisk(ctx.sys, devArg || '/dev/nvme0n1');
    if (!disk) { ctx.stderr(`cfdisk: cannot open ${devArg}: No such device\n`); return 1; }

    const draft = {
      label: disk.label && disk.label !== 'none' ? disk.label : 'gpt',
      parts: (disk.partitions || []).map((p) => ({ ...p })),
    };
    let rowIdx = 0;
    let menuIdx = 0;
    let status = 'Use ↑/↓ select partition, ←/→ select action, Enter execute, q quit.';
    let inputMode = null; // 'size' | 'type' | null
    let inputBuf = '';
    const actions = ['New', 'Delete', 'Type', 'Bootable', 'Write', 'Quit'];
    const fsChoices = ['ext4', 'btrfs', 'xfs', 'f2fs', 'vfat', 'swap', 'zfs'];

    const render = (api) => {
      const buf = api.frame();
      const cols = api.cols;
      const rows = api.rows;
      buf.text(0, 0, ` cfdisk 2.40.2 — Disk: ${disk.path} `.padEnd(cols), SGR.bgBlue + SGR.brightWhite);
      buf.text(1, 1, `Size: ${formatLsblkSize(disk.sizeBytes)}iB, ${disk.sizeBytes} bytes, Model: ${disk.model}`, SGR.white);
      buf.text(2, 1, `Label: ${draft.label.toUpperCase()}   Free space: ${formatSizeLabel(Math.max(0, disk.sizeGB - draft.parts.reduce((a, p) => a + parseSizeToGB(p.size, 0), 0)))}`, SGR.cyan);
      buf.text(4, 0, '  Device           Size     Type/FS          Mount        Boot'.padEnd(cols), SGR.reverse);

      const listLen = Math.max(1, draft.parts.length);
      rowIdx = Math.max(0, Math.min(rowIdx, listLen - 1));
      if (draft.parts.length === 0) {
        buf.text(5, 0, '  (Free space — select [ New ] and press Enter to create a partition)'.padEnd(cols), SGR.gray);
      } else {
        draft.parts.forEach((p, idx) => {
          const line = `  /dev/${p.name.padEnd(10)} ${formatLsblkSize(p.size).padStart(6)}   ${(p.fs || 'ext4').padEnd(16)} ${(p.mount || '-').padEnd(12)} ${p.bootable ? '*' : ' '}`.padEnd(cols);
          buf.text(5 + idx, 0, line, idx === rowIdx ? SGR.bgCyan + SGR.black : '');
        });
      }

      if (inputMode) {
        buf.text(rows - 3, 1, `${inputMode === 'size' ? 'New partition size (e.g. 20G, 512M): ' : 'Filesystem (ext4/btrfs/xfs/vfat/swap/zfs): '}${inputBuf}_`, SGR.yellow);
      } else {
        buf.text(rows - 3, 1, status.slice(0, cols - 2), SGR.gray);
      }

      // Action bar
      let ax = 2;
      actions.forEach((act, idx) => {
        const label = `[ ${act} ]`;
        buf.text(rows - 2, ax, label, idx === menuIdx ? SGR.bgCyan + SGR.black : SGR.white);
        ax += label.length + 2;
      });
      buf.text(rows - 1, 0, ' ↑/↓ Partition   ←/→ Action   Enter Run   w Write   q Quit '.padEnd(cols), SGR.reverse);
      api.flush();
    };

    const runAction = (act, api) => {
      if (act === 'Quit') { api.quit(0); return; }
      if (act === 'New') {
        inputMode = 'size';
        const rem = Math.max(1, Math.floor(disk.sizeGB - draft.parts.reduce((a, p) => a + parseSizeToGB(p.size, 0), 0)));
        inputBuf = `${rem}G`;
        status = 'Enter size and press Enter.';
      } else if (act === 'Delete') {
        if (draft.parts.length) {
          const [rm] = draft.parts.splice(rowIdx, 1);
          status = `Deleted /dev/${rm.name} (pending Write).`;
        }
      } else if (act === 'Type') {
        if (draft.parts[rowIdx]) {
          const cur = draft.parts[rowIdx].fs || 'ext4';
          draft.parts[rowIdx].fs = fsChoices[(fsChoices.indexOf(cur) + 1) % fsChoices.length];
          status = `Set /dev/${draft.parts[rowIdx].name} type to ${draft.parts[rowIdx].fs}.`;
        }
      } else if (act === 'Bootable') {
        if (draft.parts[rowIdx]) {
          draft.parts[rowIdx].bootable = !draft.parts[rowIdx].bootable;
          status = `Toggled bootable flag on /dev/${draft.parts[rowIdx].name}.`;
        }
      } else if (act === 'Write') {
        if (ctx.user.uid !== 0) { status = 'Permission denied: run as root to write.'; return; }
        disk.label = draft.label;
        disk.diskUuid = disk.diskUuid || makeUuid(disk.path);
        disk.partitions = draft.parts.map((p) => ({ ...p }));
        persist(ctx.sys);
        status = `Wrote ${draft.parts.length} partition(s) to ${disk.path}.`;
      }
    };

    return runTUI(ctx.tty, {
      onInit: render,
      onResize: render,
      onKey: (d, api) => {
        if (inputMode) {
          if (d === '\x1b') { inputMode = null; inputBuf = ''; render(api); return; }
          if (d === '\r') {
            const rem = Math.max(0.25, disk.sizeGB - draft.parts.reduce((a, p) => a + parseSizeToGB(p.size, 0), 0));
            const szGB = Math.min(rem, parseSizeToGB(inputBuf, rem));
            const sep = disk.transport === 'nvme' ? 'p' : '';
            const name = `${disk.name}${sep}${draft.parts.length + 1}`;
            draft.parts.push({ name, size: formatSizeLabel(szGB), fs: 'ext4', mount: '', uuid: makeUuid(`${name}:${Date.now()}`) });
            status = `Added /dev/${name} (${formatSizeLabel(szGB)}, ext4) — select Write to save.`;
            inputMode = null;
            inputBuf = '';
            render(api);
            return;
          }
          if (d === '\x7f' || d === '\b') inputBuf = inputBuf.slice(0, -1);
          else if (d.length === 1 && d >= ' ' && d <= '~') inputBuf += d;
          render(api);
          return;
        }
        if (d === 'q' || d === 'Q' || d === '\x03') { api.quit(0); return; }
        if (d === '\x1b[A') rowIdx--;
        else if (d === '\x1b[B') rowIdx++;
        else if (d === '\x1b[D') menuIdx = (menuIdx - 1 + actions.length) % actions.length;
        else if (d === '\x1b[C') menuIdx = (menuIdx + 1) % actions.length;
        else if (d === 'w' || d === 'W') runAction('Write', api);
        else if (d === 'n' || d === 'N') runAction('New', api);
        else if (d === 'd' || d === 'D') runAction('Delete', api);
        else if (d === '\r') runAction(actions[menuIdx], api);
        render(api);
      },
    });
  });

  // ---- gparted (full-screen TUI visual partition manager with pending queue) ----
  map.set('gparted', (args, ctx) => {
    const disks = ctx.sys.hardware.disks;
    let diskIdx = Math.max(0, disks.findIndex((d) => d.path === args[0] || d.name === args[0]));
    let partIdx = 0;
    let pending = []; // { label, apply: () => void }
    let status = 'Ready — changes are queued until you press [a] Apply.';
    const fsColors = {
      ext4: SGR.bgBlue + SGR.brightWhite,
      btrfs: SGR.bgGreen + SGR.black,
      xfs: SGR.bgMagenta + SGR.brightWhite,
      f2fs: SGR.bgCyan + SGR.black,
      vfat: SGR.bgYellow + SGR.black,
      swap: SGR.bgRed + SGR.brightWhite,
      zfs: SGR.bgCyan + SGR.black,
      zfs_member: SGR.bgCyan + SGR.black,
    };
    const fsList = ['ext4', 'btrfs', 'xfs', 'f2fs', 'vfat', 'swap', 'zfs'];

    const render = (api) => {
      const buf = api.frame();
      const cols = api.cols;
      const rows = api.rows;
      const d = disks[diskIdx];
      const parts = d.partitions || [];
      partIdx = Math.max(0, Math.min(partIdx, Math.max(0, parts.length - 1)));

      buf.text(0, 0, ` GParted TUI 1.6.0 — [${d.path}] ${d.model} (${formatLsblkSize(d.sizeBytes)})   Tab: switch disk `.padEnd(cols), SGR.bgBlue + SGR.brightWhite);

      // Visual proportional partition bar
      const barW = Math.max(20, cols - 4);
      let bx = 2;
      let usedW = 0;
      buf.text(2, 2, '┌' + '─'.repeat(barW - 2) + '┐', SGR.gray);
      buf.text(3, 2, '│', SGR.gray);
      buf.text(3, 2 + barW - 1, '│', SGR.gray);
      buf.text(4, 2, '└' + '─'.repeat(barW - 2) + '┘', SGR.gray);
      let cx = 3;
      const innerW = barW - 2;
      parts.forEach((p, idx) => {
        const segW = Math.max(4, Math.min(innerW - usedW, Math.round((parseSizeToGB(p.size, 1) / Math.max(1, d.sizeGB)) * innerW)));
        if (segW <= 0) return;
        const txt = `${p.name}(${p.fs || '?'})`.slice(0, segW).padEnd(segW);
        const st = idx === partIdx ? SGR.bold + (fsColors[p.fs] || SGR.reverse) : (fsColors[p.fs] || SGR.bgGray + SGR.white);
        buf.text(3, cx, txt, st);
        cx += segW;
        usedW += segW;
      });
      if (usedW < innerW) {
        buf.text(3, cx, ' unallocated '.slice(0, innerW - usedW).padEnd(innerW - usedW), SGR.bgBlack + SGR.gray);
      }

      // Partition table
      buf.text(6, 0, '  Partition        File System   Label        Size     Mount Point      Flags'.padEnd(cols), SGR.reverse);
      if (parts.length === 0) {
        buf.text(7, 2, '(unallocated disk space — press n to queue a new partition)', SGR.gray);
      } else {
        parts.forEach((p, idx) => {
          const line = `  /dev/${p.name.padEnd(10)} ${(p.fs || 'raw').padEnd(13)} ${(p.label || '-').padEnd(12)} ${formatLsblkSize(p.size).padStart(6)}   ${(p.mount || '-').padEnd(16)} ${p.encrypted ? 'luks2' : (p.bootable ? 'boot' : '')}`.padEnd(cols);
          buf.text(7 + idx, 0, line, idx === partIdx ? SGR.bgCyan + SGR.black : '');
        });
      }

      // Pending operations panel
      const pendRow = Math.max(12, rows - 6);
      buf.text(pendRow, 0, ` Pending operations: ${pending.length} `.padEnd(cols), pending.length ? SGR.bgYellow + SGR.black : SGR.gray);
      pending.slice(0, 3).forEach((op, idx) => {
        buf.text(pendRow + 1 + idx, 2, `* ${op.label}`.slice(0, cols - 4), SGR.yellow);
      });

      buf.text(rows - 2, 1, status.slice(0, cols - 2), SGR.brightGreen);
      buf.text(rows - 1, 0, ' Tab Disk  ↑/↓ Select  n New  d Delete  f Format FS  a Apply  u Undo  q Quit '.padEnd(cols), SGR.bgCyan + SGR.black);
      api.flush();
    };

    return runTUI(ctx.tty, {
      onInit: render,
      onResize: render,
      onKey: (key, api) => {
        const d = disks[diskIdx];
        if (key === 'q' || key === 'Q' || key === '\x03') { api.quit(0); return; }
        if (key === '\t' || key === ']' || key === '[') {
          diskIdx = (diskIdx + (key === '[' ? disks.length - 1 : 1)) % disks.length;
          partIdx = 0;
          status = `Selected ${disks[diskIdx].path}`;
        } else if (key === '\x1b[A' || key === 'k') partIdx--;
        else if (key === '\x1b[B' || key === 'j') partIdx++;
        else if (key === 'n') {
          const rem = Math.max(1, Math.floor(d.sizeGB - (d.partitions || []).reduce((a, p) => a + parseSizeToGB(p.size, 0), 0)));
          const sz = Math.min(rem, 16);
          pending.push({
            label: `Create ${sz}G ext4 partition on ${d.path}`,
            apply: () => {
              d.label = d.label && d.label !== 'none' ? d.label : 'gpt';
              const name = nextPartName(d);
              d.partitions.push({ name, size: `${sz}G`, fs: 'ext4', mount: '', uuid: makeUuid(`${name}:${Date.now()}`) });
            },
          });
          status = `Queued: create ${sz}G ext4 on ${d.path}`;
        } else if (key === 'd') {
          const target = (d.partitions || [])[partIdx];
          if (target) {
            pending.push({
              label: `Delete /dev/${target.name}`,
              apply: () => {
                const i = d.partitions.findIndex((p) => p.name === target.name);
                if (i >= 0) d.partitions.splice(i, 1);
              },
            });
            status = `Queued: delete /dev/${target.name}`;
          }
        } else if (key === 'f') {
          const target = (d.partitions || [])[partIdx];
          if (target) {
            const nextFs = fsList[(fsList.indexOf(target.fs || 'ext4') + 1) % fsList.length];
            pending.push({
              label: `Format /dev/${target.name} as ${nextFs}`,
              apply: () => {
                target.fs = nextFs;
                target.uuid = nextFs === 'vfat' ? makeFatSerial(`${target.name}:${Date.now()}`) : makeUuid(`${target.name}:${Date.now()}`);
              },
            });
            status = `Queued: format /dev/${target.name} as ${nextFs}`;
          }
        } else if (key === 'u') {
          pending.pop();
          status = 'Removed last queued operation.';
        } else if (key === 'a') {
          if (ctx.user.uid !== 0) { status = 'Permission denied: run as root to apply.'; }
          else if (!pending.length) { status = 'No pending operations to apply.'; }
          else {
            const count = pending.length;
            for (const op of pending) op.apply();
            pending = [];
            persist(ctx.sys);
            status = `Applied ${count} operation(s) successfully!`;
          }
        }
        render(api);
      },
    });
  });

  // ---- top (live diff-based TUI + -b -n 1 batch mode) ----
  map.set('top', (args, ctx) => {
    const batch = args.includes('-b');
    const formatBatch = () => {
      const snap = ctx.sys.procs.getSnapshot(ctx.sys);
      const upSec = Math.max(1, Math.floor((Date.now() - ctx.sys.bootTime) / 1000));
      const lines = [
        `top - ${new Date().toTimeString().slice(0, 8)} up ${Math.floor(upSec / 60)} min,  1 user,  load average: ${snap.loadAvg.map((x) => x.toFixed(2)).join(', ')}`,
        `Tasks: ${String(snap.tasks).padStart(3)} total, ${String(snap.running).padStart(3)} running`,
        `%Cpu(s): ${snap.cpuPct.toFixed(1).padStart(5)} us, ${(100 - snap.cpuPct).toFixed(1).padStart(5)} id`,
        `MiB Mem : ${(snap.totalMemKB / 1024).toFixed(1)} total, ${(snap.freeKB / 1024).toFixed(1)} free, ${(snap.usedMemKB / 1024).toFixed(1)} used`,
        `MiB Swap: ${(snap.swapTotalKB / 1024).toFixed(1)} total, ${(snap.swapFreeKB / 1024).toFixed(1)} free, ${(snap.swapUsedKB / 1024).toFixed(1)} used`,
        '',
        '  PID USER      PR  NI    RES  S  %CPU  %MEM COMMAND',
      ];
      const procs = [...ctx.sys.procs.list()].sort((a, b) => b.cpu - a.cpu);
      for (const p of procs) {
        const memPct = ((p.memKB / Math.max(1, snap.totalMemKB)) * 100).toFixed(1);
        lines.push(`${String(p.pid).padStart(5)} ${p.user.slice(0, 8).padEnd(8)}  20   0 ${String(Math.round(p.memKB / 1024)).padStart(5)}M  ${p.state} ${p.cpu.toFixed(1).padStart(5)} ${memPct.padStart(5)} ${p.cmd}`);
      }
      return lines;
    };

    if (batch || !ctx.interactive) {
      if (ctx.sys.procs.tick) ctx.sys.procs.tick(ctx.sys);
      ctx.stdout(formatBatch().join('\n') + '\n');
      return 0;
    }

    const render = (api) => {
      const buf = api.frame();
      const lines = formatBatch();
      lines.forEach((ln, idx) => {
        if (idx >= api.rows - 1) return;
        const st = idx === 6 ? SGR.reverse : idx === 0 ? SGR.bold + SGR.brightWhite : '';
        buf.text(idx, 0, ln.slice(0, api.cols).padEnd(idx === 6 ? api.cols : 0), st);
      });
      buf.text(api.rows - 1, 0, ' top — press q or Ctrl+C to quit '.padEnd(api.cols), SGR.bgCyan + SGR.black);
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
