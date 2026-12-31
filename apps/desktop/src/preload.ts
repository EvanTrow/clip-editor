import { contextBridge, ipcRenderer, webUtils } from 'electron';

// The page never handles paths: a file's own comes from Windows, for files that were really picked or dropped.
contextBridge.exposeInMainWorld('clipEditor', {
	openFile: (file: File) => ipcRenderer.invoke('open-file', webUtils.getPathForFile(file)),
	saveExport: (id: string, fileName: string) => ipcRenderer.invoke('save-export', id, fileName),
});
