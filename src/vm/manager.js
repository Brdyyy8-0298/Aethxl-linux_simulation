// Keyboard-driven TUI VM Manager for Aethxl Linux
// Supports free-text typed entry for every spec field, live validation & non-blocking warnings,
// live kernel compile estimate (Amdahl's law), multi-disk editor with shrink warning,
// JSON export/import, presets (pre-fill only), and non-persistent RAM disks vs IndexedDB persistence.

import { runTUI } from '../apps/tui.js';
import { SGR } from '../core/ansi.js';
import { idbGet, idbSet, idbDelete } from '../core/storage.js';
import {
  AETHXL_ISO_IMAGE,
  SPEED_MODES,
  FIRMWARE_MODES,
  BOOT_ORDERS,
  NETWORK_TYPES,
  DISK_TYPES,
  IO_CACHE_MODES,
  IO_ENGINES,
  HYPERVISORS,
  USB_CONTROLLERS,
  AUDIO_DEVICES,
  DEFAULT_DISK_SPECS,
  VM_PRESETS,
  migrateVMConfig,
  createVMFromPreset,
  cloneVM,
  inferCpuVendor,
  getNetworkProfile,
  estimateKernelCompileForVM,
  normalizeDisks,
} from './presets.js';
import {
  GB,
  formatByteSize,
  formatRamMB,
  formatCacheKB,
  formatSpeedMbps,
  validateVMField,
  validateDiskField,
  validateVMConfig,
  collectVMWarnings,
  makeUniqueVmName,
  exportVMToJSON,
  importVMFromJSON,
} from './units.js';

export const VM_CONFIGS_KEY = 'aethxl_vm_configs_v1';
export const LEGACY_STATE_KEY = 'aethxl_sys_state_v1';
export const vmDiskKey = (vmId) => `aethxl_vm_disk_${vmId}`;

// In-memory disk state for non-persistent VMs: survives reboot/poweroff/reset in same tab,
// wiped automatically when the tab closes or reloads.
export const sessionDiskCache = new Map();

export async function loadVMRegistry() {
  const saved = await idbGet(VM_CONFIGS_KEY);
  const legacy = await idbGet(LEGACY_STATE_KEY);
  let vms = Array.isArray(saved?.vms) && saved.vms.length > 0
    ? saved.vms.map((v) => migrateVMConfig(v))
    : null;
  if (!vms) {
    vms = [
      createVMFromPreset('mid', { id: 'vm_default_mid', name: 'aethxl-mid', persistent: false }),
      createVMFromPreset('low', { id: 'vm_default_low', name: 'aethxl-low', persistent: false }),
      createVMFromPreset('high', { id: 'vm_default_high', name: 'aethxl-high', persistent: false }),
    ];
    await saveVMRegistry(vms, vms[0].id);
  }
  const selectedId = saved?.selectedId && vms.some((v) => v.id === saved.selectedId) ? saved.selectedId : vms[0].id;
  return { vms, selectedId, hasLegacy: Boolean(legacy) };
}

export async function saveVMRegistry(vms, selectedId) {
  await idbSet(VM_CONFIGS_KEY, { version: 2, selectedId, vms });
}

export async function loadVMDiskState(vm) {
  if (vm.persistent) {
    const saved = await idbGet(vmDiskKey(vm.id));
    if (saved) return saved;
  }
  if (sessionDiskCache.has(vm.id)) {
    return sessionDiskCache.get(vm.id);
  }
  return null;
}

export async function saveVMDiskState(vm, snapshot) {
  sessionDiskCache.set(vm.id, snapshot);
  if (vm.persistent) {
    await idbSet(vmDiskKey(vm.id), snapshot);
  }
}

export async function resetVMSessionDisk(vm) {
  sessionDiskCache.delete(vm.id);
}

export async function deleteVMDiskState(vmId) {
  sessionDiskCache.delete(vmId);
  await idbDelete(vmDiskKey(vmId));
}

function cycle(list, current, dir = 1) {
  const idx = list.indexOf(current);
  if (idx < 0) return list[0];
  return list[(idx + dir + list.length) % list.length];
}

function fmtDisksShort(disks = []) {
  return disks.map((d) => `${d.name}:${formatByteSize(d.sizeBytes || (d.sizeGB || 64) * GB, { compact: true })} ${String(d.type).toUpperCase()}`).join(', ') || 'none';
}

function syncDerivedCpu(vm) {
  const s = Math.max(1, Number(vm.cpuSockets) || 1);
  const c = Math.max(1, Number(vm.cpuCoresPerSocket) || 1);
  vm.cpuCores = s * c;
  vm.cpuClockGhz = vm.cpuBaseGhz;
  vm.cpuVendor = inferCpuVendor(vm.cpuModel);
}

function buildEditFields(vm) {
  const bo = BOOT_ORDERS.find((b) => b.id === vm.bootOrder) || BOOT_ORDERS[0];
  const spd = SPEED_MODES.find((s) => s.id === vm.speedMode) || SPEED_MODES[0];
  const ioC = IO_CACHE_MODES.find((c) => c.id === vm.ioCache) || IO_CACHE_MODES[0];
  const net = getNetworkProfile(vm);
  const s = Math.max(1, Number(vm.cpuSockets) || 1);
  const c = Math.max(1, Number(vm.cpuCoresPerSocket) || 1);
  const t = Math.max(1, Number(vm.cpuThreadsPerCore) || 1);
  return [
    { key: 'name', group: 'General', label: 'VM Name', impact: 'cosmetic', value: vm.name, kind: 'text', raw: vm.name, hint: 'Unique name (letters, digits, . _ -)' },
    { key: 'description', group: 'General', label: 'Description', impact: 'cosmetic', value: vm.description || '(none)', kind: 'text', raw: vm.description || '', hint: 'Optional note about this VM' },
    { key: 'speedMode', group: 'General', label: 'Simulation Speed', impact: 'real', value: spd.label, kind: 'cycle' },
    { key: 'persistent', group: 'General', label: 'Persistent Disk (IDB)', impact: 'real', value: vm.persistent ? 'ON (saved in IndexedDB)' : 'OFF (wiped on reload)', kind: 'toggle' },
    { key: 'cpuModel', group: 'CPU', label: 'CPU Model Name', impact: 'cosmetic', value: vm.cpuModel, kind: 'text', raw: vm.cpuModel, hint: 'Any CPU model string' },
    { key: 'cpuSockets', group: 'CPU', label: 'Sockets', impact: 'real', value: `${s} (${s * c}C / ${s * c * t}T total)`, kind: 'text', raw: String(s), hint: 'Whole number, 1-64' },
    { key: 'cpuCoresPerSocket', group: 'CPU', label: 'Cores per Socket', impact: 'real', value: `${c}`, kind: 'text', raw: String(c), hint: 'Whole number, 1-256' },
    { key: 'cpuThreadsPerCore', group: 'CPU', label: 'Threads per Core', impact: 'real', value: `${t}`, kind: 'text', raw: String(t), hint: 'Whole number, 1-8 (e.g. 1 or 2)' },
    { key: 'cpuBaseGhz', group: 'CPU', label: 'Base Clock (GHz)', impact: 'real', value: `${Number(vm.cpuBaseGhz).toFixed(2)} GHz`, kind: 'text', raw: String(vm.cpuBaseGhz), hint: 'Number in GHz (e.g. 2.0, 3.8)' },
    { key: 'cpuBoostGhz', group: 'CPU', label: 'Boost Clock (GHz)', impact: 'real', value: `${Number(vm.cpuBoostGhz).toFixed(2)} GHz`, kind: 'text', raw: String(vm.cpuBoostGhz), hint: 'Number in GHz (e.g. 2.6, 5.4)' },
    { key: 'cpuCacheKB', group: 'CPU', label: 'L3 Cache Size', impact: 'real', value: formatCacheKB(vm.cpuCacheKB), kind: 'text', raw: formatCacheKB(vm.cpuCacheKB), hint: 'Units: KB, MB, or GB (e.g. 16 MB)' },
    { key: 'ramMB', group: 'Memory', label: 'RAM Amount', impact: 'real', value: formatRamMB(vm.ramMB), kind: 'text', raw: formatRamMB(vm.ramMB), hint: 'Units: MB or GB (e.g. 256 MB, 256 GB)' },
    { key: 'ramSpeedMTs', group: 'Memory', label: 'RAM Speed (MT/s)', impact: 'cosmetic', value: `${vm.ramSpeedMTs} MT/s`, kind: 'text', raw: String(vm.ramSpeedMTs), hint: 'Integer MT/s (e.g. 2666, 6400)' },
    { key: 'firmware', group: 'Boot', label: 'Firmware', impact: 'real', value: (vm.firmware || 'uefi').toUpperCase() + (vm.firmware === 'bios' ? ' (GRUB/Limine/SYSLINUX)' : ' (No SYSLINUX)'), kind: 'cycle' },
    { key: 'bootOrder', group: 'Boot', label: 'Boot Order', impact: 'real', value: bo.label, kind: 'cycle' },
    { key: 'cdromAttached', group: 'Boot', label: 'CD-ROM Image', impact: 'real', value: vm.cdromAttached ? AETHXL_ISO_IMAGE.id : '(Ejected)', kind: 'toggle' },
    { key: 'disks', group: 'Storage', label: 'Virtual Disks', impact: 'real', value: `${vm.disks.length} disk(s): ${fmtDisksShort(vm.disks)} [Enter]`, kind: 'disks' },
    { key: 'ioCache', group: 'I/O', label: 'Disk I/O Cache', impact: 'real', value: ioC.label, kind: 'cycle' },
    { key: 'ioEngine', group: 'I/O', label: 'I/O Engine', impact: 'cosmetic', value: vm.ioEngine || 'io_uring', kind: 'cycle' },
    { key: 'ioDiscard', group: 'I/O', label: 'TRIM / Discard', impact: 'cosmetic', value: vm.ioDiscard ? 'ON' : 'OFF', kind: 'toggle' },
    { key: 'netType', group: 'Network', label: 'Network Type', impact: 'real', value: net.label, kind: 'cycle' },
    { key: 'netDownMbps', group: 'Network', label: 'Download Speed', impact: 'real', value: formatSpeedMbps(vm.netDownMbps), kind: 'text', raw: formatSpeedMbps(vm.netDownMbps), hint: 'Units: Kbps, Mbps, Gbps, MB/s' },
    { key: 'netUpMbps', group: 'Network', label: 'Upload Speed', impact: 'real', value: formatSpeedMbps(vm.netUpMbps), kind: 'text', raw: formatSpeedMbps(vm.netUpMbps), hint: 'Units: Kbps, Mbps, Gbps, MB/s' },
    { key: 'netLatencyMs', group: 'Network', label: 'Latency (ms)', impact: 'real', value: `${vm.netLatencyMs} ms`, kind: 'text', raw: String(vm.netLatencyMs), hint: 'Milliseconds (0-10000)' },
    { key: 'netLossPct', group: 'Network', label: 'Packet Loss (%)', impact: 'real', value: `${vm.netLossPct}%`, kind: 'text', raw: String(vm.netLossPct), hint: 'Percentage (0-100)' },
    { key: 'gpuName', group: 'Display', label: 'GPU Name', impact: 'cosmetic', value: vm.gpuName, kind: 'text', raw: vm.gpuName, hint: 'Any GPU adapter name' },
    { key: 'gpuVramMB', group: 'Display', label: 'GPU VRAM', impact: 'cosmetic', value: formatRamMB(vm.gpuVramMB), kind: 'text', raw: formatRamMB(vm.gpuVramMB), hint: 'Units: MB or GB (e.g. 512 MB, 24 GB)' },
    { key: 'resolution', group: 'Display', label: 'Resolution', impact: 'cosmetic', value: vm.resolution, kind: 'text', raw: vm.resolution, hint: 'WIDTHxHEIGHT (e.g. 1920x1080)' },
    { key: 'refreshHz', group: 'Display', label: 'Refresh Rate (Hz)', impact: 'cosmetic', value: `${vm.refreshHz} Hz`, kind: 'text', raw: String(vm.refreshHz), hint: 'Integer Hz (1-1000)' },
    { key: 'hypervisor', group: 'Platform', label: 'Hypervisor', impact: 'cosmetic', value: vm.hypervisor, kind: 'cycle' },
    { key: 'usbController', group: 'Devices', label: 'USB Controller', impact: 'cosmetic', value: vm.usbController, kind: 'cycle' },
    { key: 'usbTablet', group: 'Devices', label: 'USB Tablet Pointer', impact: 'cosmetic', value: vm.usbTablet ? 'ON' : 'OFF', kind: 'toggle' },
    { key: 'audio', group: 'Devices', label: 'Audio Device', impact: 'cosmetic', value: vm.audio, kind: 'cycle' },
    { key: 'tpm', group: 'Devices', label: 'TPM 2.0', impact: 'cosmetic', value: vm.tpm ? 'ON' : 'OFF', kind: 'toggle' },
    { key: 'rng', group: 'Devices', label: 'VirtIO RNG', impact: 'cosmetic', value: vm.rng ? 'ON' : 'OFF', kind: 'toggle' },
  ];
}

function adjustCycleField(vm, key, dir = 1) {
  switch (key) {
    case 'speedMode': vm.speedMode = cycle(SPEED_MODES.map((s) => s.id), vm.speedMode, dir); break;
    case 'persistent': vm.persistent = !vm.persistent; break;
    case 'firmware': vm.firmware = cycle(FIRMWARE_MODES, vm.firmware, dir); break;
    case 'bootOrder': vm.bootOrder = cycle(BOOT_ORDERS.map((b) => b.id), vm.bootOrder, dir); break;
    case 'cdromAttached': vm.cdromAttached = !vm.cdromAttached; break;
    case 'ioCache': vm.ioCache = cycle(IO_CACHE_MODES.map((c) => c.id), vm.ioCache, dir); break;
    case 'ioEngine': vm.ioEngine = cycle(IO_ENGINES, vm.ioEngine, dir); break;
    case 'ioDiscard': vm.ioDiscard = !vm.ioDiscard; break;
    case 'netType': vm.netType = cycle(NETWORK_TYPES.map((t) => t.id), vm.netType, dir); break;
    case 'hypervisor': vm.hypervisor = cycle(HYPERVISORS, vm.hypervisor, dir); break;
    case 'usbController': vm.usbController = cycle(USB_CONTROLLERS, vm.usbController, dir); break;
    case 'usbTablet': vm.usbTablet = !vm.usbTablet; break;
    case 'audio': vm.audio = cycle(AUDIO_DEVICES, vm.audio, dir); break;
    case 'tpm': vm.tpm = !vm.tpm; break;
    case 'rng': vm.rng = !vm.rng; break;
    default: break;
  }
}

const DISK_COLS = [
  { key: 'name', label: 'Name', hint: 'Disk name (e.g. sda, nvme0n1, data)' },
  { key: 'type', label: 'Type', hint: 'Type: HDD, SSD, or NVMe' },
  { key: 'sizeBytes', label: 'Size', hint: 'Simulated size: MB, GB, or TB (e.g. 4 TB)' },
  { key: 'readMBps', label: 'Read', hint: 'Read speed in MB/s (1-100000)' },
  { key: 'writeMBps', label: 'Write', hint: 'Write speed in MB/s (1-100000)' },
  { key: 'iops', label: 'IOPS', hint: 'Random IOPS (10-10000000)' },
];

export async function runVMManager(tty, initialRegistry = null) {
  const reg = initialRegistry || await loadVMRegistry();
  const vms = reg.vms.map((v) => migrateVMConfig(v));
  let selectedIdx = Math.max(0, vms.findIndex((v) => v.id === reg.selectedId));
  let hasLegacy = Boolean(reg.hasLegacy);

  // Modes: 'list' | 'edit' | 'editInput' | 'disks' | 'diskInput' | 'confirmShrink' | 'preset' | 'confirmDelete' | 'exportJson' | 'importJson'
  let mode = 'list';
  let editVm = null;
  let editOrigSizes = new Map(); // disk index/id -> original sizeBytes for shrink warning
  let editIsNew = false;
  let editIdx = 0;
  let editScroll = 0;
  let diskIdx = 0;
  let diskCol = 2; // default highlight Size
  let presetIdx = 1;
  let inputBuf = '';
  let inputErr = '';
  let inputTarget = null; // { kind: 'vm'|'disk', key, label, hint }
  let pendingShrink = null; // { diskIdx, newBytes, oldBytes }
  let exportLines = [];
  let exportScroll = 0;
  let exportText = '';
  let exportVmName = '';
  let importBuf = '';
  let importErr = '';
  let statusMsg = hasLegacy
    ? 'Legacy saved disk detected (preserved untouched). Press "i" to clone it into a new persistent VM.'
    : 'Powered-off VMs are editable anytime. Press "e" to type custom specs, "x"/"j" JSON export/import.';

  const persistList = () => {
    const sel = vms[selectedIdx] || vms[0];
    return saveVMRegistry(vms, sel?.id || '');
  };

  const renderList = (buf, cols, rows) => {
    const split = Math.max(30, Math.min(44, Math.floor(cols * 0.41)));
    const bodyTop = 2;
    const bodyBot = rows - 4;

    buf.text(0, 0, ` Aethxl VM Manager  |  Image: ${AETHXL_ISO_IMAGE.label} `.slice(0, cols).padEnd(cols), SGR.bgBlue + SGR.brightWhite);
    buf.text(1, 0, ` Virtual Machines (${vms.length}) `.padEnd(split) + '│' + ' Spec & Live Estimate  ([REAL] affects OS, [COSM] cosmetic) '.slice(0, Math.max(10, cols - split - 1)).padEnd(Math.max(10, cols - split - 1)), SGR.bold + SGR.cyan);

    for (let r = bodyTop; r <= bodyBot; r++) buf.set(r, split, '│', SGR.gray);

    const maxList = Math.max(1, bodyBot - bodyTop + 1);
    for (let i = 0; i < Math.min(vms.length, maxList); i++) {
      const vm = vms[i];
      const cores = (vm.cpuSockets || 1) * (vm.cpuCoresPerSocket || vm.cpuCores || 1);
      const ram = formatRamMB(vm.ramMB, { compact: true });
      const spd = vm.speedMode === 'instant' ? 'INST' : vm.speedMode === 'fast' ? '10x ' : '1x  ';
      const pTag = vm.persistent ? '[P]' : '[T]';
      const hasSess = sessionDiskCache.has(vm.id) ? '*' : ' ';
      const nameW = Math.max(4, split - 23);
      const line = ` ${i === selectedIdx ? '▸' : ' '} ${vm.name.slice(0, nameW).padEnd(nameW)} ${String(cores).padStart(2)}C/${ram.padEnd(4)} ${spd} ${pTag}${hasSess}`.slice(0, split).padEnd(split);
      buf.text(bodyTop + i, 0, line, i === selectedIdx ? SGR.bgCyan + SGR.black : '');
    }

    if (bodyBot - bodyTop > vms.length + 2) {
      buf.text(bodyBot - 2, 1, 'State: POWERED OFF (editable)', SGR.green);
      buf.text(bodyBot - 1, 1, '[P]=Persistent(IDB)  [T]=Temp', SGR.gray);
      buf.text(bodyBot, 1, '* = Active session disk in RAM', SGR.gray);
    }

    const sel = vms[selectedIdx];
    if (sel) {
      const rx = split + 2;
      const rw = Math.max(20, cols - rx - 1);
      const net = getNetworkProfile(sel);
      const spd = SPEED_MODES.find((s) => s.id === sel.speedMode) || SPEED_MODES[0];
      const kEst = estimateKernelCompileForVM(sel);
      const s = sel.cpuSockets || 1;
      const c = sel.cpuCoresPerSocket || sel.cpuCores || 4;
      const t = sel.cpuThreadsPerCore || 1;
      const lines = [
        ['Name', `${sel.name}  [POWERED OFF]`, 'cosmetic'],
        ['Desc', sel.description || '(none)', 'cosmetic'],
        ['Est. Kernel', `${kEst.formatted} (-j${kEst.usedJobs}, ${kEst.amdahlSpeedup}x Amdahl, disk ${kEst.diskFactor}x)`, 'real'],
        ['Speed', spd.label, 'real'],
        ['Persistence', sel.persistent ? 'Persistent (IndexedDB)' : 'Non-persistent (RAM until reload)', 'real'],
        ['CPU Model', sel.cpuModel, 'cosmetic'],
        ['CPU Topo', `${s}S/${c}C/${t}T (${s * c * t} thr) @ ${Number(sel.cpuBaseGhz).toFixed(2)}-${Number(sel.cpuBoostGhz).toFixed(2)} GHz, L3 ${formatCacheKB(sel.cpuCacheKB)}`, 'real'],
        ['RAM', `${formatRamMB(sel.ramMB)} (${sel.ramSpeedMTs} MT/s)`, 'real'],
        ['Firmware', `${(sel.firmware || 'uefi').toUpperCase()}  |  Boot: ${(BOOT_ORDERS.find((b) => b.id === sel.bootOrder) || BOOT_ORDERS[0]).label}`, 'real'],
        ['CD-ROM', sel.cdromAttached ? AETHXL_ISO_IMAGE.id : '(Ejected)', 'real'],
        ['Disks', fmtDisksShort(sel.disks), 'real'],
        ['I/O Cache', sel.ioCache, 'real'],
        ['I/O Engine', sel.ioEngine || 'io_uring', 'cosmetic'],
        ['Network', `${net.label} ${net.speedLabel} ${net.latencyMs}ms ${net.lossPct}% loss`, 'real'],
        ['GPU', `${sel.gpuName} (${formatRamMB(sel.gpuVramMB)})`, 'cosmetic'],
        ['Monitor', `${sel.resolution} @ ${sel.refreshHz}Hz`, 'cosmetic'],
        ['Hypervisor', sel.hypervisor, 'cosmetic'],
      ];
      lines.forEach(([k, v, imp], idx) => {
        const r = bodyTop + idx;
        if (r > bodyBot) return;
        const badge = imp === 'real' ? '[REAL]' : '[COSM]';
        buf.text(r, rx, badge, imp === 'real' ? SGR.green : SGR.gray);
        buf.text(r, rx + 7, `${k}:`.padEnd(13), SGR.bold + SGR.white);
        buf.text(r, rx + 20, String(v).slice(0, Math.max(4, rw - 20)), k === 'Est. Kernel' ? SGR.brightYellow : SGR.brightWhite);
      });

      const warns = collectVMWarnings(sel);
      if (warns.length > 0 && bodyTop + lines.length + 1 <= bodyBot) {
        buf.text(bodyTop + lines.length + 1, rx, `! ${warns[0]}`.slice(0, rw), SGR.yellow);
        if (warns[1] && bodyTop + lines.length + 2 <= bodyBot) {
          buf.text(bodyTop + lines.length + 2, rx, `! ${warns[1]}`.slice(0, rw), SGR.yellow);
        }
      }
    }

    buf.text(rows - 3, 0, ` ${statusMsg}`.slice(0, cols).padEnd(cols), SGR.yellow);
    const f1 = ' ↑/↓ Sel  Enter Start  n New  e Edit  c Clone  d Del  p Persist  m Speed ';
    const f2 = ' x Export JSON  j Import JSON  r Reset RAM disk  1/2/3 Preset ';
    buf.text(rows - 2, 0, f1.slice(0, cols).padEnd(cols), SGR.bgCyan + SGR.black);
    buf.text(rows - 1, 0, f2.slice(0, cols).padEnd(cols), SGR.bgCyan + SGR.black);
  };

  const renderEdit = (buf, cols, rows) => {
    const fields = buildEditFields(editVm);
    const kEst = estimateKernelCompileForVM(editVm);
    const header = ` ${editIsNew ? 'Create VM' : `Edit VM (POWERED OFF): ${editVm.name}`}   [Enter] Type value  [←/→/Space] Toggle/Cycle `;
    buf.text(0, 0, header.slice(0, cols).padEnd(cols), SGR.bgBlue + SGR.brightWhite);
    const estLine = ` Est. Kernel Compile (linux-6.18.4-lts): ${kEst.formatted}  |  -j${kEst.usedJobs}  Amdahl ${kEst.amdahlSpeedup}x  Clock ${kEst.clockFactor}x  RAM ${kEst.ramFactor}x  Disk ${kEst.diskFactor}x `;
    buf.text(1, 0, estLine.slice(0, cols).padEnd(cols), SGR.bgBlack + SGR.brightYellow);

    const maxVis = Math.max(4, rows - 6);
    editIdx = Math.max(0, Math.min(editIdx, fields.length - 1));
    if (editIdx < editScroll) editScroll = editIdx;
    if (editIdx >= editScroll + maxVis) editScroll = editIdx - maxVis + 1;

    for (let i = 0; i < maxVis; i++) {
      const f = fields[editScroll + i];
      if (!f) break;
      const r = 2 + i;
      const isSel = editScroll + i === editIdx;
      const badge = f.impact === 'real' ? '[REAL]    ' : '[COSMETIC]';
      const line = ` ${isSel ? '▸' : ' '} ${badge} ${f.group.padEnd(8)} ${f.label.padEnd(23)} ${String(f.value)}`.slice(0, cols).padEnd(cols);
      if (isSel) {
        buf.text(r, 0, line, SGR.bgCyan + SGR.black);
      } else {
        buf.text(r, 0, '   ', '');
        buf.text(r, 3, badge, f.impact === 'real' ? SGR.green : SGR.gray);
        buf.text(r, 14, `${f.group.padEnd(8)} `, SGR.cyan);
        buf.text(r, 23, `${f.label.padEnd(23)} `, SGR.white);
        buf.text(r, 47, String(f.value).slice(0, Math.max(4, cols - 48)), SGR.brightWhite);
      }
    }

    const warns = collectVMWarnings(editVm);
    const warnMsg = warns.length ? `! Warning: ${warns[0]}${warns.length > 1 ? ` (+${warns.length - 1} more)` : ''}` : statusMsg;
    buf.text(rows - 3, 0, ` ${warnMsg}`.slice(0, cols).padEnd(cols), warns.length ? SGR.yellow : SGR.green);
    if (mode === 'editInput' && inputTarget) {
      buf.text(rows - 2, 0, ` ${inputErr || inputTarget.hint} `.slice(0, cols).padEnd(cols), inputErr ? SGR.bgRed + SGR.brightWhite : SGR.bgBlack + SGR.cyan);
      buf.text(rows - 1, 0, ` ${inputTarget.label}: ${inputBuf}_   (Enter apply, Esc cancel) `.slice(0, cols).padEnd(cols), SGR.bgBlue + SGR.brightWhite);
    } else {
      const hintLine = fields[editIdx]?.hint ? ` Tip: ${fields[editIdx].hint}` : ' Powered-off VM — all fields editable.';
      buf.text(rows - 2, 0, hintLine.slice(0, cols).padEnd(cols), SGR.gray);
      buf.text(rows - 1, 0, ' ↑/↓ Field  Enter Type/Open  ←/→/Space Toggle  s Save  Esc Cancel '.slice(0, cols).padEnd(cols), SGR.bgCyan + SGR.black);
    }
  };

  const renderDisks = (buf, cols, rows) => {
    const kEst = estimateKernelCompileForVM(editVm);
    buf.text(0, 0, ` Virtual Disks — ${editVm.name}   (simulated sizes: 4 TB uses 0 MB browser RAM) `.slice(0, cols).padEnd(cols), SGR.bgBlue + SGR.brightWhite);
    buf.text(1, 0, ` Est. Kernel Compile: ${kEst.formatted}  (root disk factor: ${kEst.diskFactor}x) `.slice(0, cols).padEnd(cols), SGR.brightYellow);
    buf.text(3, 2, '  #   Name          Type   Size      Read(MB/s) Write(MB/s) IOPS', SGR.bold + SGR.cyan);
    editVm.disks.forEach((d, i) => {
      const r = 5 + i;
      if (r >= rows - 4) return;
      const isRow = i === diskIdx;
      const cells = [
        String(d.name || `d${i}`).slice(0, 13).padEnd(13),
        String(d.type || 'ssd').toUpperCase().slice(0, 6).padEnd(6),
        formatByteSize(d.sizeBytes || (d.sizeGB || 64) * GB, { compact: true }).slice(0, 9).padEnd(9),
        String(d.readMBps || 500).slice(0, 10).padEnd(10),
        String(d.writeMBps || 400).slice(0, 11).padEnd(11),
        String(d.iops || 50000).slice(0, 10).padEnd(10),
      ];
      buf.text(r, 2, `${isRow ? '▸' : ' '} ${String(i + 1).padEnd(3)}`, isRow ? SGR.cyan : '');
      let x = 8;
      cells.forEach((cell, cIdx) => {
        const isCell = isRow && cIdx === diskCol;
        buf.text(r, x, cell, isCell ? SGR.bgCyan + SGR.black : isRow ? SGR.brightWhite : '');
        x += cell.length + 1;
      });
    });

    if (mode === 'confirmShrink' && pendingShrink) {
      const boxW = Math.min(cols - 6, 62);
      const bx = Math.floor((cols - boxW) / 2);
      const by = Math.floor(rows / 2) - 2;
      buf.text(by, bx, ' WARNING: Disk Shrink Data Loss '.padEnd(boxW), SGR.bgRed + SGR.brightWhite);
      buf.text(by + 1, bx, ` Shrinking ${editVm.disks[pendingShrink.diskIdx]?.name} from ${formatByteSize(pendingShrink.oldBytes)} to ${formatByteSize(pendingShrink.newBytes)}!`.slice(0, boxW).padEnd(boxW), SGR.bgBlack + SGR.yellow);
      buf.text(by + 2, bx, ' Files beyond the new size may be lost or fail writes.'.slice(0, boxW).padEnd(boxW), SGR.bgBlack + SGR.white);
      buf.text(by + 3, bx, ' Press y to shrink anyway, n or Esc to cancel '.padEnd(boxW), SGR.bgBlack + SGR.brightWhite);
      return;
    }

    if (mode === 'diskInput' && inputTarget) {
      buf.text(rows - 2, 0, ` ${inputErr || inputTarget.hint} `.slice(0, cols).padEnd(cols), inputErr ? SGR.bgRed + SGR.brightWhite : SGR.bgBlack + SGR.cyan);
      buf.text(rows - 1, 0, ` Disk ${diskIdx + 1} ${inputTarget.label}: ${inputBuf}_   (Enter apply, Esc cancel) `.slice(0, cols).padEnd(cols), SGR.bgBlue + SGR.brightWhite);
    } else {
      buf.text(rows - 2, 0, ` Disks: ${editVm.disks.length} (unlimited). ${statusMsg}`.slice(0, cols).padEnd(cols), SGR.yellow);
      buf.text(rows - 1, 0, ' ↑/↓ Disk  ←/→ Column  Enter Edit cell  a Add  d Del  t Type  Esc Back '.slice(0, cols).padEnd(cols), SGR.bgCyan + SGR.black);
    }
  };

  const renderPreset = (buf, cols, rows) => {
    const keys = ['low', 'mid', 'high'];
    buf.text(0, 0, ' Create New VM — Starting Preset (all fields remain editable) '.padEnd(cols), SGR.bgBlue + SGR.brightWhite);
    keys.forEach((k, i) => {
      const p = VM_PRESETS[k];
      const line = `  ${i === presetIdx ? '▸' : ' '} ${p.label.padEnd(12)} ${p.desc}`.slice(0, cols).padEnd(cols);
      buf.text(3 + i * 2, 0, line, i === presetIdx ? SGR.bgCyan + SGR.black : '');
    });
    buf.text(rows - 1, 0, ' ↑/↓ Select preset   Enter Pre-fill & Customize   Esc Cancel '.padEnd(cols), SGR.bgCyan + SGR.black);
  };

  const renderConfirmDelete = (buf, cols, rows) => {
    const sel = vms[selectedIdx];
    renderList(buf, cols, rows);
    const boxW = Math.min(cols - 6, 56);
    const bx = Math.floor((cols - boxW) / 2);
    const by = Math.floor(rows / 2) - 2;
    buf.text(by, bx, ' Confirm Delete VM '.padEnd(boxW), SGR.bgRed + SGR.brightWhite);
    buf.text(by + 1, bx, ` Delete "${sel?.name}"?`.slice(0, boxW).padEnd(boxW), SGR.bgBlack + SGR.brightWhite);
    buf.text(by + 2, bx, (sel?.persistent ? ' Removes config + its IndexedDB disk.' : ' Removes VM config from list.').slice(0, boxW).padEnd(boxW), SGR.bgBlack + SGR.yellow);
    buf.text(by + 3, bx, ' Press y to delete, n or Esc to cancel '.padEnd(boxW), SGR.bgBlack + SGR.white);
  };

  const renderExportJson = (buf, cols, rows) => {
    buf.text(0, 0, ` Export VM JSON — ${exportVmName} `.slice(0, cols).padEnd(cols), SGR.bgBlue + SGR.brightWhite);
    const maxVis = Math.max(4, rows - 3);
    exportScroll = Math.max(0, Math.min(exportScroll, Math.max(0, exportLines.length - maxVis)));
    for (let i = 0; i < maxVis; i++) {
      const ln = exportLines[exportScroll + i];
      if (ln === undefined) break;
      buf.text(1 + i, 1, ln.slice(0, cols - 2), SGR.brightWhite);
    }
    buf.text(rows - 2, 0, ` ${statusMsg}`.slice(0, cols).padEnd(cols), SGR.green);
    buf.text(rows - 1, 0, ' ↑/↓ Scroll   c Copy JSON   d Download .json   Esc/q Back '.slice(0, cols).padEnd(cols), SGR.bgCyan + SGR.black);
  };

  const renderImportJson = (buf, cols, rows) => {
    buf.text(0, 0, ' Import VM from JSON (paste JSON text, then press Ctrl+S to import) '.slice(0, cols).padEnd(cols), SGR.bgBlue + SGR.brightWhite);
    const lines = (importBuf || '').split(/\r?\n/);
    const maxVis = Math.max(4, rows - 4);
    const start = Math.max(0, lines.length - maxVis);
    for (let i = 0; i < maxVis; i++) {
      const ln = lines[start + i];
      if (ln === undefined) break;
      const cursor = (start + i === lines.length - 1) ? '_' : '';
      buf.text(1 + i, 1, (ln + cursor).slice(0, cols - 2), SGR.brightWhite);
    }
    if (!importBuf) buf.text(2, 2, '(Paste JSON here with Ctrl+V, or press l to read clipboard)', SGR.gray);
    buf.text(rows - 2, 0, ` ${importErr || statusMsg}`.slice(0, cols).padEnd(cols), importErr ? SGR.bgRed + SGR.brightWhite : SGR.yellow);
    buf.text(rows - 1, 0, ' Ctrl+S Import   l Paste Clipboard   Ctrl+U Clear   Esc Cancel '.slice(0, cols).padEnd(cols), SGR.bgCyan + SGR.black);
  };

  const render = (api) => {
    const buf = api.frame();
    if (mode === 'edit' || mode === 'editInput') renderEdit(buf, api.cols, api.rows);
    else if (mode === 'disks' || mode === 'diskInput' || mode === 'confirmShrink') renderDisks(buf, api.cols, api.rows);
    else if (mode === 'preset') renderPreset(buf, api.cols, api.rows);
    else if (mode === 'confirmDelete') renderConfirmDelete(buf, api.cols, api.rows);
    else if (mode === 'exportJson') renderExportJson(buf, api.cols, api.rows);
    else if (mode === 'importJson') renderImportJson(buf, api.cols, api.rows);
    else renderList(buf, api.cols, api.rows);
    api.flush();
  };

  const openEditSession = (vmObj, isNew) => {
    editVm = migrateVMConfig(vmObj);
    editIsNew = isNew;
    editOrigSizes = new Map();
    editVm.disks.forEach((d, i) => editOrigSizes.set(i, Number(d.sizeBytes) || (Number(d.sizeGB) || 64) * GB));
    editIdx = 0;
    editScroll = 0;
    mode = 'edit';
  };

  const triggerDownload = (filename, content) => {
    try {
      if (typeof document === 'undefined' || typeof Blob === 'undefined') return false;
      const blob = new Blob([content], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      return true;
    } catch {
      return false;
    }
  };

  return runTUI(tty, {
    onInit: render,
    onResize: render,
    onKey: (d, api) => {
      if (mode === 'editInput') {
        if (d === '\x1b') { mode = 'edit'; inputErr = ''; render(api); return; }
        if (d === '\r' || d === '\n') {
          const check = validateVMField(editVm, inputTarget.key, inputBuf, vms);
          if (!check.ok) {
            inputErr = check.error;
            render(api);
            return;
          }
          editVm[inputTarget.key] = check.value;
          syncDerivedCpu(editVm);
          inputErr = '';
          mode = 'edit';
          statusMsg = `Updated ${inputTarget.label}.`;
          render(api);
          return;
        }
        if (d === '\x7f' || d === '\b') inputBuf = inputBuf.slice(0, -1);
        else if (d === '\x15') inputBuf = '';
        else if (!d.startsWith('\x1b') && d.length >= 1) {
          inputBuf += d.replace(/[\r\n]/g, '');
        }
        inputErr = '';
        render(api);
        return;
      }

      if (mode === 'confirmShrink' && pendingShrink) {
        if (d === 'y' || d === 'Y') {
          editVm.disks[pendingShrink.diskIdx].sizeBytes = pendingShrink.newBytes;
          editVm.disks[pendingShrink.diskIdx].sizeGB = Math.max(0.001, Math.round((pendingShrink.newBytes / GB) * 1000) / 1000);
          statusMsg = `Disk shrunk to ${formatByteSize(pendingShrink.newBytes)} (warned: potential data loss).`;
          pendingShrink = null;
          mode = 'disks';
        } else if (d === 'n' || d === 'N' || d === '\x1b' || d === '\x03') {
          statusMsg = 'Disk shrink canceled.';
          pendingShrink = null;
          mode = 'disks';
        }
        render(api);
        return;
      }

      if (mode === 'diskInput') {
        if (d === '\x1b') { mode = 'disks'; inputErr = ''; render(api); return; }
        if (d === '\r' || d === '\n') {
          const disk = editVm.disks[diskIdx];
          const check = validateDiskField(disk, inputTarget.key, inputBuf, editVm.disks, diskIdx);
          if (!check.ok) {
            inputErr = check.error;
            render(api);
            return;
          }
          if (inputTarget.key === 'sizeBytes') {
            const orig = editOrigSizes.get(diskIdx) ?? Number(disk.sizeBytes) ?? 0;
            if (!editIsNew && orig > 0 && check.value < orig) {
              pendingShrink = { diskIdx, oldBytes: orig, newBytes: check.value };
              inputErr = '';
              mode = 'confirmShrink';
              render(api);
              return;
            }
            disk.sizeBytes = check.value;
            disk.sizeGB = Math.max(0.001, Math.round((check.value / GB) * 1000) / 1000);
          } else {
            disk[inputTarget.key] = check.value;
            if (inputTarget.key === 'type') {
              const def = DEFAULT_DISK_SPECS[check.value];
              if (def) {
                disk.readMBps = def.readMBps;
                disk.writeMBps = def.writeMBps;
                disk.iops = def.iops;
              }
            }
          }
          inputErr = '';
          mode = 'disks';
          statusMsg = `Updated disk ${diskIdx + 1} ${inputTarget.label}.`;
          render(api);
          return;
        }
        if (d === '\x7f' || d === '\b') inputBuf = inputBuf.slice(0, -1);
        else if (d === '\x15') inputBuf = '';
        else if (!d.startsWith('\x1b')) inputBuf += d.replace(/[\r\n]/g, '');
        inputErr = '';
        render(api);
        return;
      }

      if (mode === 'exportJson') {
        if (d === '\x1b' || d === 'q' || d === 'Q' || d === '\x03') { mode = 'list'; render(api); return; }
        if (d === '\x1b[A' || d === 'k') exportScroll--;
        else if (d === '\x1b[B' || d === 'j') exportScroll++;
        else if (d === '\x1b[5~') exportScroll -= 12;
        else if (d === '\x1b[6~') exportScroll += 12;
        else if (d === 'c' || d === 'C') {
          if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
            navigator.clipboard.writeText(exportText).then(
              () => { statusMsg = 'Copied VM JSON to clipboard.'; render(api); },
              () => { statusMsg = 'Clipboard blocked — use "d" to download JSON file.'; render(api); }
            );
            return;
          }
          statusMsg = 'Clipboard unavailable — use "d" to download JSON file.';
        } else if (d === 'd' || d === 'D') {
          const ok = triggerDownload(`${exportVmName}.aethxl-vm.json`, exportText);
          statusMsg = ok ? `Downloaded ${exportVmName}.aethxl-vm.json` : 'Download unavailable in this environment.';
        }
        render(api);
        return;
      }

      if (mode === 'importJson') {
        if (d === '\x1b' || d === '\x03') { mode = 'list'; importErr = ''; render(api); return; }
        if (d === '\x15') { importBuf = ''; importErr = ''; render(api); return; }
        if (d === '\x13') {
          // Ctrl+S: validate & import JSON
          const res = importVMFromJSON(importBuf, vms, migrateVMConfig);
          if (!res.ok) {
            importErr = res.error;
            render(api);
            return;
          }
          vms.push(res.vm);
          selectedIdx = vms.length - 1;
          persistList();
          importErr = '';
          mode = 'list';
          statusMsg = `Imported "${res.vm.name}"${res.renamed ? ' (auto-renamed for uniqueness)' : ''}${res.warnings.length ? ` — ${res.warnings.length} warning(s)` : ''}.`;
          render(api);
          return;
        }
        if (d === 'l' && !importBuf) {
          if (typeof navigator !== 'undefined' && navigator.clipboard?.readText) {
            navigator.clipboard.readText().then(
              (txt) => { importBuf = txt || ''; importErr = ''; render(api); },
              () => { importErr = 'Clipboard read blocked — press Ctrl+V to paste.'; render(api); }
            );
            return;
          }
        }
        if (d === '\x7f' || d === '\b') importBuf = importBuf.slice(0, -1);
        else if (d === '\r' || d === '\n') importBuf += '\n';
        else if (!d.startsWith('\x1b')) importBuf += d;
        importErr = '';
        render(api);
        return;
      }

      if (mode === 'confirmDelete') {
        if (d === 'y' || d === 'Y') {
          const target = vms[selectedIdx];
          if (vms.length <= 1) statusMsg = 'Cannot delete the last remaining VM.';
          else if (target) {
            vms.splice(selectedIdx, 1);
            selectedIdx = Math.max(0, Math.min(selectedIdx, vms.length - 1));
            deleteVMDiskState(target.id);
            persistList();
            statusMsg = `Deleted VM "${target.name}".`;
          }
          mode = 'list';
        } else if (d === 'n' || d === 'N' || d === '\x1b' || d === '\x03') {
          mode = 'list';
          statusMsg = 'Delete canceled.';
        }
        render(api);
        return;
      }

      if (mode === 'preset') {
        const keys = ['low', 'mid', 'high'];
        if (d === '\x1b' || d === '\x03') { mode = 'list'; render(api); return; }
        if (d === '\x1b[A' || d === 'k') presetIdx = (presetIdx + 2) % 3;
        else if (d === '\x1b[B' || d === 'j') presetIdx = (presetIdx + 1) % 3;
        else if (d === '\r' || d === '\n') {
          const pre = createVMFromPreset(keys[presetIdx]);
          pre.name = makeUniqueVmName(pre.name, vms);
          openEditSession(pre, true);
          statusMsg = `Pre-filled from ${VM_PRESETS[keys[presetIdx]].label}. Every field is editable; press s to save.`;
        }
        render(api);
        return;
      }

      if (mode === 'disks') {
        if (d === '\x1b' || d === 'q') {
          editVm.disks = normalizeDisks(editVm.disks).map((x) => ({
            name: x.name, type: x.type, sizeBytes: x.sizeBytes, sizeGB: x.sizeGB, readMBps: x.readMBps, writeMBps: x.writeMBps, iops: x.iops, model: x.model, serial: x.serial,
          }));
          mode = 'edit';
          render(api);
          return;
        }
        if (d === '\x1b[A' || d === 'k') diskIdx = Math.max(0, diskIdx - 1);
        else if (d === '\x1b[B' || d === 'j') diskIdx = Math.min(editVm.disks.length - 1, diskIdx + 1);
        else if (d === '\x1b[D' || d === 'h') diskCol = (diskCol - 1 + DISK_COLS.length) % DISK_COLS.length;
        else if (d === '\x1b[C' || d === 'l') diskCol = (diskCol + 1) % DISK_COLS.length;
        else if (d === 'a' || d === 'A') {
          const idx = editVm.disks.length + 1;
          editVm.disks.push({
            name: `sd${String.fromCharCode(96 + Math.min(26, idx))}`,
            type: 'ssd',
            sizeBytes: 64 * GB,
            sizeGB: 64,
            readMBps: DEFAULT_DISK_SPECS.ssd.readMBps,
            writeMBps: DEFAULT_DISK_SPECS.ssd.writeMBps,
            iops: DEFAULT_DISK_SPECS.ssd.iops,
          });
          diskIdx = editVm.disks.length - 1;
          statusMsg = `Added disk ${diskIdx + 1}. Press Enter on any cell to edit.`;
        } else if ((d === 'd' || d === 'D') && editVm.disks.length > 1) {
          editVm.disks.splice(diskIdx, 1);
          diskIdx = Math.max(0, Math.min(diskIdx, editVm.disks.length - 1));
          statusMsg = 'Removed disk.';
        } else if (d === 't' || d === 'T' || d === ' ') {
          const disk = editVm.disks[diskIdx];
          disk.type = cycle(DISK_TYPES, disk.type, 1);
          const def = DEFAULT_DISK_SPECS[disk.type];
          disk.readMBps = def.readMBps;
          disk.writeMBps = def.writeMBps;
          disk.iops = def.iops;
        } else if (d === '\r' || d === '\n') {
          const col = DISK_COLS[diskCol];
          const disk = editVm.disks[diskIdx];
          inputTarget = { kind: 'disk', key: col.key, label: col.label, hint: col.hint };
          inputBuf = col.key === 'sizeBytes'
            ? formatByteSize(disk.sizeBytes || (disk.sizeGB || 64) * GB)
            : String(disk[col.key] ?? '');
          inputErr = '';
          mode = 'diskInput';
        }
        render(api);
        return;
      }

      if (mode === 'edit') {
        const fields = buildEditFields(editVm);
        const cur = fields[editIdx];
        if (d === '\x1b' || d === 'q' || d === '\x03') {
          mode = 'list';
          statusMsg = 'Edit canceled.';
          render(api);
          return;
        }
        if (d === 's' || d === 'S') {
          const check = validateVMConfig(editVm, vms);
          if (!check.ok) {
            statusMsg = `Cannot save: ${check.errors[0]}`;
            render(api);
            return;
          }
          if (editIsNew) {
            vms.push(editVm);
            selectedIdx = vms.length - 1;
            statusMsg = `Created VM "${editVm.name}".`;
          } else {
            vms[selectedIdx] = editVm;
            statusMsg = `Saved "${editVm.name}"${check.warnings.length ? ` (${check.warnings.length} warning(s))` : ''}.`;
          }
          persistList();
          mode = 'list';
          render(api);
          return;
        }
        if (d === '\x1b[A' || d === 'k') editIdx = (editIdx - 1 + fields.length) % fields.length;
        else if (d === '\x1b[B' || d === 'j') editIdx = (editIdx + 1) % fields.length;
        else if (d === '\x1b[D' || d === 'h') { if (cur.kind === 'cycle' || cur.kind === 'toggle') adjustCycleField(editVm, cur.key, -1); }
        else if (d === '\x1b[C' || d === 'l' || d === ' ') { if (cur.kind === 'cycle' || cur.kind === 'toggle') adjustCycleField(editVm, cur.key, 1); }
        else if (d === '\r' || d === '\n') {
          if (cur.kind === 'disks') { diskIdx = 0; diskCol = 2; mode = 'disks'; }
          else if (cur.kind === 'text') {
            inputTarget = { kind: 'vm', key: cur.key, label: cur.label, hint: cur.hint };
            inputBuf = cur.raw ?? '';
            inputErr = '';
            mode = 'editInput';
          } else {
            adjustCycleField(editVm, cur.key, 1);
          }
        }
        render(api);
        return;
      }

      // List mode
      if (d === '\x1b[A' || d === 'k') {
        selectedIdx = (selectedIdx - 1 + vms.length) % vms.length;
        persistList();
      } else if (d === '\x1b[B') {
        selectedIdx = (selectedIdx + 1) % vms.length;
        persistList();
      } else if (d === 'j' || d === 'J') {
        importBuf = '';
        importErr = '';
        mode = 'importJson';
        statusMsg = 'Paste VM JSON (Ctrl+V), then press Ctrl+S to import.';
      } else if (d === 'n' || d === 'N') {
        presetIdx = 1;
        mode = 'preset';
      } else if (d === 'e' || d === 'E') {
        openEditSession(vms[selectedIdx], false);
        statusMsg = 'Editing powered-off VM — press Enter to type any field, s to save.';
      } else if (d === 'c' || d === 'C') {
        const cloned = cloneVM(vms[selectedIdx]);
        cloned.name = makeUniqueVmName(cloned.name, vms);
        vms.push(cloned);
        selectedIdx = vms.length - 1;
        persistList();
        statusMsg = `Cloned to "${cloned.name}" (non-persistent).`;
      } else if (d === 'd' || d === 'D') {
        mode = 'confirmDelete';
      } else if (d === 'p' || d === 'P') {
        const sel = vms[selectedIdx];
        sel.persistent = !sel.persistent;
        persistList();
        statusMsg = sel.persistent
          ? `"${sel.name}" set to PERSISTENT (saved to IndexedDB).`
          : `"${sel.name}" set to NON-PERSISTENT (existing saved data left untouched).`;
      } else if (d === 'm' || d === 'M') {
        const sel = vms[selectedIdx];
        sel.speedMode = cycle(SPEED_MODES.map((s) => s.id), sel.speedMode, 1);
        persistList();
        statusMsg = `Speed for "${sel.name}": ${(SPEED_MODES.find((s) => s.id === sel.speedMode) || SPEED_MODES[0]).label}`;
      } else if (d === 'x' || d === 'X') {
        const sel = vms[selectedIdx];
        exportVmName = sel.name;
        exportText = exportVMToJSON(sel);
        exportLines = exportText.split('\n');
        exportScroll = 0;
        mode = 'exportJson';
        statusMsg = `Exported ${sel.name} JSON (${exportLines.length} lines).`;
      } else if (d === 'r' || d === 'R') {
        const sel = vms[selectedIdx];
        resetVMSessionDisk(sel);
        statusMsg = `Reset in-memory session disk for "${sel.name}".`;
      } else if (d === '1' || d === '2' || d === '3') {
        const map = { '1': 'low', '2': 'mid', '3': 'high' };
        const created = createVMFromPreset(map[d]);
        created.name = makeUniqueVmName(created.name, vms);
        vms.push(created);
        selectedIdx = vms.length - 1;
        persistList();
        statusMsg = `Created ${VM_PRESETS[map[d]].label} VM "${created.name}".`;
      } else if (d === 'i' || d === 'I') {
        if (hasLegacy) {
          (async () => {
            const legacy = await idbGet(LEGACY_STATE_KEY);
            if (!legacy) return;
            const imported = createVMFromPreset('high', {
              name: makeUniqueVmName('aethxl-legacy', vms),
              firmware: legacy.firmware || 'uefi',
              persistent: true,
            });
            await idbSet(vmDiskKey(imported.id), legacy);
            vms.push(imported);
            selectedIdx = vms.length - 1;
            await persistList();
            statusMsg = 'Imported copy of legacy saved install (original preserved untouched).';
            render(api);
          })();
          return;
        }
      } else if (d === '\r' || d === '\n' || d === 's' || d === 'S') {
        const sel = vms[selectedIdx];
        persistList();
        api.quit(sel);
        return;
      }
      render(api);
    },
  });
}
