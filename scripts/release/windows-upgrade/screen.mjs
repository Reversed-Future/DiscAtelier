// Read the installed app's visible WebView2 content on the disposable VM.
import { setTimeout as delay } from 'node:timers/promises';
const expected = process.argv[2];
const deadline = Date.now() + 80000;
let last = '';
while (Date.now() < deadline) {
  let socket;
  try {
    const pages = await (await fetch('http://127.0.0.1:9327/json/list')).json();
    const page = pages.find(p => p.type === 'page' && p.url.includes('tauri.localhost'));
    if (!page) { last = pages.map(p => p.url.slice(0, 90)).join(', '); continue; }
    socket = new WebSocket(page.webSocketDebuggerUrl);
    const screen = await new Promise((resolve, reject) => {
      socket.onopen = () => socket.send(JSON.stringify({
        id: 1, method: 'Runtime.evaluate', params: {
          expression: 'JSON.stringify([document.querySelectorAll(".categories button").length,document.body.innerText])',
          returnByValue: true
        }
      }));
      socket.onerror = () => reject(Error('WebView2 unavailable'));
      socket.onmessage = ({ data }) => {
        const frame = JSON.parse(data);
        if (frame.id === 1) resolve(frame.result?.result?.value);
      };
    });
    const [categories, text] = JSON.parse(screen);
    last = text.slice(0, 250);
    const error = text.includes('数据库迁移校验失败');
    if (expected === 'migration-error' ? error :
        !error && categories >= 2 && (expected === 'home' || text.includes('UpgradeSample'))) {
      console.log('Verified screen:', expected);
      process.exit(0);
    }
  } catch (err) { last = String(err); }
  finally { socket?.close(); await delay(750); }
}
throw Error('Expected ' + expected + ', saw ' + last);
