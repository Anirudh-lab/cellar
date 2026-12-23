import { join, resolve } from 'node:path';
import { createApp } from './app.ts';
import { Store } from './store.ts';

const root = resolve(import.meta.dirname, '..');
const port = Number(process.env.PORT) || 8787;
const store = new Store(process.env.DB_PATH || join(root, 'data', 'cellar.db'));
const app = createApp(store, join(root, 'dist'));

app.http.listen(port, () => console.log(`Cellar is running at http://localhost:${port}`));

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, async () => {
    await app.close();
    store.close();
    process.exit(0);
  });
}
