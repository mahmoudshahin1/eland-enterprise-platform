// Windows only: spawnSync('npx', ['tsx', ...]) finds no npx executable there (ENOENT). The steps keep that call; run.mjs loads this once and the
// project's own tsx is run with the current Node instead. On any other system nothing is changed.
import childProcess from 'node:child_process';
import path from 'node:path';
import { syncBuiltinESMExports } from 'node:module';

/** The command to run for this call: the same one, unless it is `npx tsx ...` on Windows. */
export function spawnTarget(command, args, platform, appRoot) {
  if (platform !== 'win32' || command !== 'npx' || !Array.isArray(args) || args[0] !== 'tsx') return [command, args];
  return [process.execPath, [path.join(appRoot, 'node_modules', 'tsx', 'dist', 'cli.mjs'), ...args.slice(1)]];
}

/** Makes `spawnSync` (also as a named import of 'node:child_process') go through spawnTarget. Returns the undo. */
export function runTsxThroughNode(appRoot, platform = process.platform) {
  if (platform !== 'win32') return () => undefined;
  const real = childProcess.spawnSync;
  childProcess.spawnSync = (command, args, options) => real(...spawnTarget(command, args, platform, appRoot), options);
  syncBuiltinESMExports();
  return () => {
    childProcess.spawnSync = real;
    syncBuiltinESMExports();
  };
}
