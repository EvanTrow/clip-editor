import { loadEnv } from './env.js';
import { startServer } from './server.js';
import { createLogger } from './services/logger.js';

const log = createLogger('server');
const env = loadEnv();
const server = await startServer({
	port: env.NODE_ENV === 'production' ? env.PORT : env.API_PORT,
	dataDir: env.DATA_DIR,
	ffmpegPath: env.FFMPEG_PATH,
	hwaccel: env.HWACCEL,
	webRoot: env.WEB_ROOT,
});
log.log(`Listening on http://localhost:${server.port}`);

function shutdown(signal: string) {
	log.log(`${signal} received, shutting down.`);
	void server.stop().finally(() => process.exit(0));
}
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
