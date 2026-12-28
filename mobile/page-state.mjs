// Asks the Android test app's own page what it shows. Prints words, never storage or addresses with a sign-in.
// With words behind it, waits up to a minute until the page shows them and nothing is locked: node page-state.mjs 'Your money'
import { execFileSync } from 'node:child_process';

const adb = (...args) => execFileSync('adb', args, { encoding: 'utf8' }).trim();
let id = 0;
let socket;
let app;
const running = () => { try { return adb('shell', 'pidof', 'com.alprax.app').split(' ')[0]; } catch { return ''; } };
/** The connection can close while the phone's own window goes away, so each question can start a new one. */
async function connect() {
  const pid = running();
  app ??= pid || undefined;
  // Asking again must never hide an app that crashed and started anew.
  if (pid !== app) {
    console.error('The app stopped while it was open');
    console.error(adb('shell', 'dumpsys activity exit-info com.alprax.app | grep -E "timestamp|reason|description" | head -3'));
    process.exit(1);
  }
  adb('forward', 'tcp:9333', `localabstract:webview_devtools_remote_${pid}`);
  const pages = await (await fetch('http://127.0.0.1:9333/json', { signal: AbortSignal.timeout(10_000) })).json();
  socket = new WebSocket(pages.find(page => page.type === 'page').webSocketDebuggerUrl);
  await new Promise((open, fail) => { socket.onopen = open; socket.onerror = fail; socket.onclose = fail; });
}
function question(method, params) {
  return new Promise((done, fail) => {
    const mine = ++id;
    const timer = setTimeout(() => fail(new Error('No answer')), 10_000);
    socket.onclose = () => { clearTimeout(timer); fail(new Error('Connection closed')); };
    socket.onmessage = ({ data }) => {
      const answer = JSON.parse(data);
      if (answer.id === mine) { clearTimeout(timer); done(answer.result); }
    };
    socket.send(JSON.stringify({ id: mine, method, params }));
  });
}
async function ask(method, params = {}) {
  for (let tries = 1; ; tries++) {
    try {
      if (socket?.readyState !== WebSocket.OPEN) await connect();
      return await question(method, params);
    } catch (reason) {
      console.log(`Page not reached: ${reason?.message ?? reason?.type}`);
      socket?.close();
      socket = undefined;
      if (tries === 5) throw new Error('The page can not be reached');
      await new Promise(done => setTimeout(done, 1000));
    }
  }
}
const wanted = process.argv[2];
const aboveKeyboard = process.argv[3] === 'above-keyboard';
const look = async () => (await ask('Runtime.evaluate', { returnByValue: true, expression: `({
  path: location.pathname, visible: document.visibilityState, focused: document.hasFocus(),
  inert: document.querySelectorAll('[inert]').length, hidden: document.querySelectorAll('[aria-hidden=true]').length,
  size: [innerWidth, innerHeight], root: document.getElementById('root')?.getBoundingClientRect().height,
  keys: document.documentElement.dataset.keys ?? 'closed', seen: [visualViewport.offsetTop, visualViewport.height],
  button: (box => box && [box.top, box.bottom])([...document.querySelectorAll('button')]
    .find(button => button.innerText.trim() === ${JSON.stringify(wanted ?? '')})?.getBoundingClientRect()),
  words: document.body.innerText.slice(0, 600), browser: navigator.userAgent,
})` }))?.result?.value;
const right = page => !!page && page.visible === 'visible' && page.inert === 0 && page.words.split('\n').includes(wanted)
  && (!aboveKeyboard || (page.keys !== 'closed' && !!page.button
    && page.button[0] >= page.seen[0] && page.button[1] <= page.seen[0] + page.seen[1]));
let page = await look();
for (let tries = 0; wanted && !right(page) && tries < 60; tries++) {
  await new Promise(done => setTimeout(done, 1000));
  page = await look();
}
console.log(JSON.stringify(page, null, 1));
// Only after a failure: asking for this can change what the phone's own readers get.
const { nodes = [] } = (right(page) ? null : await ask('Accessibility.getFullAXTree')) ?? {};
if (!right(page)) console.log('Readable names:', nodes.filter(node => !node.ignored && node.name?.value).length);
socket?.close();
if (wanted && !right(page)) { console.error(`The page doesn't show "${wanted}"${aboveKeyboard ? ' above the open keyboard' : ''}`); process.exit(1); }
