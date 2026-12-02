import {createServer} from 'node:http';
import {createReadStream} from 'node:fs';
import {stat} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import handler from '../deploy/esa.ts';
const directory = path.resolve(fileURLToPath(new URL('../out/', import.meta.url)));
const portIndex = process.argv.indexOf('--port');
const port = Number(portIndex >= 0 ? process.argv[portIndex + 1] : 18080);
const contentTypes = {'.html':'text/html; charset=utf-8','.txt':'text/plain; charset=utf-8','.xml':'application/xml; charset=utf-8','.json':'application/json; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.gif':'image/gif','.png':'image/png','.ico':'image/x-icon','.svg':'image/svg+xml','.woff2':'font/woff2'};
// 按 ESA Pages 的静态文件与无扩展名 HTML 路由规则提供构建产物
const server = createServer(async (request, response) => {
  try {
    const url = new URL(request.url ?? '/', `http://127.0.0.1:${port}`);
    const pathname = decodeURIComponent(url.pathname);
    const basePath = path.resolve(directory, `.${pathname}`);
    if (!basePath.startsWith(`${directory}${path.sep}`) && basePath !== directory) {
      response.writeHead(404).end();
      return;
    }
    if (request.method === 'GET' || request.method === 'HEAD') {
      for (const candidate of [basePath, `${basePath}.html`, path.join(basePath, 'index.html')]) {
        const info = await stat(candidate).catch(() => null);
        if (!info?.isFile()) {
          continue;
        }
        response.writeHead(200, {
          'Content-Type': contentTypes[path.extname(candidate)] ?? 'application/octet-stream',
          'Content-Length': info.size,
          'Cache-Control': pathname.startsWith('/_next/static/') ? 'public, max-age=31536000, immutable' : 'public, max-age=0, must-revalidate',
        });
        if (request.method === 'HEAD') {
          response.end();
        } else {
          createReadStream(candidate).pipe(response);
        }
        return;
      }
    }
    const headers = new Headers();
    for (const [name, value] of Object.entries(request.headers)) {
      if (value !== undefined) {
        headers.set(name, Array.isArray(value) ? value.join(',') : value);
      }
    }
    if (pathname.startsWith('/.well-known/acme-challenge/')) {
      response.writeHead(404).end();
      return;
    }
    const result = await handler.fetch(new Request(url, {method: request.method, headers}));
    response.writeHead(result.status, Object.fromEntries(result.headers));
    response.end(Buffer.from(await result.arrayBuffer()));
  } catch {
    response.writeHead(500).end();
  }
});
server.listen(port, '127.0.0.1', () => process.stdout.write(`ESA Pages preview: http://127.0.0.1:${port}\n`));
