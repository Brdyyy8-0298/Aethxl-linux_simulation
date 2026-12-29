// VM configuration schema, presets, migration, hardware builder, compile estimator, and speed helpers.
// Explicitly tags every setting as 'real' (changes simulation behavior) or 'cosmetic' (display/sysinfo only).
// Presets only pre-fill fields; every single field is user-editable in the VM Manager TUI.

import { GB, MB, formatRamMB, formatByteSize, formatSpeedMbps } from './units.js';

export const AETHXL_ISO_IMAGE = {
  id: 'aethxl-linux-2.4.0-x86_64.iso',
  label: 'Aethxl Linux 2.4.0 Live ISO (x86_64)',
  sizeMB: 842,
};

export const KERNEL_RECIPE = {
  name: 'linux-kernel',
  version: '6.18.4-lts',
  work: 520,
  sizeKB: 148000,
};

export const SPEED_MODES = [
  { id: 'realistic', label: 'Realistic (1x)', divisor: 1, desc: 'Real-time boot, compile, and installer delays' },
  { id: 'fast', label: 'Fast (10x)', divisor: 10, desc: '10x faster delays for quick testing' },
  { id: 'instant', label: 'Instant', divisor: Infinity, desc: 'Minimal/zero delays across boot and builds' },
];

export const CPU_MODELS = [
  { model: 'AMD EPYC 4244P (Embedded)', vendorId: 'AuthenticAMD', defaultMhz: 2000, boostMhz: 2600 },
  { model: 'Intel Core i3-12100', vendorId: 'GenuineIntel', defaultMhz: 2400, boostMhz: 3400 },
  { model: 'AMD Ryzen 5 7600', vendorId: 'AuthenticAMD', defaultMhz: 3200, boostMhz: 4600 },
  { model: 'AMD Ryzen 7 7840U w/ Radeon 780M Graphics', vendorId: 'AuthenticAMD', defaultMhz: 3300, boostMhz: 5100 },
  { model: 'Intel Core i7-14700K', vendorId: 'GenuineIntel', defaultMhz: 3400, boostMhz: 5600 },
  { model: 'AMD Ryzen 9 9950X 16-Core Processor', vendorId: 'AuthenticAMD', defaultMhz: 4300, boostMhz: 5700 },
  { model: 'AMD EPYC 9554 64-Core Processor', vendorId: 'AuthenticAMD', defaultMhz: 3100, boostMhz: 3750 },
  { model: 'QEMU Virtual CPU version 2.5+', vendorId: 'GenuineIntel', defaultMhz: 2800, boostMhz: 3200 },
];

export const GPU_MODELS = [
  { id: 'std-vga', name: 'Standard VGA (Bochs/QEMU)', driver: 'bochs', vramMB: 64 },
  { id: 'virtio-gpu', name: 'Red Hat, Inc. VirtIO 1.0 GPU', driver: 'virtio_gpu', vramMB: 512 },
  { id: 'qxl', name: 'Red Hat, Inc. QXL paravirtual graphic card', driver: 'qxl', vramMB: 256 },
  { id: 'radeon-780m', name: 'Advanced Micro Devices, Inc. [AMD/ATI] Phoenix1 [Radeon 780M]', driver: 'amdgpu', vramMB: 4096 },
  { id: 'rtx-4070', name: 'NVIDIA Corporation AD104 [GeForce RTX 4070]', driver: 'nvidia', vramMB: 12288 },
  { id: 'arc-b580', name: 'Intel Corporation Battlemage [Arc B580]', driver: 'xe', vramMB: 12288 },
];

export const RESOLUTIONS = ['1024x768', '1280x720', '1600x900', '1920x1080', '2560x1440', '3840x2160'];
export const REFRESH_RATES = [60, 75, 120, 144, 165, 240];
export const HYPERVISORS = ['KVM', 'QEMU TCG', 'VirtualBox', 'VMware', 'Bhyve'];
export const FIRMWARE_MODES = ['uefi', 'bios'];
export const BOOT_ORDERS = [
  { id: 'cd-disk', label: 'CD-ROM -> Disk' },
  { id: 'disk-cd', label: 'Disk -> CD-ROM' },
  { id: 'disk', label: 'Disk only' },
  { id: 'cd', label: 'CD-ROM only' },
];
export const NETWORK_TYPES = [
  { id: 'nat', label: 'NAT (User-mode)', driver: 'r8169', online: true },
  { id: 'bridged', label: 'Bridged', driver: 'virtio_net', online: true },
  { id: 'host-only', label: 'Host-only', driver: 'e1000e', online: false },
  { id: 'none', label: 'Disconnected / None', driver: 'none', online: false },
];
export const NETWORK_SPEEDS = [
  { id: '100', label: '100Mb/s', mbps: 100, maxMBps: 12.5 },
  { id: '1000', label: '1Gb/s', mbps: 1000, maxMBps: 125 },
  { id: '2500', label: '2.5Gb/s', mbps: 2500, maxMBps: 312.5 },
  { id: '10000', label: '10Gb/s', mbps: 10000, maxMBps: 1250 },
];
export const DISK_TYPES = ['hdd', 'ssd', 'nvme'];
export const DISK_SIZES_GB = [16, 32, 64, 128, 256, 512, 1024, 2048, 4096];
export const RAM_OPTIONS_MB = [256, 512, 1024, 2048, 4096, 8192, 16384, 32768, 65536, 262144];
export const CORE_OPTIONS = [1, 2, 4, 6, 8, 12, 16, 32, 64];
export const CLOCK_OPTIONS_GHZ = [1.0, 1.4, 2.0, 2.6, 3.0, 3.3, 3.8, 4.2, 4.8, 5.2];
export const IO_CACHE_MODES = [
  { id: 'writeback', label: 'writeback', factor: 0.94 },
  { id: 'none', label: 'none (O_DIRECT)', factor: 1.0 },
  { id: 'writethrough', label: 'writethrough', factor: 1.16 },
  { id: 'directsync', label: 'directsync', factor: 1.32 },
];
export const IO_ENGINES = ['io_uring', 'threads', 'native'];
export const USB_CONTROLLERS = ['xhci (USB 3.2)', 'ehci (USB 2.0)', 'uhci (USB 1.1)'];
export const AUDIO_DEVICES = ['HDA Intel', 'AC97', 'VirtIO Sound', 'None'];

export const DEFAULT_DISK_SPECS = {
  hdd: { readMBps: 110, writeMBps: 95, iops: 120 },
  ssd: { readMBps: 540, writeMBps: 490, iops: 85000 },
  nvme: { readMBps: 3500, writeMBps: 3000, iops: 450000 },
};

export const FIELD_IMPACT = {
  name: 'cosmetic',
  description: 'cosmetic',
  cpuModel: 'cosmetic',
  cpuSockets: 'real',
  cpuCoresPerSocket: 'real',
  cpuThreadsPerCore: 'real',
  cpuBaseGhz: 'real',
  cpuBoostGhz: 'real',
  cpuCacheKB: 'real',
  ramMB: 'real',
  ramSpeedMTs: 'cosmetic',
  firmware: 'real',
  bootOrder: 'real',
  cdromAttached: 'real',
  disks: 'real',
  gpuName: 'cosmetic',
  gpuVramMB: 'cosmetic',
  resolution: 'cosmetic',
  refreshHz: 'cosmetic',
  hypervisor: 'cosmetic',
  netType: 'real',
  netDownMbps: 'real',
  netUpMbps: 'real',
  netLatencyMs: 'real',
  netLossPct: 'real',
  usbController: 'cosmetic',
  usbTablet: 'cosmetic',
  audio: 'cosmetic',
  tpm: 'cosmetic',
  rng: 'cosmetic',
  ioCache: 'real',
  ioEngine: 'cosmetic',
  ioDiscard: 'cosmetic',
  speedMode: 'real',
  persistent: 'real',
};

let uidCounter = 1;
export function genVmId() {
  return `vm_${Date.now().toString(36)}_${(uidCounter++).toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

function makeSerial(prefix, idx) {
  const hash = Math.random().toString(16).slice(2, 8).toUpperCase();
  return `AX-${prefix.toUpperCase()}-${idx}${hash}`;
}

export function inferCpuVendor(model = '') {
  const m = String(model).toLowerCase();
  if (m.includes('intel') || m.includes('xeon') || m.includes('core i')) return 'GenuineIntel';
  if (m.includes('apple') || m.includes('m1') || m.includes('m2') || m.includes('m3') || m.includes('m4')) return 'Apple';
  if (m.includes('arm') || m.includes('cortex') || m.includes('neoverse')) return 'ARM';
  return 'AuthenticAMD';
}

export function inferGpuDriver(name = '') {
  const n = String(name).toLowerCase();
  if (n.includes('nvidia') || n.includes('geforce') || n.includes('rtx') || n.includes('gtx')) return 'nvidia';
  if (n.includes('amd') || n.includes('radeon') || n.includes('phoenix') || n.includes('rx ')) return 'amdgpu';
  if (n.includes('intel') || n.includes('arc') || n.includes('uhd') || n.includes('iris')) return 'xe';
  if (n.includes('virtio')) return 'virtio_gpu';
  if (n.includes('qxl')) return 'qxl';
  return 'bochs';
}

export function normalizeDisks(disks = []) {
  let nvmeIdx = 0;
  let sataIdx = 0;
  const usedNames = new Set();
  return disks.map((d, i) => {
    const type = DISK_TYPES.includes(String(d.type).toLowerCase()) ? String(d.type).toLowerCase() : 'nvme';
    const defSpec = DEFAULT_DISK_SPECS[type];
    const sizeBytes = d.sizeBytes
      ? Math.max(MB, Math.round(Number(d.sizeBytes)))
      : Math.max(MB, Math.round((Number(d.sizeGB) || 64) * GB));
    const sizeGB = Math.max(0.001, Math.round((sizeBytes / GB) * 1000) / 1000);
    const readMBps = Math.max(1, Number(d.readMBps) || defSpec.readMBps);
    const writeMBps = Math.max(1, Number(d.writeMBps) || defSpec.writeMBps);
    const iops = Math.max(10, Math.round(Number(d.iops) || defSpec.iops));

    let name = d.name ? String(d.name).trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 16) : '';
    if (!name || usedNames.has(name)) {
      if (type === 'nvme') {
        name = `nvme${nvmeIdx}n1`;
        nvmeIdx++;
      } else {
        name = `sd${String.fromCharCode(97 + sataIdx)}`;
        sataIdx++;
      }
      while (usedNames.has(name)) name = `${name}_${i}`;
    } else if (type === 'nvme' && name.startsWith('nvme')) {
      nvmeIdx++;
    } else if (name.startsWith('sd')) {
      sataIdx++;
    }
    usedNames.add(name);

    const isHdd = type === 'hdd';
    const sizeTag = formatByteSize(sizeBytes, { compact: true });
    return {
      id: d.id || `d_${i}_${name}`,
      name,
      path: `/dev/${name}`,
      type,
      transport: type,
      sizeBytes,
      sizeGB,
      readMBps,
      writeMBps,
      iops,
      model: d.model || (type === 'nvme'
        ? `Aethxl NVMe Gen4 ${sizeTag}`
        : isHdd
          ? `WDC WD-${sizeTag} 7200RPM HDD`
          : `Samsung 870 EVO SATA SSD ${sizeTag}`),
      serial: d.serial || makeSerial(type, i + 1),
      rota: isHdd ? 1 : 0,
      sectorSize: 512,
      removable: false,
      partitions: Array.isArray(d.partitions) ? d.partitions : [],
    };
  });
}

// Migrate legacy v1 VM configs seamlessly to v2 schema without losing any settings
export function migrateVMConfig(raw = {}) {
  const vm = JSON.parse(JSON.stringify(raw || {}));
  const gpuMatch = GPU_MODELS.find((g) => g.id === vm.gpuId) || GPU_MODELS[1];
  const sockets = Math.max(1, Number(vm.cpuSockets) || 1);
  const coresPerSocket = Math.max(1, Number(vm.cpuCoresPerSocket || vm.cpuCores) || 4);
  const threadsPerCore = Math.max(1, Number(vm.cpuThreadsPerCore) || (coresPerSocket >= 2 && !vm.cpuSockets ? 2 : 1));
  const totalCores = sockets * coresPerSocket;
  const baseGhz = Math.max(0.1, Number(vm.cpuBaseGhz ?? vm.cpuClockGhz) || 3.3);
  const boostGhz = Math.max(0.1, Number(vm.cpuBoostGhz ?? (baseGhz * 1.28).toFixed(2)));
  const cacheKB = Math.max(16, Math.round(Number(vm.cpuCacheKB) || Math.max(4096, totalCores * 2048)));
  const ramMB = Math.max(8, Math.round(Number(vm.ramMB) || 8192));
  const ramSpeedMTs = Math.max(200, Math.round(Number(vm.ramSpeedMTs) || (ramMB <= 2048 ? 2666 : 5200)));
  const legacyMbps = Number(vm.netSpeed) || 1000;
  const netDownMbps = vm.netDownMbps !== undefined ? Math.max(0, Number(vm.netDownMbps)) : legacyMbps;
  const netUpMbps = vm.netUpMbps !== undefined ? Math.max(0, Number(vm.netUpMbps)) : Math.max(1, Math.round(legacyMbps * 0.5));
  const netLatencyMs = vm.netLatencyMs !== undefined ? Math.max(0, Number(vm.netLatencyMs)) : 14;
  const netLossPct = vm.netLossPct !== undefined ? Math.max(0, Math.min(100, Number(vm.netLossPct))) : 0;

  return {
    id: vm.id || genVmId(),
    iso: AETHXL_ISO_IMAGE.id,
    createdAt: vm.createdAt || Date.now(),
    name: String(vm.name || 'aethxl-vm').trim() || 'aethxl-vm',
    description: String(vm.description || ''),
    cpuModel: String(vm.cpuModel || 'AMD Ryzen 5 7600'),
    cpuVendor: vm.cpuVendor || inferCpuVendor(vm.cpuModel),
    cpuSockets: sockets,
    cpuCoresPerSocket: coresPerSocket,
    cpuThreadsPerCore: threadsPerCore,
    // Kept synchronized for backwards compatibility with older callers/tests
    cpuCores: totalCores,
    cpuClockGhz: baseGhz,
    cpuBaseGhz: Math.round(baseGhz * 100) / 100,
    cpuBoostGhz: Math.round(boostGhz * 100) / 100,
    cpuCacheKB: cacheKB,
    ramMB,
    ramSpeedMTs,
    firmware: vm.firmware === 'bios' ? 'bios' : 'uefi',
    bootOrder: BOOT_ORDERS.some((b) => b.id === vm.bootOrder) ? vm.bootOrder : 'cd-disk',
    cdromAttached: vm.cdromAttached !== undefined ? Boolean(vm.cdromAttached) : true,
    disks: normalizeDisks(Array.isArray(vm.disks) && vm.disks.length ? vm.disks : [{ type: 'ssd', sizeGB: 64 }]).map((d) => ({
      name: d.name,
      type: d.type,
      sizeBytes: d.sizeBytes,
      sizeGB: d.sizeGB,
      readMBps: d.readMBps,
      writeMBps: d.writeMBps,
      iops: d.iops,
      model: d.model,
      serial: d.serial,
    })),
    gpuId: vm.gpuId || gpuMatch.id,
    gpuName: String(vm.gpuName || gpuMatch.name),
    gpuVramMB: Math.max(1, Math.round(Number(vm.gpuVramMB ?? gpuMatch.vramMB) || 512)),
    resolution: vm.resolution || '1920x1080',
    refreshHz: Math.max(1, Math.round(Number(vm.refreshHz) || 60)),
    hypervisor: vm.hypervisor || 'KVM',
    netType: NETWORK_TYPES.some((t) => t.id === vm.netType) ? vm.netType : 'nat',
    netSpeed: String(Math.round(netDownMbps || 1000)),
    netDownMbps,
    netUpMbps,
    netLatencyMs,
    netLossPct,
    usbController: vm.usbController || 'xhci (USB 3.2)',
    usbTablet: vm.usbTablet !== undefined ? Boolean(vm.usbTablet) : true,
    audio: vm.audio || 'HDA Intel',
    tpm: Boolean(vm.tpm),
    rng: Boolean(vm.rng),
    ioCache: IO_CACHE_MODES.some((c) => c.id === vm.ioCache) ? vm.ioCache : 'writeback',
    ioEngine: IO_ENGINES.includes(vm.ioEngine) ? vm.ioEngine : 'io_uring',
    ioDiscard: vm.ioDiscard !== undefined ? Boolean(vm.ioDiscard) : true,
    speedMode: SPEED_MODES.some((s) => s.id === vm.speedMode) ? vm.speedMode : 'realistic',
    persistent: Boolean(vm.persistent),
  };
}

export const VM_PRESETS = {
  low: {
    id: 'low',
    label: 'Low-end',
    desc: '1S/2C/2T @ 2.0-2.6 GHz, 1 GB RAM, BIOS, 32G HDD, 100 Mbps',
    config: {
      name: 'aethxl-low',
      description: 'Budget single-socket BIOS machine with spinning HDD',
      cpuModel: 'AMD EPYC 4244P (Embedded)',
      cpuVendor: 'AuthenticAMD',
      cpuSockets: 1,
      cpuCoresPerSocket: 2,
      cpuThreadsPerCore: 2,
      cpuBaseGhz: 2.0,
      cpuBoostGhz: 2.6,
      cpuCacheKB: 4096,
      ramMB: 1024,
      ramSpeedMTs: 2666,
      firmware: 'bios',
      bootOrder: 'cd-disk',
      cdromAttached: true,
      disks: [{ name: 'sda', type: 'hdd', sizeBytes: 32 * GB, readMBps: 95, writeMBps: 80, iops: 110 }],
      gpuId: 'std-vga',
      gpuName: 'Standard VGA (Bochs/QEMU)',
      gpuVramMB: 64,
      resolution: '1024x768',
      refreshHz: 60,
      hypervisor: 'QEMU TCG',
      netType: 'nat',
      netDownMbps: 100,
      netUpMbps: 25,
      netLatencyMs: 28,
      netLossPct: 0.5,
      usbController: 'ehci (USB 2.0)',
      usbTablet: true,
      audio: 'AC97',
      tpm: false,
      rng: false,
      ioCache: 'writethrough',
      ioEngine: 'threads',
      ioDiscard: false,
      speedMode: 'realistic',
      persistent: false,
    },
  },
  mid: {
    id: 'mid',
    label: 'Mid-range',
    desc: '1S/4C/2T @ 3.3-4.6 GHz, 8 GB RAM, UEFI, 128G SSD + 64G HDD, 1 Gbps',
    config: {
      name: 'aethxl-mid',
      description: 'Balanced desktop workstation VM',
      cpuModel: 'AMD Ryzen 5 7600',
      cpuVendor: 'AuthenticAMD',
      cpuSockets: 1,
      cpuCoresPerSocket: 4,
      cpuThreadsPerCore: 2,
      cpuBaseGhz: 3.3,
      cpuBoostGhz: 4.6,
      cpuCacheKB: 32768,
      ramMB: 8192,
      ramSpeedMTs: 5200,
      firmware: 'uefi',
      bootOrder: 'cd-disk',
      cdromAttached: true,
      disks: [
        { name: 'sda', type: 'ssd', sizeBytes: 128 * GB, readMBps: 550, writeMBps: 500, iops: 90000 },
        { name: 'sdb', type: 'hdd', sizeBytes: 64 * GB, readMBps: 120, writeMBps: 100, iops: 140 },
      ],
      gpuId: 'virtio-gpu',
      gpuName: 'Red Hat, Inc. VirtIO 1.0 GPU',
      gpuVramMB: 512,
      resolution: '1920x1080',
      refreshHz: 60,
      hypervisor: 'KVM',
      netType: 'nat',
      netDownMbps: 1000,
      netUpMbps: 500,
      netLatencyMs: 14,
      netLossPct: 0,
      usbController: 'xhci (USB 3.2)',
      usbTablet: true,
      audio: 'HDA Intel',
      tpm: true,
      rng: true,
      ioCache: 'writeback',
      ioEngine: 'io_uring',
      ioDiscard: true,
      speedMode: 'realistic',
      persistent: false,
    },
  },
  high: {
    id: 'high',
    label: 'High-end',
    desc: '1S/8C/2T @ 4.2-5.3 GHz, 16 GB RAM, UEFI, 512G NVMe + 256G SSD, 10 Gbps',
    config: {
      name: 'aethxl-high',
      description: 'Fast NVMe build machine with high-speed networking',
      cpuModel: 'AMD Ryzen 7 7840U w/ Radeon 780M Graphics',
      cpuVendor: 'AuthenticAMD',
      cpuSockets: 1,
      cpuCoresPerSocket: 8,
      cpuThreadsPerCore: 2,
      cpuBaseGhz: 4.2,
      cpuBoostGhz: 5.3,
      cpuCacheKB: 65536,
      ramMB: 16384,
      ramSpeedMTs: 6400,
      firmware: 'uefi',
      bootOrder: 'cd-disk',
      cdromAttached: true,
      disks: [
        { name: 'nvme0n1', type: 'nvme', sizeBytes: 512 * GB, readMBps: 5000, writeMBps: 4200, iops: 650000 },
        { name: 'sda', type: 'ssd', sizeBytes: 256 * GB, readMBps: 560, writeMBps: 510, iops: 95000 },
      ],
      gpuId: 'radeon-780m',
      gpuName: 'Advanced Micro Devices, Inc. [AMD/ATI] Phoenix1 [Radeon 780M]',
      gpuVramMB: 4096,
      resolution: '2560x1440',
      refreshHz: 144,
      hypervisor: 'KVM',
      netType: 'bridged',
      netDownMbps: 10000,
      netUpMbps: 10000,
      netLatencyMs: 2,
      netLossPct: 0,
      usbController: 'xhci (USB 3.2)',
      usbTablet: true,
      audio: 'HDA Intel',
      tpm: true,
      rng: true,
      ioCache: 'writeback',
      ioEngine: 'io_uring',
      ioDiscard: true,
      speedMode: 'realistic',
      persistent: false,
    },
  },
};

export function createVMFromPreset(presetId = 'mid', overrides = {}) {
  const preset = VM_PRESETS[presetId] || VM_PRESETS.mid;
  const base = JSON.parse(JSON.stringify(preset.config));
  return migrateVMConfig({
    id: overrides.id || genVmId(),
    createdAt: Date.now(),
    ...base,
    ...overrides,
  });
}

export function cloneVM(vm) {
  const copy = migrateVMConfig(vm);
  copy.id = genVmId();
  copy.name = `${vm.name}-clone`;
  copy.createdAt = Date.now();
  copy.persistent = false;
  copy.disks = copy.disks.map((d, i) => ({
    ...d,
    serial: makeSerial(d.type || 'dsk', i + 1),
  }));
  return copy;
}

export function getSimSpeedDivisor(mode) {
  const found = SPEED_MODES.find((s) => s.id === mode);
  return found ? found.divisor : 1;
}

export function simSleep(sysOrMode, ms) {
  const mode = typeof sysOrMode === 'string' ? sysOrMode : (sysOrMode?.simSpeed || sysOrMode?.vm?.speedMode || 'realistic');
  const div = getSimSpeedDivisor(mode);
  if (!Number.isFinite(div) || ms <= 0) return Promise.resolve();
  const scaled = Math.max(div > 1 ? 4 : 15, Math.round(ms / div));
  return new Promise((r) => setTimeout(r, scaled));
}

export function getNetworkProfile(vm) {
  const nt = NETWORK_TYPES.find((t) => t.id === vm?.netType) || NETWORK_TYPES[0];
  const downMbps = vm?.netDownMbps !== undefined ? Math.max(0, Number(vm.netDownMbps)) : (Number(vm?.netSpeed) || 1000);
  const upMbps = vm?.netUpMbps !== undefined ? Math.max(0, Number(vm.netUpMbps)) : Math.max(1, Math.round(downMbps * 0.5));
  const latencyMs = vm?.netLatencyMs !== undefined ? Math.max(0, Number(vm.netLatencyMs)) : 14;
  const lossPct = vm?.netLossPct !== undefined ? Math.max(0, Math.min(100, Number(vm.netLossPct))) : 0;
  const isOnline = nt.online && downMbps > 0;
  // Convert Mbps to MB/s (1 byte = 8 bits), applying slight packet-loss TCP retransmit overhead
  const lossPenalty = Math.max(0.08, 1 - (lossPct / 100) * 1.4);
  const maxDownMBps = isOnline ? Math.max(0.01, (downMbps / 8) * lossPenalty) : 0;
  const maxUpMBps = isOnline ? Math.max(0.01, (upMbps / 8) * lossPenalty) : 0;
  return {
    type: nt.id,
    label: nt.label,
    driver: nt.driver,
    online: isOnline,
    downMbps,
    upMbps,
    latencyMs,
    lossPct,
    speedLabel: `${formatSpeedMbps(downMbps)}↓/${formatSpeedMbps(upMbps)}↑`,
    mbps: downMbps,
    maxMBps: maxDownMBps,
    maxDownMBps,
    maxUpMBps,
  };
}

export function getIoCacheFactor(cacheId) {
  return IO_CACHE_MODES.find((c) => c.id === cacheId)?.factor || 1.0;
}

export function getDiskTypeFactor(transport) {
  if (transport === 'nvme') return 1.0;
  if (transport === 'ssd') return 1.15;
  if (transport === 'sata') return 1.25;
  if (transport === 'hdd') return 1.85;
  return 1.2;
}

// Compute disk compile/I/O multiplier from actual read/write MB/s and IOPS when present
export function getDiskPerfFactor(diskOrTransport) {
  if (typeof diskOrTransport === 'string') return getDiskTypeFactor(diskOrTransport);
  if (!diskOrTransport) return 1.15;
  const r = Math.max(1, Number(diskOrTransport.readMBps) || 500);
  const w = Math.max(1, Number(diskOrTransport.writeMBps) || 400);
  const iops = Math.max(10, Number(diskOrTransport.iops) || 50000);
  const bw = (r * 0.6 + w * 0.4);
  // Reference modern NVMe: ~3200 MB/s, ~400k IOPS -> factor ~1.0
  const bwFactor = Math.pow(3200 / Math.max(10, bw), 0.16);
  const iopsFactor = Math.pow(400000 / Math.max(10, iops), 0.10);
  const baseType = getDiskTypeFactor(diskOrTransport.transport || diskOrTransport.type || 'ssd');
  return Math.max(0.75, Math.min(4.5, Number(((bwFactor * iopsFactor) * 0.72 + baseType * 0.28).toFixed(2))));
}

// Shared pure compile-time estimator with Amdahl's law diminishing returns!
export function computeCompileEstimate(recipe, hardware = null, jobs = null, diskObj = null) {
  const work = Math.max(1, Number(recipe?.work) || Math.max(1, Math.round((Number(recipe?.sizeKB) || 500) / 450)));
  const cpu = hardware?.cpu || { cores: 4, threads: 8, sockets: 1, baseMhz: 3300, boostMhz: 4600, cacheKB: 16384 };
  const memMB = Math.max(8, Number(hardware?.memory?.totalMB) || 8192);
  const cores = Math.max(1, Number(cpu.cores) || 4);
  const threads = Math.max(cores, Number(cpu.threads) || cores);
  const baseMhz = Math.max(100, Number(cpu.baseMhz) || 3000);
  const boostMhz = Math.max(100, Number(cpu.boostMhz) || baseMhz);
  const effMhz = Math.max(100, baseMhz * 0.45 + boostMhz * 0.55);

  const reqJobs = jobs ? Math.max(1, Math.min(512, Number(jobs))) : Math.max(1, threads);
  const usedJobs = Math.min(reqJobs, threads);
  const physUsed = Math.min(usedJobs, cores);
  const smtUsed = Math.max(0, usedJobs - cores);
  // Raw parallelism: physical cores scale well, SMT threads add ~28% extra
  const rawParallel = physUsed * 1.0 + smtUsed * 0.28;
  // Amdahl's law diminishing returns (serial link/configure phase ~4.5% of build)
  const serial = 0.045;
  const amdahlSpeedup = 1 / (serial + (1 - serial) / Math.max(0.5, rawParallel));
  // Baseline normalized around 4C/4T (-j4)
  const baselineSpeedup = 1 / (serial + (1 - serial) / 4);

  const clockFactor = 4000 / effMhz;
  const cacheMB = Math.max(0.016, (Number(cpu.cacheKB) || 8192) / 1024);
  const cacheFactor = Math.max(0.90, Math.min(1.22, Math.pow(16 / cacheMB, 0.06)));

  // Low-RAM pressure penalty (swap thrashing below neededMB)
  const perJobMB = work >= 300 ? 750 : 380;
  const effJobsForRam = Math.min(reqJobs, Math.max(1, Math.round(usedJobs * 0.5)));
  const neededMB = effJobsForRam * perJobMB + 512;
  let ramFactor = 1.0;
  if (memMB < 192) ramFactor = 4.5;
  else if (memMB < 384) ramFactor = 3.2;
  else if (memMB < neededMB) ramFactor = Math.min(3.0, neededMB / memMB);

  const disk = diskObj || hardware?.disks?.[0] || null;
  const diskFactor = getDiskPerfFactor(disk);
  const ioCacheFactor = getIoCacheFactor(hardware?.ioOptions?.cache || 'writeback');
  const transport = disk?.transport || disk?.type || (typeof disk === 'string' ? disk : 'nvme');

  // Calibrated so linux-kernel (work=520) takes:
  //   ~40m+ on 1C / 256MB / slow HDD
  //   ~8-10m on 4C/8T / 8GB / SSD
  //   ~2-3m on 64C / 256GB / NVMe (diminishing returns via Amdahl's law!)
  const baseSec = work * 1.05 * (baselineSpeedup / amdahlSpeedup) * clockFactor * cacheFactor * ramFactor * diskFactor * ioCacheFactor;
  return {
    totalSec: Math.max(1.0, Number(baseSec.toFixed(1))),
    usedJobs,
    amdahlSpeedup: Number(amdahlSpeedup.toFixed(2)),
    parallelFactor: Number(amdahlSpeedup.toFixed(2)),
    clockFactor: Number(clockFactor.toFixed(2)),
    cacheFactor: Number(cacheFactor.toFixed(2)),
    ramFactor: Number(ramFactor.toFixed(2)),
    diskFactor: Number(diskFactor.toFixed(2)),
    ioCacheFactor: Number(ioCacheFactor.toFixed(2)),
    transport,
  };
}

export function formatCompileDuration(sec) {
  const s = Math.max(1, Math.round(sec));
  if (s >= 3600) {
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    return m ? `${h}h ${m}m` : `${h}h`;
  }
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return rem ? `${m}m ${rem}s` : `${m}m`;
}

export function estimateKernelCompileForVM(vm) {
  const hw = buildHardwareFromVM(vm);
  const est = computeCompileEstimate(KERNEL_RECIPE, hw, hw.cpu.threads, hw.disks[0]);
  return { ...est, formatted: formatCompileDuration(est.totalSec) };
}

export function formatVmSummaryLine(vm) {
  const fw = (vm.firmware || 'uefi').toUpperCase();
  const ram = formatRamMB(vm.ramMB, { compact: true });
  const speedTag = vm.speedMode === 'instant' ? 'INST' : vm.speedMode === 'fast' ? '10x' : '1x';
  const persTag = vm.persistent ? 'P' : 'TMP';
  const totalCores = (vm.cpuSockets || 1) * (vm.cpuCoresPerSocket || vm.cpuCores || 1);
  return `${vm.name} | ${totalCores}C/${ram} | ${fw} | ${speedTag} | ${persTag}`;
}

function deterministicMac(seedStr, salt = 0) {
  let h = 2166136261 ^ salt;
  for (let i = 0; i < seedStr.length; i++) {
    h ^= seedStr.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  const bytes = [0x52, 0x54, 0x00, (h >>> 16) & 0xff, (h >>> 8) & 0xff, h & 0xff];
  return bytes.map((b) => b.toString(16).padStart(2, '0')).join(':');
}

export function buildHardwareFromVM(rawVm) {
  const vm = migrateVMConfig(rawVm);
  const netInfo = getNetworkProfile(vm);
  const sockets = Math.max(1, Number(vm.cpuSockets) || 1);
  const coresPerSocket = Math.max(1, Number(vm.cpuCoresPerSocket) || 4);
  const threadsPerCore = Math.max(1, Number(vm.cpuThreadsPerCore) || 1);
  const cores = sockets * coresPerSocket;
  const threads = cores * threadsPerCore;
  const baseMhz = Math.round((Number(vm.cpuBaseGhz) || 3.3) * 1000);
  const boostMhz = Math.round((Number(vm.cpuBoostGhz) || Number(vm.cpuBaseGhz) || 3.3) * 1000);
  const cacheKB = Math.max(16, Math.round(Number(vm.cpuCacheKB) || 16384));
  const gpuDriver = inferGpuDriver(vm.gpuName);
  const gpuInfo = {
    id: vm.gpuId || 'custom',
    name: vm.gpuName,
    driver: gpuDriver,
    vramMB: Math.max(1, Math.round(Number(vm.gpuVramMB) || 512)),
  };
  const disks = normalizeDisks(vm.disks);
  const hasNvme = disks.some((d) => d.type === 'nvme');
  const hasSata = disks.some((d) => d.type !== 'nvme');
  const macEth = deterministicMac(vm.id || vm.name || 'aethxl', 1);
  const macWifi = deterministicMac(vm.id || vm.name || 'aethxl', 2);

  const vramTag = formatRamMB(gpuInfo.vramMB, { compact: true });
  const pci = [
    { slot: '00:00.0', class: 'Host bridge', name: `Aethxl ${vm.hypervisor || 'KVM'} Q35 Host Bridge`, driver: 'intel_agp' },
    { slot: '00:01.0', class: 'PCI bridge', name: 'Aethxl PCIe Root Port #1', driver: 'pcieport' },
    { slot: '01:00.0', class: 'VGA compatible controller', name: `${gpuInfo.name} [VRAM ${vramTag}]`, driver: gpuInfo.driver },
  ];
  if (vm.audio && vm.audio !== 'None') {
    pci.push({ slot: '01:00.1', class: 'Audio device', name: `${vm.audio} Virtual Audio Controller`, driver: vm.audio === 'VirtIO Sound' ? 'virtio_snd' : 'snd_hda_intel' });
  }
  if (hasNvme) {
    pci.push({ slot: '02:00.0', class: 'Non-Volatile memory controller', name: 'Aethxl Virtual NVMe SSD Controller', driver: 'nvme' });
  }
  if (netInfo.type !== 'none') {
    pci.push({
      slot: '03:00.0',
      class: 'Ethernet controller',
      name: `${netInfo.label} Virtual NIC (${netInfo.speedLabel}, ${netInfo.latencyMs}ms${netInfo.lossPct > 0 ? `, ${netInfo.lossPct}% loss` : ''})`,
      driver: netInfo.driver,
    });
  }
  if (netInfo.type !== 'none' && netInfo.type !== 'host-only') {
    pci.push({ slot: '04:00.0', class: 'Network controller', name: 'Intel Corporation Wi-Fi 6E AX210 (simulated)', driver: 'iwlwifi' });
  }
  pci.push({ slot: '05:00.0', class: 'USB controller', name: `Aethxl Virtual ${vm.usbController || 'xhci (USB 3.2)'} Controller`, driver: (vm.usbController || '').startsWith('ehci') ? 'ehci_hcd' : (vm.usbController || '').startsWith('uhci') ? 'uhci_hcd' : 'xhci_hcd' });
  if (hasSata || vm.cdromAttached) {
    pci.push({ slot: '05:00.3', class: 'SATA controller', name: 'ICH9 6-port SATA Controller [AHCI]', driver: 'ahci' });
  }
  if (vm.rng) {
    pci.push({ slot: '06:00.0', class: 'Unclassified device', name: 'Red Hat, Inc. VirtIO RNG Device', driver: 'virtio_rng' });
  }
  if (vm.tpm) {
    pci.push({ slot: '06:00.1', class: 'Encryption controller', name: 'Virtual TPM 2.0 (CRB Interface)', driver: 'tpm_crb' });
  }

  const usb = [
    { bus: '001', dev: '001', id: '1d6b:0002', name: `Linux Foundation ${(vm.usbController || '').startsWith('xhci') ? '3.0' : '2.0'} root hub` },
    { bus: '001', dev: '002', id: '3434:0310', name: 'Aethxl Virtual Keyboard (ANSI)' },
  ];
  if (vm.usbTablet) usb.push({ bus: '001', dev: '003', id: '0627:0001', name: 'Aethxl Virtual USB Tablet' });
  if (vm.cdromAttached) usb.push({ bus: '002', dev: '001', id: '0781:55ae', name: 'Aethxl Live ISO Virtual Optical Drive' });

  const nics = [];
  if (netInfo.type !== 'none') {
    nics.push({
      name: 'enp3s0',
      type: 'ethernet',
      mac: macEth,
      driver: netInfo.driver,
      speed: netInfo.speedLabel,
      maxMBps: netInfo.maxDownMBps,
      netType: netInfo.type,
      carrier: netInfo.online || netInfo.type === 'host-only',
    });
  }
  if (netInfo.type !== 'none' && netInfo.type !== 'host-only') {
    nics.push({
      name: 'wlan0',
      type: 'wifi',
      mac: macWifi,
      driver: 'iwlwifi',
      speed: netInfo.speedLabel,
      maxMBps: netInfo.maxDownMBps,
      netType: netInfo.type,
      carrier: false,
    });
  }

  const modules = [
    ...(hasNvme ? [{ name: 'nvme', size: 57344, usedBy: [] }, { name: 'nvme_core', size: 184320, usedBy: ['nvme'] }] : []),
    { name: gpuInfo.driver, size: 12288000, usedBy: [] },
    ...(netInfo.type !== 'none' ? [{ name: netInfo.driver, size: 118784, usedBy: [] }] : []),
    { name: 'snd_hda_intel', size: 61440, usedBy: [] },
    { name: 'ext4', size: 1024000, usedBy: [] },
    { name: 'btrfs', size: 1966080, usedBy: [] },
    { name: 'ahci', size: 49152, usedBy: [] },
    { name: 'xhci_hcd', size: 335872, usedBy: [] },
    { name: 'virtio_pci', size: 65536, usedBy: [] },
    { name: 'loop', size: 40960, usedBy: [] },
    { name: 'tmpfs', size: 16384, usedBy: [] },
  ];

  const ramSpeedMTs = vm.ramSpeedMTs || 5200;
  const memType = `${ramSpeedMTs >= 4400 ? 'DDR5' : 'DDR4'}-${ramSpeedMTs}`;
  return {
    vendor: 'Aethxl Hypervisor',
    product: `AX-VM (${vm.hypervisor || 'KVM'}) — ${vm.name}`,
    hypervisor: vm.hypervisor || 'KVM',
    biosVersion: vm.firmware === 'bios' ? 'SeaBIOS 1.16.3 (Legacy MBR)' : 'AX-OVMF UEFI 2.14.0 (x86_64)',
    biosDate: '09/12/2026',
    resolution: vm.resolution || '1920x1080',
    refreshHz: Number(vm.refreshHz) || 60,
    gpu: gpuInfo,
    ioOptions: {
      cache: vm.ioCache || 'writeback',
      engine: vm.ioEngine || 'io_uring',
      discard: Boolean(vm.ioDiscard),
    },
    netProfile: netInfo,
    cdrom: vm.cdromAttached ? { ...AETHXL_ISO_IMAGE, name: 'sr0', path: '/dev/sr0' } : null,
    cpu: {
      model: vm.cpuModel,
      vendorId: vm.cpuVendor || inferCpuVendor(vm.cpuModel),
      sockets,
      coresPerSocket,
      threadsPerCore,
      cores,
      threads,
      baseMhz,
      boostMhz,
      cacheKB,
      flags: 'fpu vme de pse tsc msr pae mce cx8 apic sep mtrr pge mca cmov pat pse36 clflush mmx fxsr sse sse2 ht syscall nx pdpe1gb rdtscp lm constant_tsc rep_good nopl nonstop_tsc cpuid pni pclmulqdq ssse3 fma cx16 sse4_1 sse4_2 x2apic movbe popcnt aes xsave avx f16c rdrand hypervisor avx2 bmi1 bmi2',
    },
    memory: {
      totalMB: Math.max(8, Number(vm.ramMB) || 8192),
      speedMTs: ramSpeedMTs,
      type: memType,
      channels: cores >= 16 ? 8 : cores >= 8 ? 4 : cores >= 4 ? 2 : 1,
    },
    disks,
    pci,
    usb,
    nics,
    wifiNetworks: [
      { ssid: 'Aethxl-Lab-5G', bssid: 'A4:2B:8C:11:4F:02', signal: -42, channel: 36, security: 'WPA3-SAE' },
      { ssid: 'Nusantara-Fiber', bssid: 'D8:47:32:9A:21:88', signal: -55, channel: 149, security: 'WPA2-PSK' },
      { ssid: 'Cafe-SG-Guest', bssid: '00:1A:2B:3C:4D:5E', signal: -67, channel: 6, security: 'OPEN' },
      { ssid: 'HomeNet-2.4G', bssid: 'BC:F8:8B:72:05:19', signal: -73, channel: 11, security: 'WPA2-PSK' },
    ],
    modules,
  };
}
