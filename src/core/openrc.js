// OpenRC init system: runlevels, service definitions, dependencies, rc-service, rc-update

export class OpenRC {
  constructor(sys) {
    this.sys = sys;
    this.runlevel = 'default';
    this.services = {
      devfs: { desc: 'Mount /dev virtual filesystem', deps: [], runlevels: ['sysinit'], status: 'stopped', pid: null },
      procfs: { desc: 'Mount /proc virtual filesystem', deps: [], runlevels: ['sysinit'], status: 'stopped', pid: null },
      sysfs: { desc: 'Mount /sys virtual filesystem', deps: [], runlevels: ['sysinit'], status: 'stopped', pid: null },
      udev: { desc: 'Device manager daemon', deps: ['devfs', 'sysfs'], runlevels: ['sysinit'], status: 'stopped', pid: null },
      hostname: { desc: 'Set system hostname', deps: [], runlevels: ['boot'], status: 'stopped', pid: null },
      modules: { desc: 'Load kernel modules', deps: ['udev'], runlevels: ['boot'], status: 'stopped', pid: null },
      localmount: { desc: 'Mount local filesystems', deps: ['modules'], runlevels: ['boot'], status: 'stopped', pid: null },
      syslog: { desc: 'System logging daemon (syslogd)', deps: ['localmount'], runlevels: ['boot'], status: 'stopped', pid: null },
      networking: { desc: 'Network interfaces (enp3s0/wlan0)', deps: ['hostname', 'localmount'], runlevels: ['default'], status: 'stopped', pid: null },
      cron: { desc: 'Scheduled job daemon (crond)', deps: ['localmount', 'syslog'], runlevels: ['default'], status: 'stopped', pid: null },
      sshd: { desc: 'OpenSSH daemon', deps: ['networking'], runlevels: ['default'], status: 'stopped', pid: null },
      dhcpcd: { desc: 'DHCP client daemon', deps: ['networking'], runlevels: ['default'], status: 'stopped', pid: null },
      zram: { desc: 'Configure zram compressed swap', deps: ['modules'], runlevels: [], status: 'stopped', pid: null },
      'zfs-import': { desc: 'Import OpenZFS storage pools', deps: ['udev'], runlevels: [], status: 'stopped', pid: null },
      'zfs-mount': { desc: 'Mount OpenZFS datasets', deps: ['zfs-import'], runlevels: [], status: 'stopped', pid: null },
      ethd: { desc: 'eth cache maintenance service', deps: ['localmount'], runlevels: [], status: 'stopped', pid: null },
    };
  }

  seedServiceScripts(vfs) {
    for (const [name, svc] of Object.entries(this.services)) {
      const path = `/etc/init.d/${name}`;
      if (!vfs.exists(path, '/')) {
        vfs.seedFile(
          path,
          `#!/sbin/openrc-run\ndescription="${svc.desc}"\ndepend() {\n  need ${svc.deps.join(' ') || 'local'}\n}\n`,
          0o755
        );
      }
    }
    this.syncRunlevelDirs(vfs);
  }

  syncRunlevelDirs(vfs) {
    for (const rl of ['sysinit', 'boot', 'default', 'shutdown']) {
      vfs.mkdir(`/etc/runlevels/${rl}`, null, '/', { parents: true });
      const existing = vfs.readdir(`/etc/runlevels/${rl}`, null, '/');
      for (const f of existing) {
        try { vfs.unlink(`/etc/runlevels/${rl}/${f}`, null, '/'); } catch {}
      }
      for (const [name, svc] of Object.entries(this.services)) {
        if (svc.runlevels.includes(rl)) {
          try { vfs.symlink(`/etc/init.d/${name}`, `/etc/runlevels/${rl}/${name}`, null, '/'); } catch {}
        }
      }
    }
  }

  listForRunlevel(rl) {
    return Object.entries(this.services)
      .filter(([, s]) => s.runlevels.includes(rl))
      .map(([name]) => name);
  }

  start(name, { skipDeps = false } = {}) {
    const svc = this.services[name];
    if (!svc) return { ok: false, message: ` * rc-service: service '${name}' does not exist` };
    if (svc.status === 'started') return { ok: true, message: ` * WARNING: ${name} has already been started`, already: true };

    const logs = [];
    if (!skipDeps) {
      for (const dep of svc.deps) {
        if (this.services[dep] && this.services[dep].status !== 'started') {
          const r = this.start(dep);
          logs.push(...(r.logs || [r.message]));
          if (!r.ok) {
            svc.status = 'crashed';
            return { ok: false, message: ` * ERROR: cannot start ${name} as ${dep} would not start`, logs };
          }
        }
      }
    }

    // Simulated failure check for networking if explicitly misconfigured
    if (name === 'dhcpcd' && this.sys.network && this.sys.network.interfaces.enp3s0.state === 'DOWN' && this.sys.network.interfaces.wlan0.state === 'DOWN') {
      svc.status = 'crashed';
      return { ok: false, message: ` * Starting ${name} ... [ !! ] (no carrier on interfaces)`, logs };
    }

    svc.status = 'started';
    if (['syslog', 'cron', 'sshd', 'dhcpcd', 'udev'].includes(name) && this.sys.procs) {
      const cmdMap = {
        syslog: '/sbin/syslogd -n',
        cron: '/usr/sbin/crond -f',
        sshd: '/usr/sbin/sshd',
        dhcpcd: '/sbin/dhcpcd -q enp3s0',
        udev: '/sbin/udevd --daemon',
      };
      const existing = this.sys.procs.list().find((p) => p.cmd.startsWith(cmdMap[name].split(' ')[0]));
      if (existing) svc.pid = existing.pid;
      else {
        const proc = this.sys.procs.spawn({ ppid: 1, user: 'root', cmd: cmdMap[name], state: 'S', cpu: 0.0, memKB: 7400, tty: '?' });
        svc.pid = proc.pid;
      }
    }
    const msg = ` * Starting ${name} (${svc.desc}) ...`;
    logs.push(msg);
    return { ok: true, message: msg, logs };
  }

  stop(name) {
    const svc = this.services[name];
    if (!svc) return { ok: false, message: ` * rc-service: service '${name}' does not exist` };
    if (svc.status !== 'started') return { ok: true, message: ` * WARNING: ${name} is already stopped`, already: true };
    svc.status = 'stopped';
    if (svc.pid && this.sys.procs) {
      this.sys.procs.remove(svc.pid);
      svc.pid = null;
    }
    return { ok: true, message: ` * Stopping ${name} ...` };
  }

  restart(name) {
    const s1 = this.stop(name);
    const s2 = this.start(name);
    return { ok: s2.ok, message: `${s1.message}\n${s2.message}` };
  }

  status(name) {
    const svc = this.services[name];
    if (!svc) return { ok: false, message: ` * rc-service: service '${name}' does not exist` };
    return { ok: svc.status === 'started', message: ` * status: ${svc.status}` };
  }

  addToRunlevel(name, rl = 'default') {
    const svc = this.services[name];
    if (!svc) return { ok: false, message: ` * rc-update: service '${name}' does not exist` };
    if (!['sysinit', 'boot', 'default', 'shutdown'].includes(rl)) {
      return { ok: false, message: ` * rc-update: runlevel '${rl}' does not exist` };
    }
    if (!svc.runlevels.includes(rl)) svc.runlevels.push(rl);
    if (this.sys.vfs) this.syncRunlevelDirs(this.sys.vfs);
    return { ok: true, message: ` * service ${name} added to runlevel ${rl}` };
  }

  delFromRunlevel(name, rl = 'default') {
    const svc = this.services[name];
    if (!svc) return { ok: false, message: ` * rc-update: service '${name}' does not exist` };
    svc.runlevels = svc.runlevels.filter((x) => x !== rl);
    if (this.sys.vfs) this.syncRunlevelDirs(this.sys.vfs);
    return { ok: true, message: ` * service ${name} removed from runlevel ${rl}` };
  }

  serialize() {
    const out = {};
    for (const [k, v] of Object.entries(this.services)) {
      out[k] = { runlevels: v.runlevels, status: v.status };
    }
    return out;
  }

  deserialize(data) {
    if (!data) return;
    for (const [k, v] of Object.entries(data)) {
      if (this.services[k]) {
        if (Array.isArray(v.runlevels)) this.services[k].runlevels = v.runlevels;
      }
    }
  }
}
