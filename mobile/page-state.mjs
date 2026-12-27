// Asks the Android test app's own page what it shows. Prints words, never storage or addresses with a sign-in.
// With words behind it, waits up to a minute until the page shows them and nothing is locked: node page-state.mjs 'Your money'
import { execFileSync } from 'node:child_process';

const adb = (...args) => execFileSync('adb', args, { encoding: 'utf8' }).trim();
const pid = adb('shell', 'pidof', 'com.alprax.app').split(' ')[0];
adb('forward', 'tcp:9333', `localabstract:webview_devtools_remote_${pid}`);
const pages = await (await fetch('http://127.0.0.1:9333/json')).json();
const socket = new WebSocket(pages.find(page => page.type === 'page').webSocketDebuggerUrl);
await new Promise((open, fail) => { socket.onopen = open; socket.onerror = fail; });
const ask = (id, method, params = {}) => new Promise(done => {
  socket.addEventListener('message', ({ data }) => { const answer = JSON.parse(data); if (answer.id === id) done(answer.result); });
  socket.send(JSON.stringify({ id, method, params }));
});
const wanted = process.argv[2];
let id = 0;
const look = async () => (await ask(++id, 'Runtime.evaluate', { returnByValue: true, expression: `({
  path: location.pathname, visible: document.visibilityState, focused: document.hasFocus(),
  inert: document.querySelectorAll('[inert]').length, hidden: document.querySelectorAll('[aria-hidden=true]').length,
  size: [innerWidth, innerHeight], root: document.getElementById('root')?.getBoundingClientRect().height,
  words: document.body.innerText.slice(0, 600), browser: navigator.userAgent,
})` }))?.result?.value;
const right = page => !!page && page.visible === 'visible' && page.inert === 0 && page.words.split('\n').includes(wanted);
let page = await look();
for (let tries = 0; wanted && !right(page) && tries < 60; tries++) {
  await new Promise(done => setTimeout(done, 1000));
  page = await look();
}
console.log(JSON.stringify(page, null, 1));
const { nodes = [] } = await ask(++id, 'Accessibility.getFullAXTree') ?? {};
console.log('Readable names:', nodes.filter(node => !node.ignored && node.name?.value).length);
socket.close();
if (wanted && !right(page)) { console.error(`The page doesn't show "${wanted}"`); process.exit(1); }
