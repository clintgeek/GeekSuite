// Made-up mail for the demo server (dev/demo.js). Nobody here is real: every
// address is under example.test. The letters are built as real MIME, so the
// reader, the sanitizer, the conversations and the attachment previews all
// work on them the way they work on real mail.
import zlib from 'node:zlib';
import MailComposer from 'nodemailer/lib/mail-composer/index.js';

export const ME = { name: 'Sam Rivers', address: 'sam@example.test' };

const HOUR = 3600e3;
const DAY = 24 * HOUR;

/** A PNG of w×h: a soft two-colour gradient. Real bytes, so the preview sniff passes. */
export function png(w, h, [r1, g1, b1], [r2, g2, b2]) {
  const row = 1 + w * 3;
  const raw = Buffer.alloc(row * h);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const t = (x / w + y / h) / 2;
      const o = y * row + 1 + x * 3;
      raw[o] = Math.round(r1 + (r2 - r1) * t);
      raw[o + 1] = Math.round(g1 + (g2 - g1) * t);
      raw[o + 2] = Math.round(b1 + (b2 - b1) * t);
    }
  }
  const chunk = (type, data) => {
    const head = Buffer.alloc(8);
    head.writeUInt32BE(data.length, 0);
    head.write(type, 4, 'latin1');
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(zlib.crc32(Buffer.concat([head.subarray(4), data])) >>> 0, 0);
    return Buffer.concat([head, data, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0)),
  ]);
}

/** A PDF made by hand: one page of text per entry. */
export function pdf(pages) {
  const objs = [];
  const add = (body) => { objs.push(body); return objs.length; };
  const font = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  const pagesId = 2 + pages.length * 2;
  const ids = [];
  for (const lines of pages) {
    const text = lines.map((l, i) => `BT /F1 ${i === 0 ? 22 : 12} Tf 72 ${720 - i * 26} Td (${l.replace(/[()\\]/g, '\\$&')}) Tj ET`).join('\n');
    const stream = `${text}\n0.85 0.85 0.85 rg 72 120 468 1 re f`;
    const content = add(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
    ids.push(add(`<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 ${font} 0 R >> >> /Contents ${content} 0 R >>`));
  }
  add(`<< /Type /Pages /Kids [${ids.map((i) => `${i} 0 R`).join(' ')}] /Count ${ids.length} >>`);
  const root = add(`<< /Type /Catalog /Pages ${pagesId} 0 R >>`);
  let out = '%PDF-1.7\n';
  const offs = [];
  objs.forEach((b, i) => { offs.push(out.length); out += `${i + 1} 0 obj\n${b}\nendobj\n`; });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offs.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root ${root} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}

const who = (name, address) => ({ name, address });
const PEOPLE = {
  dana: who('Dana Whitfield', 'dana@whitfield.example.test'),
  marco: who('Marco Ibarra', 'marco.ibarra@northgate.example.test'),
  priya: who('Priya Raman', 'priya@ramanstudio.example.test'),
  jo: who('Jo Lindqvist', 'jo.lindqvist@example.test'),
  ben: who('Ben Okafor', 'ben@okafor.example.test'),
  mum: who('Mum', 'helen.rivers@example.test'),
  school: who('Hillcrest Primary', 'office@hillcrest.example.test'),
  bank: who('Northgate Bank', 'statements@northgate-bank.example.test'),
  rail: who('Coastline Rail', 'tickets@coastline-rail.example.test'),
  hardware: who('Fenwick Hardware', 'orders@fenwick.example.test'),
  letter: who('The Sunday Long Read', 'hello@longread.example.test'),
  garden: who('Allotment Society', 'secretary@plot42.example.test'),
  power: who('Brightside Energy', 'no-reply@brightside.example.test'),
  vet: who('Mill Lane Vets', 'reception@milllanevets.example.test'),
  spam: who('PRIZE DEPT', 'winner@lucky-draw.example.test'),
  github: who('Buildbot', 'notifications@buildbot.example.test'),
};

const NEWSLETTER = `<!doctype html><html><body style="margin:0;background:#f4f1ea;font-family:Georgia,serif;color:#222">
<table width="100%" cellpadding="0" cellspacing="0"><tr><td align="center">
<table width="600" cellpadding="0" cellspacing="0" style="max-width:600px;background:#ffffff">
<tr><td style="padding:32px 32px 8px;font-size:28px;font-weight:bold">The Sunday Long Read</td></tr>
<tr><td style="padding:0 32px 16px;color:#777;font-size:14px">Issue 214 &middot; five things worth an hour</td></tr>
<tr><td><img src="https://images.longread.example.test/214/hero.jpg" width="600" height="280" alt="A lighthouse at dusk" style="display:block;width:100%;height:auto"></td></tr>
<tr><td style="padding:24px 32px;font-size:17px;line-height:1.6">
<p><strong>1. The last lighthouse keeper.</strong> For forty years one family kept the lamp on a rock eleven miles out. What they did when the lamp went automatic.</p>
<p><strong>2. Why bread got worse.</strong> A baker, a chemist and a supermarket buyer argue about the loaf.</p>
<p><strong>3. The map that was wrong on purpose.</strong> Cartographers have always hidden small lies in their work. <a href="https://longread.example.test/214/maps?utm_source=mail">Read it</a>.</p>
<p><strong>4. A year without a phone.</strong> Less dramatic than you would think, and more.</p>
<p><strong>5. The night shift at the seed bank.</strong></p>
</td></tr>
<tr><td style="padding:16px 32px 32px;color:#888;font-size:12px">You get this because you signed up at longread.example.test. <a href="https://longread.example.test/unsubscribe">Unsubscribe</a><img src="https://track.longread.example.test/open.gif?u=8842" width="1" height="1" alt=""></td></tr>
</table></td></tr></table></body></html>`;

const RECEIPT = `<html><body style="font-family:Arial,sans-serif;color:#1a1a1a">
<h2 style="margin:0 0 4px">Thanks for your order</h2>
<p style="color:#666;margin:0 0 16px">Order FH-20418 &middot; collected in store</p>
<table cellpadding="8" cellspacing="0" style="border-collapse:collapse;width:100%;max-width:520px">
<tr style="background:#f2f2f2"><th align="left">Item</th><th align="right">Qty</th><th align="right">Price</th></tr>
<tr><td style="border-bottom:1px solid #ddd">Galvanised hinge, 100mm</td><td align="right" style="border-bottom:1px solid #ddd">4</td><td align="right" style="border-bottom:1px solid #ddd">11.96</td></tr>
<tr><td style="border-bottom:1px solid #ddd">Exterior wood screws, box of 200</td><td align="right" style="border-bottom:1px solid #ddd">1</td><td align="right" style="border-bottom:1px solid #ddd">7.49</td></tr>
<tr><td style="border-bottom:1px solid #ddd">Shed felt, 10m roll</td><td align="right" style="border-bottom:1px solid #ddd">1</td><td align="right" style="border-bottom:1px solid #ddd">24.00</td></tr>
<tr><td><strong>Total</strong></td><td></td><td align="right"><strong>43.45</strong></td></tr>
</table></body></html>`;

const CONCERT = [
  'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Hillcrest Primary//Demo//EN', 'METHOD:REQUEST',
  'BEGIN:VEVENT', 'UID:winter-concert@hillcrest.example.test', 'DTSTAMP:20261201T090000Z', 'SEQUENCE:0', 'STATUS:CONFIRMED',
  'DTSTART;TZID=Europe/London:20261217T180000', 'DTEND;TZID=Europe/London:20261217T193000',
  'SUMMARY:Winter concert', 'LOCATION:Main hall\\, Hillcrest Primary',
  'ORGANIZER;CN="Hillcrest Primary":mailto:office@hillcrest.example.test',
  'ATTENDEE;CN="Sam Rivers";RSVP=TRUE:mailto:sam@example.test',
  'END:VEVENT', 'END:VCALENDAR', '',
].join('\r\n');

/**
 * The letters, oldest first inside each folder. Each: { folder, at (ms), seen,
 * flagged, mail (MailComposer options) }. Folder is a special use, not a path.
 * @param {number} now
 */
function plan(now) {
  const out = [];
  const add = (folder, ago, mail, flags = {}) => out.push({ folder, at: now - ago, seen: flags.seen !== false, flagged: !!flags.flagged, mail });
  const id = (n) => `<${n}@demo.example.test>`;
  const P = PEOPLE;

  // ── a long conversation: the shed, with my own replies in Sent ──
  add('inbox', 6 * DAY, { from: P.dana, to: [ME], subject: 'Shed roof this weekend?', messageId: id('shed1'),
    text: 'Hi Sam,\n\nThe felt on the allotment shed has finally given up. Are you free Saturday morning to help me strip it and put a new layer on? I have the ladder; we would need felt, clout nails and probably a few new hinges for the door while we are there.\n\nDana' });
  add('sent', 6 * DAY - 2 * HOUR, { from: ME, to: [P.dana], subject: 'Re: Shed roof this weekend?', messageId: id('shed2'), inReplyTo: id('shed1'), references: [id('shed1')],
    text: 'Saturday works. I can pick up the felt and hinges from Fenwick on Friday. What time?\n\nSam\n\nOn Monday Dana Whitfield wrote:\n> The felt on the allotment shed has finally given up. Are you free Saturday morning\n> to help me strip it and put a new layer on?' });
  add('inbox', 5 * DAY, { from: P.dana, to: [ME], cc: [P.ben], subject: 'Re: Shed roof this weekend?', messageId: id('shed3'), inReplyTo: id('shed2'), references: [id('shed1'), id('shed2')],
    text: 'Nine, before it gets hot. I have copied Ben in, he says he has a staple gun and opinions.\n\nDana\n\nOn Monday Sam Rivers wrote:\n> Saturday works. I can pick up the felt and hinges from Fenwick on Friday. What time?' });
  add('inbox', 5 * DAY - 3 * HOUR, { from: P.ben, to: [P.dana, ME], subject: 'Re: Shed roof this weekend?', messageId: id('shed4'), inReplyTo: id('shed3'), references: [id('shed1'), id('shed2'), id('shed3')],
    text: 'Opinions: felt adhesive on the overlaps, not just nails. I will bring the gun and a flask.\n\nBen' });
  add('sent', 2 * DAY, { from: ME, to: [P.dana, P.ben], subject: 'Re: Shed roof this weekend?', messageId: id('shed5'), inReplyTo: id('shed4'), references: [id('shed1'), id('shed2'), id('shed3'), id('shed4')],
    text: 'Felt, screws and four hinges are in the car. See you both at nine.\n\nSam' });
  add('inbox', 3 * HOUR, { from: P.dana, to: [ME, P.ben], subject: 'Re: Shed roof this weekend?', messageId: id('shed6'), inReplyTo: id('shed5'), references: [id('shed1'), id('shed2'), id('shed3'), id('shed4'), id('shed5')],
    text: 'Done and dry. Photos attached, before and after. Thank you both, I owe you lunch.\n\nDana',
    attachments: [
      { filename: 'before.png', content: png(960, 640, [96, 84, 70], [150, 140, 120]), contentType: 'image/png' },
      { filename: 'after.png', content: png(960, 640, [40, 90, 60], [150, 200, 140]), contentType: 'image/png' },
      { filename: 'the-team.png', content: png(640, 960, [190, 120, 60], [240, 210, 150]), contentType: 'image/png' },
    ] }, { seen: false });

  // ── a short conversation with a PDF ──
  add('inbox', 2 * DAY + 5 * HOUR, { from: P.priya, to: [ME], subject: 'Quote for the kitchen shelving', messageId: id('q1'),
    text: 'Hello Sam,\n\nThe quote for the oak shelving is attached: three pages, drawings on the second. It holds for thirty days. Tell me if the depth on the upper run looks right to you, I went with 220mm.\n\nPriya Raman\nRaman Studio',
    attachments: [{ filename: 'Quote 1182 - Rivers kitchen.pdf', contentType: 'application/pdf', content: pdf([
      ['Raman Studio', 'Quote 1182', 'Oak shelving, kitchen, two runs', '', 'Materials        412.00', 'Making           380.00', 'Fitting          160.00', '', 'Total            952.00'],
      ['Drawings', 'Upper run: 1840 x 220 x 28', 'Lower run: 1840 x 280 x 28', 'Brackets: concealed, six per run'],
      ['Terms', 'Half on order, half on fitting.', 'This quote holds for thirty days.'],
    ]) }] }, { flagged: true });
  add('sent', 2 * DAY + 2 * HOUR, { from: ME, to: [P.priya], subject: 'Re: Quote for the kitchen shelving', messageId: id('q2'), inReplyTo: id('q1'), references: [id('q1')],
    text: 'Thanks Priya. 220 is right for the upper run. Could the lower one come down to 260 so the kettle clears it?\n\nSam' });
  add('inbox', DAY + 4 * HOUR, { from: P.priya, to: [ME], subject: 'Re: Quote for the kitchen shelving', messageId: id('q3'), inReplyTo: id('q2'), references: [id('q1'), id('q2')],
    text: '260 is no trouble and the price is the same. I can fit on the 14th or the 21st. Which suits?\n\nPriya' }, { seen: false });

  // ── singles ──
  add('inbox', 40 * 60e3, { from: P.mum, to: [ME], subject: 'Sunday', messageId: id('mum1'),
    text: 'Are you still coming Sunday? Your father has bought far too much lamb. Bring the big dish back if you remember.\n\nLove, Mum x' }, { seen: false });
  add('inbox', 5 * HOUR, { from: P.rail, to: [ME], subject: 'Your tickets: Harbour Road to Castlebridge, 9 January', messageId: id('rail1'),
    // A letter with a width of its own, as booking mail has: 640px whatever the screen.
    html: '<div style="width:640px;font-family:Arial,sans-serif;color:#1c2733"><div style="background:#123a5c;color:#ffffff;padding:16px 24px;font-size:20px;font-weight:bold">Coastline Rail</div><div style="padding:16px 24px"><h2 style="margin:0 0 4px">Your booking is confirmed</h2><p style="margin:0 0 16px">Reference <b>CR7K2M</b></p><div style="width:592px;border:1px solid #c9d3dc"><div style="float:left;width:295px;padding:12px 16px;box-sizing:border-box;border-right:1px solid #c9d3dc"><b>Out, 9 January</b><br>Harbour Road 08:14 &rarr; Castlebridge 10:02<br>Coach C, seat 41 (window, table)</div><div style="float:left;width:295px;padding:12px 16px;box-sizing:border-box"><b>Return, 9 January</b><br>Castlebridge 17:35 &rarr; Harbour Road 19:21<br>Coach B, seat 12 (aisle)</div><div style="clear:both"></div></div><p style="color:#777;font-size:12px">Tickets are attached. Show them on your phone or print them.</p></div></div>',
    attachments: [{ filename: 'tickets-CR7K2M.pdf', contentType: 'application/pdf', content: pdf([['Coastline Rail', 'CR7K2M', 'Harbour Road 08:14 to Castlebridge 10:02', 'Coach C seat 41'], ['Return', 'Castlebridge 17:35 to Harbour Road 19:21', 'Coach B seat 12']]) }] });
  add('inbox', 9 * HOUR, { from: P.letter, to: [ME], subject: 'Issue 214: the last lighthouse keeper', messageId: id('nl1'), html: NEWSLETTER,
    headers: { 'List-Unsubscribe': '<https://longread.example.test/unsubscribe?u=8842>, <mailto:leave@longread.example.test?subject=unsubscribe>', 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' },
    text: 'The Sunday Long Read, issue 214. Five things worth an hour. 1. The last lighthouse keeper.' }, { seen: false });
  add('inbox', DAY + 1 * HOUR, { from: P.school, to: [ME], subject: 'Term dates and the winter concert', messageId: id('sch1'),
    text: 'Dear parents and carers,\n\nTerm ends on Friday the 18th at 1.30pm. The winter concert is on Wednesday the 16th at 6pm in the hall; each family may have three tickets. Please reply with the number you need by Monday.\n\nCostumes for Year 3 are plain dark trousers and a white top. No need to buy anything new.\n\nWith thanks,\nThe office, Hillcrest Primary' });
  add('inbox', 3 * DAY + 6 * HOUR, { from: P.school, to: [ME], subject: 'Winter concert: Thursday 17 December, 6pm', messageId: id('sch3'),
    text: 'Dear parents and carers,\n\nThe invitation to the winter concert is below. Doors open at 5.45pm. Please use the side gate.\n\nThe office, Hillcrest Primary',
    icalEvent: { method: 'REQUEST', filename: 'winter-concert.ics', content: CONCERT } });
  add('inbox', DAY + 7 * HOUR, { from: P.hardware, to: [ME], subject: 'Your receipt from Fenwick Hardware', messageId: id('fh1'), html: RECEIPT });
  add('inbox', 2 * DAY + 9 * HOUR, { from: P.marco, to: [ME], cc: [P.jo], subject: 'Minutes from Tuesday, and one question about the budget line for the new boiler that I could not answer on the night', messageId: id('min1'),
    text: 'Sam, Jo,\n\nMinutes attached as text below. The one thing I could not answer: did we agree the boiler comes out of this year or next?\n\n1. Apologies: none.\n2. Roof fund stands at 4,120.\n3. Boiler: two quotes in, third due Friday.\n4. Hall bookings up on last quarter.\n5. Next meeting the second Tuesday.\n\nMarco' });
  add('inbox', 3 * DAY, { from: P.vet, to: [ME], subject: 'Reminder: Biscuit is due a booster', messageId: id('vet1'),
    text: 'Hello,\n\nOur records show Biscuit is due a booster this month. You can book by replying to this message or by phone.\n\nMill Lane Vets' });
  add('inbox', 4 * DAY, { from: P.github, to: [ME], subject: '[plot-planner] Build failed on main (#318)', messageId: id('ci1'),
    text: 'Build #318 failed.\n\nStep: test\n  x planting calendar > frost dates for zone 8\n    expected "12 April" to equal "14 April"\n\n1 failed, 212 passed.' });
  add('inbox', 4 * DAY + 2 * HOUR, { from: P.github, to: [ME], subject: '[plot-planner] Build fixed on main (#319)', messageId: id('ci2'),
    text: 'Build #319 passed. 213 passed.' });
  add('inbox', 8 * DAY, { from: P.garden, to: [ME], subject: 'Plot inspections and the spring seed order', messageId: id('gar1'),
    text: 'Dear plot holders,\n\nInspections are the first weekend of next month. Paths clear, please, and water butts covered.\n\nThe seed order closes on the 20th. Last year we saved about a third by ordering together. The form is on the noticeboard and in the shed.\n\nThe Secretary' });
  add('inbox', 12 * DAY, { from: P.jo, to: [ME], subject: 'That book', messageId: id('jo1'),
    text: 'Finished it on the train. You were right about the ending and wrong about the middle. Coffee next week and I will explain at length.\n\nJo' }, { flagged: true });
  add('inbox', 20 * DAY, { from: P.power, to: [ME], subject: 'Your November statement is ready', messageId: id('pw1'),
    html: '<div style="font-family:Arial,sans-serif;background:#0b3d2e;color:#ffffff;padding:24px"><h2 style="margin:0">Brightside Energy</h2><p>Your November statement is ready. You used 312 kWh, 8% less than last November.</p><p><a href="https://brightside.example.test/account" style="color:#9fe3c1">View your statement</a></p><img src="https://cdn.brightside.example.test/footer.png" width="480" height="60" alt=""></div>' });
  add('inbox', 45 * DAY, { from: P.bank, to: [ME], subject: 'Your statement is available', messageId: id('bk1'),
    text: 'Your statement for the period ending 31 October is available in online banking. We will never ask for your password by email.' });
  add('inbox', 400 * DAY, { from: P.jo, to: [ME], subject: 'Photos from the coast path', messageId: id('old1'),
    text: 'Finally sorted these. The one at the stile is my favourite.\n\nJo',
    attachments: [{ filename: 'stile.png', content: png(800, 600, [70, 120, 170], [220, 230, 240]), contentType: 'image/png' }, { filename: 'route.gpx', content: Buffer.from('<gpx version="1.1"></gpx>'), contentType: 'application/gpx+xml' }] });
  // Enough older mail that the list scrolls and "all mail" has something to find.
  const fillers = [
    [P.garden, 'Working party, Saturday', 'Meet at the gate at ten. Gloves and a fork if you have one.'],
    [P.school, 'Book fair next week', 'The book fair runs Monday to Thursday after school in the library.'],
    [P.marco, 'Hall keys', 'I have left the spare set with Jo. The back door sticks; lift and push.'],
    [P.hardware, 'Your order is ready to collect', 'Order FH-19877 is ready at the trade counter.'],
    [P.ben, 'Staple gun', 'Found it. It was in the shed the whole time, under the felt offcuts.'],
    [P.rail, 'Changes to your journey', 'Engineering works on the coast line on Sunday. Check before you travel.'],
    [P.vet, 'Appointment confirmed', 'Biscuit, Thursday at 4.20pm with Dr Aldous.'],
    [P.priya, 'Samples', 'I have oak and ash offcuts if you would like to see them against the worktop.'],
    [P.bank, 'A new device signed in', 'A new device signed in to online banking. If this was you, do nothing.'],
    [P.jo, 'Tuesday?', 'Same place, half six? I will book.'],
  ];
  fillers.forEach(([from, subject, text], i) => add('inbox', (26 + i * 9) * DAY, { from, to: [ME], subject, messageId: id(`fill${i}`), text: `${text}\n` }));

  // ── other folders ──
  add('sent', 3 * DAY + 2 * HOUR, { from: ME, to: [P.school], subject: 'Re: Term dates and the winter concert', messageId: id('sch2'), text: 'Three tickets please, for Rivers in Year 3.\n\nSam' });
  add('sent', 13 * DAY, { from: ME, to: [P.jo], subject: 'Re: That book', messageId: id('jo2'), inReplyTo: id('jo1'), references: [id('jo1')], text: 'Wrong about the middle? Tuesday. Bring evidence.\n\nSam' });
  add('archive', 60 * DAY, { from: P.priya, to: [ME], subject: 'Invoice 1140, paid with thanks', messageId: id('arc1'), text: 'Received, thank you. Receipt below.\n\nInvoice 1140: 240.00, paid in full.' });
  add('archive', 75 * DAY, { from: P.dana, to: [ME], subject: 'Water butt', messageId: id('arc2'), text: 'The council are giving them away at the depot. I got two.\n\nDana' });
  add('archive', 90 * DAY, { from: P.rail, to: [ME], subject: 'Your tickets: Harbour Road to Lowfield, 2 October', messageId: id('arc3'), text: 'Reference LW3P9A. Harbour Road 07:48 to Lowfield 09:10.' });
  add('junk', 2 * DAY, { from: P.spam, to: [ME], subject: 'YOU HAVE WON!!! Claim within 24 hours', messageId: id('sp1'),
    html: '<body style="background:#ffff00"><h1 style="color:#ff0000">CONGRATULATIONS</h1><p>Click <a href="http://lucky-draw.example.test/claim?id=991">HERE</a> to claim your prize.</p><img src="http://lucky-draw.example.test/p.gif"><script>alert(1)</script></body>' }, { seen: false });
  add('junk', 6 * DAY, { from: who('Account Team', 'security@n0rthgate-bank.example.test'), to: [ME], subject: 'Urgent: verify your account', messageId: id('sp2'),
    text: 'Your account will be closed. Verify at http://n0rthgate-bank.example.test/verify' }, { seen: false });
  add('trash', 7 * DAY, { from: P.power, to: [ME], subject: 'Switch and save this winter', messageId: id('tr1'), text: 'Fix your price until March. Terms apply.' });
  add('trash', 15 * DAY, { from: P.hardware, to: [ME], subject: 'Weekend offers at Fenwick', messageId: id('tr2'), text: 'Twenty percent off paint and brushes this weekend only.' });
  add('drafts', 2 * HOUR, { from: ME, to: [P.marco], subject: 'Boiler: this year, I think', messageId: id('dr1'), text: 'Marco,\n\nMy notes say this year, out of the roof fund, with the balance' });
  return out;
}

/** The folders of the demo mailbox, as the mail server would list them. */
export const FOLDERS = [
  { key: 'inbox', path: 'INBOX', name: 'INBOX', specialUse: '\\Inbox' },
  { key: 'drafts', path: 'Drafts', name: 'Drafts', specialUse: '\\Drafts' },
  { key: 'sent', path: 'Sent', name: 'Sent', specialUse: '\\Sent' },
  { key: 'archive', path: 'Archive', name: 'Archive', specialUse: '\\Archive' },
  { key: 'junk', path: 'Spam', name: 'Spam', specialUse: '\\Junk' },
  { key: 'trash', path: 'Trash', name: 'Trash', specialUse: '\\Trash' },
  { key: 'receipts', path: 'Receipts', name: 'Receipts', specialUse: null },
];

/**
 * Build every letter as raw MIME: [{ folder (path), raw, at, seen, flagged }].
 * @param {number} [now]
 */
export async function demoLetters(now = Date.now()) {
  const pathOf = Object.fromEntries(FOLDERS.map((f) => [f.key, f.path]));
  const out = [];
  for (const item of plan(now)) {
    const raw = await new MailComposer({ ...item.mail, date: new Date(item.at) }).compile().build();
    out.push({ folder: pathOf[item.folder], raw, at: item.at, seen: item.seen, flagged: item.flagged });
  }
  return out;
}
