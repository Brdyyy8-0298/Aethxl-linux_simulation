// Linux 6.18-LTS kernel boot log (~4.5s uneven), quiet parameter support,
// OpenRC init (~3.0s uneven), any-key skip, shutdown, reboot, poweroff, kernel panic

import { clearScreen, green, red, yellow, bold, gray, brightRed } from '../core/ansi.js';
import { simSleep } from '../vm/presets.js';

function sleep(ms, sys = null) {
  return simSleep(sys, ms);
}

function jitterDelay(base) {
  const spread = Math.floor(base * 0.35 * (Math.random() - 0.5));
  return Math.max(25, base + spread);
}

export function isQuietCmdline(cmdline = '') {
  const tokens = String(cmdline).split(/\s+/);
  if (tokens.includes('debug') || tokens.includes('loglevel=7')) return false;
  return tokens.includes('quiet');
}

export async function runKernelBoot(tty, sys, entry, { fast = false } = {}) {
  let skip = fast || sys.simSpeed === 'instant';
  const prev = tty.onData;
  tty.onData = (d) => { if (d) skip = true; };

  sys.bootTime = Date.now();
  sys.kernel.cmdline = entry.cmdline;
  sys.kernel.dmesg = [];

  const hw = sys.hardware;
  const k = sys.kernel;
  const quiet = isQuietCmdline(entry.cmdline) && entry.mode !== 'verbose';
  const rootFs = sys.installed ? (sys.rootFs || 'ext4') : 'tmpfs';
  const rootDesc = entry.mode === 'live'
    ? 'live-iso'
    : sys.encrypted
      ? `/dev/mapper/${sys.cryptName || 'cryptroot'} (${rootFs})`
      : rootFs === 'zfs'
        ? 'ZFS=rpool/ROOT/aethxl'
        : (sys.rootDevice || '/dev/nvme0n1p2');

  // [timestamp, message, delayMs, critical]
  const lines = [
    [0.000000, `Linux version ${k.release} (root@builder.aethxl.org) (gcc 14.2.0) ${k.version}`, 120, false],
    [0.000412, `Command line: ${k.cmdline}`, 80, false],
    [0.001105, `BIOS-provided physical RAM map: ${hw.memory.totalMB}MB ${hw.memory.type}`, 90, false],
    [0.004820, `x86/fpu: Supporting XSAVE feature set for ${hw.cpu.model}`, 65, false],
    [0.008920, `smpboot: Allowing ${hw.cpu.threads} CPUs, 0 hotplug CPUs`, 180, false],
    [0.015230, `cpu: ${hw.cpu.model} (${hw.cpu.cores}C/${hw.cpu.threads}T)`, 95, false],
    [0.024100, `ACPI: Core revision 20251212`, 140, false],
    [0.036510, `PCI: Using configuration type 1 for base access`, 85, false],
    [0.041820, `Kernel profile: ${k.profile} (CONFIG_PREEMPT_DYNAMIC=${k.config.CONFIG_PREEMPT_DYNAMIC})`, 110, false],
    [0.055400, `clocksource: tsc: mask: 0xffffffffffffffff max_cycles`, 70, false],
    [0.068440, `NET: Registered PF_INET protocol family`, 85, false],
    [0.072190, `NET: Registered PF_INET6 protocol family (CONFIG_IPV6=${k.config.CONFIG_IPV6})`, 75, false],
    [0.088200, `IOMMU: Default domain type: Translated`, 95, false],
    ...hw.disks.map((d, i) => [
      0.104512 + i * 0.015,
      d.transport === 'nvme'
        ? `nvme ${d.name}: ${d.model} (${d.sizeGB}G NVMe)`
        : `scsi 0:0:${i}:0: Direct-Access ${d.model} (${d.sizeGB}G ${d.transport.toUpperCase()})`,
      d.transport === 'hdd' ? 320 : 210,
      false,
    ]),
    ...(hw.cdrom ? [[0.145000, `sr 1:0:0:0: [sr0] ${hw.cdrom.label}`, 120, false]] : []),
    [0.151200, `EXT4-fs (CONFIG_EXT4_FS=${k.config.CONFIG_EXT4_FS}): driver ready`, 75, false],
    [0.162050, `BTRFS (CONFIG_BTRFS_FS=${k.config.CONFIG_BTRFS_FS}): loaded`, 75, false],
    [0.174900, `XFS (CONFIG_XFS_FS=${k.config.CONFIG_XFS_FS || 'm'}): module ready`, 65, false],
    [0.186400, `F2FS (CONFIG_F2FS_FS=${k.config.CONFIG_F2FS_FS || 'm'}): registered`, 65, false],
    [0.197300, `bcachefs (CONFIG_BCACHEFS_FS=${k.config.CONFIG_BCACHEFS_FS || 'm'}): initialized`, 70, false],
    ...hw.nics.map((n, i) => [0.214900 + i * 0.02, `${n.driver} 0000:0${3 + i}:00.0 ${n.name}: link ${n.speed} (${n.netType || 'nat'})`, 220, false]),
    [0.271480, `${hw.gpu?.driver || 'virtio_gpu'} 0000:01:00.0: ${hw.gpu?.name || 'Virtual GPU'} (${hw.resolution || '1920x1080'}@${hw.refreshHz || 60}Hz)`, 300, false],
    [0.285000, `Hypervisor detected: ${hw.hypervisor || 'KVM'}`, 60, false],
    [0.294000, `hid: raw HID events driver registered`, 80, false],
  ];

  if (rootFs === 'zfs') {
    lines.push([0.305200, `ZFS: Loaded OpenZFS 2.3.0-aethxl, importing pool 'rpool' ...`, 420, true]);
  }
  if (sys.installed && sys.encrypted) {
    lines.push([0.312500, `device-mapper: crypt (LUKS2): unlocked ${sys.rootDevice} as /dev/mapper/${sys.cryptName || 'cryptroot'}`, 390, true]);
  }
  if (sys.installed && sys.swapType === 'zram' && sys.swapMB > 0) {
    lines.push([0.320400, `zram0: initialized ${sys.swapMB}MB compressed swap (zstd)`, 180, false]);
  }
  lines.push([0.334040, `VFS: Mounted root (${rootFs} filesystem) on ${rootDesc}`, 220, true]);
  lines.push([0.345800, `Run /sbin/openrc-init as init process`, 150, true]);

  try {
    tty.write(clearScreen());
    if (quiet && !fast) {
      tty.writeln(bold(`Loading Aethxl Linux ${k.release} ...`));
      tty.writeln(gray('(quiet boot enabled — pass loglevel=7 or press any key to skip)'));
      await sleep(skip ? 0 : 420, sys);
    }
    for (const [ts, msg, delay, critical] of lines) {
      k.log(ts, msg);
      if (!quiet || critical || fast) {
        tty.writeln(`${gray(`[${ts.toFixed(6).padStart(12, ' ')}]`)} ${msg}`);
      }
      if (!skip) {
        const d = quiet ? (critical ? Math.floor(delay * 0.7) : Math.floor(delay * 0.25)) : delay;
        await sleep(jitterDelay(d), sys);
      }
    }
    if (skip && !fast && sys.simSpeed !== 'instant') tty.writeln(yellow('Kernel boot log skipped.'));
    tty.writeln('');
  } finally {
    tty.onData = prev;
  }
}

export async function runOpenRCBoot(tty, sys, entry, { fast = false } = {}) {
  let skip = fast || sys.simSpeed === 'instant';
  const prev = tty.onData;
  tty.onData = (d) => { if (d) skip = true; };

  try {
    if (entry.mode === 'recovery') {
      tty.writeln(yellow(' * Entering single-user recovery mode (OpenRC skipped)'));
      tty.writeln('');
      return;
    }

    tty.writeln(bold('   OpenRC 0.55.1 is starting up Aethxl Linux 2.4.0 (Kestrel)'));
    tty.writeln('');

    const slowServices = { udev: 420, localmount: 360, networking: 440, dhcpcd: 490, 'zfs-import': 480, sshd: 260, zram: 210 };
    const rc = sys.openrc;
    const cols = Math.min(72, (tty.cols || 80) - 2);
    for (const rl of ['sysinit', 'boot', 'default']) {
      tty.writeln(bold(` * Entering runlevel ${rl} ...`));
      if (!skip) await sleep(180, sys);
      for (const name of rc.listForRunlevel(rl)) {
        const res = rc.start(name);
        const text = ` * ${rc.services[name].desc} (${name}) ...`;
        const pad = Math.max(2, cols - text.length - 6);
        const badge = res.ok ? green('[ ok ]') : red('[ !! ]');
        if (!skip) {
          tty.write(text);
          await sleep(jitterDelay(slowServices[name] || 180), sys);
          tty.writeln(`${' '.repeat(pad)}${badge}`);
        } else {
          tty.writeln(`${text}${' '.repeat(pad)}${badge}`);
        }
      }
      if (!skip) await sleep(160, sys);
    }
    tty.writeln('');
  } finally {
    tty.onData = prev;
  }
}

export async function runShutdown(tty, sys, mode = 'reboot') {
  tty.writeln('');
  tty.writeln(bold(`Broadcast message from root@${sys.hostname}:`));
  tty.writeln(`The system is going down for ${mode === 'poweroff' ? 'power off' : 'reboot'} NOW!`);
  tty.writeln('');

  for (const name of Object.keys(sys.openrc.services).reverse()) {
    if (sys.openrc.services[name].status === 'started') {
      sys.openrc.stop(name);
      tty.writeln(` * Stopping ${name} ...`.padEnd(56) + green('[ ok ]'));
      await sleep(30);
    }
  }
  tty.writeln(` * Saving VM disk state (${sys.vm?.persistent ? 'IndexedDB' : 'session RAM'}) ...`.padEnd(56) + green('[ ok ]'));
  if (sys.save) await sys.save();
  tty.writeln(` * Unmounting local filesystems ...`.padEnd(56) + green('[ ok ]'));
  await sleep(160, sys);
  if (mode === 'poweroff') {
    tty.writeln('');
    tty.writeln(gray('reboot: Power down'));
    tty.writeln(gray('System halted. Press Enter/R to power on, or M for VM Manager.'));
    return await new Promise((resolve) => {
      tty.onData = (d) => {
        if (d === 'm' || d === 'M') {
          tty.onData = null;
          resolve('manager');
        } else if (d === '\r' || d === '\n' || d === 'r' || d === 'R') {
          tty.onData = null;
          resolve('boot');
        }
      };
    });
  }
  return 'boot';
}

export function renderKernelPanic(tty, sys, reason = 'Fatal exception in interrupt') {
  sys.kernel.panicked = true;
  const k = sys.kernel;
  tty.write(clearScreen());
  tty.writeln(brightRed(`Kernel panic - not syncing: ${reason}`));
  tty.writeln(`CPU: 0 UID: 0 PID: 1 Comm: openrc-init Not tainted ${k.release} #1`);
  tty.writeln(`Hardware name: ${sys.hardware.vendor} ${sys.hardware.product}, BIOS ${sys.hardware.biosVersion}`);
  tty.writeln('Call Trace:');
  tty.writeln(' <TASK>');
  tty.writeln('  dump_stack_lvl+0x47/0x60');
  tty.writeln('  panic+0x12a/0x310');
  tty.writeln('  sysrq_handle_crash+0x16/0x20');
  tty.writeln('  __handle_sysrq+0x8c/0x1a0');
  tty.writeln('  write_sysrq_trigger+0x4b/0x70');
  tty.writeln('  vfs_write+0xd4/0x3e0');
  tty.writeln(' </TASK>');
  tty.writeln(`Kernel Offset: 0x1a400000 from 0xffffffff81000000`);
  tty.writeln('');
  tty.writeln(yellow('---[ end Kernel panic - press "r" to reboot into bootloader recovery ]---'));

  tty.onData = (d) => {
    if (d === 'r' || d === 'R' || d === '\r') {
      sys.kernel.panicked = false;
      if (sys.reboot) sys.reboot();
    }
  };
}
