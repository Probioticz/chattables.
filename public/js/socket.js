export function createSocket({ onEvent, onStatus }) {
  let socket = null;
  let retry = 0;
  let closed = false;
  let reconnectTimer = null;
  let pingTimer = null;

  function schedule() {
    if (closed) return;
    const delay = Math.min(15000, 600 * 2 ** retry);
    retry += 1;
    onStatus?.('connecting');
    reconnectTimer = setTimeout(open, delay);
  }

  function open() {
    if (closed) return;
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    try {
      socket = new WebSocket(`${proto}://${location.host}/ws`);
    } catch {
      schedule();
      return;
    }
    socket.addEventListener('open', () => {
      retry = 0;
      onStatus?.('online');
      clearInterval(pingTimer);
      pingTimer = setInterval(() => {
        if (socket?.readyState === 1) socket.send(JSON.stringify({ op: 'ping' }));
      }, 25000);
    });
    socket.addEventListener('message', (event) => {
      let payload;
      try { payload = JSON.parse(event.data); } catch { return; }
      onEvent?.(payload);
    });
    socket.addEventListener('close', () => {
      clearInterval(pingTimer);
      onStatus?.('offline');
      socket = null;
      schedule();
    });
    socket.addEventListener('error', () => {});
  }

  open();

  return {
    send(payload) {
      if (socket?.readyState === 1) {
        socket.send(JSON.stringify(payload));
        return true;
      }
      return false;
    },
    close() {
      closed = true;
      clearTimeout(reconnectTimer);
      clearInterval(pingTimer);
      socket?.close();
      socket = null;
    },
    get state() { return socket?.readyState ?? 3; },
  };
}
