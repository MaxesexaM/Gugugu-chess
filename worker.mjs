import { Chess } from './public/chess.mjs';
import { matchPath, matchPlayer } from './matchmaking.mjs';

const ttl = 86_400_000;
const randomHex = size => Array.from(crypto.getRandomValues(new Uint8Array(size)), n => n.toString(16).padStart(2,'0')).join('');
const identify = () => randomHex(24);
const reply = (status,body) => Response.json(body,{status,headers:{'Cache-Control':'no-store'}});

function roomView(room, code, token, includeToken = false) {
  const color = token === room.w ? 'w' : 'b';
  return {code,color,ready:Boolean(room.b),opponentLeft:Boolean(room.left?.['w' === color ? 'b' : 'w']),moves:room.moves,revision:room.revision,undo:room.undo,...(includeToken ? {token} : {})};
}

export class ChessRoom {
  constructor(state,env) {
    this.state = state;
    this.storage = state.storage;
    this.env = env;
  }

  async fetch(request) {
    const ticket = matchPath.exec(new URL(request.url).pathname)?.[1];
    if (ticket) {
      return this.state.blockConcurrencyWhile(async () => {
        try {
          const queue = await this.storage.get('matchmaking') ?? {waiting:null,ready:{}};
          const result = await matchPlayer(queue,ticket,request.method,async () => {
            const response = await createRoom(this.env,request.url,'create-pair');
            if (!response.ok) throw Error('暂时无法创建房间。');
            return response.json();
          });
          await this.storage.put('matchmaking',queue);
          return reply(200,result);
        } catch { return reply(503,{error:'暂时无法创建房间。'}); }
      });
    }
    const [code,action] = new URL(request.url).pathname.split('/').slice(3);
    let body;
    if (request.method === 'POST' && ['move','undo','undo-response'].includes(action)) {
      try {
        const raw = await request.text();
        if (raw.length > 4096) return reply(413,{error:'请求过长。'});
        body = JSON.parse(raw);
        if (!body || typeof body !== 'object') throw new Error('Invalid input');
      } catch { return reply(400,{error:'无法处理请求。'}); }
    }
    return this.storage.transaction(async tx => {
      const saved = await tx.get('room');
      if (['create','create-pair'].includes(action) && request.method === 'POST') {
        if (saved && Date.now() - saved.active <= ttl) return reply(409,{error:'房间码已占用。'});
        const room = {w:identify(),b:action === 'create-pair' ? identify() : null,moves:[],revision:0,undo:null,active:Date.now()};
        await tx.put('room',room);
        const host = roomView(room,code,room.w,true);
        return reply(201,room.b ? [host,roomView(room,code,room.b,true)] : host);
      }
      if (!saved || Date.now() - saved.active > ttl) return reply(404,{error:'房间不存在或已过期。'});
      const room = {...saved,chess:new Chess()};
      if (body && action === 'move') for (const move of room.moves) room.chess.move(move);
      const response = this.act(room,code,action,request,body);
      if (room.revision !== saved.revision) {
        const {chess,...persisted} = room;
        await tx.put('room',persisted);
      }
      return response;
    });
  }

  act(room,code,action,request,body) {
    if (request.method === 'POST' && action === 'join') {
      if (room.left?.w) return reply(404,{error:'房间不存在或已过期。'});
      if (room.b) return reply(409,{error:'这个房间已有两名玩家。'});
      room.b = identify();
      room.revision++;
      room.active = Date.now();
      return reply(200,roomView(room,code,room.b,true));
    }
    const token = request.headers.get('authorization')?.match(/^Bearer (.+)$/)?.[1];
    if (!token || (token !== room.w && token !== room.b)) return reply(403,{error:'你尚未加入此房间。'});
    if (request.method === 'GET' && !action) return reply(200,roomView(room,code,token));
    if (request.method === 'POST' && action === 'leave') {
      const color = token === room.w ? 'w' : 'b';
      room.left ??= {};
      if (!room.left[color]) {
        room.left[color] = true;
        room.revision++;
        room.active = Date.now();
      }
      return reply(200,{left:true});
    }
    if (room.left?.w || room.left?.b) return reply(409,{error:'对局已结束。'});
    if (request.method === 'POST' && (action === 'undo' || action === 'undo-response')) {
      const {revision,accept} = body;
      const color = token === room.w ? 'w' : 'b';
      if (!room.b || !room.moves.length || revision !== room.revision) {
        return reply(409,{error:'棋局已变化，请稍后重试。'});
      }
      if (action === 'undo') {
        if (room.undo) return reply(409,{error:'已有待处理的悔棋请求。'});
        room.undo = {color};
      } else {
        if (!room.undo || room.undo.color === color || typeof accept !== 'boolean') {
          return reply(409,{error:'没有可处理的悔棋请求。'});
        }
        if (accept) {
          room.moves.pop();
        }
        room.undo = null;
      }
      room.revision++;
      room.active = Date.now();
      return reply(200,roomView(room,code,token));
    }
    if (request.method === 'POST' && action === 'move') {
      const {from,to,promotion,revision} = body;
      if (!room.b || room[token === room.w ? 'w' : 'b'] !== room[room.chess.turn()] ||
          room.chess.isGameOver() || room.undo || revision !== room.revision) {
        return reply(409,{error:'当前不能走棋，请等待对手或刷新棋局。'});
      }
      if (typeof from !== 'string' || typeof to !== 'string' || !/^[a-h][1-8]$/.test(from) ||
          !/^[a-h][1-8]$/.test(to) || (promotion !== undefined && !['q','r','b','n'].includes(promotion))) {
        return reply(400,{error:'无法识别这一步。'});
      }
      try { room.chess.move({from,to,promotion}); }
      catch { return reply(400,{error:'这一步不符合国际象棋规则。'}); }
      room.moves.push({from,to,promotion});
      room.revision++;
      room.active = Date.now();
      return reply(200,roomView(room,code,token));
    }
    return reply(405,{error:'不支持此操作。'});
  }
}

async function createRoom(env,url,action) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const code = randomHex(4).toUpperCase();
    const target = new URL('/api/rooms/'+code+'/'+action,url);
    const response = await env.ROOMS.getByName(code).fetch(target.toString(),{method:'POST'});
    if (response.status !== 409) return response;
  }
  return reply(503,{error:'暂时无法创建房间。'});
}

export default {
  async fetch(request,env) {
    const path = new URL(request.url).pathname;
    if (path === '/api/rooms' && request.method === 'POST') return createRoom(env,request.url,'create');
    if (matchPath.test(path) && ['POST','DELETE'].includes(request.method)) {
      return env.ROOMS.getByName('matchmaking').fetch(request);
    }
    if (!path.startsWith('/api/')) return env.ASSETS.fetch(request);
    const match = /^\/api\/rooms\/([A-F0-9]{8})(?:\/(join|move|undo|undo-response|leave))?$/.exec(path);
    return match ? env.ROOMS.getByName(match[1]).fetch(request) : reply(404,{error:'找不到房间。'});
  }
};
