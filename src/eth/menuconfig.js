// Interactive Linux 6.18-LTS kernel menuconfig TUI (`eth kernel` / `make menuconfig`)

import { clearScreen, hideCursor, showCursor, enterAltScreen, exitAltScreen, inverse, bold, cyan, green, yellow, gray } from '../core/ansi.js';
import { KERNEL_PROFILES } from '../core/kernel.js';

const SECTIONS = [
  {
    name: 'General setup',
    options: [
      ['CONFIG_SMP', 'Symmetric multi-processing support', false],
      ['CONFIG_PREEMPT_DYNAMIC', 'Preemption Model (Dynamic)', false],
      ['CONFIG_IKCONFIG', 'Kernel .config support (/proc/config.gz)', false],
      ['CONFIG_CGROUPS', 'Control Group support', false],
      ['CONFIG_NAMESPACES', 'Namespaces support', false],
      ['CONFIG_BPF_SYSCALL', 'Enable bpf() system call', false],
      ['CONFIG_CC_OPTIMIZE_FOR_PERFORMANCE', 'Optimize for performance (-O2)', false],
      ['CONFIG_CC_OPTIMIZE_FOR_SIZE', 'Optimize for size (-Os)', false],
    ],
  },
  {
    name: 'Filesystems',
    options: [
      ['CONFIG_EXT4_FS', 'The Extended 4 (ext4) filesystem', true],
      ['CONFIG_BTRFS_FS', 'Btrfs filesystem support', true],
      ['CONFIG_VFAT_FS', 'VFAT (Windows-95/EFI) fs support', true],
      ['CONFIG_TMPFS', 'Tmpfs virtual memory filesystem', false],
      ['CONFIG_PROC_FS', '/proc file system support', false],
      ['CONFIG_SYSFS', 'sysfs file system support', false],
    ],
  },
  {
    name: 'Device Drivers',
    options: [
      ['CONFIG_NVME_CORE', 'NVM Express core', true],
      ['CONFIG_BLK_DEV_NVME', 'NVM Express block device', true],
      ['CONFIG_SATA_AHCI', 'AHCI SATA support', true],
      ['CONFIG_DRM_AMDGPU', 'AMD GPU (Radeon 780M)', true],
      ['CONFIG_R8169', 'Realtek 8169/8125 ethernet', true],
      ['CONFIG_IWLWIFI', 'Intel Wireless WiFi Next Gen (AX210)', true],
      ['CONFIG_SND_HDA_INTEL', 'Intel HD Audio', true],
    ],
  },
  {
    name: 'Networking & Security',
    options: [
      ['CONFIG_NETFILTER', 'Network packet filtering (Netfilter)', false],
      ['CONFIG_IPV6', 'The IPv6 protocol', true],
      ['CONFIG_SECURITY_SELINUX', 'SELinux security module', false],
      ['CONFIG_VIRTUALIZATION', 'Virtualization support', false],
      ['CONFIG_KVM', 'Kernel-based Virtual Machine (KVM)', true],
      ['CONFIG_DEBUG_KERNEL', 'Kernel debugging', false],
      ['CONFIG_MAGIC_SYSRQ', 'Magic SysRq key', false],
    ],
  },
];

export async function runMenuconfig(tty, sys) {
  let sectionIdx = -1; // -1 = top menu
  let cursor = 0;
  let statusMsg = 'Arrow keys navigate. Space/Enter toggles. p=profile, s=save, q=exit.';
  const draft = { ...sys.kernel.config };

  const render = () => {
    const cols = Math.max(60, tty.cols || 80);
    const w = Math.min(78, cols - 2);
    const line = '─'.repeat(w);
    tty.write(clearScreen() + hideCursor());
    tty.writeln(bold(cyan(` .config - Linux/x86 6.18.4-aethxl-lts Kernel Configuration`)));
    tty.writeln(`  Profile: ${yellow(sys.kernel.profile)}  ${gray(`(available: ${Object.keys(KERNEL_PROFILES).join(', ')})`)}`);
    tty.writeln(` ┌${line}┐`);

    if (sectionIdx === -1) {
      const items = [...SECTIONS.map((s) => s.name), '--- Save configuration to /usr/src/linux/.config ---'];
      items.forEach((name, idx) => {
        const text = `  ${name}`.padEnd(w);
        tty.writeln(` │${idx === cursor ? inverse(text) : text}│`);
      });
    } else {
      const sec = SECTIONS[sectionIdx];
      tty.writeln(` │${bold(`  [${sec.name}]`).padEnd(w + 8)}│`);
      sec.options.forEach(([key, label, tristate], idx) => {
        const val = draft[key] || 'n';
        const badge = tristate
          ? (val === 'y' ? '<*>' : val === 'm' ? '<M>' : '< >')
          : (val === 'y' ? '[*]' : '[ ]');
        const row = `  ${badge} ${label}`.padEnd(w - 1);
        tty.writeln(` │${idx === cursor ? inverse(row + ' ') : row + ' '}│`);
      });
      tty.writeln(` │${'  [ Back ]'.padEnd(w)}│`);
    }

    tty.writeln(` └${line}┘`);
    tty.writeln(` ${gray(statusMsg)}`);
  };

  return new Promise((resolve) => {
    const prev = tty.onData;
    tty.write(enterAltScreen());

    const finish = () => {
      tty.onData = prev;
      tty.write(showCursor() + exitAltScreen());
      resolve(0);
    };

    const saveConfig = () => {
      sys.kernel.config = { ...draft };
      sys.vfs.writeFile('/usr/src/linux/.config', sys.kernel.serializeConfig(), null, '/');
      if (sys.save) sys.save();
      statusMsg = green('Saved configuration to /usr/src/linux/.config');
    };

    tty.onData = (d) => {
      if (d === 'q' || d === 'Q' || d === '\x03') { finish(); return; }
      if (d === 's' || d === 'S') { saveConfig(); render(); return; }
      if (d === 'p' || d === 'P') {
        const names = Object.keys(KERNEL_PROFILES);
        const next = names[(names.indexOf(sys.kernel.profile) + 1) % names.length];
        sys.kernel.setProfile(next);
        Object.assign(draft, sys.kernel.config);
        statusMsg = `Switched profile to "${next}"`;
        render();
        return;
      }

      if (sectionIdx === -1) {
        const total = SECTIONS.length + 1;
        if (d === '\x1b[A' || d === 'k') cursor = (cursor - 1 + total) % total;
        else if (d === '\x1b[B' || d === 'j') cursor = (cursor + 1) % total;
        else if (d === '\r' || d === '\n' || d === '\x1b[C' || d === 'l') {
          if (cursor === SECTIONS.length) saveConfig();
          else { sectionIdx = cursor; cursor = 0; }
        }
      } else {
        const sec = SECTIONS[sectionIdx];
        const total = sec.options.length + 1;
        if (d === '\x1b' || d === '\x1b[D' || d === 'h') {
          sectionIdx = -1; cursor = 0;
        } else if (d === '\x1b[A' || d === 'k') {
          cursor = (cursor - 1 + total) % total;
        } else if (d === '\x1b[B' || d === 'j') {
          cursor = (cursor + 1) % total;
        } else if (d === ' ' || d === '\r' || d === '\n') {
          if (cursor === sec.options.length) {
            sectionIdx = -1; cursor = 0;
          } else {
            const [key, , tristate] = sec.options[cursor];
            const cur = draft[key] || 'n';
            draft[key] = tristate
              ? (cur === 'n' ? 'm' : cur === 'm' ? 'y' : 'n')
              : (cur === 'y' ? 'n' : 'y');
            statusMsg = `${key}=${draft[key]}`;
          }
        }
      }
      render();
    };

    render();
  });
}
