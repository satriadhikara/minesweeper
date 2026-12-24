const server = Bun.serve({
  port: Number(process.env.PORT) || 4173,
  routes: { '/*': { dir: 'dist' } },
})
console.log(`Serving dist at ${server.url}`)
