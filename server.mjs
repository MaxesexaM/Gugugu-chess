import { createServer } from 'node:http';
import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { Chess } from './public/chess.mjs';
import { matchPath, matchPlayer } from './matchmaking.mjs';

const rooms = new Map();
const ttl = 24 * 60 * 60 * 1000;
const identify = () => randomBytes(24).toString('hex');
const files = new Map([
  ['/',['index.html','text/html']], ['/style.css',['style.css','text/css']],
  ...['app','chess','threats'].map(name => ['/'+name+'.mjs',[name+'.mjs','text/javascript']]),
  ['/chess-LICENSE.txt',['chess-LICENSE.txt','text/plain']],
]);

function send(res, status, data, type = 'application/json') {
  res.writeHead(status, {'Content-Type':type+'; charset=utf-8','Cache-Control':'no-store'});
  res.end(type === 'application/json' ? JSON.stringify(data) : data);
}

async function input(req) {
  let body = '';
  for await (const chunk of req) {
    body += chunk;
    if (body.length > 4096) throw new Error('请求过长');
  }
  return JSON.parse(body);
}

function roomView(room, code, token, includeToken = false) {
  const color = token === room.w ? 'w' : 'b';
  return {code,color,ready:Boolean(room.b),opponentLeft:Boolean(room.left?.['w' === color ? 'b' : 'w']),moves:room.moves,revision:room.revision,undo:room.undo,...(includeToken ? {token} : {})};
}

const queue = {waiting:null,ready:{}};

function createRoom(matched = false) {
  for (const [code,room] of rooms) if (Date.now() - room.active > ttl) rooms.delete(code);
  if (rooms.size >= 1000) throw new Error('房间已满，请稍后重试。');
  let code;
  do { code = randomBytes(4).toString('hex').toUpperCase(); } while (rooms.has(code));
  const room = { w:identify(),b:matched ? identify() : null,chess:new Chess(),moves:[],revision:0,undo:null,active:Date.now() };
  rooms.set(code,room);
  return {room,code};
}

export const server = createServer(async (req,res) => {
  try {
    const path = new URL(req.url,'http://localhost').pathname;
    if (req.method === 'GET' && files.has(path)) {
      const [file,type] = files.get(path);
      return send(res,200,await readFile(new URL('./public/'+file,import.meta.url)),type);
    }
    if (req.method === 'POST' && path === '/api/rooms') {
      try {
        const {room,code} = createRoom();
        return send(res,201,roomView(room,code,room.w,true));
      } catch (error) { return send(res,503,{error:error.message}); }
    }
    const ticket = matchPath.exec(path)?.[1];
    if (ticket && ['POST','DELETE'].includes(req.method)) {
      try {
        const result = await matchPlayer(queue,ticket,req.method,() => {
          const {room,code} = createRoom(true);
          return [roomView(room,code,room.w,true),roomView(room,code,room.b,true)];
        });
        return send(res,200,result);
      } catch (error) { return send(res,503,{error:error.message}); }
    }
    const match = path.match(/^\/api\/rooms\/([A-F0-9]{8})(?:\/(join|move|undo|undo-response|leave))?$/);
    if (!match) return send(res,404,{error:'找不到此页面或房间。'});
    const [,code,action] = match;
    const room = rooms.get(code);
    if (!room || Date.now() - room.active > ttl) return send(res,404,{error:'房间不存在或已过期。'});
    if (req.method === 'POST' && action === 'join') {
      if (room.left?.w) return send(res,404,{error:'房间不存在或已过期。'});
      if (room.b) return send(res,409,{error:'这个房间已有两名玩家。'});
      room.b = identify();
      room.revision++;
      room.active = Date.now();
      return send(res,200,roomView(room,code,room.b,true));
    }
    const token = req.headers.authorization?.slice(7);
    if (!token || (token !== room.w && token !== room.b)) return send(res,403,{error:'你尚未加入此房间。'});
    if (req.method === 'GET' && !action) return send(res,200,roomView(room,code,token));
    if (req.method === 'POST' && action === 'leave') {
      const color = token === room.w ? 'w' : 'b';
      room.left ??= {};
      if (!room.left[color]) {
        room.left[color] = true;
        room.revision++;
        room.active = Date.now();
      }
      return send(res,200,{left:true});
    }
    if (room.left?.w || room.left?.b) return send(res,409,{error:'对局已结束。'});
    if (req.method === 'POST' && (action === 'undo' || action === 'undo-response')) {
      const {revision,accept} = await input(req);
      const color = token === room.w ? 'w' : 'b';
      if (!room.b || !room.moves.length || revision !== room.revision) {
        return send(res,409,{error:'棋局已变化，请稍后重试。'});
      }
      if (action === 'undo') {
        if (room.undo) return send(res,409,{error:'已有待处理的悔棋请求。'});
        room.undo = {color};
      } else {
        if (!room.undo || room.undo.color === color || typeof accept !== 'boolean') {
          return send(res,409,{error:'没有可处理的悔棋请求。'});
        }
        if (accept) {
          room.chess.undo();
          room.moves.pop();
        }
        room.undo = null;
      }
      room.revision++;
      room.active = Date.now();
      return send(res,200,roomView(room,code,token));
    }
    if (req.method === 'POST' && action === 'move') {
      const {from,to,promotion,revision} = await input(req);
      if (!room.b || room[token === room.w ? 'w' : 'b'] !== room[room.chess.turn()] ||
          room.chess.isGameOver() || room.undo || revision !== room.revision) {
        return send(res,409,{error:'当前不能走棋，请等待对手或刷新棋局。'});
      }
      if (typeof from !== 'string' || typeof to !== 'string' || !/^[a-h][1-8]$/.test(from) ||
          !/^[a-h][1-8]$/.test(to) || (promotion !== undefined && !['q','r','b','n'].includes(promotion))) {
        return send(res,400,{error:'无法识别这一步。'});
      }
      try { room.chess.move({from,to,promotion}); }
      catch { return send(res,400,{error:'这一步不符合国际象棋规则。'}); }
      room.moves.push({from,to,promotion});
      room.revision++;
      room.active = Date.now();
      return send(res,200,roomView(room,code,token));
    }
    return send(res,405,{error:'不支持此操作。'});
  } catch {
    if (!res.headersSent) send(res,400,{error:'无法处理请求。'});
  }
});

server.listen(Number(process.env.PORT ?? 4173),process.env.HOST ?? '127.0.0.1',() => {
  console.log('咕咕咕象棋：http://'+server.address().address+':'+server.address().port);
});
