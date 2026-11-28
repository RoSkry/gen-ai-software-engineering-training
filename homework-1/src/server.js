import { createApp } from './app.js';
import { config } from './config.js';
import { seedFromFile } from './seed.js';

if (config.seed) {
  const created = seedFromFile();
  const failed = created.filter((tx) => tx.status === 'failed').length;
  console.log(`Seeded ${created.length} transactions from demo/sample-data.json (${failed} failed by design)`);
}

const app = createApp();

app.listen(config.port, () => {
  console.log(`Banking Transactions API listening on http://localhost:${config.port}`);
});
