/** What the Windows app adds to the page (apps/desktop/src/preload.ts). Undefined in a browser. */
interface DesktopBridge {
	/** Opens a recording where it is, without copying it. Resolves with the clip's id. */
	openFile: (file: File) => Promise<string>;
	/** Asks where to save a finished export, then saves it there. */
	saveExport: (id: string, fileName: string) => Promise<void>;
}
declare global {
	interface Window {
		clipEditor?: DesktopBridge;
	}
}
export const desktop = window.clipEditor;
