'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('osDesktop', Object.freeze({
    info: () => ipcRenderer.invoke('desktop:info'),
    createVM: (job) => ipcRenderer.invoke('desktop:create', job),
    onProgress: (callback) => {
        const listener = (_event, payload) => callback(payload);
        ipcRenderer.on('desktop:progress', listener);
        return () => ipcRenderer.removeListener('desktop:progress', listener);
    },
}));
