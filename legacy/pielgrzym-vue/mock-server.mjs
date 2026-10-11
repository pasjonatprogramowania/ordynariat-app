// Tymczasowy mock API póki nie ma serwera: GET /api/songs i /api/plan
// serwują lokalne JSON 1:1 (ten sam kształt, który potem zwróci prawdziwe DB).
// Start: node mock-server.mjs  →  http://localhost:3000/api/{songs,plan}
import { createServer } from 'node:http'
import { readFileSync } from 'node:fs'

const songs = readFileSync(new URL('./src/data/songs.json', import.meta.url), 'utf8')
const plan = readFileSync(new URL('./src/data/plan.json', import.meta.url), 'utf8')
const routes = { '/api/songs': songs, '/api/plan': plan }

createServer((req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*')
  const body = routes[new URL(req.url, 'http://x').pathname]
  if (req.method === 'GET' && body) {
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(body)
  } else {
    res.writeHead(404, { 'Content-Type': 'application/json' })
    res.end('{"error":"not found"}')
  }
}).listen(3000, () => console.log('mock API: http://localhost:3000/api/{songs,plan}'))
