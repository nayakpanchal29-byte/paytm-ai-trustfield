const os = require("node:os");
const fs = require("node:fs");
const path = require("node:path");

const MB = 1024 * 1024;
const MAX_SAMPLES = 60;

function getDiskStats(directory = process.cwd()) {
  try {
    const stats = fs.statfsSync(directory);
    const totalBytes = Number(stats.blocks) * Number(stats.bsize);
    const freeBytes = Number(stats.bavail) * Number(stats.bsize);
    return {
      totalBytes,
      freeBytes,
      freePercent: totalBytes > 0 ? Math.round((freeBytes / totalBytes) * 100) : null,
    };
  } catch (error) {
    return { available: false, reason: error.code || "disk_stats_unavailable" };
  }
}

function createResourceMonitor(options = {}) {
  const intervalMs = options.intervalMs || 15000;
  const memoryWarningPercent = options.memoryWarningPercent || 90;
  const diskWarningPercent = options.diskWarningPercent || 10;
  const samples = [];
  let timer;

  function snapshot() {
    const memoryTotal = os.totalmem();
    const memoryFree = os.freemem();
    const processMemory = process.memoryUsage();
    const disk = getDiskStats(options.directory || process.cwd());
    const warnings = [];

    if ((memoryTotal - memoryFree) / memoryTotal * 100 >= memoryWarningPercent) {
      warnings.push("System memory usage is high");
    }
    if (disk.freePercent !== undefined && disk.freePercent !== null && disk.freePercent < diskWarningPercent) {
      warnings.push("Free disk space is low");
    }
    if (processMemory.rss >= (options.maxProcessRssBytes || 512 * MB)) {
      warnings.push("TrustShield process memory is high");
    }

    const result = {
      checkedAt: new Date().toISOString(),
      memory: {
        totalBytes: memoryTotal,
        freeBytes: memoryFree,
        usedPercent: Math.round(((memoryTotal - memoryFree) / memoryTotal) * 100),
        processRssBytes: processMemory.rss,
        processHeapUsedBytes: processMemory.heapUsed,
      },
      disk,
      warnings,
      status: warnings.length ? "warning" : "healthy",
    };
    samples.push(result);
    if (samples.length > MAX_SAMPLES) samples.shift();
    return result;
  }

  function start() {
    if (timer) return;
    snapshot();
    timer = setInterval(snapshot, intervalMs);
    timer.unref();
  }

  function stop() {
    if (timer) clearInterval(timer);
    timer = undefined;
  }

  return { snapshot, start, stop, getSamples: () => samples.slice() };
}

module.exports = { createResourceMonitor, getDiskStats };
