// aethxl-install — Full interactive installer with back navigation, manual partition editor,
// timezone search, OpenZFS/LUKS/zram, all 6 bootloaders, multiple users, and editable final review.

import { bold, green, red, yellow, cyan, gray, stripAnsi } from '../core/ansi.js';
import { MIRRORS } from '../eth/mirrors.js';
import { RECIPES } from '../eth/recipes.js';
import { KERNEL_PROFILES } from '../core/kernel.js';
import { BOOTLOADERS, BOOTLOADER_LIST, checkBootloaderCompat, generateBootloaderConfigs } from '../boot/bootloaders.js';
import { buildInstallerPlan, chunkWallMs, formatProgressBar, formatTimingTable, formatSpeedMBps } from './installerModel.js';
import { formatCompileDuration } from '../vm/presets.js';

export const KEYMAPS = ['us', 'uk', 'de', 'fr', 'id', 'jp', 'dvorak', 'colemak', 'es', 'pt-br'];
export const LOCALES = ['en_US.UTF-8', 'en_GB.UTF-8', 'id_ID.UTF-8', 'ja_JP.UTF-8', 'de_DE.UTF-8', 'fr_FR.UTF-8', 'es_ES.UTF-8'];
export const TIMEZONES = [
  'UTC',
  'Asia/Jakarta', 'Asia/Makassar', 'Asia/Jayapura', 'Asia/Singapore', 'Asia/Kuala_Lumpur',
  'Asia/Bangkok', 'Asia/Manila', 'Asia/Ho_Chi_Minh', 'Asia/Tokyo', 'Asia/Seoul',
  'Asia/Shanghai', 'Asia/Hong_Kong', 'Asia/Taipei', 'Asia/Kolkata', 'Asia/Dubai',
  'Europe/London', 'Europe/Dublin', 'Europe/Paris', 'Europe/Berlin', 'Europe/Amsterdam',
  'Europe/Madrid', 'Europe/Rome', 'Europe/Zurich', 'Europe/Stockholm', 'Europe/Warsaw',
  'America/New_York', 'America/Chicago', 'America/Denver', 'America/Los_Angeles',
  'America/Toronto', 'America/Sao_Paulo', 'Australia/Sydney', 'Pacific/Auckland',
];
export const FS_TYPES = ['ext4', 'btrfs', 'xfs', 'f2fs', 'bcachefs', 'zfs'];
export const SHELLS = ['/bin/aethsh', '/bin/sh', '/bin/bash', '/bin/zsh'];
export const EDITORS = ['vim', 'neovim', 'nano'];
export const PKG_SETS = {
  minimal: { label: 'minimal (base shell + editor)', pkgs: ['vim'] },
  standard: { label: 'standard (editors, system tools, ranger, git)', pkgs: ['vim', 'nano', 'htop', 'fastfetch', 'tree', 'git', 'ripgrep', 'bat'] },
  developer: { label: 'developer (full toolchain + editors + net + system)', pkgs: ['vim', 'neovim', 'nano', 'tmux', 'htop', 'btop', 'fastfetch', 'ranger', 'fzf', 'ripgrep', 'bat', 'tree', 'zip', 'git', 'make', 'gcc', 'python', 'node', 'sqlite', 'jq', 'w3m', 'ssh'] },
};

export function searchTimezones(query = '') {
  const q = String(query || '').trim().toLowerCase();
  if (!q) return TIMEZONES.slice(0, 12);
  return TIMEZONES.filter((tz) => tz.toLowerCase().includes(q));
}

export function buildAutoPartitions(diskObj, cfg) {
  const sep = diskObj.transport === 'nvme' ? 'p' : '';
  const useEfi = cfg.firmware === 'uefi' || cfg.useEfi === 'yes';
  const efiMB = useEfi ? 512 : 0;
  const swapMB = cfg.swapType === 'swap' ? Math.max(0, Number(cfg.swapMB) || 0) : 0;
  const rootGB = Math.max(1, Math.floor(diskObj.sizeGB - (efiMB + swapMB) / 1024));
  const swapLabel = swapMB > 0 && swapMB % 1024 === 0 ? `${swapMB / 1024}G` : `${swapMB}M`;
  const parts = [];
  if (useEfi) parts.push({ name: `${diskObj.name}${sep}1`, size: '512M', fs: 'vfat', mount: '/boot/efi' });
  const rootName = `${diskObj.name}${sep}${useEfi ? 2 : 1}`;
  parts.push({
    name: rootName,
    size: `${rootGB}G`,
    fs: cfg.fsType === 'zfs' ? 'zfs_member' : cfg.fsType,
    mount: '/',
    encrypted: cfg.encryption === 'luks2',
    cryptName: cfg.encryption === 'luks2' ? 'cryptroot' : undefined,
  });
  if (swapMB > 0) parts.push({ name: `${diskObj.name}${sep}${useEfi ? 3 : 2}`, size: swapLabel, fs: 'swap', mount: '[SWAP]' });
  return { parts, rootName, rootGB, efiName: useEfi ? `${diskObj.name}${sep}1` : null, swapName: swapMB > 0 ? `${diskObj.name}${sep}${useEfi ? 3 : 2}` : null };
}

export function applyInstallConfig(sys, cfg) {
  const diskObj = sys.hardware.disks.find((d) => d.path === cfg.disk) || sys.hardware.disks[0];
  let parts;
  let rootPart;
  let efiPart = null;
  let swapPart = null;

  if (cfg.partMode === 'manual' && Array.isArray(cfg.manualParts) && cfg.manualParts.length > 0) {
    parts = cfg.manualParts.map((p) => ({
      ...p,
      encrypted: p.mount === '/' ? cfg.encryption === 'luks2' : Boolean(p.encrypted),
      cryptName: (p.mount === '/' && cfg.encryption === 'luks2') ? 'cryptroot' : p.cryptName,
    }));
    rootPart = parts.find((p) => p.mount === '/') || parts[parts.length - 1];
    efiPart = parts.find((p) => p.mount === '/boot/efi') || null;
    swapPart = parts.find((p) => p.fs === 'swap' || p.mount === '[SWAP]') || null;
  } else {
    const auto = buildAutoPartitions(diskObj, cfg);
    parts = auto.parts;
    rootPart = parts.find((p) => p.name === auto.rootName);
    efiPart = auto.efiName ? parts.find((p) => p.name === auto.efiName) : null;
    swapPart = auto.swapName ? parts.find((p) => p.name === auto.swapName) : null;
  }
  diskObj.partitions = parts;

  const rootDev = `/dev/${rootPart.name}`;
  const encrypted = cfg.encryption === 'luks2';
  const swapMB = cfg.swapType === 'none' ? 0 : Math.max(0, Number(cfg.swapMB) || 0);
  const rootGBMatch = String(rootPart.size || '64G').match(/(\d+)/);
  const rootGB = rootGBMatch ? Number(rootGBMatch[1]) : 64;

  sys.hostname = cfg.hostname;
  sys.keymap = cfg.keymap;
  sys.locale = cfg.locale || 'en_US.UTF-8';
  sys.timezone = cfg.timezone;
  sys.firmware = cfg.firmware || 'uefi';
  sys.bootloader = cfg.bootloader;
  sys.rootDevice = rootDev;
  sys.rootFs = cfg.fsType;
  sys.encrypted = encrypted;
  sys.cryptName = encrypted ? 'cryptroot' : '';
  sys.swapType = cfg.swapType;
  sys.swapMB = swapMB;
  sys.defaultEditor = cfg.defaultEditor || 'vim';
  sys.defaultShell = cfg.defaultShell || '/bin/aethsh';

  const vfs = sys.vfs;
  vfs.writeFile('/etc/hostname', cfg.hostname + '\n', null, '/');
  vfs.writeFile('/etc/hosts', `127.0.0.1  localhost\n::1        localhost\n127.0.1.1  ${cfg.hostname}.localdomain ${cfg.hostname}\n`, null, '/');
  vfs.writeFile('/etc/timezone', cfg.timezone + '\n', null, '/');
  vfs.writeFile('/etc/vconsole.conf', `KEYMAP=${cfg.keymap}\n`, null, '/');
  vfs.writeFile('/etc/locale.conf', `LANG=${sys.locale}\nLC_ALL=${sys.locale}\n`, null, '/');
  vfs.writeFile('/etc/profile', [
    '# /etc/profile — generated by aethxl-install',
    'export PATH="/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"',
    `export LANG="${sys.locale}"`,
    `export EDITOR="${sys.defaultEditor}"`,
    `export VISUAL="${sys.defaultEditor}"`,
    `export SHELL="${sys.defaultShell}"`,
    `export TZ="${cfg.timezone}"`,
    '',
  ].join('\n'), null, '/');

  // Network & DNS
  if (cfg.netMode === 'static') {
    sys.network.setStatic(cfg.iface, cfg.ip, cfg.cidr, cfg.gateway);
    vfs.writeFile('/etc/network/interfaces', `auto lo\niface lo inet loopback\n\nauto ${cfg.iface}\niface ${cfg.iface} inet static\n  address ${cfg.ip}/${cfg.cidr}\n  gateway ${cfg.gateway}\n`, null, '/');
  } else {
    sys.network.setDhcp(cfg.iface);
    vfs.writeFile('/etc/network/interfaces', `auto lo\niface lo inet loopback\n\nauto ${cfg.iface}\niface ${cfg.iface} inet dhcp\n`, null, '/');
  }
  if (cfg.iface === 'wlan0') sys.network.interfaces.wlan0.ssid = cfg.wifiSsid || '';
  vfs.writeFile('/etc/resolv.conf', `# generated by aethxl-install\nnameserver ${cfg.dns || '1.1.1.1'}\nnameserver 8.8.8.8\n`, null, '/');

  // Users, root password, doas (sudo stays available too)
  sys.users.setPassword('root', cfg.rootPass || '');
  const userList = Array.isArray(cfg.users) && cfg.users.length > 0
    ? cfg.users
    : [{ name: cfg.username || 'aethxl', password: cfg.userPass || '', shell: sys.defaultShell, doas: cfg.enableDoas !== 'no' }];
  for (const u of userList) {
    const groups = u.doas ? ['wheel', 'users'] : ['users'];
    if (!sys.users.getUser(u.name)) {
      sys.users.addUser({ name: u.name, password: u.password || '', shell: u.shell || sys.defaultShell, groups });
    } else {
      sys.users.setPassword(u.name, u.password || '');
      if (u.doas) sys.users.addUserToGroup(u.name, 'wheel');
    }
  }
  const doasRule = cfg.doasMode === 'nopass'
    ? 'permit nopass :wheel'
    : cfg.doasMode === 'disabled'
      ? '# permit persist :wheel'
      : 'permit persist :wheel';
  vfs.writeFile('/etc/doas.conf', [
    '# /etc/doas.conf - generated by aethxl-install',
    '# Syntax: permit|deny [nopass] [persist] [keepenv] <user|:group> [as <target>] [cmd <command>]',
    doasRule,
    '',
  ].join('\n'), null, '/', { mode: 0o600 });

  // make.conf & mirror
  const jobsMatch = String(cfg.makeFlags || '-j4').match(/-j(\d+)/);
  const jobs = jobsMatch ? jobsMatch[1] : '4';
  vfs.writeFile('/etc/eth/make.conf', [
    '# Generated by aethxl-install',
    'CFLAGS="-O2 -pipe -march=x86-64"',
    'CXXFLAGS="${CFLAGS}"',
    `MAKEFLAGS="${cfg.makeFlags}"`,
    `USE="${cfg.useFlags}"`,
    `ETH_JOBS=${jobs}`,
    `ETH_MIRROR="${cfg.mirror}"`,
    'ETH_KEEP_SOURCES="no"',
    '',
  ].join('\n'), null, '/');
  sys.eth.activeMirror = cfg.mirror;

  // crypttab, fstab, mounts
  const activeRootDev = cfg.fsType === 'zfs' ? 'rpool/ROOT/aethxl' : (encrypted ? '/dev/mapper/cryptroot' : rootDev);
  if (encrypted) {
    vfs.writeFile('/etc/crypttab', `# <name> <device> <password> <options>\ncryptroot ${rootDev} none luks,discard\n`, null, '/');
  }

  const fstabLines = ['# /etc/fstab generated by aethxl-install'];
  if (cfg.fsType === 'zfs') {
    fstabLines.push(`rpool/ROOT/aethxl  /          zfs   defaults,noatime  0 0`);
  } else {
    fstabLines.push(`${activeRootDev}  /          ${cfg.fsType}  defaults,noatime  0 1`);
  }
  if (efiPart) fstabLines.push(`/dev/${efiPart.name}  /boot/efi  vfat     defaults          0 2`);
  for (const p of parts) {
    if (p.mount && p.mount !== '/' && p.mount !== '/boot/efi' && p.mount !== '[SWAP]') {
      fstabLines.push(`/dev/${p.name}  ${p.mount}  ${p.fs || 'ext4'}  defaults,noatime  0 2`);
    }
  }
  if (cfg.swapType === 'swap' && swapPart) {
    fstabLines.push(`/dev/${swapPart.name}  none       swap     sw                0 0`);
  } else if (cfg.swapType === 'zram' && swapMB > 0) {
    fstabLines.push(`/dev/zram0  none       swap     sw,pri=100        0 0`);
  }
  fstabLines.push('proc  /proc  proc  nosuid,noexec  0 0');
  fstabLines.push('sysfs /sys   sysfs nosuid,noexec  0 0');
  vfs.writeFile('/etc/fstab', fstabLines.join('\n') + '\n', null, '/');

  // Update active mounts to match /etc/fstab
  sys.vfs.mounts = [
    { fs: activeRootDev, target: '/', type: cfg.fsType, options: 'rw,noatime', totalKB: rootGB * 1024 * 1024 },
  ];
  if (efiPart) sys.vfs.mounts.push({ fs: `/dev/${efiPart.name}`, target: '/boot/efi', type: 'vfat', options: 'rw,relatime', totalKB: 512 * 1024 });
  for (const p of parts) {
    if (p.mount && p.mount !== '/' && p.mount !== '/boot/efi' && p.mount !== '[SWAP]') {
      const mGB = Number(String(p.size).match(/(\d+)/)?.[1] || 16);
      sys.vfs.mounts.push({ fs: `/dev/${p.name}`, target: p.mount, type: p.fs || 'ext4', options: 'rw,noatime', totalKB: mGB * 1024 * 1024 });
    }
  }
  sys.vfs.mounts.push({ fs: 'proc', target: '/proc', type: 'proc', options: 'rw,nosuid,noexec', totalKB: 0 });
  sys.vfs.mounts.push({ fs: 'sysfs', target: '/sys', type: 'sysfs', options: 'rw,nosuid,noexec', totalKB: 0 });
  sys.vfs.mounts.push({ fs: 'devtmpfs', target: '/dev', type: 'devtmpfs', options: 'rw,nosuid', totalKB: 0 });

  // OpenRC runlevel toggles for zram & OpenZFS
  if (cfg.swapType === 'zram' && swapMB > 0) {
    sys.openrc.addToRunlevel('zram', 'boot');
    vfs.mkdir('/etc/conf.d', null, '/', { parents: true });
    vfs.writeFile('/etc/conf.d/zram', `ZRAM_SIZE_MB=${swapMB}\nZRAM_ALGO=zstd\n`, null, '/');
  } else {
    sys.openrc.delFromRunlevel('zram', 'boot');
  }
  if (cfg.fsType === 'zfs') {
    sys.openrc.addToRunlevel('zfs-import', 'sysinit');
    sys.openrc.addToRunlevel('zfs-mount', 'boot');
    vfs.mkdir('/etc/zfs', null, '/', { parents: true });
    vfs.writeFile('/etc/zfs/zpool.cache', `# simulated OpenZFS cache for rpool (${rootDev})\n`, null, '/');
  } else {
    sys.openrc.delFromRunlevel('zfs-import', 'sysinit');
    sys.openrc.delFromRunlevel('zfs-mount', 'boot');
  }

  // Kernel config & selected bootloader files
  sys.kernel.setProfile(cfg.kernelProfile);
  vfs.writeFile('/usr/src/linux/.config', sys.kernel.serializeConfig(), null, '/');

  const blFiles = generateBootloaderConfigs({
    bootloader: cfg.bootloader,
    hostname: cfg.hostname,
    rootDevice: rootDev,
    fsType: cfg.fsType,
    encrypted,
    cryptName: 'cryptroot',
    firmware: sys.firmware,
    disk: diskObj.path,
    timeout: 5,
  });
  for (const [path, content] of Object.entries(blFiles)) {
    const dir = path.slice(0, path.lastIndexOf('/'));
    vfs.mkdir(dir, null, '/', { parents: true });
    vfs.writeFile(path, content, null, '/');
  }

  // Packages
  const pkgSetList = PKG_SETS[cfg.pkgSet]?.pkgs || [];
  const extras = Array.isArray(cfg.extraPkgs) ? cfg.extraPkgs : [];
  for (const pkg of new Set([...pkgSetList, sys.defaultEditor, ...extras])) {
    sys.eth.markInstalled(pkg, true);
  }

  sys.installed = true;
}

export async function runInstaller(tty, sys) {
  if (tty.user && tty.user.uid !== 0) {
    tty.writeln(red('aethxl-install: must be run as root.'));
    return 1;
  }

  const ask = async (label, def = '', { mask = false, validate = null } = {}) => {
    while (true) {
      const suffix = def !== '' && !mask ? ` [${def}]` : '';
      const res = await sys.promptLine(tty, `${cyan('?')} ${label}${suffix}: `, mask);
      if (res.signal === 'SIGINT') return { cancel: true };
      const raw = (res.line ?? '').trim();
      if (raw.toLowerCase() === 'back' || raw === '<') return { back: true };
      const val = raw === '' ? def : raw;
      if (validate) {
        const err = validate(val);
        if (err) { tty.writeln(`  ${red('!')} ${err}`); continue; }
      }
      return { value: val };
    }
  };

  tty.writeln('');
  tty.writeln(bold('Aethxl Linux Installer (aethxl-install)'));
  tty.writeln(gray('Type "back" at any prompt to go back, or Ctrl+C to abort.'));
  tty.writeln('');

  const cfg = {
    keymap: sys.keymap || 'us',
    locale: sys.locale || 'en_US.UTF-8',
    timezone: sys.timezone || 'UTC',
    hostname: sys.hostname || 'aethxl',
    iface: 'enp3s0',
    netMode: 'dhcp',
    ip: '10.0.2.20',
    cidr: '24',
    gateway: '10.0.2.2',
    dns: '1.1.1.1',
    wifiSsid: '',
    mirror: MIRRORS[1].id,
    firmware: sys.firmware || 'uefi',
    disk: sys.hardware.disks[0].path,
    partMode: 'auto',
    manualParts: [],
    fsType: 'ext4',
    encryption: 'none',
    luksPass: '',
    swapType: 'swap',
    swapMB: sys.hardware.memory.totalMB <= 2048 ? '1024' : '2048',
    useEfi: (sys.firmware || 'uefi') === 'uefi' ? 'yes' : 'no',
    bootloader: (sys.firmware || 'uefi') === 'bios' ? 'grub' : 'limine',
    kernelProfile: 'generic',
    initSystem: 'openrc',
    useFlags: 'unicode ssl ncurses threads zlib ipv6',
    makeFlags: '-j4',
    rootPass: '',
    users: [],
    doasMode: 'persist',
    defaultShell: '/bin/aethsh',
    defaultEditor: 'vim',
    pkgSet: 'standard',
    extraPkgs: [],
  };

  const ensureCompatibleBootloader = () => {
    if (!checkBootloaderCompat(cfg.bootloader, cfg.firmware, cfg.fsType).ok) {
      const firstOk = BOOTLOADER_LIST.find((b) => checkBootloaderCompat(b.id, cfg.firmware, cfg.fsType).ok);
      if (firstOk) cfg.bootloader = firstOk.id;
    }
  };

  const steps = [
    // 0: Keyboard
    { title: 'Keyboard', fn: async () => {
      tty.writeln(bold('\n[1/20] Keyboard layout'));
      tty.writeln(gray(`Available: ${KEYMAPS.join(', ')}`));
      const r = await ask('Keymap', cfg.keymap, { validate: (v) => KEYMAPS.includes(v) ? null : `Choose one of: ${KEYMAPS.join(', ')}` });
      if (r.value !== undefined) cfg.keymap = r.value;
      return r;
    } },
    // 1: Locale
    { title: 'Locale', fn: async () => {
      tty.writeln(bold('\n[2/20] System locale'));
      tty.writeln(gray(`Available: ${LOCALES.join(', ')}`));
      const r = await ask('Locale', cfg.locale, { validate: (v) => LOCALES.includes(v) ? null : `Choose one of: ${LOCALES.join(', ')}` });
      if (r.value !== undefined) cfg.locale = r.value;
      return r;
    } },
    // 2: Timezone with search
    { title: 'Timezone', fn: async () => {
      tty.writeln(bold('\n[3/20] Timezone (with search)'));
      tty.writeln(gray('Type a search word (e.g. jakarta, tokyo, berlin) or exact zone name.'));
      while (true) {
        const matches = searchTimezones('');
        tty.writeln(gray(`Examples: ${matches.slice(0, 8).join(', ')}`));
        const r = await ask('Timezone or search', cfg.timezone);
        if (r.cancel || r.back) return r;
        if (TIMEZONES.includes(r.value)) { cfg.timezone = r.value; return r; }
        const found = searchTimezones(r.value);
        if (found.length === 1) {
          cfg.timezone = found[0];
          tty.writeln(green(`  Selected: ${found[0]}`));
          return { value: found[0] };
        }
        if (found.length > 1) {
          tty.writeln(cyan('  Matches:'));
          found.forEach((tz, i) => tty.writeln(`    ${i + 1}) ${tz}`));
          const pick = await ask('Select number or exact name', found[0]);
          if (pick.cancel || pick.back) return pick;
          const byIdx = found[Number(pick.value) - 1];
          if (byIdx) { cfg.timezone = byIdx; return { value: byIdx }; }
          if (TIMEZONES.includes(pick.value)) { cfg.timezone = pick.value; return pick; }
          tty.writeln(`  ${red('!')} Invalid selection.`);
        } else {
          tty.writeln(`  ${red('!')} No timezone matched "${r.value}".`);
        }
      }
    } },
    // 3: Hostname
    { title: 'Hostname', fn: async () => {
      tty.writeln(bold('\n[4/20] Hostname'));
      const r = await ask('Hostname', cfg.hostname, {
        validate: (v) => (/^[a-zA-Z0-9][a-zA-Z0-9-]{0,62}$/.test(v) ? null : 'Alphanumeric/hyphen only.'),
      });
      if (r.value !== undefined) cfg.hostname = r.value;
      return r;
    } },
    // 4: Network / Wi-Fi
    { title: 'Network', fn: async () => {
      tty.writeln(bold('\n[5/20] Network / Wi-Fi'));
      tty.writeln('  1) enp3s0 (wired 2.5GbE)');
      tty.writeln('  2) wlan0  (simulated Wi-Fi)');
      const r1 = await ask('Interface [1/2]', cfg.iface === 'wlan0' ? '2' : '1');
      if (r1.cancel || r1.back) return r1;
      cfg.iface = (r1.value === '2' || r1.value === 'wlan0') ? 'wlan0' : 'enp3s0';
      if (cfg.iface === 'wlan0') {
        sys.hardware.wifiNetworks.forEach((w, i) => tty.writeln(`  ${i + 1}) ${w.ssid.padEnd(20)} ${w.signal}dBm  ${w.security}`));
        const rw = await ask('Wi-Fi SSID', cfg.wifiSsid || sys.hardware.wifiNetworks[0].ssid);
        if (rw.cancel || rw.back) return rw;
        cfg.wifiSsid = rw.value;
      }
      const r2 = await ask('Mode (dhcp/static)', cfg.netMode, { validate: (v) => (v === 'dhcp' || v === 'static' ? null : 'Enter dhcp or static.') });
      if (r2.cancel || r2.back) return r2;
      cfg.netMode = r2.value;
      if (cfg.netMode === 'static') {
        const rip = await ask('Static IP', cfg.ip, { validate: (v) => /^\d{1,3}(\.\d{1,3}){3}$/.test(v) ? null : 'Invalid IPv4.' });
        if (rip.cancel || rip.back) return rip;
        cfg.ip = rip.value;
        const rgw = await ask('Gateway', cfg.gateway, { validate: (v) => /^\d{1,3}(\.\d{1,3}){3}$/.test(v) ? null : 'Invalid IPv4.' });
        if (rgw.cancel || rgw.back) return rgw;
        cfg.gateway = rgw.value;
      }
      const rdns = await ask('DNS server', cfg.dns);
      if (rdns.cancel || rdns.back) return rdns;
      cfg.dns = rdns.value;
      return { value: true };
    } },
    // 5: Mirror
    { title: 'Mirror', fn: async () => {
      tty.writeln(bold('\n[6/20] Source mirror'));
      MIRRORS.forEach((m, i) => tty.writeln(`  ${i + 1}) ${m.id.padEnd(10)} ${m.region.padEnd(22)} (~${m.baseLatency}ms)`));
      const r = await ask('Mirror ID or number', cfg.mirror, {
        validate: (v) => (MIRRORS[Number(v) - 1] || MIRRORS.some((m) => m.id === v)) ? null : 'Select a listed mirror.',
      });
      if (r.value !== undefined) {
        const byIdx = MIRRORS[Number(r.value) - 1];
        cfg.mirror = byIdx ? byIdx.id : r.value;
      }
      return r;
    } },
    // 6: Firmware + Disk
    { title: 'Disk/FW', fn: async () => {
      tty.writeln(bold('\n[7/20] Firmware & target disk'));
      const rf = await ask('Firmware mode (uefi/bios)', cfg.firmware, { validate: (v) => (v === 'uefi' || v === 'bios' ? null : 'Enter uefi or bios.') });
      if (rf.cancel || rf.back) return rf;
      cfg.firmware = rf.value;
      cfg.useEfi = cfg.firmware === 'uefi' ? 'yes' : 'no';
      sys.hardware.disks.forEach((d, i) => tty.writeln(`  ${i + 1}) ${d.path.padEnd(14)} ${d.model} (${d.sizeGB} GB)`));
      const rd = await ask('Target disk', cfg.disk, {
        validate: (v) => (sys.hardware.disks[Number(v) - 1] || sys.hardware.disks.some((d) => d.path === v)) ? null : 'Select a listed disk.',
      });
      if (rd.value !== undefined) {
        const byIdx = sys.hardware.disks[Number(rd.value) - 1];
        cfg.disk = byIdx ? byIdx.path : rd.value;
      }
      ensureCompatibleBootloader();
      return rd;
    } },
    // 7: Filesystem (incl. OpenZFS)
    { title: 'Filesystem', fn: async () => {
      tty.writeln(bold('\n[8/20] Root filesystem'));
      tty.writeln(gray(`Available: ${FS_TYPES.join(', ')} (zfs = OpenZFS rpool/ROOT/aethxl)`));
      const r = await ask('Root filesystem', cfg.fsType, {
        validate: (v) => FS_TYPES.includes(v) ? null : `Choose one of: ${FS_TYPES.join(', ')}`,
      });
      if (r.value !== undefined) { cfg.fsType = r.value; ensureCompatibleBootloader(); }
      return r;
    } },
    // 8: Encryption
    { title: 'Encryption', fn: async () => {
      tty.writeln(bold('\n[9/20] Disk encryption'));
      const r = await ask('Encrypt root partition? (none/luks2)', cfg.encryption, {
        validate: (v) => (v === 'none' || v === 'luks2' ? null : 'Enter none or luks2.'),
      });
      if (r.cancel || r.back) return r;
      cfg.encryption = r.value;
      if (cfg.encryption === 'luks2') {
        const p1 = await ask('LUKS2 passphrase', '', { mask: true, validate: (v) => v.length >= 1 ? null : 'Passphrase required.' });
        if (p1.cancel || p1.back) return p1;
        cfg.luksPass = p1.value;
      }
      return { value: true };
    } },
    // 9: Swap or zram
    { title: 'Swap/zram', fn: async () => {
      tty.writeln(bold('\n[10/20] Swap or zram'));
      const rt = await ask('Swap mode (swap/zram/none)', cfg.swapType, {
        validate: (v) => (['swap', 'zram', 'none'].includes(v) ? null : 'Enter swap, zram, or none.'),
      });
      if (rt.cancel || rt.back) return rt;
      cfg.swapType = rt.value;
      if (cfg.swapType !== 'none') {
        const rs = await ask(`${cfg.swapType} size in MB`, cfg.swapMB, {
          validate: (v) => (/^\d+$/.test(v) && Number(v) >= 256 ? null : 'Enter MB >= 256.'),
        });
        if (rs.cancel || rs.back) return rs;
        cfg.swapMB = rs.value;
      } else {
        cfg.swapMB = '0';
      }
      return { value: true };
    } },
    // 10: Partitioning (auto or manual editor)
    { title: 'Partitions', fn: async () => {
      tty.writeln(bold('\n[11/20] Partition layout'));
      const rm = await ask('Mode (auto/manual)', cfg.partMode, { validate: (v) => (v === 'auto' || v === 'manual' ? null : 'Enter auto or manual.') });
      if (rm.cancel || rm.back) return rm;
      cfg.partMode = rm.value;
      if (cfg.partMode === 'manual') {
        const diskObj = sys.hardware.disks.find((d) => d.path === cfg.disk) || sys.hardware.disks[0];
        if (cfg.manualParts.length === 0) cfg.manualParts = buildAutoPartitions(diskObj, cfg).parts;
        const sep = diskObj.transport === 'nvme' ? 'p' : '';
        tty.writeln(gray('Commands: add <sizeG> <fs> <mount> | del <num> | done'));
        while (true) {
          tty.writeln(cyan('  Current table:'));
          cfg.manualParts.forEach((p, i) => tty.writeln(`    ${i + 1}) /dev/${p.name.padEnd(10)} ${String(p.size).padStart(5)}  ${String(p.fs).padEnd(10)} ${p.mount || '-'}`));
          const cmdRes = await ask('parted', 'done');
          if (cmdRes.cancel || cmdRes.back) return cmdRes;
          const partsCmd = cmdRes.value.split(/\s+/);
          if (partsCmd[0] === 'done') {
            if (!cfg.manualParts.some((p) => p.mount === '/')) {
              tty.writeln(`  ${red('!')} At least one partition must mount "/".`);
              continue;
            }
            break;
          } else if (partsCmd[0] === 'add' && partsCmd.length >= 4) {
            const nextNum = cfg.manualParts.length + 1;
            cfg.manualParts.push({ name: `${diskObj.name}${sep}${nextNum}`, size: partsCmd[1], fs: partsCmd[2], mount: partsCmd[3] });
          } else if (partsCmd[0] === 'del') {
            const di = Number(partsCmd[1]) - 1;
            if (di >= 0 && di < cfg.manualParts.length) cfg.manualParts.splice(di, 1);
            else tty.writeln(`  ${red('!')} Invalid partition number.`);
          } else {
            tty.writeln(gray('  Use: add 20G ext4 /home  |  del 3  |  done'));
          }
        }
      }
      return { value: true };
    } },
    // 11: Bootloader (all 6 with compat checks)
    { title: 'Bootloader', fn: async () => {
      tty.writeln(bold(`\n[12/20] Bootloader (firmware: ${cfg.firmware}, fs: ${cfg.fsType})`));
      BOOTLOADER_LIST.forEach((b, i) => {
        const compat = checkBootloaderCompat(b.id, cfg.firmware, cfg.fsType);
        const tag = compat.ok ? green('[ok]') : red(`[unavailable: ${compat.reason}]`);
        tty.writeln(`  ${i + 1}) ${b.id.padEnd(13)} ${b.desc}  ${tag}`);
      });
      const r = await ask('Select bootloader id or number', cfg.bootloader, {
        validate: (v) => {
          const byIdx = BOOTLOADER_LIST[Number(v) - 1];
          const id = byIdx ? byIdx.id : v;
          if (!BOOTLOADERS[id]) return `Choose one of: ${BOOTLOADER_LIST.map((b) => b.id).join(', ')}`;
          const c = checkBootloaderCompat(id, cfg.firmware, cfg.fsType);
          return c.ok ? null : c.reason;
        },
      });
      if (r.value !== undefined) {
        const byIdx = BOOTLOADER_LIST[Number(r.value) - 1];
        cfg.bootloader = byIdx ? byIdx.id : r.value;
      }
      return r;
    } },
    // 12: Kernel profile
    { title: 'Kernel', fn: async () => {
      tty.writeln(bold('\n[13/20] Kernel profile (Linux 6.18-LTS)'));
      Object.entries(KERNEL_PROFILES).forEach(([k, v]) => tty.writeln(`  - ${k.padEnd(10)} ${v.label}`));
      const r = await ask('Profile', cfg.kernelProfile, { validate: (v) => KERNEL_PROFILES[v] ? null : `Choose: ${Object.keys(KERNEL_PROFILES).join(', ')}` });
      if (r.value !== undefined) cfg.kernelProfile = r.value;
      return r;
    } },
    // 13: Init system
    { title: 'Init', fn: async () => {
      tty.writeln(bold('\n[14/20] Init system'));
      tty.writeln(gray('OpenRC is Aethxl\'s init system (even when using standalone systemd-boot).'));
      const r = await ask('Confirm init system', cfg.initSystem, { validate: (v) => v === 'openrc' ? null : 'Enter "openrc".' });
      if (r.value !== undefined) cfg.initSystem = r.value;
      return r;
    } },
    // 14: USE flags
    { title: 'USE flags', fn: async () => {
      tty.writeln(bold('\n[15/20] Global USE flags (/etc/eth/make.conf)'));
      const r = await ask('USE flags', cfg.useFlags);
      if (r.value !== undefined) cfg.useFlags = r.value;
      return r;
    } },
    // 15: MAKEFLAGS
    { title: 'MAKEFLAGS', fn: async () => {
      tty.writeln(bold('\n[16/20] MAKEFLAGS (/etc/eth/make.conf)'));
      const r = await ask('MAKEFLAGS', cfg.makeFlags, { validate: (v) => /-j\d+/.test(v) ? null : 'Include -jN (e.g. -j4).' });
      if (r.value !== undefined) cfg.makeFlags = r.value;
      return r;
    } },
    // 16: Root password
    { title: 'Root PW', fn: async () => {
      tty.writeln(bold('\n[17/20] Root password'));
      const p1 = await ask('New root password (empty allowed)', '', { mask: true });
      if (p1.cancel || p1.back) return p1;
      const p2 = await ask('Confirm root password', '', { mask: true });
      if (p2.cancel || p2.back) return p2;
      if (p1.value !== p2.value) { tty.writeln(`  ${red('!')} Passwords do not match.`); return { retry: true }; }
      cfg.rootPass = p1.value;
      return { value: true };
    } },
    // 17: Default shell & editor
    { title: 'Shell/Editor', fn: async () => {
      tty.writeln(bold('\n[18/20] Default shell & editor'));
      tty.writeln(gray(`Shells: ${SHELLS.join(', ')}`));
      const rs = await ask('Default shell', cfg.defaultShell, { validate: (v) => SHELLS.includes(v) ? null : `Choose: ${SHELLS.join(', ')}` });
      if (rs.cancel || rs.back) return rs;
      cfg.defaultShell = rs.value;
      tty.writeln(gray(`Editors: ${EDITORS.join(', ')}`));
      const re = await ask('Default editor', cfg.defaultEditor, { validate: (v) => EDITORS.includes(v) ? null : `Choose: ${EDITORS.join(', ')}` });
      if (re.cancel || re.back) return re;
      cfg.defaultEditor = re.value;
      return { value: true };
    } },
    // 18: Multiple users + doas
    { title: 'Users/doas', fn: async () => {
      tty.writeln(bold('\n[19/20] User accounts & doas'));
      const rDoas = await ask('doas :wheel policy (persist/nopass/disabled)', cfg.doasMode, {
        validate: (v) => ['persist', 'nopass', 'disabled'].includes(v) ? null : 'Choose persist, nopass, or disabled.',
      });
      if (rDoas.cancel || rDoas.back) return rDoas;
      cfg.doasMode = rDoas.value;

      if (cfg.users.length === 0) {
        const ru = await ask('First username (blank to skip)', 'aethxl', {
          validate: (v) => v === '' || (/^[a-z_][a-z0-9_-]{0,31}$/.test(v) && v !== 'root') ? null : 'Lowercase username (not root).',
        });
        if (ru.cancel || ru.back) return ru;
        if (ru.value) {
          const rp = await ask(`Password for ${ru.value}`, '', { mask: true });
          if (rp.cancel || rp.back) return rp;
          const rw = await ask(`Add ${ru.value} to :wheel? (yes/no)`, 'yes', { validate: (v) => ['yes', 'no', 'y', 'n'].includes(v.toLowerCase()) ? null : 'yes or no' });
          if (rw.cancel || rw.back) return rw;
          cfg.users.push({ name: ru.value, password: rp.value, shell: cfg.defaultShell, doas: rw.value.toLowerCase().startsWith('y') });
        }
      }
      while (true) {
        tty.writeln(gray(`  Users queued: ${cfg.users.map((u) => `${u.name}${u.doas ? '(:wheel)' : ''}`).join(', ') || '(none)'}`));
        const more = await ask('Add another user? (username or "done")', 'done', {
          validate: (v) => v === 'done' || (/^[a-z_][a-z0-9_-]{0,31}$/.test(v) && v !== 'root') ? null : 'Enter username or done.',
        });
        if (more.cancel || more.back) return more;
        if (more.value === 'done') break;
        const rp = await ask(`Password for ${more.value}`, '', { mask: true });
        if (rp.cancel || rp.back) return rp;
        const rw = await ask(`Add ${more.value} to :wheel? (yes/no)`, 'no', { validate: (v) => ['yes', 'no', 'y', 'n'].includes(v.toLowerCase()) ? null : 'yes or no' });
        if (rw.cancel || rw.back) return rw;
        cfg.users.push({ name: more.value, password: rp.value, shell: cfg.defaultShell, doas: rw.value.toLowerCase().startsWith('y') });
      }
      return { value: true };
    } },
    // 19: Package set & extra packages
    { title: 'Packages', fn: async () => {
      tty.writeln(bold('\n[20/20] Package set & extra packages'));
      Object.entries(PKG_SETS).forEach(([k, v]) => tty.writeln(`  - ${k.padEnd(10)} ${v.label}`));
      const r = await ask('Package set', cfg.pkgSet, { validate: (v) => PKG_SETS[v] ? null : 'Choose minimal, standard, or developer.' });
      if (r.cancel || r.back) return r;
      cfg.pkgSet = r.value;
      const validNames = new Set(RECIPES.map((rec) => rec.name));
      const rx = await ask('Extra packages (comma/space separated, blank for none)', cfg.extraPkgs.join(' '), {
        validate: (v) => {
          if (!v) return null;
          const bad = v.split(/[,\s]+/).filter(Boolean).filter((p) => !validNames.has(p));
          return bad.length ? `Unknown recipes: ${bad.join(', ')}` : null;
        },
      });
      if (rx.cancel || rx.back) return rx;
      cfg.extraPkgs = rx.value ? rx.value.split(/[,\s]+/).filter(Boolean) : [];
      return { value: true };
    } },
  ];

  let idx = 0;
  while (idx < steps.length) {
    const res = await steps[idx].fn();
    if (res.cancel) { tty.writeln(yellow('\nInstallation aborted. No disk changes were made.')); return 1; }
    if (res.back) { if (idx > 0) idx--; continue; }
    if (res.retry) continue;
    idx++;
  }

  // Final editable review screen
  while (true) {
    tty.writeln('');
    tty.writeln(bold('==================== FINAL REVIEW ===================='));
    const summary = [
      `Keymap: ${cfg.keymap}`,
      `Locale: ${cfg.locale}`,
      `Timezone: ${cfg.timezone}`,
      `Hostname: ${cfg.hostname}`,
      `Network: ${cfg.iface} (${cfg.netMode}${cfg.netMode === 'static' ? ` ${cfg.ip}` : ''}${cfg.wifiSsid ? ` ssid=${cfg.wifiSsid}` : ''}, dns=${cfg.dns})`,
      `Mirror: ${cfg.mirror}`,
      `Firmware/Disk: ${cfg.firmware} / ${cfg.disk}`,
      `Root FS: ${cfg.fsType}`,
      `Encryption: ${cfg.encryption}`,
      `Swap/zram: ${cfg.swapType} (${cfg.swapMB}MB)`,
      `Partitions: ${cfg.partMode}${cfg.partMode === 'manual' ? ` (${cfg.manualParts.length} custom)` : ' (auto)'}`,
      `Bootloader: ${cfg.bootloader}`,
      `Kernel: ${cfg.kernelProfile}`,
      `Init: ${cfg.initSystem}`,
      `USE: "${cfg.useFlags}"`,
      `MAKEFLAGS: "${cfg.makeFlags}"`,
      `Root PW: ${cfg.rootPass ? '(set)' : '(empty)'}`,
      `Shell/Editor: ${cfg.defaultShell} / ${cfg.defaultEditor}`,
      `Users/doas: ${cfg.users.map((u) => u.name).join(', ') || '(none)'} | doas=${cfg.doasMode}`,
      `Packages: ${cfg.pkgSet}${cfg.extraPkgs.length ? ` + ${cfg.extraPkgs.join(',')}` : ''}`,
    ];
    summary.forEach((line, i) => tty.writeln(`  [${String(i + 1).padStart(2, ' ')}] ${line}`));
    tty.writeln('======================================================');
    const rev = await sys.promptLine(tty, cyan('Enter item # (1-20) to edit, or "yes" to install, or Ctrl+C: '), false);
    if (rev.signal === 'SIGINT') { tty.writeln(yellow('\nAborted. No changes were written.')); return 1; }
    const ans = (rev.line || '').trim().toLowerCase();
    if (ans === 'yes' || ans === 'install') break;
    const editNum = Number(ans);
    if (editNum >= 1 && editNum <= steps.length) {
      const editRes = await steps[editNum - 1].fn();
      if (editRes.cancel) { tty.writeln(yellow('\nAborted.')); return 1; }
      continue;
    }
    tty.writeln(gray('  Enter 1-20 to edit an item, or "yes" to proceed.'));
  }

  const confirm = await sys.promptLine(tty, red(`WARNING: ${cfg.disk} will be erased. Type "yes" to erase and install: `), false);
  if ((confirm.line || '').trim() !== 'yes') {
    tty.writeln(yellow('Aborted. No changes were written.'));
    return 1;
  }

  const sleep = (ms) => (ms > 0 ? new Promise((r) => setTimeout(r, ms)) : Promise.resolve());
  const installLog = [];
  const logLine = (s) => {
    const line = String(s);
    installLog.push(`[${new Date().toISOString()}] ${stripAnsi(line)}`);
    tty.writeln(line);
  };

  tty.writeln('');
  logLine(bold(`=== Aethxl Linux 2.4.0 Installation Transcript ===`));
  logLine(gray(`Logging full verbose output to /var/log/install.log`));

  const diskObj = sys.hardware.disks.find((d) => d.path === cfg.disk) || sys.hardware.disks[0];
  const plannedParts = cfg.partMode === 'manual' && cfg.manualParts.length > 0
    ? cfg.manualParts
    : buildAutoPartitions(diskObj, cfg).parts;
  const efiPart = plannedParts.find((p) => p.mount === '/boot/efi');
  const rootPart = plannedParts.find((p) => p.mount === '/') || plannedParts[plannedParts.length - 1];
  const rootDev = `/dev/${rootPart.name}`;
  const pkgList = [...new Set([...(PKG_SETS[cfg.pkgSet]?.pkgs || []), sys.defaultEditor, ...(cfg.extraPkgs || [])])];

  const plan = buildInstallerPlan(sys, cfg, { parts: plannedParts, pkgList, seed: Date.now() & 0xffffff });
  logLine(gray(`VM: ${plan.vmName}  |  Speed mode: ${plan.speedMode}  |  Est. total (@1x): ${plan.totalFormatted}`));
  tty.writeln('');

  const runPlannedStep = async (step, stepNum, totalSteps) => {
    logLine(bold(cyan(`[${stepNum}/${totalSteps}] ${step.title}`)) + gray(`  [bottleneck: ${step.bottleneck}]`));
    let doneMB = 0;
    let elapsedSimSec = 0;
    let smoothedSpeed = Math.max(0.05, step.avgMBps);
    const totalMB = Math.max(0.05, step.totalMB);
    const isInstant = plan.speedMode === 'instant';
    const barW = Math.max(12, Math.min(22, (tty.cols || 80) - 58));

    for (let ci = 0; ci < step.chunks.length; ci++) {
      const ch = step.chunks[ci];
      if (ch.cmd) logLine(`${cyan('$')} ${bold(ch.cmd)}`);
      for (const ev of (ch.events || [])) {
        logLine(`  ${yellow('!')} ${yellow(ev)}`);
      }

      const wallMs = chunkWallMs(ch.simSec, plan.speedMode, step.totalSimSec);
      const ticks = isInstant ? 1 : (wallMs >= 320 ? 4 : wallMs >= 140 ? 2 : 1);
      const tickWall = Math.floor(wallMs / ticks);
      const chunkMB = Math.max(0, ch.sizeMB || 0);
      const chunkSpeed = Math.max(0.02, ch.speedMBps || smoothedSpeed);

      for (let t = 1; t <= ticks; t++) {
        // Subtle intra-chunk fluctuation so live speed & ETA visibly breathe
        const intraJitter = ticks > 1 ? (0.86 + Math.sin(t * 2.1 + ci) * 0.14) : 1.0;
        const curSpeed = Math.max(0.02, chunkSpeed * intraJitter);
        smoothedSpeed = smoothedSpeed * 0.45 + curSpeed * 0.55;
        const frac = 1 / ticks;
        doneMB = Math.min(totalMB, doneMB + chunkMB * frac);
        elapsedSimSec += ch.simSec * frac;
        const remainMB = Math.max(0, totalMB - doneMB);
        const etaSec = remainMB / Math.max(0.02, smoothedSpeed);

        const barLine = formatProgressBar({
          done: doneMB,
          total: totalMB,
          speedMBps: curSpeed,
          elapsedSec: elapsedSimSec,
          etaSec,
          label: ch.label.slice(0, 26),
          width: barW,
        });
        tty.write(`\r\x1b[2K  ${barLine}`);
        if (tickWall > 0) await sleep(tickWall);
      }
      tty.write('\r\x1b[2K');
      for (const ln of (ch.outLines || [])) {
        logLine(`  ${ln}`);
      }
    }
    logLine(green(`  ✓ ${step.title} complete in ${formatCompileDuration(step.totalSimSec)} (avg ${formatSpeedMBps(step.avgMBps)})`));
    tty.writeln('');
  };

  // Steps 1–4: Partitioning, mkfs, Downloading, Checksum & Unpack
  await runPlannedStep(plan.steps[0], 1, 6);
  await runPlannedStep(plan.steps[1], 2, 6);

  // Mount target before download/extract
  const activeDev = cfg.fsType === 'zfs' ? 'rpool/ROOT/aethxl' : (cfg.encryption === 'luks2' ? '/dev/mapper/cryptroot' : rootDev);
  logLine(`${cyan('$')} ${bold(`mount ${activeDev} /mnt`)}`);
  if (efiPart) logLine(`${cyan('$')} ${bold(`mkdir -p /mnt/boot/efi && mount /dev/${efiPart.name} /mnt/boot/efi`)}`);

  await runPlannedStep(plan.steps[2], 3, 6);
  await runPlannedStep(plan.steps[3], 4, 6);

  // Apply real system configuration
  applyInstallConfig(sys, cfg);
  logLine(`${cyan('$')} ${bold('genfstab -U /mnt >> /mnt/etc/fstab')}`);
  logLine(`  Wrote /etc/hostname (${cfg.hostname}), /etc/locale.conf (${cfg.locale}), /etc/timezone (${cfg.timezone})`);
  logLine(`  Wrote /etc/vconsole.conf (${cfg.keymap}), /etc/eth/make.conf (${cfg.makeFlags}), /etc/doas.conf (${cfg.doasMode})`);
  const uNames = (cfg.users || []).map((u) => u.name).join(', ') || 'aethxl';
  logLine(`${cyan('$')} ${bold(`chroot /mnt useradd -m -s ${cfg.defaultShell} ${uNames}`)}`);
  if (cfg.swapType === 'zram' && Number(cfg.swapMB) > 0) logLine(`  rc-update add zram boot [ ok ]`);
  if (cfg.fsType === 'zfs') logLine(`  rc-update add zfs-import sysinit && rc-update add zfs-mount boot [ ok ]`);
  logLine(`  rc-update add networking default && rc-update add sshd default [ ok ]`);
  tty.writeln('');

  // Steps 5–6: Compiling, Bootloader & Initramfs
  await runPlannedStep(plan.steps[4], 5, 6);
  const blMeta = BOOTLOADERS[cfg.bootloader];
  const blCmd = cfg.bootloader === 'grub'
    ? `grub-install --target=${cfg.firmware === 'uefi' ? 'x86_64-efi --efi-directory=/boot/efi' : 'i386-pc ' + cfg.disk} && grub-mkconfig -o ${blMeta.configPath}`
    : cfg.bootloader === 'limine'
      ? (cfg.firmware === 'uefi'
          ? `mkdir -p /boot/efi/EFI/BOOT && cp /usr/share/limine/BOOTX64.EFI /boot/efi/EFI/BOOT/ && cp limine.conf ${blMeta.configPath}`
          : `limine bios-install ${cfg.disk} && cp limine.conf ${blMeta.configPath}`)
      : cfg.bootloader === 'refind'
        ? `refind-install --usedefault /boot/efi && write ${blMeta.configPath}`
        : cfg.bootloader === 'systemd-boot'
          ? `bootctl --path=/boot/efi install && write ${blMeta.entryPath}`
          : cfg.bootloader === 'efistub'
            ? `efibootmgr --create --disk ${cfg.disk} --label "Aethxl Linux 6.18-LTS" --loader /vmlinuz-6.18-lts`
            : `extlinux --install /boot/syslinux && dd if=mbr.bin of=${cfg.disk} bs=440 count=1`;
  logLine(`${cyan('$')} ${bold(blCmd)}`);
  await runPlannedStep(plan.steps[5], 6, 6);

  // Print real step timing summary table
  logLine(bold('=== Installation Timing Summary (simulated @ 1x) ==='));
  for (const row of formatTimingTable(plan)) {
    logLine(row);
  }
  tty.writeln('');

  // Save complete installation transcript to /var/log/install.log
  sys.vfs.mkdir('/var/log', null, '/', { parents: true });
  installLog.push(`[${new Date().toISOString()}] === Installation completed successfully ===`);
  sys.vfs.writeFile('/var/log/install.log', installLog.join('\n') + '\n', null, '/');
  logLine(green(`Saved full installation log to /var/log/install.log (${installLog.length} lines)`));
  if (sys.save) await sys.save();

  tty.writeln('');
  tty.writeln(bold(green('Installation complete!')));
  tty.writeln(`Run ${bold('reboot')} to boot into ${bold(cfg.hostname)} using ${bold(blMeta.name)}.`);
  tty.writeln('');
  return 0;
}
