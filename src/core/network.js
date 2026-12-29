// Simulated network stack: interfaces, DHCP/static, Wi-Fi, DNS, offline web pages, simulated SSH hosts, mail

export class NetworkState {
  constructor(hardware) {
    this.hardware = hardware;
    const np = hardware.netProfile || { type: 'nat', online: true };
    const ethNic = hardware.nics?.find((n) => n.name === 'enp3s0');
    const wifiNic = hardware.nics?.find((n) => n.name === 'wlan0');
    this.interfaces = {
      lo: { name: 'lo', state: 'UP', ip: '127.0.0.1', cidr: 8, gateway: null, mode: 'loopback', mac: '00:00:00:00:00:00', mtu: 65536 },
    };
    if (ethNic) {
      this.interfaces.enp3s0 = {
        name: 'enp3s0',
        state: np.type === 'none' ? 'DOWN' : 'UP',
        ip: np.type === 'host-only' ? '192.168.56.10' : '10.0.2.15',
        cidr: 24,
        gateway: np.online ? '10.0.2.2' : null,
        mode: 'dhcp',
        mac: ethNic.mac,
        mtu: 1500,
      };
    }
    if (wifiNic) {
      this.interfaces.wlan0 = {
        name: 'wlan0',
        state: 'DOWN',
        ip: null,
        cidr: 24,
        gateway: null,
        mode: 'dhcp',
        mac: wifiNic.mac,
        mtu: 1500,
        ssid: null,
      };
    }
    this.onlineOverride = np.online;
    this.dns = ['1.1.1.1', '8.8.8.8'];
    this.hosts = {
      'localhost': '127.0.0.1',
      'aethxl': '127.0.0.1',
      'aethxl.org': '198.51.100.1',
      'repo.aethxl.org': '198.51.100.10',
      'docs.aethxl.org': '198.51.100.20',
      'irc.aethxl.org': '198.51.100.30',
      'mail.aethxl.org': '198.51.100.40',
      'dev.aethxl.local': '198.51.100.50',
      'id.mirror.aethxl.org': '103.144.22.18',
      'sg.mirror.aethxl.org': '139.99.44.12',
      'jp.mirror.aethxl.org': '133.242.19.8',
      'eu.mirror.aethxl.org': '185.42.88.21',
      'us.mirror.aethxl.org': '198.51.100.99',
    };
    this.sshHosts = {
      'dev.aethxl.local': {
        hostname: 'devbox',
        user: 'dev',
        banner: 'Aethxl Linux Build Server (devbox) - Simulated SSH Host',
        files: {
          'README.txt': 'Welcome to devbox.aethxl.local\nBuild farm status: 4/4 runners idle.\n',
          'build.log': '[ok] linux-6.18-lts built in 14m 22s\n[ok] vim-9.1.0842 built in 12s\n',
        },
      },
      'repo.aethxl.org': {
        hostname: 'repo01',
        user: 'mirror',
        banner: 'Aethxl Source Repository Mirror (Singapore) - Read-only shell',
        files: {
          'STATUS': 'Mirror sync: healthy\nLast update: 14 minutes ago\nPackages: 42 recipes\n',
        },
      },
      'lab.aethxl.local': {
        hostname: 'lab01',
        user: 'root',
        banner: 'Aethxl Hardware Lab Node - Simulated SSH Host',
        files: {
          'sensors.txt': 'CPU: 41C\nNVMe: 34C\nFan: 1240 RPM\n',
        },
      },
    };
    this.offlinePages = {
      'http://aethxl.org/': {
        title: 'Aethxl Linux — Independent Source-Based Linux',
        lines: [
          '=== AETHXL LINUX 2.4.0 (KESTREL) ===',
          '',
          'An independent, source-based Linux distribution built from scratch.',
          'Package manager: eth (source-only recipes in /var/db/eth)',
          'Init system:     OpenRC with explicit dependency resolution',
          'Kernel:          Linux 6.18-LTS',
          '',
          'Links:',
          '  [1] http://aethxl.org/handbook   - Installation & Administration',
          '  [2] http://repo.aethxl.org/      - Source Mirror & Recipes',
          '  [3] http://docs.aethxl.org/shell - Shell Language Reference',
          '  [4] http://docs.aethxl.org/keybinds - Browser-Safe Shortcuts',
        ],
        links: [
          'http://aethxl.org/handbook',
          'http://repo.aethxl.org/',
          'http://docs.aethxl.org/shell',
          'http://docs.aethxl.org/keybinds',
        ],
      },
      'http://aethxl.org/handbook': {
        title: 'Aethxl Linux Handbook',
        lines: [
          '=== AETHXL HANDBOOK ===',
          '',
          '1. Installing Aethxl',
          '   Run `aethxl-install` as root to configure keyboard, hostname,',
          '   networking, timezone, mirror, users, disk partitioning, USE flags,',
          '   kernel profile, and package set.',
          '',
          '2. Source Package Management (eth)',
          '   eth sync             Sync recipe index from active mirror',
          '   eth search <term>    Search available recipes',
          '   eth pull <pkg>       Fetch, verify, compile & install from source',
          '   eth remove <pkg>     Uninstall package and clean tracked files',
          '   eth upgrade          Upgrade outdated packages',
          '   eth kernel           Open Linux 6.18-LTS menuconfig',
          '',
          '3. Service Management (OpenRC)',
          '   rc-status            Show runlevels and service states',
          '   rc-service <svc> start|stop|restart|status',
          '   rc-update add|del <svc> <runlevel>',
        ],
        links: ['http://aethxl.org/', 'http://repo.aethxl.org/'],
      },
      'http://repo.aethxl.org/': {
        title: 'Aethxl Source Repository',
        lines: [
          '=== AETHXL SOURCE REPOSITORY ===',
          '',
          'Active mirrors:',
          '  id-cgk-1   Jakarta, Indonesia    (id.mirror.aethxl.org)',
          '  sg-sin-1   Singapore             (sg.mirror.aethxl.org)',
          '  jp-tyo-1   Tokyo, Japan          (jp.mirror.aethxl.org)',
          '  eu-fra-1   Frankfurt, Germany    (eu.mirror.aethxl.org)',
          '  us-sjc-1   San Jose, USA         (us.mirror.aethxl.org)',
          '',
          'Run `eth mirror test` in the shell to benchmark latency and speed.',
        ],
        links: ['http://aethxl.org/'],
      },
      'http://docs.aethxl.org/shell': {
        title: 'Aethxl Shell Reference',
        lines: [
          '=== AETHXL SHELL (aethsh) ===',
          '',
          'Supported syntax (real tokenizer + AST parser, no eval):',
          '  - Pipelines:          cmd1 | cmd2 | cmd3',
          '  - Redirects:          >, >>, <, 2>, 2>&1, &>, <<EOF heredocs',
          '  - Lists:              cmd1 && cmd2 || cmd3 ; cmd4',
          '  - Variables:          FOO=bar, $FOO, ${FOO:-default}, $?, $#, $1, $@',
          '  - Command sub:        $(command) and `command`',
          '  - Arithmetic:         $((1 + 2 * 3))',
          '  - Globs:              *.txt, file?.sh, [a-z]*',
          '  - Control flow:       if/elif/else/fi, for/in, while, until, case/esac',
          '  - Functions & arrays: foo() { ...; }, arr=(a b c), ${arr[1]}',
          '  - Job control:        &, jobs, fg, bg, kill, Ctrl+C, Ctrl+Z',
        ],
        links: ['http://aethxl.org/', 'http://docs.aethxl.org/keybinds'],
      },
      'http://docs.aethxl.org/keybinds': {
        title: 'Browser-Safe Keybinding Alternatives',
        lines: [
          '=== BROWSER-RESERVED SHORTCUT ALTERNATIVES ===',
          '',
          'Browsers reserve Ctrl+W, Ctrl+T, and Ctrl+N for tabs/windows.',
          'Use these Aethxl alternatives:',
          '  Ctrl+W (delete word)  -> Alt+W or Alt+Backspace',
          '  Ctrl+W (vim windows)  -> Ctrl+S or Alt+W (followed by h/j/k/l/v/s/q)',
          '  Ctrl+T (swap/new tab) -> Alt+T (or tmux: Ctrl+B c)',
          '  Ctrl+N (next/new win) -> Alt+N or Down Arrow',
          '',
          'Customize with ~/.keybinds and the `bind` command.',
        ],
        links: ['http://aethxl.org/'],
      },
    };
    this.ports = [
      { proto: 'tcp', local: '0.0.0.0:22', state: 'LISTEN', proc: '278/sshd' },
      { proto: 'tcp', local: '127.0.0.1:631', state: 'LISTEN', proc: '184/syslogd' },
      { proto: 'udp', local: '0.0.0.0:68', state: 'UNCONN', proc: '240/dhcpcd' },
    ];
    this.mail = [
      {
        id: 1,
        from: 'releng@aethxl.org',
        to: 'root@aethxl',
        subject: 'Welcome to Aethxl Linux 2.4.0 (Kestrel)',
        date: '2026-12-28 08:15 +0000',
        read: false,
        body: [
          'Hello,',
          '',
          'Welcome to Aethxl Linux 2.4.0 (Kestrel), featuring Linux 6.18-LTS,',
          'OpenRC init, and the updated eth source package manager.',
          '',
          'Be sure to check `eth news` after syncing your repository.',
          '',
          '-- Aethxl Release Engineering',
        ].join('\n'),
      },
      {
        id: 2,
        from: 'mirrors@aethxl.org',
        to: 'root@aethxl',
        subject: 'New mirror online in Jakarta (id-cgk-1)',
        date: '2026-12-27 14:40 +0000',
        read: false,
        body: [
          'A new regional source mirror is now live in Jakarta, Indonesia:',
          '  Mirror ID: id-cgk-1',
          '  Host:      id.mirror.aethxl.org',
          '',
          'Run `eth mirror test` to benchmark latency from your location.',
          '',
          '-- Aethxl Infrastructure Team',
        ].join('\n'),
      },
    ];
  }

  isOnline() {
    if (this.onlineOverride === false) return false;
    return Object.values(this.interfaces).some((i) => i.name !== 'lo' && i.state === 'UP' && i.ip);
  }

  resolve(host) {
    if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) return host;
    if (this.hosts[host]) return this.hosts[host];
    return '198.51.100.' + (10 + (host.length * 7) % 200);
  }

  setStatic(ifname, ip, cidr = 24, gateway = '10.0.2.2') {
    const iface = this.interfaces[ifname];
    if (!iface) return false;
    iface.mode = 'static';
    iface.ip = ip;
    iface.cidr = Number(cidr) || 24;
    iface.gateway = gateway;
    iface.state = 'UP';
    const nic = this.hardware.nics.find((n) => n.name === ifname);
    if (nic) nic.carrier = true;
    return true;
  }

  setDhcp(ifname) {
    const iface = this.interfaces[ifname];
    if (!iface) return false;
    iface.mode = 'dhcp';
    iface.ip = ifname === 'wlan0' ? '192.168.1.48' : '10.0.2.15';
    iface.cidr = 24;
    iface.gateway = ifname === 'wlan0' ? '192.168.1.1' : '10.0.2.2';
    iface.state = 'UP';
    const nic = this.hardware.nics.find((n) => n.name === ifname);
    if (nic) nic.carrier = true;
    return true;
  }
}
