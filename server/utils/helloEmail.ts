// Server-side counterpart to the client's generateHelloEmail() in
// app/pages/campaigns/[id].vue — same idea (a hardcoded, randomly-varied
// plain-text "hello" message, structurally different each call rather than
// identical content with a random suffix), used by
// server/api/campaigns/[id]/test-hello-all.post.ts where the send loop
// runs server-side (one message per credential), so there's no client
// round-trip to generate each one.

function pick<T>(arr: T[]): T {
  return arr[Math.floor(Math.random() * arr.length)]!
}
function shuffle<T>(arr: T[]): T[] {
  const copy = [...arr]
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[copy[i], copy[j]] = [copy[j]!, copy[i]!]
  }
  return copy
}

const GREETINGS = ['Hello there', 'Hi', 'Hey', 'Good day', 'Greetings']
const TOPICS = ['a quick note', 'checking in', 'a small update', 'just saying hi', 'a friendly hello']
const SUBJECT_TEMPLATES: ((g: string, t: string) => string)[] = [
  (g, t) => `${g} — ${t}`,
  (g, t) => `${t.charAt(0).toUpperCase()}${t.slice(1)}: ${g.toLowerCase()}`,
  (g, t) => `${g}, ${t}`,
  (g, _t) => `${g}!`,
  (_g, t) => `${t.charAt(0).toUpperCase()}${t.slice(1)}`
]
const OPENERS = [
  'Hope this finds you well.',
  'Hope you\'re having a good week.',
  'Just wanted to drop a quick line.',
  'Sending a short note your way.'
]
const BODY_SENTENCES = [
  'This is a short, plain test message.',
  'Nothing special here, just a simple check.',
  'This message doesn\'t contain any links or images.',
  'It\'s meant to be as plain and minimal as possible.',
  'No attachments, no tracking, nothing fancy.',
  'Just a handful of ordinary sentences.'
]
const BULLET_ITEMS = ['Plain text', 'No links', 'No images', 'No tracking', 'Nothing fancy']
const CLOSERS = ['Talk soon.', 'Have a great day.', 'Take care.', 'Best.', 'Thanks for reading.']
const SIGNATURES = ['Alex', 'Sam', 'Jordan', 'Taylor', 'Morgan']

export function generateHelloEmail(): { subject: string, text: string } {
  const greeting = pick(GREETINGS)
  const topic = pick(TOPICS)
  const subject = pick(SUBJECT_TEMPLATES)(greeting, topic)

  const bodySentences = shuffle(BODY_SENTENCES).slice(0, 1 + Math.floor(Math.random() * 3))
  const includeBullets = Math.random() < 0.5
  const bullets = includeBullets
    ? `\n\n${shuffle(BULLET_ITEMS).slice(0, 2 + Math.floor(Math.random() * 2)).map(i => `- ${i}`).join('\n')}`
    : ''

  const text = [
    `${greeting},`,
    '',
    pick(OPENERS),
    bodySentences.join(' '),
    bullets,
    '',
    pick(CLOSERS),
    pick(SIGNATURES)
  ].filter(line => line !== '').join('\n')

  return { subject, text }
}
