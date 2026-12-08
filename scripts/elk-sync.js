// Run ELK's local dispatcher directly: no Worker, timer, DOM, or global writes.
import FakeWorker from 'elkjs/lib/elk-worker.min.js';

let worker;
function dispatch(target, message) {
  let reply;
  target.onmessage = ({ data }) => { reply = data; };
  target.postMessage({ id: 1, ...message });
  if (!reply) throw new Error('ELK did not answer synchronously');
  if (reply.error) throw reply.error;
  return reply.data;
}

export function elkLayoutSync(graph) {
  if (!worker) {
    const local = new FakeWorker();
    dispatch(local, { cmd: 'register', algorithms: ['layered'] });
    worker = local;
  }
  return dispatch(worker, { cmd: 'layout', graph });
}
