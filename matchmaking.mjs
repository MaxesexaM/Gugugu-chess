export const matchPath = /^\/api\/rooms\/match\/([a-f0-9]{32})$/;

export async function matchPlayer(queue, ticket, method, makePair) {
  const now = Date.now();
  queue.ready = Object.fromEntries(Object.entries(queue.ready).filter(([, entry]) => entry.expires > now));
  if (queue.waiting?.expires <= now) queue.waiting = null;
  if (method === 'DELETE') {
    if (queue.waiting?.ticket === ticket) queue.waiting = null;
    delete queue.ready[ticket];
    return {cancelled:true};
  }
  if (queue.ready[ticket]) return queue.ready[ticket].room;
  if (!queue.waiting || queue.waiting.ticket === ticket) {
    queue.waiting = {ticket,expires:now+12_000};
    return {waiting:true};
  }
  const first = queue.waiting.ticket;
  const [host,guest] = await makePair();
  queue.waiting = null;
  queue.ready[first] = {room:host,expires:Date.now()+60_000};
  queue.ready[ticket] = {room:guest,expires:Date.now()+60_000};
  return guest;
}
