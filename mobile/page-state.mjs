// After a failed Android test: asks the test app's own page what it shows. Prints words, never storage or addresses with a sign-in.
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
const state = await ask(1, 'Runtime.evaluate', { returnByValue: true, expression: `({
  path: location.pathname, visible: document.visibilityState, focused: document.hasFocus(),
  inert: document.querySelectorAll('[inert]').length, hidden: document.querySelectorAll('[aria-hidden=true]').length,
  size: [innerWidth, innerHeight], root: document.getElementById('root')?.getBoundingClientRect().height,
  words: document.body.innerText.slice(0, 600), browser: navigator.userAgent,
})` });
console.log(JSON.stringify(state.result?.value ?? state, null, 1));
const { nodes = [] } = await ask(2, 'Accessibility.getFullAXTree') ?? {};
console.log('Readable names:', nodes.filter(node => !node.ignored && node.name?.value).length);
socket.close();
