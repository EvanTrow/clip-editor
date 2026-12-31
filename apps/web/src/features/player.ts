export interface PlayerState {
	time: number;
	playing: boolean;
	/** From the file itself, before the server has read it. */
	media: { width: number; height: number; duration: number } | null;
	/** The browser can't play what it was given. */
	failed: boolean;
}

/** Sound may be this far from the picture before it's put right, in seconds. */
const JUMP = 0.12;
const NUDGE = 0.025;
/** Putting it right takes a moment, in milliseconds; it isn't tried again before that. */
const SETTLE = 700;

interface Track {
	element: HTMLAudioElement;
	gain: GainNode;
	settledAt: number;
}

/**
 * Plays the picture with every audio track alongside it, each in an element of its own: browsers only play a video's first track.
 * The picture sets the pace. Tracks that are off keep playing silently, so they come back at once.
 */
export class Player {
	private state: PlayerState = { time: 0, playing: false, media: null, failed: false };
	private listeners = new Set<() => void>();
	private video: HTMLVideoElement | null = null;
	private url: string | null = null;
	private range = { start: 0, end: Infinity };
	private tracks = new Map<number, Track>();
	private muted: ReadonlySet<number> = new Set();
	private volume = 1;
	private audio: { context: AudioContext; out: GainNode } | null = null;
	private frame = 0;
	/** Where to go once the current seek is done: dragging asks for places faster than they can be shown. */
	private wanted: number | null = null;

	subscribe = (listener: () => void) => {
		this.listeners.add(listener);
		return () => void this.listeners.delete(listener);
	};
	getState = () => this.state;

	/** Shows the picture in an element. Returns how to stop. */
	attach(video: HTMLVideoElement): () => void {
		this.video = video;
		const abort = new AbortController();
		const on = (event: string, handler: () => void) => video.addEventListener(event, handler, { signal: abort.signal });
		on('loadedmetadata', () => {
			const { videoWidth: width, videoHeight: height, duration } = video;
			// Sound without a picture means the browser can't read this video's codec.
			if (!width) return this.set({ failed: true });
			this.set({ failed: false, media: { width, height, duration } });
		});
		on('error', () => this.url && this.set({ failed: true }));
		on('seeked', () => {
			const next = this.wanted;
			this.wanted = null;
			if (next !== null) this.jump(next);
		});
		on('waiting', () => this.tracks.forEach((t) => t.element.pause()));
		on('playing', () => this.startTracks());
		on('ended', () => this.pause());
		if (this.url) this.load();
		return () => {
			abort.abort();
			this.pause();
			video.removeAttribute('src');
			video.load();
			this.video = null;
		};
	}

	/** Changes what's played, staying at the same moment. */
	setSource(url: string | null) {
		if (url === this.url) return;
		this.url = url;
		this.load();
	}

	setTracks(urls: ReadonlyMap<number, string>) {
		for (const [index, track] of this.tracks)
			if (!urls.has(index)) {
				track.element.pause();
				track.element.removeAttribute('src');
				track.gain.disconnect();
				this.tracks.delete(index);
			}
		for (const [index, url] of urls) {
			if (this.tracks.has(index)) continue;
			const { context, out } = this.output();
			const element = new Audio(url);
			element.preload = 'auto';
			const gain = context.createGain();
			context.createMediaElementSource(element).connect(gain).connect(out);
			this.tracks.set(index, { element, gain, settledAt: 0 });
			element.currentTime = this.state.time;
			if (this.state.playing) void element.play().catch(() => undefined);
		}
		this.applyVolume();
	}

	setMuted(muted: readonly number[]) {
		this.muted = new Set(muted);
		this.applyVolume();
	}

	setVolume(volume: number) {
		this.volume = volume;
		this.applyVolume();
	}

	/** The part that's kept. Playing stops at its end. */
	setRange(start: number, end: number) {
		this.range = { start, end };
	}

	toggle = () => (this.state.playing ? this.pause() : this.play());

	play() {
		const { video } = this;
		if (!video) return;
		const { start, end } = this.range;
		if (this.state.time >= end - 0.03 || this.state.time < start - 0.001) this.seek(start);
		// Browsers only allow sound after a click or a key press, which this is.
		if (this.audio?.context.state === 'suspended') void this.audio.context.resume();
		this.set({ playing: true });
		video.play().catch(() => this.pause());
		this.startTracks();
		cancelAnimationFrame(this.frame);
		this.frame = requestAnimationFrame(this.tick);
	}

	pause() {
		cancelAnimationFrame(this.frame);
		this.video?.pause();
		this.tracks.forEach((t) => t.element.pause());
		if (this.state.playing) this.set({ playing: false });
	}

	seek(time: number) {
		const limit = this.video?.duration;
		const to = Math.max(0, limit ? Math.min(time, limit) : time);
		this.set({ time: to });
		this.jump(to);
		for (const track of this.tracks.values()) {
			track.element.currentTime = to;
			track.settledAt = performance.now() + SETTLE;
		}
	}

	/** Goes a number of frames on or back. */
	step(frames: number, fps: number) {
		this.pause();
		// The middle of a frame, so rounding can't land on its neighbour.
		this.seek((Math.floor(this.state.time * fps + 0.01) + frames + 0.5) / fps);
	}

	dispose() {
		this.pause();
		this.setTracks(new Map());
		void this.audio?.context.close();
		this.audio = null;
	}

	private set(change: Partial<PlayerState>) {
		this.state = { ...this.state, ...change };
		this.listeners.forEach((l) => l());
	}

	private jump(to: number) {
		const { video } = this;
		if (!video || video.readyState < 1) return;
		if (video.seeking) this.wanted = to;
		else video.currentTime = to;
	}

	private load() {
		const { video, url } = this;
		if (!video) return;
		this.wanted = null;
		this.set({ failed: false });
		if (!url) {
			video.removeAttribute('src');
			return video.load();
		}
		video.src = url;
		video.addEventListener(
			'loadedmetadata',
			() => {
				video.currentTime = this.state.time;
				if (this.state.playing) video.play().catch(() => this.pause());
			},
			{ once: true }
		);
	}

	private output() {
		if (this.audio) return this.audio;
		const context = new AudioContext();
		const out = context.createGain();
		// Stands in for the export's limiter: several loud tracks together would crackle.
		const limiter = new DynamicsCompressorNode(context, { threshold: -1, knee: 0, ratio: 20, attack: 0.002, release: 0.05 });
		limiter.connect(out).connect(context.destination);
		const mix = context.createGain();
		mix.connect(limiter);
		this.audio = { context, out: mix };
		this.master = out;
		return this.audio;
	}
	private master: GainNode | null = null;

	private applyVolume() {
		for (const [index, track] of this.tracks) track.gain.gain.value = this.muted.has(index) ? 0 : 1;
		if (this.master) this.master.gain.value = this.volume;
		if (!this.video) return;
		// Until the tracks are there, the file's own first one is heard.
		this.video.muted = this.tracks.size > 0 || this.muted.has(0);
		this.video.volume = this.volume;
	}

	private startTracks() {
		if (!this.state.playing) return;
		for (const { element } of this.tracks.values()) if (element.paused && !element.ended) void element.play().catch(() => undefined);
	}

	private tick = () => {
		const { video } = this;
		if (!video || !this.state.playing) return;
		this.frame = requestAnimationFrame(this.tick);
		if (video.seeking || video.readyState < 2) return;
		const time = video.currentTime;
		if (time >= this.range.end) {
			this.pause();
			return this.seek(this.range.end);
		}
		this.set({ time });
		const now = performance.now();
		for (const track of this.tracks.values()) {
			const { element } = track;
			if (element.seeking || element.paused || now < track.settledAt) continue;
			const drift = element.currentTime - time;
			if (Math.abs(drift) > JUMP) {
				element.currentTime = time;
				track.settledAt = now + SETTLE;
			}
			// A little off is made up by playing slightly faster or slower, which isn't heard.
			const rate = Math.abs(drift) > JUMP || Math.abs(drift) < NUDGE ? 1 : drift > 0 ? 0.97 : 1.03;
			if (element.playbackRate !== rate) element.playbackRate = rate;
		}
	};
}
