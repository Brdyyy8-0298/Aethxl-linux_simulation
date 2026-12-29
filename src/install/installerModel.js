// VM-spec-driven installer timing & variation model.
// Each phase has its own real hardware bottleneck, per-file/package varied sizes,
// random jitter, disk cache burst/cliff, network dips/retries, and low-RAM swapping.
// Pure and deterministic when given a seed so unit tests and comparisons are reproducible.

import { computeCompileEstimate, getNetworkProfile, getIoCacheFactor, getSimSpeedDivisor, formatCompileDuration } from '../vm/presets.js';
import { RECIPES } from '../eth/recipes.js';

export function createRng(seed = Date.now()) {
  let s = (Number(seed) >>> 0) || 0x1337c0de;
  return () => {
    // Mulberry32 PRNG
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function formatSpeedMBps(mbps) {
  const v = Math.max(0, Number(mbps) || 0);
  if (v >= 1000) return `${(v / 1000).toFixed(2)} GB/s`;
  if (v >= 10) return `${v.toFixed(1)} MB/s`;
  if (v >= 1) return `${v.toFixed(2)} MB/s`;
  return `${(v * 1024).toFixed(0)} KB/s`;
}

export function formatClockMMSS(sec) {
  const s = Math.max(0, Math.round(sec));
  if (s >= 3600) {
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    return `${h}h${String(m).padStart(2, '0')}m`;
  }
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}:${String(rem).padStart(2, '0')}`;
}

export function formatProgressBar({ done, total, speedMBps, elapsedSec, etaSec, label = '', width = 20 }) {
  const ratio = total > 0 ? Math.max(0, Math.min(1, done / total)) : 1;
  const filled = Math.round(ratio * width);
  const bar = '█'.repeat(filled) + '░'.repeat(Math.max(0, width - filled));
  const pct = `${Math.round(ratio * 100)}%`.padStart(4, ' ');
  const spd = formatSpeedMBps(speedMBps).padStart(10, ' ');
  const el = formatClockMMSS(elapsedSec);
  const eta = ratio >= 1 ? '0:00' : formatClockMMSS(etaSec);
  const tail = label ? `  ${label}` : '';
  return `[${bar}] ${pct}  ${spd}  el ${el}  ETA ${eta}${tail}`;
}

// Compute effective disk cache burst / cliff multiplier as cumulative writes progress
export function diskCacheMultiplier(progressRatio, diskType = 'ssd', ioCache = 'writeback') {
  const cacheFactor = getIoCacheFactor(ioCache); // writeback 0.94 (faster), directsync 1.32 (slower)
  const typeBurst = diskType === 'nvme' ? 1.28 : diskType === 'ssd' ? 1.35 : 1.18;
  const typeSustained = diskType === 'nvme' ? 0.88 : diskType === 'ssd' ? 0.62 : 0.68;
  let mult;
  if (progressRatio < 0.22) {
    // Warm SLC / page-cache burst
    mult = typeBurst;
  } else if (progressRatio < 0.40) {
    // Cache saturation drop-off
    const t = (progressRatio - 0.22) / 0.18;
    mult = typeBurst - (typeBurst - typeSustained) * t;
  } else {
    // Sustained steady-state write speed
    mult = typeSustained;
  }
  return mult / cacheFactor;
}

function getRecipe(name) {
  return RECIPES.find((r) => r.name === name) || { name, sizeKB: 1800, work: 4 };
}

function getFsOverhead(fsType) {
  if (fsType === 'zfs') return 1.55;
  if (fsType === 'btrfs') return 1.25;
  if (fsType === 'bcachefs') return 1.35;
  if (fsType === 'xfs') return 1.12;
  if (fsType === 'f2fs') return 1.18;
  return 1.0; // ext4
}

function getDiskTypeMkfsMult(diskType) {
  if (diskType === 'hdd') return 2.4;
  if (diskType === 'ssd') return 1.15;
  return 0.72; // nvme
}

// Compute realistic root disk metadata size scaling (smooth curve so 4 TB doesn't hang forever)
function parseSizeGB(sizeStr, fallbackGB = 64) {
  const m = /^(\d+(?:\.\d+)?)([KMGTP]?)/i.exec(String(sizeStr || ''));
  if (!m) return fallbackGB;
  const val = parseFloat(m[1]);
  const u = m[2].toUpperCase();
  if (u === 'T') return val * 1024;
  if (u === 'M') return Math.max(0.05, val / 1024);
  if (u === 'K') return Math.max(0.001, val / (1024 * 1024));
  return val;
}

/**
 * Build the complete VM-spec-driven installer execution plan with per-step chunks.
 * Every chunk carries its exact simulated duration (simSec), sizeMB, effective speedMBps,
 * variation events (retries, cache cliff, small-file penalty, swap thrashing), and log lines.
 */
export function buildInstallerPlan(sys, cfg, { parts = [], pkgList = [], seed = 42 } = {}) {
  const rng = createRng(seed);
  const jitter = (low = 0.82, high = 1.18) => low + rng() * (high - low);

  const hw = sys.hardware || {};
  const cpu = hw.cpu || { cores: 4, threads: 8, baseMhz: 3300, boostMhz: 4600, cacheKB: 16384 };
  const memMB = Math.max(8, Number(hw.memory?.totalMB) || 8192);
  const diskObj = hw.disks?.find((d) => d.path === cfg.disk) || hw.disks?.[0] || {
    type: 'ssd', transport: 'ssd', sizeGB: 64, readMBps: 500, writeMBps: 450, iops: 80000,
  };
  const diskType = diskObj.transport || diskObj.type || 'ssd';
  const readMBps = Math.max(1, Number(diskObj.readMBps) || 500);
  const writeMBps = Math.max(1, Number(diskObj.writeMBps) || 400);
  const iops = Math.max(10, Number(diskObj.iops) || 50000);
  const ioCache = hw.ioOptions?.cache || 'writeback';
  const net = hw.netProfile || getNetworkProfile(sys.vm || {});
  const effMhz = Math.max(100, (Number(cpu.baseMhz) || 3000) * 0.45 + (Number(cpu.boostMhz) || 3500) * 0.55);
  const cores = Math.max(1, Number(cpu.cores) || 4);
  const threads = Math.max(cores, Number(cpu.threads) || cores);
  const singleCoreFactor = effMhz / 3600;
  const speedMode = sys.simSpeed || sys.vm?.speedMode || 'realistic';
  const divisor = getSimSpeedDivisor(speedMode);

  const rootPart = parts.find((p) => p.mount === '/') || parts[parts.length - 1] || { size: `${diskObj.sizeGB || 64}G`, fs: cfg.fsType || 'ext4', name: 'sda2' };
  const efiPart = parts.find((p) => p.mount === '/boot/efi');
  const swapPart = parts.find((p) => p.fs === 'swap' || p.mount === '[SWAP]');
  const rootGB = Math.max(0.04, parseSizeGB(rootPart.size, diskObj.sizeGB || 64));

  const swapPressure = memMB < 192 ? 4.2 : memMB < 384 ? 3.1 : memMB < 768 ? 1.85 : memMB < 1536 ? 1.25 : 1.0;

  // ── 1. PARTITIONING (Bottleneck: Disk IOPS, short) ──
  const iopsScale = Math.pow(80000 / iops, 0.28); // HDD 100 IOPS -> ~6.5x, NVMe 500k -> ~0.6x
  const partChunks = [];
  const addPartChunk = (label, baseOps, outLines = []) => {
    const j = jitter(0.84, 1.22);
    const simSec = Math.max(0.06, baseOps * 0.08 * iopsScale * j);
    const sizeMB = Math.max(0.05, Number((baseOps * 0.04).toFixed(2)));
    partChunks.push({ label, cmd: label, sizeMB, simSec, speedMBps: sizeMB / simSec, outLines, events: [] });
  };
  addPartChunk(`wipefs -a ${cfg.disk}`, 2.4, [
    `${cfg.disk}: 8 bytes were erased at offset 0x00000200 (gpt): 45 46 49 20 50 41 52 54`,
    `${cfg.disk}: 2 bytes were erased at offset 0x000001fe (PMBR): 55 aa`,
  ]);
  const labelType = cfg.firmware === 'uefi' ? 'gpt' : 'msdos';
  addPartChunk(`parted -s ${cfg.disk} mklabel ${labelType}`, 3.0, [
    `Information: Creating new ${labelType.toUpperCase()} disklabel on ${cfg.disk} (${diskObj.model || diskType})`,
  ]);
  parts.forEach((p, idx) => {
    addPartChunk(`parted -s ${cfg.disk} mkpart primary ${p.fs === 'vfat' ? 'fat32' : p.fs} (${p.size})`, 1.8 + idx * 0.35, [
      `Created partition ${idx + 1}: /dev/${p.name} (${p.size}, ${p.fs}, mount=${p.mount || 'none'})`,
    ]);
  });
  addPartChunk(`partprobe ${cfg.disk}`, 1.5, [
    `Kernel reread partition table on ${cfg.disk}: ${parts.length} partition(s)`,
  ]);
  if (cfg.encryption === 'luks2') {
    const luksSec = Math.max(0.6, (2.2 / singleCoreFactor) * swapPressure * jitter(0.9, 1.15));
    partChunks.push({
      label: `cryptsetup luksFormat ${rootPart.name}`,
      cmd: `cryptsetup luksFormat --type luks2 --cipher aes-xts-plain64 --key-size 512 /dev/${rootPart.name}`,
      sizeMB: 16,
      simSec: luksSec,
      speedMBps: 16 / luksSec,
      outLines: ['Creating LUKS2 header...', 'Keyslot 0 created (argon2id, 64 MiB memory).', 'Command successful.'],
      events: swapPressure > 1.5 ? ['[swap] argon2id memory pressure increased latency'] : [],
    });
  }

  // ── 2. MKFS (Bottleneck: Disk type & size) ──
  const fsOverhead = getFsOverhead(cfg.fsType);
  const typeMkfsMult = getDiskTypeMkfsMult(diskType);
  // Larger disks take more inode/group-table initialization time (log + sublinear curve)
  const sizeScale = 0.55 + Math.log2(Math.max(1, rootGB + 1)) * 0.38 + Math.pow(rootGB, 0.22) * 0.22;
  const mkfsChunks = [];
  if (efiPart) {
    const efiMB = 512;
    const efiWrite = Math.max(8, writeMBps * diskCacheMultiplier(0.1, diskType, ioCache));
    const simSec = Math.max(0.12, (0.38 * typeMkfsMult + (efiMB / efiWrite) * 0.12) * jitter(0.85, 1.2));
    mkfsChunks.push({
      label: `mkfs.vfat /dev/${efiPart.name} (512M)`,
      cmd: `mkfs.vfat -F32 -n EFI /dev/${efiPart.name}`,
      sizeMB: 12,
      simSec,
      speedMBps: 12 / simSec,
      outLines: ['mkfs.fat 4.2', 'Label: EFI  Cluster size: 4096 bytes'],
      events: [],
    });
  }
  // Split root mkfs into 4 metadata stages showing cache burst -> slowdown
  const rootMetaMB = Math.max(8, Number((18 * sizeScale * fsOverhead).toFixed(1)));
  const mkfsStageNames = cfg.fsType === 'zfs'
    ? ['Creating vdev labels', 'Allocating metaslab array', 'Writing uberblock rings', 'Creating dataset rpool/ROOT/aethxl']
    : [`Allocating block groups (${rootGB.toFixed(0)}G)`, 'Zeroing inode tables', 'Creating journal / trees', 'Writing backup superblocks'];
  mkfsStageNames.forEach((stageName, i) => {
    const ratio = i / mkfsStageNames.length;
    const cacheMult = diskCacheMultiplier(ratio, diskType, ioCache);
    const stageMB = rootMetaMB / mkfsStageNames.length;
    const effWrite = Math.max(2, (writeMBps * 0.55) * cacheMult * jitter(0.76, 1.24));
    const simSec = Math.max(0.12, ((stageMB / effWrite) * 3.8 + 0.28 * typeMkfsMult * sizeScale * fsOverhead * 0.35) * jitter(0.85, 1.22));
    const events = [];
    if (i === 0 && diskType !== 'hdd') events.push('write-cache burst active');
    if (i === 2 && diskType !== 'nvme') events.push('cache saturated — steady-state writes');
    mkfsChunks.push({
      label: `${stageName}`,
      cmd: i === 0 ? `mkfs.${cfg.fsType} -f -L AETHXL /dev/${rootPart.name}` : null,
      sizeMB: stageMB,
      simSec,
      speedMBps: stageMB / simSec,
      outLines: [stageName + ': done'],
      events,
    });
  });
  if (cfg.swapType === 'swap' && swapPart) {
    const swapGB = parseSizeGB(swapPart.size, 2);
    const simSec = Math.max(0.1, (0.25 + swapGB * 0.08) * typeMkfsMult * jitter(0.85, 1.2));
    mkfsChunks.push({
      label: `mkswap /dev/${swapPart.name} (${swapPart.size})`,
      cmd: `mkswap -L SWAP /dev/${swapPart.name} && swapon /dev/${swapPart.name}`,
      sizeMB: 6,
      simSec,
      speedMBps: 6 / simSec,
      outLines: [`Setting up swapspace version 1, size = ${swapPart.size}`],
      events: [],
    });
  } else if (cfg.swapType === 'zram' && Number(cfg.swapMB) > 0) {
    const simSec = Math.max(0.08, (0.28 / singleCoreFactor) * jitter(0.85, 1.15));
    mkfsChunks.push({
      label: `zramctl /dev/zram0 (${cfg.swapMB}M)`,
      cmd: `zramctl /dev/zram0 --algorithm zstd --size ${cfg.swapMB}M && swapon -p 100 /dev/zram0`,
      sizeMB: 4,
      simSec,
      speedMBps: 4 / simSec,
      outLines: [`/dev/zram0 configured: algo=zstd size=${cfg.swapMB}MiB`],
      events: [],
    });
  }

  // ── 3. DOWNLOADING (Bottleneck: Network speed, latency, packet loss + dips & retries) ──
  const dlManifest = [
    { name: 'aethxl-rootfs-2.4.0.tar.xz', sizeMB: 286 },
    { name: 'linux-6.18.4-lts.tar.xz', sizeMB: 138 },
    ...pkgList.map((p) => {
      const rec = getRecipe(p);
      return { name: `${rec.name}-${rec.version || '1.0'}.tar.xz`, sizeMB: Math.max(0.4, Number(((rec.sizeKB || 1500) / 1024).toFixed(2))) };
    }),
  ];
  const baseDownMBps = net.online ? Math.max(0.05, net.maxDownMBps) : 0.05;
  const rttSec = Math.max(0.002, (Number(net.latencyMs) || 14) / 1000);
  const lossPct = Math.max(0, Math.min(99, Number(net.lossPct) || 0));
  const dlChunks = [];
  dlManifest.forEach((art, i) => {
    const wave = 1 + 0.24 * Math.sin(i * 1.35 + seed * 0.1);
    const dip = rng() < 0.22 ? (0.45 + rng() * 0.3) : 1.0;
    const j = jitter(0.78, 1.18);
    // Split larger tarballs subtly via packet-loss retransmit simulation
    const expectedRetries = Math.round((lossPct / 100) * Math.max(1, art.sizeMB / 28) * (0.6 + rng() * 1.1));
    const retrySec = expectedRetries * (rttSec * 4.5 + Math.min(0.6, (2.0 / baseDownMBps) * 0.25));
    // Handshake + TCP slow-start overhead scaled by latency
    const handshakeSec = rttSec * (2.8 + (art.sizeMB < 5 ? 1.5 : 3.2));
    const effMBps = Math.max(0.02, baseDownMBps * wave * dip * j);
    const xferSec = art.sizeMB / effMBps;
    const simSec = Math.max(0.025, handshakeSec + xferSec + retrySec);
    const events = [];
    if (dip < 0.9) events.push(`bandwidth dip (${Math.round(dip * 100)}%)`);
    if (expectedRetries > 0) events.push(`${expectedRetries} TCP retry(s) — ${lossPct}% loss`);
    dlChunks.push({
      label: `fetch ${art.name}`,
      cmd: i === 0 ? `eth fetch --mirror ${cfg.mirror} (${dlManifest.length} archives)` : null,
      sizeMB: art.sizeMB,
      simSec,
      speedMBps: art.sizeMB / simSec,
      retries: expectedRetries,
      outLines: [
        `GET ${art.name} (${art.sizeMB.toFixed(1)} MB) -> ${formatSpeedMBps(art.sizeMB / simSec)}${expectedRetries ? ` [${expectedRetries} retry]` : ''}`,
      ],
      events,
    });
  });

  // ── 4. CHECKSUM & UNPACKING (Bottleneck: CPU + disk write + many small files << one big file!) ──
  const unpackSpecs = [
    { dir: './sha256sum (verify rootfs + packages)', sizeMB: 424, files: 0, kind: 'checksum' },
    { dir: './bin/ (large static binaries)', sizeMB: 38, files: 165, kind: 'unpack' },
    { dir: './lib/ (large shared libraries)', sizeMB: 112, files: 190, kind: 'unpack' },
    { dir: './usr/lib/ (shared objects)', sizeMB: 96, files: 540, kind: 'unpack' },
    { dir: './usr/bin/ (CLI utilities)', sizeMB: 52, files: 1240, kind: 'unpack' },
    { dir: './usr/include/ (many tiny headers)', sizeMB: 28, files: 4680, kind: 'unpack' },
    { dir: './usr/share/ (thousands of small files)', sizeMB: 44, files: 10850, kind: 'unpack' },
    { dir: './etc/ & ./var/ (config trees)', sizeMB: 14, files: 920, kind: 'unpack' },
  ];
  const unpackChunks = [];
  let cumWrite = 0;
  const totalUnpackMB = unpackSpecs.filter((u) => u.kind === 'unpack').reduce((s, u) => s + u.sizeMB, 0);
  unpackSpecs.forEach((u) => {
    if (u.kind === 'checksum') {
      // SHA256 hashing rate: ~380 MB/s per GHz * mild multi-core scaling, bounded by disk read
      const shaRate = Math.min(readMBps * 1.15, (280 + effMhz * 0.14) * (1 + Math.min(cores - 1, 6) * 0.22));
      const simSec = Math.max(0.08, (u.sizeMB / Math.max(15, shaRate)) * jitter(0.88, 1.14));
      unpackChunks.push({
        label: u.dir,
        cmd: 'sha256sum -c /run/media/SHA256SUMS',
        sizeMB: u.sizeMB,
        files: 0,
        simSec,
        speedMBps: u.sizeMB / simSec,
        outLines: ['aethxl-rootfs-2.4.0.tar.xz: OK', 'linux-6.18.4-lts.tar.xz: OK'],
        events: [],
      });
      return;
    }
    const progressRatio = cumWrite / Math.max(1, totalUnpackMB);
    cumWrite += u.sizeMB;
    const cacheMult = diskCacheMultiplier(progressRatio, diskType, ioCache);
    // Throughput component: CPU decompression + cached disk write
    const decompRate = Math.max(18, 95 * singleCoreFactor * (1 + Math.min(threads - 1, 8) * 0.12));
    const diskWriteRate = Math.max(2, writeMBps * cacheMult);
    const bulkMBps = Math.min(decompRate, diskWriteRate) * jitter(0.8, 1.2);
    const bulkSec = u.sizeMB / Math.max(1, bulkMBps);
    // Small-file metadata penalty: each file needs inode alloc + dentry + fsync overhead
    const effMetaIOPS = Math.max(20, iops * (diskType === 'hdd' ? 0.55 : diskType === 'ssd' ? 0.08 : 0.035));
    // CPU syscall overhead per file also matters
    const cpuFileCostSec = u.files / (2600 * singleCoreFactor * (1 + Math.min(cores - 1, 4) * 0.15));
    const diskFileCostSec = u.files / Math.max(15, effMetaIOPS);
    const smallFileSec = (cpuFileCostSec + diskFileCostSec) * jitter(0.82, 1.25);
    const simSec = Math.max(0.08, bulkSec + smallFileSec);
    const effMBps = u.sizeMB / simSec;
    const events = [];
    if (progressRatio < 0.22) events.push('disk cache burst');
    else if (progressRatio >= 0.40 && diskType !== 'nvme') events.push('cache cliff — sustained writes');
    if (u.files >= 2500) events.push(`small-file metadata overhead (${u.files} files)`);
    unpackChunks.push({
      label: u.dir,
      cmd: u.dir.startsWith('./bin/') ? 'tar -xJpf /run/media/aethxl-rootfs-2.4.0.tar.xz -C /mnt' : null,
      sizeMB: u.sizeMB,
      files: u.files,
      simSec,
      speedMBps: effMBps,
      outLines: [`${u.dir} — ${u.files} files (${u.sizeMB} MB @ ${formatSpeedMBps(effMBps)})`],
      events,
    });
  });

  // ── 5. COMPILING (Bottleneck: cores, threads/Amdahl, clock, RAM swapping) ──
  const jobsMatch = String(cfg.makeFlags || '').match(/-j(\d+)/);
  const reqJobs = jobsMatch ? Math.max(1, Number(jobsMatch[1])) : threads;
  const kernelScale = cfg.kernelProfile === 'minimal' ? 0.55 : cfg.kernelProfile === 'full' ? 1.35 : 0.9;
  const compileTargets = [
    { name: `linux-6.18.4-lts (${cfg.kernelProfile})`, work: Math.round(520 * kernelScale), sizeMB: 148 },
    ...pkgList.map((name) => {
      const rec = getRecipe(name);
      return { name: `${rec.name}-${rec.version || '1.0'}`, work: Math.max(1, rec.work || 3), sizeMB: Math.max(0.8, Number(((rec.sizeKB || 1500) / 1024).toFixed(1))) };
    }),
  ];
  const compileChunks = [];
  let swappedOnce = false;
  compileTargets.forEach((tgt, i) => {
    const est = computeCompileEstimate({ work: tgt.work }, hw, Math.min(reqJobs, threads), diskObj);
    const j = jitter(0.85, 1.18);
    // Low-RAM jitter spike simulating kswapd page reclaim pauses
    const swapSpike = est.ramFactor > 1.5 && (rng() < 0.45 || !swappedOnce) ? (1.12 + rng() * 0.25) : 1.0;
    const simSec = Math.max(0.2, est.totalSec * j * swapSpike);
    const events = [];
    if (est.ramFactor > 1.5) {
      swappedOnce = true;
      events.push(`swapping (${est.ramFactor}x RAM penalty, kswapd0 active)`);
    }
    compileChunks.push({
      label: `compile ${tgt.name}`,
      cmd: i === 0 ? `chroot /mnt make -C /usr/src/linux ${cfg.makeFlags} bzImage modules` : (i === 1 ? `chroot /mnt eth pull --yes ${cfg.makeFlags} ${pkgList.join(' ')}` : null),
      sizeMB: tgt.sizeMB,
      work: tgt.work,
      simSec,
      speedMBps: tgt.sizeMB / simSec,
      ramFactor: est.ramFactor,
      swapping: est.ramFactor > 1.5,
      outLines: [
        `[${i + 1}/${compileTargets.length}] Built ${tgt.name} (work=${tgt.work}, -j${est.usedJobs})${est.ramFactor > 1.5 ? ' [SWAPPED]' : ''}`,
      ],
      events,
    });
  });

  // ── 6. BOOTLOADER & INITRAMFS (Bottleneck: CPU + disk) ──
  const initramfsMB = cfg.fsType === 'zfs' ? 68 : cfg.encryption === 'luks2' ? 58 : 44;
  const zstdRateMBps = Math.max(6, (38 * singleCoreFactor * (1 + Math.min(cores - 1, 6) * 0.24)));
  const initramfsSimSec = Math.max(0.18, (initramfsMB / zstdRateMBps + initramfsMB / Math.max(4, writeMBps * 0.7) + 450 / Math.max(40, iops)) * jitter(0.86, 1.18));
  const blInstallSec = Math.max(0.15, (0.65 / singleCoreFactor + 18 / Math.max(4, writeMBps * 0.5) + 160 / Math.max(40, iops)) * jitter(0.85, 1.2));
  const bootChunks = [
    {
      label: `mkinitramfs (${initramfsMB}M zstd)`,
      cmd: `chroot /mnt mkinitramfs -k 6.18.4-lts -o /boot/initramfs-6.18-lts.img`,
      sizeMB: initramfsMB,
      simSec: initramfsSimSec,
      speedMBps: initramfsMB / initramfsSimSec,
      outLines: [`Compressed initramfs (${initramfsMB} MiB zstd) -> /boot/initramfs-6.18-lts.img`],
      events: [],
    },
    {
      label: `install bootloader (${cfg.bootloader})`,
      cmd: `install-bootloader ${cfg.bootloader} (${(cfg.firmware || 'uefi').toUpperCase()})`,
      sizeMB: 18,
      simSec: blInstallSec,
      speedMBps: 18 / blInstallSec,
      outLines: [`Installed ${cfg.bootloader} and wrote configuration.`],
      events: [],
    },
  ];

  const summarize = (id, title, bottleneck, chunks) => {
    const totalSimSec = Number(chunks.reduce((s, c) => s + c.simSec, 0).toFixed(2));
    const totalMB = Number(chunks.reduce((s, c) => s + (c.sizeMB || 0), 0).toFixed(2));
    const speeds = chunks.map((c) => c.speedMBps).filter((v) => Number.isFinite(v) && v > 0);
    const minMBps = speeds.length ? Math.min(...speeds) : 0;
    const maxMBps = speeds.length ? Math.max(...speeds) : 0;
    const avgMBps = totalSimSec > 0 ? totalMB / totalSimSec : 0;
    const eventCount = chunks.reduce((s, c) => s + (c.events?.length || 0), 0);
    return { id, title, bottleneck, chunks, totalSimSec, totalMB, avgMBps, minMBps, maxMBps, eventCount };
  };

  const steps = [
    summarize('partitioning', 'Partitioning', 'Disk IOPS', partChunks),
    summarize('mkfs', 'Format (mkfs)', `Disk type/size (${diskType}, ${rootGB.toFixed(0)}G)`, mkfsChunks),
    summarize('downloading', 'Downloading', `Net (${net.speedLabel}, ${net.latencyMs}ms, ${lossPct}% loss)`, dlChunks),
    summarize('checksum_unpack', 'Checksum & Unpack', `CPU + disk write + small files`, unpackChunks),
    summarize('compiling', 'Compiling', `CPU (${cores}C/${threads}T @ ${(effMhz / 1000).toFixed(2)}GHz) + RAM`, compileChunks),
    summarize('bootloader_initramfs', 'Bootloader & Initramfs', 'CPU + disk write/IOPS', bootChunks),
  ];

  const totalSimSec = Number(steps.reduce((s, st) => s + st.totalSimSec, 0).toFixed(2));
  return {
    vmName: sys.vm?.name || sys.hostname || 'vm',
    speedMode,
    divisor,
    totalSimSec,
    totalFormatted: formatCompileDuration(totalSimSec),
    steps,
  };
}

/**
 * Convert a step's simulated duration into smooth animation wall-clock milliseconds,
 * scaled by speedMode (Realistic 1x, Fast 10x, Instant), preserving relative variation
 * and never hanging the browser tab for hours during a realistic install.
 */
export function chunkWallMs(simSec, speedMode = 'realistic', totalStepSimSec = 10) {
  const div = getSimSpeedDivisor(speedMode);
  if (!Number.isFinite(div)) return 0; // Instant mode
  // In Realistic/Fast, compress very long multi-minute builds smoothly so the user sees
  // live progress & obvious weak-vs-strong differences without waiting 26 hours.
  // Realistic: base target scale ~10x slower than Fast (10x).
  const rawMs = (simSec * 1000) / div;
  const maxStepMs = speedMode === 'fast' ? 2800 : 12000;
  if (totalStepSimSec * (1000 / div) > maxStepMs) {
    // Logarithmic/proportional compression preserves chunk-by-chunk variation strictly!
    const ratio = simSec / Math.max(0.01, totalStepSimSec);
    return Math.max(speedMode === 'fast' ? 12 : 40, Math.round(ratio * maxStepMs));
  }
  return Math.max(speedMode === 'fast' ? 8 : 30, Math.round(rawMs));
}

export function formatTimingTable(plan) {
  const lines = [
    `Step                     Bottleneck                             Sim Time    Avg Rate     Min..Max`,
    `────────────────────────────────────────────────────────────────────────────────────────────────────────`,
  ];
  for (const st of plan.steps) {
    const nm = st.title.padEnd(23).slice(0, 23);
    const bn = st.bottleneck.padEnd(37).slice(0, 37);
    const tm = formatCompileDuration(st.totalSimSec).padStart(9);
    const avg = formatSpeedMBps(st.avgMBps).padStart(10);
    const range = `${formatSpeedMBps(st.minMBps)}..${formatSpeedMBps(st.maxMBps)}`;
    lines.push(`${nm}  ${bn}  ${tm}  ${avg}   ${range}`);
  }
  lines.push(`────────────────────────────────────────────────────────────────────────────────────────────────────────`);
  lines.push(`TOTAL (simulated @ 1x)   Mode: ${plan.speedMode.padEnd(10)}                     ${formatCompileDuration(plan.totalSimSec).padStart(9)}`);
  return lines;
}
