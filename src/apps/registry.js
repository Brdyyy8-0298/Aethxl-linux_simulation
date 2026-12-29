// Register all 7 application packs into CommandRegistry

import { registerPack1 } from './pack1_editors.js';
import { registerPack2 } from './pack2_system.js';
import { registerPack3 } from './pack3_files.js';
import { registerPack4 } from './pack4_dev.js';
import { registerPack5 } from './pack5_net.js';
import { registerPack6 } from './pack6_media.js';
import { registerPack7 } from './pack7_fun.js';
import { registerPack8 } from './pack8_niche.js';
import { registerPack8Batch2 } from './pack8_batch2.js';
import { registerPack8Batch3 } from './pack8_batch3.js';
import { registerPack8Batch4 } from './pack8_batch4.js';
import { registerPack8Batch5 } from './pack8_batch5.js';

export function registerAllApps(registry) {
  registerPack1(registry);
  registerPack2(registry);
  registerPack3(registry);
  registerPack4(registry);
  registerPack5(registry);
  registerPack6(registry);
  registerPack7(registry);
  registerPack8(registry);
  registerPack8Batch2(registry);
  registerPack8Batch3(registry);
  registerPack8Batch4(registry);
  registerPack8Batch5(registry);
}
