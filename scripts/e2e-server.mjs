import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import http from "node:http";
import path from "node:path";

const prefix = "/wow-forever-armory";
const dist = path.resolve("dist");
const root = path.resolve("test-results/e2e-site");

rmSync(root, { recursive: true, force: true });
mkdirSync(root, { recursive: true });
cpSync(dist, root, { recursive: true });

const smooth = JSON.parse(readFileSync(path.join(root, "data/characters/us-smooth-pain.json"), "utf8"));
const shield = structuredClone(smooth);
shield.id = "us-shield-wall";
shield.displayName = "Shield Wall";
shield.character.displayName = "Shield Wall";
shield.character.firstName = "Shield";
shield.character.surname = "Wall";
shield.character.slug = "shield-wall";
shield.upgrades.id = "us-shield-wall";
writeFileSync(path.join(root, "data/characters/us-shield-wall.json"), `${JSON.stringify(shield, null, 2)}\n`);

const index = JSON.parse(readFileSync(path.join(root, "data/characters.json"), "utf8"));
index.characters.push({
  ...index.characters[0],
  id: "us-shield-wall",
  displayName: "Shield Wall",
});
writeFileSync(path.join(root, "data/characters.json"), `${JSON.stringify(index, null, 2)}\n`);

const types = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".jpg": "image/jpeg",
  ".ttf": "font/ttf",
  ".png": "image/png",
};

const server = http.createServer((req, res) => {
  const url = decodeURIComponent((req.url || "/").split("?")[0] || "/");
  if (url === "/" || url === prefix) {
    res.writeHead(302, { Location: `${prefix}/` });
    res.end();
    return;
  }
  if (!url.startsWith(`${prefix}/`)) {
    res.writeHead(404);
    res.end("Not found");
    return;
  }
  let rel = url.slice(prefix.length + 1) || "index.html";
  if (rel.endsWith("/")) rel += "index.html";
  const file = path.resolve(root, rel);
  if (!file.startsWith(root) || !existsSync(file) || statSync(file).isDirectory()) {
    res.writeHead(404);
    res.end("Not found");
    return;
  }
  res.writeHead(200, { "content-type": types[path.extname(file)] || "application/octet-stream" });
  res.end(readFileSync(file));
});

server.listen(8791, "127.0.0.1");
