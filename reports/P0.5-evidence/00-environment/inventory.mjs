import fs from 'fs';
const a = fs.readFileSync('web/app.js', 'utf8');
const u = (re) => [...new Set([...a.matchAll(re)].map(m => m[1]))].sort();
const out = {
  views: u(/VIEWS\.([a-zA-Z_]+)\s*=/g),
  sheets: u(/function (open[A-Za-z0-9]*)\s*\(/g),
  acts: u(/data-act="([a-zA-Z0-9_-]+)"/g),
  navs: u(/data-nav="([a-zA-Z0-9_-]+)"/g),
  ids: u(/id="([a-zA-Z0-9_-]+)"/g),
  inputs: [...new Set([...a.matchAll(/<(input|select|textarea)[^>]*?(?:id|name)="([a-zA-Z0-9_-]+)"/g)].map(m => m[1] + '#' + m[2]))].sort(),
  rpc: u(/rpc\('([a-z0-9_]+)'/g),
  tables: u(/from\('([a-z0-9_]+)'\)/g),
  fns: u(/functions\/v1\/([a-z0-9_-]+)/g),
};
fs.writeFileSync(process.argv[2], JSON.stringify(out, null, 1));
for (const k in out) console.log(k, out[k].length);
