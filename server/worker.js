import {handleApi} from "./api.js";
import files from "crosstime:assets";

export default {
  async fetch(request, env) {
    const path = new URL(request.url).pathname;
    if (path.startsWith("/api/")) return handleApi(request, env);
    const file = files[path === "/" ? "/index.html" : path];
    if (!file || !["GET","HEAD"].includes(request.method)) return new Response("Page not found", {status: 404});
    const bytes = Uint8Array.from(atob(file.data), c => c.charCodeAt(0));
    return new Response(request.method === "HEAD" ? null : bytes, {headers: {
      "Content-Type": file.type, "Cache-Control": "no-cache", "Referrer-Policy": "no-referrer",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; form-action 'self'"
    }});
  }
};
