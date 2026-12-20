import { createApplication } from './app.js';

const instance = createApplication();

let shuttingDown = false;

async function handleShutdown(signal) {
  if (shuttingDown) {
    return;
  }
  shuttingDown = true;
  instance.logger.info(`Received ${signal}. Shutting down gracefully...`);

  const forceTimer = setTimeout(() => {
    instance.logger.error('Graceful shutdown timed out; forcing exit.');
    process.exit(1);
  }, 5000);
  forceTimer.unref?.();

  try {
    await instance.stop();
    clearTimeout(forceTimer);
    process.exit(0);
  } catch (err) {
    instance.logger.error('Error during shutdown', { error: err.message });
    process.exit(1);
  }
}

process.on('SIGINT', () => handleShutdown('SIGINT'));
process.on('SIGTERM', () => handleShutdown('SIGTERM'));

process.on('unhandledRejection', (reason) => {
  instance.logger.error('Unhandled promise rejection', {
    error: reason instanceof Error ? reason.message : String(reason)
  });
});

process.on('uncaughtException', (err) => {
  instance.logger.error('Uncaught exception', { error: err.message });
  handleShutdown('uncaughtException');
});

instance.start().catch((err) => {
  instance.logger.error('Failed to start server', { error: err.message });
  process.exit(1);
});

