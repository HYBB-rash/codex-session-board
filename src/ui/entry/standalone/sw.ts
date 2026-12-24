/// <reference lib="webworker" />

declare const self: ServiceWorkerGlobalScope;

declare const __OFFLINE__: string;

const unavailable = `<!doctype html><html lang="en-US"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Codex Enhancer</title>
<style>:root{color-scheme:light dark}body{max-width:28rem;margin:15vh auto;padding:2rem;font:1rem/1.6 system-ui}</style>
<body><h1 id="offline"></h1><p id="open"></p>
<p id="unconfirmed"></p><a id="reconnect" href="/"></a><script>${__OFFLINE__}</script></body></html>`;

self.addEventListener("install", (event) => event.waitUntil(self.skipWaiting()));
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));
self.addEventListener("fetch", (event) => {
    const request = event.request;
    const url = new URL(request.url);
    if (
        request.method !== "GET" ||
        request.mode !== "navigate" ||
        url.origin !== self.location.origin ||
        url.pathname !== "/"
    )
        return;
    event.respondWith(
        fetch(request, { cache: "no-store" }).catch(
            () =>
                new Response(unavailable, {
                    status: 503,
                    headers: {
                        "Content-Type": "text/html; charset=utf-8",
                        "Cache-Control": "no-store",
                        "X-Content-Type-Options": "nosniff",
                    },
                }),
        ),
    );
});

export {};
