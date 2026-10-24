// Lokalny sink SMTP do testów (B-09): przyjmuje każdą wiadomość na
// 127.0.0.1:1025 i zapamiętuje surowe treści. Tylko loopback, zero sieci.
import net from 'node:net'

export function startSink(port = 1025) {
  const messages = []
  const server = net.createServer((socket) => {
    let dataMode = false
    let buffer = ''
    let current = ''
    const debug = (...a) => {
      if (process.env.SMTP_DEBUG) console.log('[sink]', ...a)
    }
    socket.write('220 ordynariat-test ESMTP sink\r\n')
    // B-02: PB jest ubijany w cleanup przy otwartych połączeniach SMTP —
    // bez tego handlera ECONNRESET wywala cały plik testowy (uncaught).
    socket.on('error', () => {})
    socket.on('data', (chunk) => {
      buffer += chunk.toString('utf8')
      let idx
      while ((idx = buffer.indexOf('\r\n')) >= 0) {
        const line = buffer.slice(0, idx)
        buffer = buffer.slice(idx + 2)
        debug('C:', JSON.stringify(line.slice(0, 80)), 'dataMode=' + dataMode)
        if (dataMode) {
          if (line === '.') {
            dataMode = false
            messages.push(current)
            current = ''
            socket.write('250 ok\r\n')
          } else {
            current += line + '\n'
          }
          continue
        }
        const verb = line.split(' ')[0].toUpperCase()
        if (verb === 'EHLO' || verb === 'HELO') socket.write('250-hi\r\n250 AUTH\r\n')
        else if (verb === 'MAIL' || verb === 'RCPT' || verb === 'RSET' || verb === 'NOOP') {
          socket.write('250 ok\r\n')
        } else if (verb === 'DATA') {
          dataMode = true
          current = ''
          socket.write('354 end with .\r\n')
        } else if (verb === 'QUIT') {
          socket.write('221 bye\r\n')
          socket.end()
        } else {
          socket.write('502 unimplemented\r\n')
        }
      }
    })
  })
  return new Promise((resolve, reject) => {
    server.on('error', reject)
    server.listen(port, '127.0.0.1', () => {
      server.removeAllListeners('error')
      server.on('error', () => {})
      resolve({ messages, stop: () => server.close() })
    })
  })
}
