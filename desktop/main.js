'use strict';

const { app, BrowserWindow, ipcMain, shell } = require('electron');
const path = require('node:path');
const fsp = require('node:fs/promises');
const { downloadIso } = require('./lib/download');
const { runScript } = require('./lib/run');
const { validateJob } = require('./lib/validate');

const SITE = (process.env.OS404X_SITE || 'https://os.404x.io').replace(/\/$/, '');
const SMOKE = process.argv.includes('--smoke');
const SITE_ORIGIN = new URL(SITE).origin;

const isSite = (url) => {
    try {
        return new URL(url).origin === SITE_ORIGIN;
    } catch {
        return false;
    }
};

function send(win, payload) {
    if (win && !win.isDestroyed()) win.webContents.send('desktop:progress', payload);
}

function createWindow() {
    const win = new BrowserWindow({
        width: 1200,
        height: 840,
        minWidth: 900,
        minHeight: 640,
        title: 'os.404x.io',
        backgroundColor: '#0b0b0c',
        autoHideMenuBar: true,
        webPreferences: {
            preload: path.join(__dirname, 'preload.js'),
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: true,
            spellcheck: false,
        },
    });

    win.loadURL(`${SITE}/vm-builder.html`);

    win.webContents.setWindowOpenHandler(({ url }) => {
        if (url.startsWith('https://')) shell.openExternal(url);
        return { action: 'deny' };
    });

    win.webContents.on('will-navigate', (event, url) => {
        if (!isSite(url)) {
            event.preventDefault();
            if (url.startsWith('https://')) shell.openExternal(url);
        }
    });

    if (SMOKE) {
        win.webContents.once('did-finish-load', () => {
            console.log('smoke: loaded', win.webContents.getURL());
            setTimeout(() => app.quit(), 1500);
        });
        win.webContents.once('did-fail-load', (_event, code, description) => {
            console.error('smoke: failed', code, description);
            app.exit(1);
        });
    }

    return win;
}

app.whenReady().then(() => {
    ipcMain.handle('desktop:info', () => ({
        version: app.getVersion(),
        platform: process.platform,
        downloads: app.getPath('downloads'),
    }));

    ipcMain.handle('desktop:create', async (event, raw) => {
        const origin = event.senderFrame?.url ?? '';
        if (!isSite(origin)) return { ok: false, error: 'This page is not allowed to create VMs.' };

        let job;
        try {
            job = validateJob(raw);
        } catch (error) {
            return { ok: false, error: String(error.message ?? error) };
        }

        const win = BrowserWindow.fromWebContents(event.sender);
        const dir = path.join(app.getPath('downloads'), 'virtual-machine-deploy-selector');
        try {
            send(win, { phase: 'download', percent: 0, text: job.iso.name });
            const iso = await downloadIso({
                url: job.iso.url,
                destDir: dir,
                name: job.iso.name,
                sha256: job.iso.sha256,
                onProgress: (progress) => send(win, { phase: 'download', ...progress }),
            });

            const scriptPath = path.join(dir, job.filename);
            await fsp.writeFile(scriptPath, job.script, 'utf8');
            if (job.host !== 'windows') await fsp.chmod(scriptPath, 0o755);

            send(win, { phase: 'create', percent: 100, text: scriptPath });
            runScript({ host: job.host, scriptPath, cwd: dir });
            return { ok: true, dir, iso: iso.path, script: scriptPath, cached: iso.cached };
        } catch (error) {
            send(win, { phase: 'error', percent: 0, text: String(error.message ?? error) });
            return { ok: false, error: String(error.message ?? error) };
        }
    });

    createWindow();

    app.on('activate', () => {
        if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
});

app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
});
