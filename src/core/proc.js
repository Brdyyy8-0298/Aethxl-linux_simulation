// Simulated process table, jobs, signals, and shared live system telemetry ticker
// Single source of truth for htop, btop, top, iotop, ps, free, fastfetch, /proc/stat, /proc/loadavg, /proc/meminfo.

export class ProcessTable {
  constructor() {
    this.procs = new Map();
    this.nextPid = 100;
    this.tickCount = 0;
    this.lastTickAt = Date.now();
    this.coreLoads = Array(16).fill(0.4);
    this.loadAvg = [0.18, 0.14, 0.11];
    this.swapUsedKB = 0;
    this.diskReadKBs = 0;
    this.diskWriteKBs = 0;
    this.netRxKBs = 2.4;
    this.netTxKBs = 0.8;
    this.userJiffies = 1240;
    this.sysJiffies = 380;
    this.idleJiffies = 98400;
    this.ioWaitJiffies = 42;
    this._timer = null;
    this.seedSystemProcs();
  }

  seedSystemProcs() {
    this.procs.clear();
    this.nextPid = 412;
    const base = [
      { pid: 1, ppid: 0, user: 'root', cmd: '/sbin/openrc-init', state: 'S', cpu: 0.0, memKB: 18400, tty: '?', baseCpu: 0.1 },
      { pid: 2, ppid: 0, user: 'root', cmd: '[kthreadd]', state: 'S', cpu: 0.0, memKB: 0, tty: '?', baseCpu: 0.0 },
      { pid: 12, ppid: 2, user: 'root', cmd: '[ksoftirqd/0]', state: 'S', cpu: 0.1, memKB: 0, tty: '?', baseCpu: 0.3 },
      { pid: 45, ppid: 2, user: 'root', cmd: '[kworker/u16:1-nvme]', state: 'I', cpu: 0.2, memKB: 0, tty: '?', baseCpu: 0.5 },
      { pid: 118, ppid: 1, user: 'root', cmd: '/sbin/udevd --daemon', state: 'S', cpu: 0.0, memKB: 12400, tty: '?', baseCpu: 0.2 },
      { pid: 184, ppid: 1, user: 'root', cmd: '/sbin/syslogd -n', state: 'S', cpu: 0.0, memKB: 6800, tty: '?', baseCpu: 0.15 },
      { pid: 205, ppid: 1, user: 'root', cmd: '/usr/sbin/crond -f', state: 'S', cpu: 0.0, memKB: 5200, tty: '?', baseCpu: 0.05 },
      { pid: 240, ppid: 1, user: 'root', cmd: '/sbin/dhcpcd -q enp3s0', state: 'S', cpu: 0.0, memKB: 8900, tty: '?', baseCpu: 0.15 },
      { pid: 278, ppid: 1, user: 'root', cmd: '/usr/sbin/sshd', state: 'S', cpu: 0.0, memKB: 14200, tty: '?', baseCpu: 0.2 },
      { pid: 310, ppid: 1, user: 'root', cmd: '/sbin/agetty tty1 38400 linux', state: 'S', cpu: 0.0, memKB: 4100, tty: 'tty1', baseCpu: 0.05 },
      { pid: 311, ppid: 1, user: 'root', cmd: '/sbin/agetty tty2 38400 linux', state: 'S', cpu: 0.0, memKB: 4100, tty: 'tty2', baseCpu: 0.0 },
      { pid: 312, ppid: 1, user: 'root', cmd: '/sbin/agetty tty3 38400 linux', state: 'S', cpu: 0.0, memKB: 4100, tty: 'tty3', baseCpu: 0.0 },
      { pid: 313, ppid: 1, user: 'root', cmd: '/sbin/agetty tty4 38400 linux', state: 'S', cpu: 0.0, memKB: 4100, tty: 'tty4', baseCpu: 0.0 },
    ];
    for (const p of base) {
      this.procs.set(p.pid, {
        ...p,
        startedAt: Date.now() - 15000,
        nice: 0,
        threads: 1,
        readKBs: 0,
        writeKBs: 0,
        cpuTimeMs: Math.round((p.baseCpu || 0.05) * 900),
        openFiles: ['/dev/null'],
        onSignal: null,
        virtual: true,
        baseMemKB: p.memKB,
      });
    }
  }

  startTicker(sys, intervalMs = 1000) {
    this.stopTicker();
    this._timer = setInterval(() => {
      this.tick(sys);
    }, intervalMs);
    // Run one immediate sample so values start alive right after boot
    this.tick(sys);
    return this._timer;
  }

  stopTicker() {
    if (this._timer) {
      clearInterval(this._timer);
      this._timer = null;
    }
  }

  tick(sys = null) {
    const now = Date.now();
    const dtMs = Math.max(100, Math.min(5000, now - this.lastTickAt));
    this.lastTickAt = now;
    this.tickCount++;

    const threads = Math.max(1, sys?.hardware?.cpu?.threads || 16);
    if (this.coreLoads.length !== threads) {
      this.coreLoads = Array(threads).fill(0.5);
    }

    let totalRead = 0;
    let totalWrite = 0;
    let sumCpu = 0;
    let activeCount = 0;
    const phase = this.tickCount * 0.7;

    for (const p of this.procs.values()) {
      if (p.state === 'T') {
        p.cpu = 0;
        p.readKBs = 0;
        p.writeKBs = 0;
        continue;
      }

      if (p.virtual) {
        // Subtle realistic daemon heartbeat so idle system is alive, not frozen
        const wave = Math.sin(phase + p.pid * 0.37) * 0.5 + 0.5;
        const jitter = (Math.random() - 0.35) * 0.6;
        const base = p.baseCpu || 0;
        if (p.pid === 45 || p.pid === 12 || p.pid === 184 || p.pid === 240 || p.pid === 278 || p.pid === 118) {
          p.cpu = Math.max(0.0, Math.min(4.8, Number((base + wave * 0.9 + Math.max(0, jitter)).toFixed(1))));
        } else if (p.pid === 1 || p.pid === 205 || p.pid === 310) {
          p.cpu = Math.max(0.0, Math.min(1.5, Number((base + (Math.random() < 0.35 ? 0.1 + Math.random() * 0.3 : 0)).toFixed(1))));
        } else {
          p.cpu = Math.random() < 0.12 ? 0.1 : 0.0;
        }
        // Small realistic RSS fluctuation for user-space daemons
        if (p.baseMemKB > 0 && p.pid !== 311 && p.pid !== 312 && p.pid !== 313) {
          const drift = Math.round((Math.sin(phase * 0.6 + p.pid) * 180) + (Math.random() - 0.5) * 160);
          p.memKB = Math.max(2048, p.baseMemKB + drift);
        }
        // Small realistic daemon I/O
        if (p.pid === 45) {
          p.readKBs = Number((Math.random() * 24 + (sumCpu > 20 ? 180 : 0)).toFixed(1));
          p.writeKBs = Number((Math.random() * 14 + (sumCpu > 20 ? 110 : 0)).toFixed(1));
        } else if (p.pid === 184) {
          p.readKBs = 0;
          p.writeKBs = Number((Math.random() < 0.4 ? 1.2 + Math.random() * 4.5 : 0).toFixed(1));
        } else if (p.pid === 240) {
          p.readKBs = Number((Math.random() < 0.3 ? 0.4 + Math.random() * 2.0 : 0).toFixed(1));
          p.writeKBs = Number((Math.random() < 0.25 ? 0.2 + Math.random() * 1.1 : 0).toFixed(1));
        } else {
          p.readKBs = 0;
          p.writeKBs = 0;
        }
      } else {
        // Active user process / compiler worker
        const isCompiler = /cc1|gcc|g\+\+|rustc|clang|llvm/.test(p.cmd);
        const isMonitor = /htop|btop|iotop|\btop\b/.test(p.cmd);
        if (isCompiler) {
          p.cpu = Number(Math.max(35, Math.min(98, (p.targetCpu || 72) + (Math.random() - 0.5) * 26)).toFixed(1));
          p.readKBs = Number((120 + Math.random() * 480).toFixed(1));
          p.writeKBs = Number((60 + Math.random() * 340).toFixed(1));
        } else if (isMonitor) {
          p.cpu = Number((0.8 + Math.random() * 2.1).toFixed(1));
          p.readKBs = Number((4 + Math.random() * 14).toFixed(1));
          p.writeKBs = 0;
        } else if (p.state === 'R') {
          p.cpu = Number(Math.max(0.2, Math.min(95, (p.cpu || 2) + (Math.random() - 0.5) * 3.5)).toFixed(1));
        }
        if (p.memKB > 0) {
          const mDrift = Math.round((Math.random() - 0.48) * (isCompiler ? 1800 : 140));
          p.memKB = Math.max(4096, p.memKB + mDrift);
        }
      }

      p.cpuTimeMs = (p.cpuTimeMs || 0) + Math.round((p.cpu / 100) * dtMs);
      sumCpu += p.cpu || 0;
      totalRead += p.readKBs || 0;
      totalWrite += p.writeKBs || 0;
      if (p.state === 'R' || p.cpu >= 1.5) activeCount++;
    }

    // Distribute total CPU smoothly across virtual threads/cores
    const avgThreadLoad = Math.min(100, sumCpu / Math.max(1, threads / 2));
    for (let c = 0; c < threads; c++) {
      const bias = Math.sin(phase * 1.1 + c * 1.3) * 0.5 + 0.5;
      const target = Math.max(0.0, Math.min(100.0, avgThreadLoad * (0.45 + bias * 1.1) + Math.random() * (sumCpu > 15 ? 12 : 2.2)));
      this.coreLoads[c] = Number((this.coreLoads[c] * 0.35 + target * 0.65).toFixed(1));
    }

    // Load average exponential moving averages
    const instLoad = Math.max(0.05, (sumCpu / 100) + Math.max(0, activeCount - 1) * 0.28 + Math.random() * 0.06);
    this.loadAvg = [
      Number((this.loadAvg[0] * 0.78 + instLoad * 0.22).toFixed(2)),
      Number((this.loadAvg[1] * 0.92 + instLoad * 0.08).toFixed(2)),
      Number((this.loadAvg[2] * 0.97 + instLoad * 0.03).toFixed(2)),
    ];

    const swapMaxKB = Math.max(0, (sys?.swapMB || 0) * 1024);
    const totalMemKB = Math.max(8 * 1024, (sys?.hardware?.memory?.totalMB || 16384) * 1024);
    const usedMemKB = this.totalMemKB();
    if (swapMaxKB > 0) {
      const ratio = usedMemKB / totalMemKB;
      const lowRamBoost = totalMemKB <= 256 * 1024 ? 0.65 : totalMemKB <= 1024 * 1024 ? 0.35 : totalMemKB <= 2048 * 1024 ? 0.14 : 0;
      const pressure = Math.max(0, ratio - 0.12 + lowRamBoost);
      const targetSwap = Math.min(swapMaxKB, Math.round(swapMaxKB * Math.min(0.98, pressure * 0.55) + (this.procs.size > 14 ? 8192 : 0)));
      this.swapUsedKB = targetSwap;
    } else {
      this.swapUsedKB = 0;
    }

    this.diskReadKBs = Number(totalRead.toFixed(1));
    this.diskWriteKBs = Number(totalWrite.toFixed(1));
    const linkUp = Boolean(sys?.network?.interfaces?.enp3s0?.state === 'UP' || sys?.network?.interfaces?.wlan0?.state === 'UP');
    this.netRxKBs = linkUp ? Number((0.6 + Math.random() * 9.5 + (totalRead > 100 ? 140 : 0)).toFixed(1)) : 0;
    this.netTxKBs = linkUp ? Number((0.2 + Math.random() * 3.8 + (totalWrite > 80 ? 25 : 0)).toFixed(1)) : 0;

    // Accumulate /proc/stat jiffies
    const totalTicks = Math.round((dtMs / 10) * threads);
    const busyTicks = Math.min(totalTicks, Math.round(totalTicks * Math.min(1, sumCpu / (100 * threads) + 0.006)));
    this.userJiffies += Math.round(busyTicks * 0.72);
    this.sysJiffies += Math.round(busyTicks * 0.28);
    this.ioWaitJiffies += totalRead + totalWrite > 20 ? Math.round(Math.random() * 6 + 1) : (Math.random() < 0.2 ? 1 : 0);
    this.idleJiffies += Math.max(0, totalTicks - busyTicks);
  }

  spawn({ ppid = 1, user = 'root', cmd, state = 'R', cpu = 1.0, targetCpu = null, memKB = 24000, tty = 'tty1', threads = 1, readKBs = 0, writeKBs = 0, openFiles = [], onSignal = null }) {
    const pid = this.nextPid++;
    const proc = {
      pid,
      ppid,
      user,
      cmd,
      state,
      cpu,
      targetCpu: targetCpu ?? cpu,
      memKB,
      baseMemKB: memKB,
      tty,
      nice: 0,
      threads,
      readKBs,
      writeKBs,
      cpuTimeMs: 0,
      openFiles: openFiles.length ? openFiles : ['/dev/tty'],
      startedAt: Date.now(),
      onSignal,
      virtual: false,
    };
    this.procs.set(pid, proc);
    return proc;
  }

  update(pid, patch) {
    const p = this.procs.get(pid);
    if (p) {
      Object.assign(p, patch);
      if (patch.cpu !== undefined && patch.targetCpu === undefined) p.targetCpu = patch.cpu;
    }
  }

  remove(pid) {
    this.procs.delete(pid);
  }

  get(pid) {
    return this.procs.get(Number(pid)) || null;
  }

  list() {
    return [...this.procs.values()].sort((a, b) => a.pid - b.pid);
  }

  kill(pid, signal = 'TERM') {
    const p = this.procs.get(Number(pid));
    if (!p) return false;
    if (p.pid === 1 && signal !== 'CONT') return false;
    if (p.onSignal) p.onSignal(signal);
    if (signal === 'STOP' || signal === 'TSTP') {
      p.state = 'T';
      p.cpu = 0;
      return true;
    }
    if (signal === 'CONT') {
      p.state = 'R';
      return true;
    }
    if (['TERM', 'KILL', 'INT', 'HUP'].includes(signal)) {
      this.procs.delete(p.pid);
      return true;
    }
    return true;
  }

  totalMemKB() {
    let sum = 320 * 1024; // kernel baseline
    for (const p of this.procs.values()) sum += p.memKB || 0;
    return sum;
  }

  countRunning() {
    let n = 0;
    for (const p of this.procs.values()) if (p.state === 'R' || p.cpu >= 1.5) n++;
    return Math.max(1, n);
  }

  totalCpuPct() {
    let sum = 0;
    for (const p of this.procs.values()) sum += p.cpu || 0;
    return Math.min(100, Number(sum.toFixed(1)));
  }

  getSnapshot(sys = null) {
    const totalMemKB = Math.max(8 * 1024, (sys?.hardware?.memory?.totalMB || 16384) * 1024);
    const rawUsedKB = this.totalMemKB();
    // On tiny VMs (e.g. 64-128 MB), kernel/daemons trim aggressively rather than exceeding RAM at idle
    const usedMemKB = rawUsedKB > totalMemKB * 0.88 ? Math.round(totalMemKB * 0.72) : rawUsedKB;
    const remainKB = Math.max(0, totalMemKB - usedMemKB);
    const buffCapKB = Math.min(142320, Math.round(totalMemKB * 0.08));
    const cacheCapKB = Math.min(1098 * 1024, Math.round(totalMemKB * 0.22));
    const buffKB = Math.min(remainKB, buffCapKB + (this.tickCount % 17) * 256);
    const cachedKB = Math.min(Math.max(0, remainKB - buffKB), cacheCapKB + (this.tickCount % 29) * 512);
    const freeKB = Math.max(0, totalMemKB - usedMemKB - buffKB - cachedKB);
    const availKB = freeKB + Math.round((buffKB + cachedKB) * 0.85);
    const swapTotalKB = (sys?.swapMB || 0) * 1024;
    const swapUsedKB = Math.min(swapTotalKB, this.swapUsedKB || 0);
    return {
      cpuPct: this.totalCpuPct(),
      coreLoads: this.coreLoads.slice(),
      loadAvg: this.loadAvg.slice(),
      totalMemKB,
      usedMemKB,
      freeKB,
      buffKB,
      cachedKB,
      availKB,
      swapTotalKB,
      swapUsedKB,
      swapFreeKB: Math.max(0, swapTotalKB - swapUsedKB),
      diskReadKBs: this.diskReadKBs,
      diskWriteKBs: this.diskWriteKBs,
      netRxKBs: this.netRxKBs,
      netTxKBs: this.netTxKBs,
      tasks: this.procs.size,
      running: this.countRunning(),
      tickCount: this.tickCount,
    };
  }
}
