import {build} from "esbuild";
import {extname, join} from "node:path";
import {readdirSync, readFileSync} from "node:fs";

const types = {".css":"text/css", ".html":"text/html", ".js":"text/javascript", ".woff2":"font/woff2",
  ".txt":"text/plain", ".png":"image/png"};
const files = {};
for (const file of readdirSync("web", {recursive:true, withFileTypes:true})) {
  if (!file.isFile()) continue;
  const path = join(file.parentPath, file.name).replaceAll("\\", "/");
  const type = types[extname(path)];
  if (!type) throw new Error("Unsupported web asset " + path);
  files[path.slice("web".length)] = {type, data:readFileSync(path).toString("base64")};
}

await build({
  entryPoints: ["server/worker.js"], bundle:true, format:"esm", target:"es2022",
  outfile:"dist/server/index.js", legalComments:"inline",
  plugins:[{
    name:"web-assets",
    setup(builder) {
      builder.onResolve({filter:/^crosstime:assets$/}, () => ({path:"assets",namespace:"app"}));
      builder.onLoad({filter:/.*/,namespace:"app"}, () => ({contents:JSON.stringify(files),loader:"json"}));
    }
  }]
});
