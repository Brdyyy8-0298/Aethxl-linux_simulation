// Linux 6.18-LTS kernel state, config symbols, dmesg ring buffer, modules, panic handler

export const KERNEL_PROFILES = {
  generic: {
    label: 'generic (broad hardware support, modules)',
    options: {
      CONFIG_SMP: 'y',
      CONFIG_PREEMPT_DYNAMIC: 'y',
      CONFIG_IKCONFIG: 'y',
      CONFIG_EXT4_FS: 'y',
      CONFIG_BTRFS_FS: 'm',
      CONFIG_XFS_FS: 'm',
      CONFIG_F2FS_FS: 'm',
      CONFIG_BCACHEFS_FS: 'm',
      CONFIG_ZFS: 'm',
      CONFIG_DM_CRYPT: 'm',
      CONFIG_ZRAM: 'm',
      CONFIG_VFAT_FS: 'm',
      CONFIG_NVME_CORE: 'y',
      CONFIG_BLK_DEV_NVME: 'y',
      CONFIG_SATA_AHCI: 'y',
      CONFIG_DRM_AMDGPU: 'm',
      CONFIG_R8169: 'm',
      CONFIG_IWLWIFI: 'm',
      CONFIG_CFG80211: 'm',
      CONFIG_SND_HDA_INTEL: 'm',
      CONFIG_NETFILTER: 'y',
      CONFIG_IPV6: 'y',
      CONFIG_VIRTUALIZATION: 'y',
      CONFIG_KVM: 'm',
      CONFIG_DEBUG_KERNEL: 'n',
      CONFIG_MAGIC_SYSRQ: 'y',
      CONFIG_SECURITY_SELINUX: 'n',
      CONFIG_BPF_SYSCALL: 'y',
      CONFIG_CGROUPS: 'y',
      CONFIG_NAMESPACES: 'y',
      CONFIG_BINFMT_ELF: 'y',
      CONFIG_TMPFS: 'y',
      CONFIG_PROC_FS: 'y',
      CONFIG_SYSFS: 'y',
      CONFIG_CC_OPTIMIZE_FOR_PERFORMANCE: 'y',
      CONFIG_CC_OPTIMIZE_FOR_SIZE: 'n',
    },
  },
  minimal: {
    label: 'minimal (fast boot, smaller image)',
    options: {
      CONFIG_SMP: 'y',
      CONFIG_PREEMPT_DYNAMIC: 'n',
      CONFIG_IKCONFIG: 'y',
      CONFIG_EXT4_FS: 'y',
      CONFIG_BTRFS_FS: 'n',
      CONFIG_XFS_FS: 'n',
      CONFIG_F2FS_FS: 'n',
      CONFIG_BCACHEFS_FS: 'n',
      CONFIG_ZFS: 'n',
      CONFIG_DM_CRYPT: 'm',
      CONFIG_ZRAM: 'm',
      CONFIG_VFAT_FS: 'n',
      CONFIG_NVME_CORE: 'y',
      CONFIG_BLK_DEV_NVME: 'y',
      CONFIG_SATA_AHCI: 'y',
      CONFIG_DRM_AMDGPU: 'n',
      CONFIG_R8169: 'y',
      CONFIG_IWLWIFI: 'n',
      CONFIG_CFG80211: 'n',
      CONFIG_SND_HDA_INTEL: 'n',
      CONFIG_NETFILTER: 'n',
      CONFIG_IPV6: 'y',
      CONFIG_VIRTUALIZATION: 'n',
      CONFIG_KVM: 'n',
      CONFIG_DEBUG_KERNEL: 'n',
      CONFIG_MAGIC_SYSRQ: 'n',
      CONFIG_SECURITY_SELINUX: 'n',
      CONFIG_BPF_SYSCALL: 'n',
      CONFIG_CGROUPS: 'y',
      CONFIG_NAMESPACES: 'y',
      CONFIG_BINFMT_ELF: 'y',
      CONFIG_TMPFS: 'y',
      CONFIG_PROC_FS: 'y',
      CONFIG_SYSFS: 'y',
      CONFIG_CC_OPTIMIZE_FOR_PERFORMANCE: 'n',
      CONFIG_CC_OPTIMIZE_FOR_SIZE: 'y',
    },
  },
  hardened: {
    label: 'hardened (security hardening enabled)',
    options: {
      CONFIG_SMP: 'y',
      CONFIG_PREEMPT_DYNAMIC: 'y',
      CONFIG_IKCONFIG: 'n',
      CONFIG_EXT4_FS: 'y',
      CONFIG_BTRFS_FS: 'm',
      CONFIG_XFS_FS: 'm',
      CONFIG_F2FS_FS: 'm',
      CONFIG_BCACHEFS_FS: 'n',
      CONFIG_ZFS: 'm',
      CONFIG_DM_CRYPT: 'y',
      CONFIG_ZRAM: 'y',
      CONFIG_VFAT_FS: 'm',
      CONFIG_NVME_CORE: 'y',
      CONFIG_BLK_DEV_NVME: 'y',
      CONFIG_SATA_AHCI: 'y',
      CONFIG_DRM_AMDGPU: 'm',
      CONFIG_R8169: 'm',
      CONFIG_IWLWIFI: 'm',
      CONFIG_CFG80211: 'm',
      CONFIG_SND_HDA_INTEL: 'm',
      CONFIG_NETFILTER: 'y',
      CONFIG_IPV6: 'y',
      CONFIG_VIRTUALIZATION: 'n',
      CONFIG_KVM: 'n',
      CONFIG_DEBUG_KERNEL: 'n',
      CONFIG_MAGIC_SYSRQ: 'n',
      CONFIG_SECURITY_SELINUX: 'y',
      CONFIG_BPF_SYSCALL: 'n',
      CONFIG_CGROUPS: 'y',
      CONFIG_NAMESPACES: 'y',
      CONFIG_BINFMT_ELF: 'y',
      CONFIG_TMPFS: 'y',
      CONFIG_PROC_FS: 'y',
      CONFIG_SYSFS: 'y',
      CONFIG_CC_OPTIMIZE_FOR_PERFORMANCE: 'y',
      CONFIG_CC_OPTIMIZE_FOR_SIZE: 'n',
    },
  },
};

export class KernelState {
  constructor(hardware) {
    this.release = '6.18.4-aethxl-lts';
    this.version = '#1 SMP PREEMPT_DYNAMIC Aethxl 6.18-LTS';
    this.profile = 'generic';
    this.config = { ...KERNEL_PROFILES.generic.options };
    this.cmdline = 'BOOT_IMAGE=/boot/vmlinuz-6.18-lts root=/dev/nvme0n1p2 rw quiet';
    this.dmesg = [];
    this.loadedModules = [...hardware.modules];
    this.sysctl = {
      'kernel.hostname': 'aethxl',
      'kernel.ostype': 'Linux',
      'kernel.osrelease': '6.18.4-aethxl-lts',
      'kernel.pid_max': '4194304',
      'vm.swappiness': '60',
      'net.ipv4.ip_forward': '0',
      'net.ipv4.icmp_echo_ignore_all': '0',
      'fs.file-max': '2097152',
    };
    this.panicked = false;
  }

  log(ts, msg) {
    this.dmesg.push(`[${ts.toFixed(6).padStart(12, ' ')}] ${msg}`);
    if (this.dmesg.length > 500) this.dmesg.shift();
  }

  setProfile(name) {
    if (!KERNEL_PROFILES[name]) return false;
    this.profile = name;
    this.config = { ...KERNEL_PROFILES[name].options };
    return true;
  }

  modprobe(name) {
    if (this.loadedModules.some((m) => m.name === name)) return { ok: true, already: true };
    const known = ['wireguard', 'veth', 'bridge', 'tun', 'usb_storage', 'vboxdrv', 'squashfs', 'overlay', 'nf_tables', 'snd_usb_audio'];
    if (!known.includes(name)) return { ok: false, error: `modprobe: FATAL: Module ${name} not found in directory /lib/modules/${this.release}` };
    this.loadedModules.push({ name, size: 32768 + known.indexOf(name) * 8192, usedBy: [] });
    this.log(performance.now() / 1000, `${name}: module loaded cleanly`);
    return { ok: true, already: false };
  }

  rmmod(name) {
    const idx = this.loadedModules.findIndex((m) => m.name === name);
    if (idx < 0) return { ok: false, error: `rmmod: ERROR: Module ${name} is not currently loaded` };
    if (this.loadedModules[idx].usedBy.length > 0) {
      return { ok: false, error: `rmmod: ERROR: Module ${name} is in use by: ${this.loadedModules[idx].usedBy.join(' ')}` };
    }
    this.loadedModules.splice(idx, 1);
    return { ok: true };
  }

  serializeConfig() {
    const lines = [
      '#',
      '# Automatically generated file; DO NOT EDIT.',
      `# Linux/x86 6.18.4-aethxl-lts Kernel Configuration (${this.profile})`,
      '#',
    ];
    for (const [k, v] of Object.entries(this.config)) {
      if (v === 'n') lines.push(`# ${k} is not set`);
      else lines.push(`${k}=${v}`);
    }
    return lines.join('\n') + '\n';
  }
}
