const http = require("http");
const fs = require("fs");
const path = require("path");

const rootDir = __dirname;
const host = "127.0.0.1";
const port = Number(process.env.PORT || 3000);
const isDev = process.argv.includes("--dev");

const mimeTypes = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".mp4": "video/mp4",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".wasm": "application/wasm"
};

function resolvePath(requestPath) {
  const safePath = path.normalize(decodeURIComponent(requestPath)).replace(/^(\.\.[/\\])+/, "");
  const candidate = path.resolve(rootDir, `.${safePath}`);
  if (!candidate.startsWith(rootDir)) {
    return null;
  }
  return candidate;
}

function sendFile(req, res, filePath) {
  fs.stat(filePath, (statErr, stats) => {
    if (statErr || !stats.isFile()) {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Not found");
      return;
    }

    const ext = path.extname(filePath).toLowerCase();
    const headers = {
      "Content-Length": stats.size,
      "Content-Type": mimeTypes[ext] || "application/octet-stream",
      "Cache-Control": isDev ? "no-store" : "public, max-age=3600"
    };

    if (ext === ".wasm") {
      headers["Cross-Origin-Opener-Policy"] = "same-origin";
      headers["Cross-Origin-Embedder-Policy"] = "require-corp";
    }

    res.writeHead(200, headers);
    fs.createReadStream(filePath).pipe(res);
  });
}

const server = http.createServer((req, res) => {
  const requestUrl = new URL(req.url, `http://${host}:${port}`);
  let pathname = requestUrl.pathname || "/";

  if (pathname === "/") {
    pathname = "/index.html";
  }

  const filePath = resolvePath(pathname);
  if (!filePath) {
    res.writeHead(403, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Forbidden");
    return;
  }

  sendFile(req, res, filePath);
});

server.listen(port, host, () => {
  const devQuery = isDev ? "?dev=true" : "";
  console.log(`Web app running at http://${host}:${port}/${devQuery}`);
});
