// Unit parsing, formatting, field validation, warning checks, and JSON export/import for Aethxl VM Manager.
// Allows arbitrary tiny or huge values (e.g. 64 MB RAM, 4 TB disks) without allocating real memory.

export const KB = 1024;
export const MB = 1024 ** 2;
export const GB = 1024 ** 3;
export const TB = 1024 ** 4;

export function parseByteSize(raw, defaultUnit = 'GB') {
  const s = String(raw ?? '').trim();
  if (!s) return { ok: false, error: 'Value cannot be empty. Example: 500 MB, 32 GB, or 4 TB.' };
  const m = s.match(/^([0-9]+(?:\.[0-9]+)?)\s*([a-zA-Z]*)$/);
  if (!m) return { ok: false, error: `Invalid size "${s}". Use a positive number with unit (MB, GB, TB).` };
  const n = Number(m[1]);
  if (!Number.isFinite(n) || n <= 0) return { ok: false, error: 'Size must be greater than 0.' };
  const u = (m[2] || defaultUnit).toUpperCase();
  let mult = GB;
  if (u === 'B') mult = 1;
  else if (u === 'K' || u === 'KB' || u === 'KIB') mult = KB;
  else if (u === 'M' || u === 'MB' || u === 'MIB') mult = MB;
  else if (u === 'G' || u === 'GB' || u === 'GIB') mult = GB;
  else if (u === 'T' || u === 'TB' || u === 'TIB') mult = TB;
  else return { ok: false, error: `Unknown unit "${m[2]}". Use MB, GB, or TB.` };
  const bytes = Math.round(n * mult);
  if (bytes < KB) return { ok: false, error: 'Size must be at least 1 KB.' };
  if (bytes > 1024 * TB) return { ok: false, error: 'Maximum simulated size is 1024 TB.' };
  return { ok: true, bytes, mb: bytes / MB, gb: bytes / GB };
}

export function formatByteSize(bytes, { compact = false } = {}) {
  const b = Math.max(0, Number(bytes) || 0);
  if (b >= TB) {
    const t = b / TB;
    const num = Math.abs(t - Math.round(t)) < 0.02 ? String(Math.round(t)) : t.toFixed(t >= 10 ? 1 : 2).replace(/\.?0+$/, '');
    return compact ? `${num}T` : `${num} TB`;
  }
  if (b >= GB) {
    const g = b / GB;
    const num = Math.abs(g - Math.round(g)) < 0.02 ? String(Math.round(g)) : g.toFixed(g >= 10 ? 1 : 2).replace(/\.?0+$/, '');
    return compact ? `${num}G` : `${num} GB`;
  }
  if (b >= MB) {
    const m = b / MB;
    const num = Math.abs(m - Math.round(m)) < 0.05 ? String(Math.round(m)) : m.toFixed(1).replace(/\.0$/, '');
    return compact ? `${num}M` : `${num} MB`;
  }
  if (b >= KB) {
    const k = Math.round(b / KB);
    return compact ? `${k}K` : `${k} KB`;
  }
  return compact ? `${Math.round(b)}B` : `${Math.round(b)} B`;
}

export function parseRamMB(raw) {
  const parsed = parseByteSize(raw, 'MB');
  if (!parsed.ok) return { ok: false, error: parsed.error.replace('Size', 'RAM') };
  const mb = Math.max(1, Math.round(parsed.mb * 100) / 100);
  if (mb < 8) return { ok: false, error: 'RAM must be at least 8 MB (e.g. 64 MB, 256 MB, 16 GB).' };
  if (mb > 16384 * 1024) return { ok: false, error: 'Maximum simulated RAM is 16384 GB (16 TB).' };
  return { ok: true, ramMB: Math.round(mb) };
}

export function formatRamMB(mb, { compact = false } = {}) {
  return formatByteSize(Math.max(1, Number(mb) || 0) * MB, { compact });
}

export function parseCacheKB(raw) {
  const s = String(raw ?? '').trim();
  if (!s) return { ok: false, error: 'Cache size required. Example: 4 MB, 64 MB, or 512 KB.' };
  const m = s.match(/^([0-9]+(?:\.[0-9]+)?)\s*([a-zA-Z]*)$/);
  if (!m) return { ok: false, error: `Invalid cache "${s}". Use a positive number with KB or MB.` };
  const n = Number(m[1]);
  if (!Number.isFinite(n) || n <= 0) return { ok: false, error: 'Cache size must be greater than 0.' };
  const u = (m[2] || 'MB').toUpperCase();
  let kb = n * 1024;
  if (u === 'K' || u === 'KB' || u === 'KIB') kb = n;
  else if (u === 'M' || u === 'MB' || u === 'MIB') kb = n * 1024;
  else if (u === 'G' || u === 'GB' || u === 'GIB') kb = n * 1024 * 1024;
  else return { ok: false, error: `Unknown cache unit "${m[2]}". Use KB, MB, or GB.` };
  if (kb < 16) return { ok: false, error: 'Cache must be at least 16 KB.' };
  if (kb > 64 * 1024 * 1024) return { ok: false, error: 'Maximum simulated cache is 64 GB.' };
  return { ok: true, cacheKB: Math.round(kb) };
}

export function formatCacheKB(kb) {
  const v = Math.max(0, Number(kb) || 0);
  if (v >= 1024 * 1024) return `${(v / (1024 * 1024)).toFixed(v % (1024 * 1024) ? 1 : 0)} GB`;
  if (v >= 1024) return `${(v / 1024).toFixed(v % 1024 ? 1 : 0)} MB`;
  return `${Math.round(v)} KB`;
}

export function parseSpeedMbps(raw) {
  const s = String(raw ?? '').trim();
  if (!s) return { ok: false, error: 'Speed required. Example: 100 Mbps, 10 Gbps, or 50 MB/s.' };
  const m = s.match(/^([0-9]+(?:\.[0-9]+)?)\s*([a-zA-Z/]*)$/);
  if (!m) return { ok: false, error: `Invalid speed "${s}". Use Mbps, Gbps, Kbps, or MB/s.` };
  const n = Number(m[1]);
  if (!Number.isFinite(n) || n < 0) return { ok: false, error: 'Speed cannot be negative.' };
  const u = (m[2] || 'Mbps').toLowerCase();
  let mbps = n;
  if (u === '' || u === 'mbps' || u === 'mb/s-bit' || u === 'mbit' || u === 'mbits') mbps = n;
  else if (u === 'kbps' || u === 'kbit' || u === 'k') mbps = n / 1000;
  else if (u === 'gbps' || u === 'gbit' || u === 'g') mbps = n * 1000;
  else if (u === 'tbps' || u === 'tbit' || u === 't') mbps = n * 1_000_000;
  else if (u === 'mb/s' || u === 'mbs' || u === 'mib/s') mbps = n * 8;
  else if (u === 'gb/s' || u === 'gbs' || u === 'gib/s') mbps = n * 8000;
  else if (u === 'kb/s' || u === 'kbs' || u === 'kib/s') mbps = (n * 8) / 1000;
  else return { ok: false, error: `Unknown speed unit "${m[2]}". Use Kbps, Mbps, Gbps, or MB/s.` };
  if (mbps > 1_000_000) return { ok: false, error: 'Maximum simulated network speed is 1 Tbps.' };
  return { ok: true, mbps: Math.round(mbps * 1000) / 1000 };
}

export function formatSpeedMbps(mbps) {
  const v = Math.max(0, Number(mbps) || 0);
  if (v === 0) return '0 Mbps';
  if (v >= 1000) {
    const g = v / 1000;
    return `${Math.abs(g - Math.round(g)) < 0.01 ? Math.round(g) : g.toFixed(1)} Gbps`;
  }
  if (v < 1) return `${Math.round(v * 1000)} Kbps`;
  return `${Math.abs(v - Math.round(v)) < 0.05 ? Math.round(v) : v.toFixed(1)} Mbps`;
}

export function parseResolution(raw) {
  const s = String(raw ?? '').trim().toLowerCase();
  const m = s.match(/^(\d{2,5})\s*[x×]\s*(\d{2,5})$/);
  if (!m) return { ok: false, error: `Invalid resolution "${raw}". Use WIDTHxHEIGHT (e.g. 1920x1080).` };
  const w = Number(m[1]);
  const h = Number(m[2]);
  if (w < 320 || h < 200 || w > 16384 || h > 16384) {
    return { ok: false, error: 'Resolution must be between 320x200 and 16384x16384.' };
  }
  return { ok: true, value: `${w}x${h}`, width: w, height: h };
}

export function parseNumber(raw, label, { min = 0, max = 1e9, integer = false, unit = '' } = {}) {
  const s = String(raw ?? '').trim().replace(new RegExp(`\\s*${unit}$`, 'i'), '').trim();
  if (!s) return { ok: false, error: `${label} cannot be empty.` };
  const n = Number(s);
  if (!Number.isFinite(n)) return { ok: false, error: `${label} must be a valid number (got "${raw}").` };
  if (integer && !Number.isInteger(n)) return { ok: false, error: `${label} must be a whole number.` };
  if (n < min) return { ok: false, error: `${label} must be at least ${min}${unit ? ' ' + unit : ''}.` };
  if (n > max) return { ok: false, error: `${label} must be at most ${max}${unit ? ' ' + unit : ''}.` };
  return { ok: true, value: n };
}

export function makeUniqueVmName(baseName, allVms = [], excludeId = null) {
  const clean = String(baseName || 'aethxl-vm').trim().replace(/[^a-zA-Z0-9._-]/g, '-').slice(0, 32) || 'aethxl-vm';
  const taken = new Set(allVms.filter((v) => v.id !== excludeId).map((v) => v.name.toLowerCase()));
  if (!taken.has(clean.toLowerCase())) return clean;
  let i = 2;
  while (taken.has(`${clean}-${i}`.toLowerCase()) && i < 1000) i++;
  return `${clean}-${i}`;
}

export function isNameTaken(name, allVms = [], excludeId = null) {
  const target = String(name || '').trim().toLowerCase();
  return allVms.some((v) => v.id !== excludeId && String(v.name || '').trim().toLowerCase() === target);
}

export function sanitizeDiskName(raw) {
  return String(raw || '').trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 16);
}

export function collectVMWarnings(vm) {
  const warnings = [];
  if (!vm) return warnings;
  const ramMB = Number(vm.ramMB) || 0;
  const sockets = Math.max(1, Number(vm.cpuSockets) || 1);
  const coresPerSocket = Math.max(1, Number(vm.cpuCoresPerSocket || vm.cpuCores) || 1);
  const threadsPerCore = Math.max(1, Number(vm.cpuThreadsPerCore) || 1);
  const totalThreads = sockets * coresPerSocket * threadsPerCore;
  const baseGhz = Number(vm.cpuBaseGhz ?? vm.cpuClockGhz) || 2.0;
  const boostGhz = Number(vm.cpuBoostGhz ?? baseGhz) || baseGhz;

  if (ramMB < 128) warnings.push(`Very low RAM (${formatRamMB(ramMB)}): boot may be tight and builds will OOM quickly.`);
  else if (ramMB < 512) warnings.push(`Low RAM (${formatRamMB(ramMB)}): expect heavy swapping and OOM on large compiles.`);
  if (boostGhz < baseGhz) warnings.push(`Boost clock (${boostGhz} GHz) is lower than base clock (${baseGhz} GHz).`);
  if (baseGhz < 0.8) warnings.push(`Very slow CPU clock (${baseGhz} GHz): builds and boot will be very slow.`);
  if (totalThreads >= 64 && ramMB < 4096) warnings.push(`${totalThreads} CPU threads with only ${formatRamMB(ramMB)} RAM is heavily RAM-bottlenecked.`);
  if ((vm.disks || []).some((d) => (Number(d.sizeBytes) || (Number(d.sizeGB) || 0) * GB) < 256 * MB)) {
    warnings.push('One or more disks are under 256 MB; installs or large files may hit "No space left on device".');
  }
  if ((Number(vm.netLossPct) || 0) >= 20) warnings.push(`High packet loss (${vm.netLossPct}%): network downloads and pings will drop frequently.`);
  if ((Number(vm.netLatencyMs) || 0) >= 500) warnings.push(`High network latency (${vm.netLatencyMs} ms).`);
  if ((Number(vm.gpuVramMB) || 0) < 32) warnings.push(`Very low GPU VRAM (${vm.gpuVramMB} MB).`);
  if (ramMB > 1024 * 1024) warnings.push(`Huge RAM (${formatRamMB(ramMB)}): simulated only.`);
  if ((vm.disks || []).some((d) => (Number(d.sizeBytes) || 0) >= 16 * TB)) {
    warnings.push('Disk >= 16 TB detected: simulated capacity only (uses minimal browser memory).');
  }
  return warnings;
}

export function validateVMField(vm, key, raw, allVms = []) {
  const s = String(raw ?? '').trim();
  switch (key) {
    case 'name': {
      if (!s) return { ok: false, error: 'VM name cannot be empty.' };
      if (!/^[a-zA-Z0-9._-]+$/.test(s)) return { ok: false, error: 'Use letters, numbers, dots, underscores, or hyphens only.' };
      if (s.length > 32) return { ok: false, error: 'VM name must be 32 characters or fewer.' };
      if (isNameTaken(s, allVms, vm.id)) return { ok: false, error: `A VM named "${s}" already exists. Names must be unique.` };
      return { ok: true, value: s };
    }
    case 'description':
      return { ok: true, value: s.slice(0, 140) };
    case 'cpuModel':
      if (!s) return { ok: false, error: 'CPU model name cannot be empty.' };
      return { ok: true, value: s.slice(0, 64) };
    case 'cpuSockets': {
      const r = parseNumber(s, 'Sockets', { min: 1, max: 64, integer: true });
      return r.ok ? { ok: true, value: r.value } : r;
    }
    case 'cpuCoresPerSocket': {
      const r = parseNumber(s, 'Cores per socket', { min: 1, max: 256, integer: true });
      return r.ok ? { ok: true, value: r.value } : r;
    }
    case 'cpuThreadsPerCore': {
      const r = parseNumber(s, 'Threads per core', { min: 1, max: 8, integer: true });
      return r.ok ? { ok: true, value: r.value } : r;
    }
    case 'cpuBaseGhz': {
      const r = parseNumber(s, 'Base clock', { min: 0.1, max: 20, unit: 'GHz' });
      return r.ok ? { ok: true, value: Math.round(r.value * 100) / 100 } : r;
    }
    case 'cpuBoostGhz': {
      const r = parseNumber(s, 'Boost clock', { min: 0.1, max: 25, unit: 'GHz' });
      return r.ok ? { ok: true, value: Math.round(r.value * 100) / 100 } : r;
    }
    case 'cpuCacheKB': {
      const r = parseCacheKB(s);
      return r.ok ? { ok: true, value: r.cacheKB } : r;
    }
    case 'ramMB': {
      const r = parseRamMB(s);
      return r.ok ? { ok: true, value: r.ramMB } : r;
    }
    case 'ramSpeedMTs': {
      const r = parseNumber(s, 'RAM speed', { min: 200, max: 32000, integer: true, unit: 'MT/s' });
      return r.ok ? { ok: true, value: r.value } : r;
    }
    case 'netDownMbps': {
      const r = parseSpeedMbps(s);
      return r.ok ? { ok: true, value: r.mbps } : r;
    }
    case 'netUpMbps': {
      const r = parseSpeedMbps(s);
      return r.ok ? { ok: true, value: r.mbps } : r;
    }
    case 'netLatencyMs': {
      const r = parseNumber(s, 'Latency', { min: 0, max: 10000, unit: 'ms' });
      return r.ok ? { ok: true, value: Math.round(r.value * 10) / 10 } : r;
    }
    case 'netLossPct': {
      const r = parseNumber(s, 'Packet loss', { min: 0, max: 100, unit: '%' });
      return r.ok ? { ok: true, value: Math.round(r.value * 10) / 10 } : r;
    }
    case 'gpuName':
      if (!s) return { ok: false, error: 'GPU name cannot be empty.' };
      return { ok: true, value: s.slice(0, 72) };
    case 'gpuVramMB': {
      const r = parseByteSize(s, 'MB');
      if (!r.ok) return { ok: false, error: r.error.replace('Size', 'VRAM') };
      if (r.mb < 1) return { ok: false, error: 'VRAM must be at least 1 MB.' };
      if (r.mb > 1024 * 1024) return { ok: false, error: 'Maximum simulated VRAM is 1024 GB.' };
      return { ok: true, value: Math.round(r.mb) };
    }
    case 'resolution':
      return parseResolution(s);
    case 'refreshHz': {
      const r = parseNumber(s, 'Refresh rate', { min: 1, max: 1000, integer: true, unit: 'Hz' });
      return r.ok ? { ok: true, value: r.value } : r;
    }
    default:
      return { ok: true, value: s };
  }
}

export function validateDiskField(disk, key, raw, allDisks = [], selfIdx = -1) {
  const s = String(raw ?? '').trim();
  switch (key) {
    case 'name': {
      const clean = sanitizeDiskName(s);
      if (!clean) return { ok: false, error: 'Disk name cannot be empty (e.g. sda, nvme0n1, data).' };
      const dup = allDisks.some((d, i) => i !== selfIdx && String(d.name || '').toLowerCase() === clean.toLowerCase());
      if (dup) return { ok: false, error: `Disk "${clean}" already exists on this VM.` };
      return { ok: true, value: clean };
    }
    case 'type': {
      const t = s.toLowerCase();
      if (!['hdd', 'ssd', 'nvme'].includes(t)) return { ok: false, error: 'Disk type must be HDD, SSD, or NVMe.' };
      return { ok: true, value: t };
    }
    case 'sizeBytes': {
      const r = parseByteSize(s, 'GB');
      if (!r.ok) return r;
      if (r.bytes < MB) return { ok: false, error: 'Disk size must be at least 1 MB.' };
      return { ok: true, value: r.bytes };
    }
    case 'readMBps': {
      const r = parseNumber(s, 'Read speed', { min: 1, max: 100000, unit: 'MB/s' });
      return r.ok ? { ok: true, value: Math.round(r.value) } : r;
    }
    case 'writeMBps': {
      const r = parseNumber(s, 'Write speed', { min: 1, max: 100000, unit: 'MB/s' });
      return r.ok ? { ok: true, value: Math.round(r.value) } : r;
    }
    case 'iops': {
      const r = parseNumber(s, 'IOPS', { min: 10, max: 10000000, integer: true });
      return r.ok ? { ok: true, value: r.value } : r;
    }
    default:
      return { ok: true, value: s };
  }
}

export function validateVMConfig(vm, allVms = []) {
  const errors = [];
  if (!vm || typeof vm !== 'object') return { ok: false, errors: ['Invalid VM object.'], warnings: [] };
  for (const k of ['name', 'cpuModel', 'cpuSockets', 'cpuCoresPerSocket', 'cpuThreadsPerCore', 'cpuBaseGhz', 'cpuBoostGhz', 'cpuCacheKB', 'ramMB', 'ramSpeedMTs', 'netDownMbps', 'netUpMbps', 'netLatencyMs', 'netLossPct', 'gpuName', 'gpuVramMB', 'resolution', 'refreshHz']) {
    const val = vm[k];
    const check = validateVMField(vm, k, val === undefined || val === null ? '' : String(k === 'ramMB' ? `${val} MB` : k === 'cpuCacheKB' ? `${val} KB` : k === 'gpuVramMB' ? `${val} MB` : val), allVms);
    if (!check.ok) errors.push(check.error);
  }
  if (!Array.isArray(vm.disks) || vm.disks.length === 0) {
    errors.push('At least one virtual disk is required.');
  }
  const warnings = collectVMWarnings(vm);
  return { ok: errors.length === 0, errors, warnings };
}

export function exportVMToJSON(vm) {
  const clean = {
    schema: 'aethxl-vm-v2',
    exportedAt: new Date().toISOString(),
    vm: {
      name: vm.name,
      description: vm.description || '',
      cpuModel: vm.cpuModel,
      cpuVendor: vm.cpuVendor,
      cpuSockets: vm.cpuSockets,
      cpuCoresPerSocket: vm.cpuCoresPerSocket,
      cpuThreadsPerCore: vm.cpuThreadsPerCore,
      cpuBaseGhz: vm.cpuBaseGhz,
      cpuBoostGhz: vm.cpuBoostGhz,
      cpuCacheKB: vm.cpuCacheKB,
      ramMB: vm.ramMB,
      ramSpeedMTs: vm.ramSpeedMTs,
      firmware: vm.firmware,
      bootOrder: vm.bootOrder,
      cdromAttached: Boolean(vm.cdromAttached),
      disks: (vm.disks || []).map((d) => ({
        name: d.name,
        type: d.type,
        sizeBytes: d.sizeBytes,
        sizeGB: d.sizeGB,
        readMBps: d.readMBps,
        writeMBps: d.writeMBps,
        iops: d.iops,
        model: d.model,
      })),
      ioCache: vm.ioCache,
      ioEngine: vm.ioEngine,
      ioDiscard: Boolean(vm.ioDiscard),
      netType: vm.netType,
      netDownMbps: vm.netDownMbps,
      netUpMbps: vm.netUpMbps,
      netLatencyMs: vm.netLatencyMs,
      netLossPct: vm.netLossPct,
      gpuName: vm.gpuName,
      gpuVramMB: vm.gpuVramMB,
      resolution: vm.resolution,
      refreshHz: vm.refreshHz,
      hypervisor: vm.hypervisor,
      usbController: vm.usbController,
      usbTablet: Boolean(vm.usbTablet),
      audio: vm.audio,
      tpm: Boolean(vm.tpm),
      rng: Boolean(vm.rng),
      speedMode: vm.speedMode || 'realistic',
      persistent: Boolean(vm.persistent),
    },
  };
  return JSON.stringify(clean, null, 2);
}

export function importVMFromJSON(jsonText, allVms = [], migrateFn = (x) => x) {
  let parsed;
  try {
    parsed = JSON.parse(String(jsonText || '').trim());
  } catch (err) {
    return { ok: false, error: `Invalid JSON: ${err.message}` };
  }
  const rawVm = parsed && typeof parsed === 'object' ? (parsed.vm || parsed) : null;
  if (!rawVm || typeof rawVm !== 'object' || Array.isArray(rawVm)) {
    return { ok: false, error: 'JSON must contain a VM object (or { schema: "aethxl-vm-v2", vm: { ... } }).' };
  }
  const migrated = migrateFn({ ...rawVm, id: undefined });
  const originalName = migrated.name;
  migrated.name = makeUniqueVmName(migrated.name, allVms);
  const renamed = migrated.name !== originalName;
  const check = validateVMConfig(migrated, allVms);
  if (!check.ok) {
    return { ok: false, error: check.errors[0], errors: check.errors };
  }
  return { ok: true, vm: migrated, warnings: check.warnings, renamed };
}
