import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { app, BrowserWindow, dialog, ipcMain, Menu, session, type IpcMainInvokeEvent } from 'electron';
import { startServer, type RunningServer } from '@clip-editor/server';

const UUID = /^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/;

let server: RunningServer | null = null;
let window: BrowserWindow | null = null;

// A second start shows the window that's already open.
if (!app.requestSingleInstanceLock()) app.quit();
else {
	app.on('second-instance', () => {
		if (window?.isMinimized()) window.restore();
		window?.focus();
	});
	app.on('window-all-closed', () => app.quit());
	// Stops FFmpeg and clears the work folder before going.
	app.on('will-quit', (event) => {
		if (!server) return;
		event.preventDefault();
		const running = server;
		server = null;
		void running.stop().finally(() => app.quit());
	});
	void app.whenReady().then(start).catch(fail);
}

function fail(err: unknown) {
	dialog.showErrorBox('Clip Editor can’t start', err instanceof Error ? err.message : String(err));
	app.quit();
}

/** Files that come with the app: next to it once installed, in the repository before that. */
function bundled(installed: string, repository: string): string {
	return app.isPackaged ? path.join(process.resourcesPath, installed) : path.join(app.getAppPath(), repository);
}

async function start() {
	Menu.setApplicationMenu(null);
	const ffmpeg = bundled('ffmpeg/ffmpeg.exe', 'vendor/ffmpeg/ffmpeg.exe');
	const token = randomBytes(32).toString('hex');
	server = await startServer({
		port: 0,
		host: '127.0.0.1',
		dataDir: app.getPath('userData'),
		ffmpegPath: existsSync(ffmpeg) ? ffmpeg : undefined,
		webRoot: bundled('web', '../web/dist'),
		token,
	});
	const origin = `http://127.0.0.1:${server.port}`;
	await session.defaultSession.cookies.set({ url: origin, name: 'clip_editor_token', value: token, httpOnly: true, sameSite: 'strict' });
	session.defaultSession.setPermissionRequestHandler((_contents, _permission, answer) => answer(false));

	window = new BrowserWindow({
		width: 1440,
		height: 900,
		minWidth: 480,
		minHeight: 480,
		backgroundColor: '#0c0a09',
		title: 'Clip Editor',
		show: false,
		webPreferences: { preload: path.join(app.getAppPath(), 'dist', 'preload.cjs') },
	});
	window.on('closed', () => (window = null));
	window.once('ready-to-show', () => window?.show());
	// This window only ever shows the app.
	window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
	window.webContents.on('will-navigate', (event) => {
		if (new URL(event.url).origin !== origin) event.preventDefault();
	});
	answerPage(window, origin);
	await window.loadURL(origin);
}

/** What the page can ask for beyond the server's API. */
function answerPage(win: BrowserWindow, origin: string) {
	const check = (event: IpcMainInvokeEvent) => {
		if (!event.senderFrame || new URL(event.senderFrame.url).origin !== origin) throw new Error('Not allowed');
	};
	ipcMain.handle('open-file', (event, file: unknown) => {
		check(event);
		if (typeof file !== 'string' || !file) throw new Error('That file can’t be opened');
		return server!.openLocal(file);
	});

	const saving = new Map<string, string>();
	let folder = app.getPath('downloads');
	/** Asks where to put an export first: the server deletes its copy once it's been sent. Nothing is sent when the dialog is cancelled. */
	ipcMain.handle('save-export', async (event, id: unknown, fileName: unknown) => {
		check(event);
		if (typeof id !== 'string' || !UUID.test(id) || typeof fileName !== 'string') throw new Error('Not allowed');
		const { filePath } = await dialog.showSaveDialog(win, {
			defaultPath: path.join(folder, path.basename(fileName)),
			filters: [{ name: 'Video', extensions: [path.extname(fileName).slice(1)] }],
		});
		if (!filePath) return;
		folder = path.dirname(filePath);
		const url = `${origin}/api/exports/${id}/download`;
		saving.set(url, filePath);
		win.webContents.downloadURL(url);
	});
	win.webContents.session.on('will-download', (event, item) => {
		const file = saving.get(item.getURL());
		if (!file) return event.preventDefault();
		saving.delete(item.getURL());
		item.setSavePath(file);
		item.once('done', (_event, state) => {
			if (state !== 'completed') dialog.showErrorBox('The export wasn’t saved', `${file} couldn’t be written. Try again, or choose another folder.`);
		});
	});
}
