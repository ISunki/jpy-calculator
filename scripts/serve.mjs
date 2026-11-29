import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

const MIME = { html: 'text/html', json: 'application/json', js: 'text/javascript', css: 'text/css', png: 'image/png' };
const project = fileURLToPath(new URL('../', import.meta.url));
export const basePath = '/jpy-calculator/';

export function createPreviewServer(directory = project) {
  return createServer(async (request, response) => {
    const path = new URL(request.url, 'http://localhost').pathname;
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      response.writeHead(405, { Allow: 'GET, HEAD' }).end();
      return;
    }
    if (path === '/' || path === basePath.slice(0, -1)) {
      response.writeHead(302, { Location: basePath }).end();
      return;
    }
    const file = path === basePath ? 'index.html' : path.slice(basePath.length);
    if (!path.startsWith(basePath) || !/^(?:index\.html|manifest\.json|sw\.js|assets\/[a-z0-9-]+\.(?:css|png)|js\/[a-z-]+\.js)$/.test(file)) {
      response.writeHead(404).end();
      return;
    }
    try {
      const content = await readFile(resolve(directory, file));
      const type = MIME[file.split('.').at(-1)];
      response.writeHead(200, {
        'Content-Type': file.endsWith('.png') ? type : `${type}; charset=utf-8`,
        'Cache-Control': 'no-store',
      });
      response.end(request.method === 'HEAD' ? undefined : content);
    } catch {
      response.writeHead(404).end();
    }
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const { values } = parseArgs({ options: { port: { type: 'string' }, host: { type: 'string' }, strictPort: { type: 'boolean' } } });
  const port = Number(values.port ?? process.env.PORT ?? 8080);
  const host = values.host ?? process.env.HOST ?? '127.0.0.1';
  createPreviewServer().listen(port, host, () => console.log(`Preview at http://localhost:${port}${basePath}`));
}
