# Clickable demo

Runs the real screens from `src/` with the real pricing, tax, permit and packing code from `src/lib/`.
`server.ts` here stands in for the backend: it keeps made-up orders in the browser, so nothing is sent, charged or stored online.

Build: `npx vite build --config demo/vite.config.ts` writes `demo/out/helixpool-demo.html`.
