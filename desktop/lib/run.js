'use strict';

const { spawn, spawnSync } = require('node:child_process');

const sh = (value) => `'${String(value).replace(/'/g, `'\\''`)}'`;

function has(command) {
    return spawnSync('which', [command], { stdio: 'ignore' }).status === 0;
}

/**
 * The script runs in a real terminal window so sudo and installer output
 * stay visible. The helper does not capture or forward it.
 */
function runScript({ host, scriptPath, cwd }) {
    if (host === 'windows') {
        const file = scriptPath.replace(/'/g, "''");
        const dir = cwd.replace(/'/g, "''");
        return spawn('powershell.exe', [
            '-NoProfile',
            '-Command',
            `Start-Process -FilePath powershell.exe -Verb RunAs -ArgumentList '-NoExit','-ExecutionPolicy','Bypass','-File','${file}' -WorkingDirectory '${dir}'`,
        ], { cwd, detached: true, stdio: 'ignore' }).unref();
    }

    if (process.platform === 'darwin') {
        const command = `cd ${sh(cwd)} && bash ${sh(scriptPath)}`;
        return spawn('osascript', [
            '-e',
            `tell application "Terminal" to do script ${JSON.stringify(command)}`,
        ], { detached: true, stdio: 'ignore' }).unref();
    }

    const command = `cd ${sh(cwd)} && bash ${sh(scriptPath)}; echo; read -r -p 'Press Enter to close…' _`;
    const terminals = [
        ['x-terminal-emulator', ['-e', 'bash', '-lc', command]],
        ['gnome-terminal', ['--', 'bash', '-lc', command]],
        ['konsole', ['-e', 'bash', '-lc', command]],
        ['xterm', ['-e', 'bash', '-lc', command]],
    ];
    for (const [command_, args] of terminals) {
        if (has(command_)) return spawn(command_, args, { detached: true, stdio: 'ignore' }).unref();
    }
    return spawn('bash', ['-lc', command], { detached: true, stdio: 'ignore' }).unref();
}

module.exports = { runScript };
