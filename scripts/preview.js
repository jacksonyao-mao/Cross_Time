import {createServer} from "node:http";
import {localDatabase} from "./local-db.js";
import worker from "../dist/server/index.js";

const origin = "http://127.0.0.1:7889";
const env = {DB:localDatabase(), DEEPSEEK_API_KEY:process.env.DEEPSEEK_API_KEY, DEEPSEEK_MODEL:process.env.DEEPSEEK_MODEL};
createServer(async (incoming, outgoing) => {
  try {
    const body = incoming.method === "POST" ? incoming : undefined;
    const request = new Request(origin + incoming.url, {
      method:incoming.method, headers:incoming.headers, body, duplex:"half"
    });
    const response = await worker.fetch(request, env);
    outgoing.writeHead(response.status, Object.fromEntries(response.headers));
    outgoing.end(Buffer.from(await response.arrayBuffer()));
  } catch {
    outgoing.writeHead(500);
    outgoing.end("Local preview failed.");
  }
}).listen(7889, "127.0.0.1", () => console.log("CrossTime preview " + origin));
