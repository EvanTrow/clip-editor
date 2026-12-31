import { EventEmitter } from 'node:events';
import type { ServerEvent } from '@clip-editor/shared';

type Listener = (event: ServerEvent) => void;

/** In-process event bus. Server-sent event connections subscribe to it; services publish to it. */
export class EventBus {
	private emitter = new EventEmitter();

	constructor() {
		// One listener per open browser tab.
		this.emitter.setMaxListeners(0);
	}

	publish(event: ServerEvent): void {
		this.emitter.emit('event', event);
	}

	subscribe(listener: Listener): () => void {
		this.emitter.on('event', listener);
		return () => this.emitter.off('event', listener);
	}
}
