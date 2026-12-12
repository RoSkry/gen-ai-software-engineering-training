import { createApp } from './app.js';
import { config } from './config.js';
import { logger } from './utils/logger.js';

createApp().listen(config.port, () => {
  logger.info('server started', { url: `http://localhost:${config.port}` });
});
