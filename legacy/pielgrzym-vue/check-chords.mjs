import songs from './src/data/songs.json' with { type: 'json' }
import chords from './src/data/chords.json' with { type: 'json' }
const missing = new Set()
for (const s of songs) for (const l of s.lines) for (const c of l.chords.split(/\s+/)) if (c && !chords[c]) missing.add(c)
if (missing.size) { console.error('Missing chords:', [...missing].join(', ')); process.exit(1) }
console.log('chords OK')
