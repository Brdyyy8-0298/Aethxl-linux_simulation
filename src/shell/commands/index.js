// Unified command registry with package installation gate

import { registerBuiltins } from '../builtins.js';
import { registerCoreutils } from './coreutils.js';
import { registerTextutils } from './textutils.js';
import { registerSysutils } from './sysutils.js';
import { registerDiskTools } from './disktools.js';

export class CommandRegistry {
  constructor(sys) {
    this.sys = sys;
    this.builtins = new Map();
    this.systemCmds = new Map();
    this.pkgCmds = new Map(); // cmdName -> { pkg: string, handler: fn }

    registerBuiltins(this.builtins);
    registerCoreutils(this.systemCmds);
    registerTextutils(this.systemCmds);
    registerSysutils(this.systemCmds);
    registerDiskTools(this.systemCmds);
  }

  registerSystem(name, handler) {
    this.systemCmds.set(name, handler);
  }

  registerPackageCmd(name, pkg, handler) {
    this.pkgCmds.set(name, { pkg, handler });
  }

  isInstalled(cmdName) {
    if (this.builtins.has(cmdName) || this.systemCmds.has(cmdName)) return true;
    const entry = this.pkgCmds.get(cmdName);
    if (!entry) return false;
    // Allow base packages or explicitly installed eth packages
    if (!entry.pkg) return true;
    return this.sys.eth ? this.sys.eth.isInstalled(entry.pkg) : true;
  }

  resolve(cmdName) {
    if (this.builtins.has(cmdName)) return this.builtins.get(cmdName);
    if (this.systemCmds.has(cmdName)) return this.systemCmds.get(cmdName);
    const entry = this.pkgCmds.get(cmdName);
    if (entry && (!entry.pkg || (this.sys.eth && this.sys.eth.isInstalled(entry.pkg)))) {
      return entry.handler;
    }
    return null;
  }

  listAvailable() {
    const names = new Set([...this.builtins.keys(), ...this.systemCmds.keys()]);
    for (const [k, v] of this.pkgCmds.entries()) {
      if (!v.pkg || (this.sys.eth && this.sys.eth.isInstalled(v.pkg))) names.add(k);
    }
    return [...names].sort();
  }
}
