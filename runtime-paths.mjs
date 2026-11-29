import fs from 'node:fs';
import path from 'node:path';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';

const SOURCE_ROOT = path.dirname(fileURLToPath(import.meta.url));

export function resolveRuntimePaths({ env = process.env, home = homedir(), sourceRoot = SOURCE_ROOT } = {}) {
  const rootDir = env.WECHAT_BRIEF_STATE_DIR || path.join(home, '.dsh', 'wechat-group-brief');
  const stateDir = path.join(rootDir, 'state');
  const accountsDir = path.join(rootDir, 'accounts');
  const cacheDir = path.join(rootDir, 'cache');
  return {
    rootDir,
    sourceRoot,
    stateDir,
    accountsDir,
    cacheDir,
    groupsFile: path.join(stateDir, 'groups.json'),
    watermarkFile: path.join(stateDir, 'watermark.json'),
    inboxDir: path.join(stateDir, 'inbox'),
    reportsDir: path.join(stateDir, 'reports'),
    keysFile: path.join(stateDir, 'keys.json'),
    qqKeysFile: path.join(stateDir, 'qq-keys.json'),
    settingsFile: path.join(stateDir, 'settings.json'),
    modelRouteFile: path.join(stateDir, 'model-route.json'),
    scheduleStateFile: path.join(stateDir, 'schedule-state.json'),
    runsFile: path.join(stateDir, 'runs.json'),
    senderMapFile: path.join(stateDir, 'sender-map.json'),
    logsDir: path.join(stateDir, 'logs'),
    runtimeLocationFile: path.join(rootDir, 'runtime-location.json'),
  };
}

export function ensureRuntimeDirs(paths) {
  for (const dir of [paths.rootDir, paths.stateDir, paths.accountsDir, paths.cacheDir, paths.inboxDir, paths.logsDir, paths.reportsDir]) {
    try { fs.mkdirSync(dir, { recursive: true }); } catch {}
  }
}
