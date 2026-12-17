// General business edition: numeric-only signals. No I/O, DOM or content retention.
const LIMIT = 2 * 1024 * 1024, CAP = 1_000_000, FIELD = 8192;
const MAIL = /^(?:from|to|date|subject|message-id|received|mime-version)$/;
const ENVELOPE = /^From \S{1,320} .{0,80}\d{4}\b/;
const WORD = /[\p{L}\p{N}][\p{L}\p{N}\p{M}'’-]*/gu;
const linesOf = (s) => s.split(/\r\n|\n|\r/);

function pack(counts) {
  const out = {};
  for (const [k, n] of Object.entries(counts)) if (n > 0) out[k] = Math.min(n, CAP);
  return Object.keys(out).length ? out : null;
}

function mail(text, mbox) {
  const total = { messages: 0, replies: 0, attachments: 0 };
  let msg = null, state = 'body', field = '', prevBlank = true, invalid = false;
  const start = () => {
    msg = { known: false, bad: false, reply: 0, files: 0, marks: new Set() };
    state = 'head';
    field = '';
  };
  const commit = () => {
    const raw = field;
    field = '';
    if (!raw) return;
    const at = raw.indexOf(':');
    const name = raw.slice(0, at).trimEnd().toLowerCase();
    const value = raw.slice(at + 1).trim();
    if (state === 'head') {
      if (MAIL.test(name)) msg.known = true;
      if (value && (name === 'in-reply-to' || name === 'references')) msg.reply = 1;
    }
    if (name === 'content-disposition' && /^attachment(?:\s|;|$)/i.test(value)) msg.files++;
    if (name === 'content-type' && /^multipart\//i.test(value)) {
      const m = /;\s{0,20}boundary\s{0,20}=\s{0,20}(?:"([^"]{1,200})"|([^\s;"]{1,200}))/i.exec(value);
      if (m) msg.marks.add(m[1] ?? m[2]);
    }
  };
  const finish = () => {
    if (!msg) return;
    if (state !== 'body') commit();
    if (msg.known && !msg.bad) {
      total.messages++;
      total.replies += msg.reply;
      total.attachments += msg.files;
    } else invalid = true;
    msg = null;
  };

  if (!mbox) start();
  let first = true;
  for (const line of linesOf(text)) {
    const blank = line === '';
    if (first && blank) continue;
    const envelope = (mbox ? prevBlank : first) && ENVELOPE.test(line.slice(0, 512));
    first = false;
    prevBlank = blank;
    if (envelope) {
      if (mbox) { finish(); start(); }
      continue;
    }
    if (!msg) return null; // mbox must open with an envelope
    if (state !== 'body') {
      if (blank) { commit(); state = 'body'; continue; }
      if (/^[ \t]/.test(line)) {
        if (field && field.length < FIELD) field += ' ' + line.slice(0, FIELD).trim();
        continue;
      }
      if (/^[!-9;-~]{1,100}[ \t]{0,20}:/.test(line)) {
        commit();
        field = line.slice(0, FIELD);
        continue;
      }
      if (state === 'head') { msg.bad = true; state = 'body'; field = ''; continue; }
      commit();
      state = 'body';
    }
    if (line.startsWith('--') && line.length <= 300) {
      const id = line.slice(2).trimEnd();
      if (msg.marks.has(id)) state = 'part';
    }
  }
  finish();
  return !mbox && invalid ? null : pack(total);
}

function calendar(text) {
  const stack = [];
  let calendarEvents = 0;
  for (const line of linesOf(text.replace(/(?:\r\n|\n|\r)[ \t]/g, ''))) {
    if (!line.trim()) continue;
    const m = /^(BEGIN|END):([A-Z0-9-]{1,64})[ \t]{0,20}$/i.exec(line);
    const name = m?.[2].toUpperCase();
    if (!stack.length && !(m && m[1].toUpperCase() === 'BEGIN' && name === 'VCALENDAR')) return null;
    if (!m) continue;
    if (m[1].toUpperCase() === 'BEGIN') {
      if (stack.length >= 16) return null;
      stack.push(name);
    } else {
      if (stack.pop() !== name) return null;
      if (name === 'VEVENT' && stack.length === 1) calendarEvents++;
    }
  }
  return stack.length ? null : pack({ calendarEvents });
}

function words(text) {
  let plainWords = 0;
  for (const _ of text.matchAll(WORD)) if (++plainWords >= CAP) break;
  return pack({ plainWords });
}

function html(text) {
  let i = 0;
  for (;;) {
    while (i < text.length && /\s/.test(text[i])) i++;
    let close;
    if (text.startsWith('<!--', i)) close = '-->';
    else if (/^(?:<!doctype\s|<\?xml\s)/i.test(text.slice(i, i + 10))) close = '>';
    else break;
    const end = text.indexOf(close, i + 2);
    if (end < 0) return null;
    i = end + close.length;
  }
  const root = /^<html(?:\s|>)/i.test(text.slice(i, i + 6)) && text.indexOf('>', i) > 0;
  return pack({ htmlPages: root ? 1 : 0 });
}

export function businessSignals(suffix, text) {
  if (typeof suffix !== 'string' || typeof text !== 'string') return null;
  if (!text || text.length > LIMIT || text.includes('\0')) return null;
  if (new TextEncoder().encode(text).length > LIMIT) return null;
  const body = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  switch (suffix) {
    case 'txt':
    case 'md': return words(body);
    case 'eml': return mail(body, false);
    case 'mbox': return mail(body, true);
    case 'ics': return calendar(body);
    case 'html': return html(body);
    default: return null;
  }
}

// Test ideas (synthetic):
// 1. EML with folded "References:" and multipart boundary, one attachment part, and body text
//    "In-Reply-To: x" -> { messages: 1, replies: 1, attachments: 1 }.
// 2. Mbox with two envelopes, plus ">From " and mid-paragraph "From " body lines -> { messages: 2 }.
// 3. ICS with two VEVENTs, one containing VALARM -> { calendarEvents: 2 }; drop an END line -> null.
