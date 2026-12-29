// Simulated Aethxl source mirrors including Indonesia and Singapore

export const MIRRORS = [
  { id: 'id-cgk-1', region: 'Jakarta, Indonesia', host: 'id.mirror.aethxl.org', proto: 'https', baseLatency: 18, baseMBps: 42 },
  { id: 'sg-sin-1', region: 'Singapore', host: 'sg.mirror.aethxl.org', proto: 'https', baseLatency: 14, baseMBps: 64 },
  { id: 'jp-tyo-1', region: 'Tokyo, Japan', host: 'jp.mirror.aethxl.org', proto: 'https', baseLatency: 54, baseMBps: 48 },
  { id: 'eu-fra-1', region: 'Frankfurt, Germany', host: 'eu.mirror.aethxl.org', proto: 'https', baseLatency: 158, baseMBps: 31 },
  { id: 'us-sjc-1', region: 'San Jose, USA', host: 'us.mirror.aethxl.org', proto: 'https', baseLatency: 172, baseMBps: 36 },
];

export function getMirror(id) {
  return MIRRORS.find((m) => m.id === id) || MIRRORS[1];
}

export function simulateMirrorTest(mirror) {
  const jitter = (Math.random() - 0.5) * 6;
  const latencyMs = Math.max(4, Math.round(mirror.baseLatency + jitter));
  const speedMBps = Math.max(8, Number((mirror.baseMBps + (Math.random() - 0.4) * 10).toFixed(1)));
  return { ...mirror, latencyMs, speedMBps };
}
