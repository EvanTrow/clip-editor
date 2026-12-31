import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { readSettings, type Settings, type SettingsPatch } from '@clip-editor/shared';
import { createLogger } from './logger.js';

const log = createLogger('settings');

/** The app's settings, in one JSON file. */
export class SettingsStore {
	private current: Promise<Settings> | null = null;
	private saving: Promise<unknown> = Promise.resolve();

	constructor(private readonly file: string) {}

	get(): Promise<Settings> {
		return (this.current ??= this.load());
	}

	/** Changes some settings. Saves happen one after another, so two at once can't lose either's changes. */
	update(patch: SettingsPatch): Promise<Settings> {
		const save = this.saving.then(async () => {
			const next = readSettings({ ...(await this.get()), ...patch });
			await mkdir(path.dirname(this.file), { recursive: true });
			// Written next to it first: a crash halfway leaves the old file whole.
			const temp = `${this.file}.tmp`;
			await writeFile(temp, `${JSON.stringify(next, null, '\t')}\n`);
			await rename(temp, this.file);
			this.current = Promise.resolve(next);
			return next;
		});
		this.saving = save.catch(() => undefined);
		return save;
	}

	private async load(): Promise<Settings> {
		let text: string;
		try {
			text = await readFile(this.file, 'utf8');
		} catch (err) {
			if ((err as NodeJS.ErrnoException).code !== 'ENOENT') log.warn('Couldn’t read the settings, so the defaults are used:', err);
			return readSettings(undefined);
		}
		try {
			return readSettings(JSON.parse(text));
		} catch {
			log.warn(`${this.file} isn’t valid JSON, so the defaults are used.`);
			return readSettings(undefined);
		}
	}
}
