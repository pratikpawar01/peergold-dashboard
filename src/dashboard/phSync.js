// Only the newest refresh may update the screen.
export function createLatestLoader() {
  let seq = 0;
  let running = null;
  return function load(force, fetcher, apply) {
    if (!force && running) return running;
    const mine = ++seq;
    const task = (async () => {
      const data = await fetcher();
      if (mine === seq) { apply(data); return data; }
      return running; // superseded: wait for the newer refresh
    })();
    running = task;
    const clear = () => { if (running === task) running = null; };
    task.then(clear, clear);
    return task;
  };
}

// Retry a refresh a few times; returns false if the server state is still unknown.
export async function syncWithRetry(refresh, delays = [0, 2000, 5000], wait = (ms) => new Promise((r) => setTimeout(r, ms))) {
  for (const delay of delays) {
    if (delay) await wait(delay);
    try { await refresh(); return true; } catch { /* try again */ }
  }
  return false;
}
