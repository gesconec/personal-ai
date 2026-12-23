// Only top-level navigation has a fallback. No private data is cached.
self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (
    req.mode !== "navigate" ||
    req.method !== "GET" ||
    new URL(req.url).pathname !== "/"
  )
    return;
  event.respondWith(
    fetch(req).catch(
      () =>
        new Response(
          '<!doctype html><html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Life OS</title><style>body{font:17px/1.5 system-ui;margin:15vh auto;padding:24px;max-width:420px;color-scheme:light dark}a{color:#6755dd}</style><h1>Life OS</h1><p>Нет соединения. Для доступа к вашим записям нужен интернет.</p><a href="/">Повторить</a></html>',
          {
            headers: {
              "Content-Type": "text/html; charset=utf-8",
              "Cache-Control": "no-store",
            },
          },
        ),
    ),
  );
});
