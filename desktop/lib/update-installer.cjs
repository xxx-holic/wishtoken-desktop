'use strict';
const {spawn} = require('node:child_process');

// NSIS waits for the running app to exit. Confirm process creation before quitting
// so a missing or blocked installer leaves the current client recoverable.
function launchWindowsInstaller(file, spawnProcess = spawn) {
  return new Promise((resolve, reject) => {
    const child = spawnProcess(file, ['--updated', '/S', '--force-run'], {detached:true, stdio:'ignore', windowsHide:true});
    child.once('error', reject);
    child.once('spawn', () => { child.unref(); resolve(); });
  });
}
module.exports = {launchWindowsInstaller};
