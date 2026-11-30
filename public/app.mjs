import { Chess } from './chess.mjs';
import { threatMap } from './threats.mjs';

const $ = id => document.getElementById(id);
const names = {w:'浅粉方',b:'深蓝方'};
const pieceNames = {p:'兵',n:'马',b:'象',r:'车',q:'后',k:'王'};
const inks = {w:'var(--rose-ink)',b:'var(--blue-ink)'};
let chess = new Chess();
let selected = null;
let room = null;
let busy = false;
let polling = false;
let synchronized = true;
let lastMove = null;
let moveCount = 0;
let reviewPly = null;
let resultShown = false;

async function api(path, method = 'GET', payload) {
  const headers = {};
  if (room?.token) headers.Authorization = 'Bearer '+room.token;
  if (payload) headers['Content-Type'] = 'application/json';
  const res = await fetch('/api/rooms'+path,{method,headers,body:JSON.stringify(payload)});
  const result = await res.json();
  if (!res.ok) throw new Error(result.error);
  return result;
}

function sync(state) {
  if (room && state.revision < room.revision) return;
  if (!room || JSON.stringify(state.moves) !== JSON.stringify(room.moves)) {
    const extendsHistory = room && state.moves.length > moveCount &&
      JSON.stringify(state.moves.slice(0,moveCount)) === JSON.stringify(room.moves);
    if (!extendsHistory) {
      chess = new Chess();
      moveCount = 0;
      lastMove = null;
    }
    for (const move of state.moves.slice(moveCount)) lastMove = chess.move(move);
    moveCount = state.moves.length;
    selected = null;
  }
  room = {...room,...state};
}

async function poll() {
  if (!room || polling || busy) return;
  polling = true;
  try {
    const state = await api('/'+room.code);
    const changed = state.revision > room.revision || !synchronized;
    sync(state);
    synchronized = true;
    if (changed) {
      $('error').textContent = '';
      render();
    }
  } catch (error) {
    synchronized = false;
    $('error').textContent = error.message+' 正在重试同步。';
    render();
  } finally { polling = false; }
}

function start(state = null) {
  chess = new Chess();
  room = null;
  selected = null;
  lastMove = null;
  moveCount = 0;
  synchronized = true;
  reviewPly = null;
  resultShown = false;
  if (state) sync(state);
  $('home').hidden = true;
  $('play').hidden = false;
  $('restart').hidden = Boolean(room);
  render();
}

function status() {
  if (room && !synchronized) return '正在重新连接';
  if (room && !room.ready) return '等待对手加入';
  const outcome = gameResult(chess);
  if (outcome) return [outcome.title,outcome.reason].filter(Boolean).join(' · ');
  return names[chess.turn()]+'走棋'+(chess.isCheck() ? ' · 将军' : '');
}

function gameResult(game) {
  if (game.isCheckmate()) return {title:game.turn() === 'w' ? '蓝方胜' : '粉方胜',reason:'将杀'};
  if (game.isStalemate()) return {title:'逼和'};
  if (game.isDraw()) return {title:'和棋'};
  return null;
}

function reviewPosition(history, ply) {
  return new Chess(ply === 0 ? history[0].before : history[ply-1].after);
}

function render() {
  const history = chess.history({verbose:true});
  if (reviewPly !== null && reviewPly > history.length) reviewPly = null;
  const position = reviewPly === null ? chess : reviewPosition(history,reviewPly);
  const displayedMove = reviewPly === null ? lastMove : history[reviewPly-1];
  const model = position.board();
  const checked = position.isCheck();
  const control = threatMap(model,{opening:!displayedMove});
  const visible = {w:$('pink').checked,b:$('blue').checked};
  const contested = [];
  const flip = room?.color === 'b';
  const allowed = reviewPly === null && !chess.isGameOver() && (!room || (room.ready && !room.undo && synchronized && room.color === chess.turn()));
  const legal = selected && allowed ? chess.moves({square:selected,verbose:true}) : [];
  const board = $('board');
  const focused = document.activeElement?.dataset.square;
  const cells = document.createDocumentFragment();
  for (let row = 0; row < 8; row++) {
    for (let col = 0; col < 8; col++) {
      const x = flip ? 7-col : col;
      const y = flip ? 7-row : row;
      const square = 'abcdefgh'[x]+(8-y);
      const piece = model[y][x];
      const {w,b} = control[y][x];
      const pinkControls = w.length > 0 || piece?.color === 'w';
      const blueControls = b.length > 0 || piece?.color === 'b';
      const disputed = pinkControls && blueControls;
      const owner = piece?.color ?? (disputed ? null : w.length ? 'w' : b.length ? 'b' : null);
      if (disputed) contested.push(...w, ...b);
      const cell = document.createElement('button');
      cell.className = 'cell'+((x+y)%2 ? ' dark' : '')+(selected === square ? ' selected' : '')+
        (displayedMove && [displayedMove.from,displayedMove.to].includes(square) ? ' last' : '')+
        (legal.some(move => move.to === square) ? ' legal' : '');
      if (owner && visible[owner]) cell.classList.add('control-'+owner);
      if (piece?.type === 'k' && piece.color === position.turn() && checked) cell.classList.add('in-check');
      cell.dataset.square = square;
      cell.setAttribute('aria-label',square+(piece ? ' '+names[piece.color]+pieceNames[piece.type] : ' 空格')+
        (disputed ? '，双方争夺' : owner && !piece ? '，'+names[owner]+'控制' : ''));
      cell.setAttribute('aria-pressed',String(square === selected));
      if (piece) {
        cell.append(pieceIcon(piece.type,piece.color));
      }
      if (row === 7 || col === 0) {
        for (const [side,text] of [['file',row === 7 && square[0]],['rank',col === 0 && square[1]]]) {
          if (!text) continue;
          const label = document.createElement('small');
          label.className = 'coord '+side;
          label.setAttribute('aria-hidden','true');
          label.textContent = text;
          cell.append(label);
        }
      }
      cells.append(cell);
    }
  }
  board.replaceChildren(cells,overlay(contested,flip,visible));
  if (focused) board.querySelector('[data-square="'+focused+'"]')?.focus({preventScroll:true});
  $('mode').textContent = room ? '房间联机 · 你是'+names[room.color] : '本地双人';
  $('room').textContent = room ? '房间码：'+room.code : '';
  $('status').textContent = reviewPly === null ? status() : '回看 · 第 '+reviewPly+' 步';
  const incoming = room?.undo && room.undo.color !== room.color;
  $('undo').disabled = reviewPly !== null || !history.length || Boolean(room && (!room.ready || !synchronized || room.undo));
  $('undoPrompt').hidden = !room?.undo;
  $('undoText').textContent = incoming ? '对方请求撤回上一步，你同意吗？' : '已请求悔棋，等待对方回应。';
  $('undoChoices').hidden = !incoming;
  renderHistory(history);
  const outcome = gameResult(chess);
  if (!outcome) resultShown = false;
  if (outcome && !resultShown && reviewPly === null && !$('promotion').open) {
    $('resultTitle').textContent = outcome.title;
    $('resultReason').textContent = outcome.reason ?? '';
    $('resultReason').hidden = !outcome.reason;
    $('result').showModal();
    resultShown = true;
  }
}

function renderHistory(history) {
  const rows = [];
  for (let i = 0; i < history.length; i += 2) {
    const row = document.createElement('tr');
    const index = row.insertCell();
    index.textContent = String(i/2+1);
    for (let j = i; j < i+2; j++) {
      const cell = row.insertCell();
      if (!history[j]) continue;
      const button = document.createElement('button');
      button.dataset.ply = String(j+1);
      button.textContent = history[j].san;
      button.setAttribute('aria-pressed',String(reviewPly === j+1));
      cell.append(button);
    }
    rows.push(row);
  }
  const scroll = $('moves').closest('.move-scroll');
  const top = scroll.scrollTop;
  $('moves').replaceChildren(...rows);
  scroll.scrollTop = reviewPly === null ? scroll.scrollHeight : top;
  $('live').hidden = reviewPly === null;
}

$('moves').onclick = event => {
  const button = event.target.closest('button[data-ply]');
  if (!button || busy) return;
  reviewPly = Number(button.dataset.ply);
  selected = null;
  render();
  $('moves').querySelector('[aria-pressed="true"]')?.focus({preventScroll:true});
};
$('live').onclick = () => {
  reviewPly = null;
  render();
};

const svg = (tag,attributes) => {
  const node = document.createElementNS('http://www.w3.org/2000/svg',tag);
  for (const [key,value] of Object.entries(attributes)) node.setAttribute(key,value);
  return node;
};

const pieceShapes = {
  p:['M32 12a8 8 0 0 0-5 14c0 7-3 13-7 17h24c-4-4-7-10-7-17a8 8 0 0 0-5-14Z'],
  n:['M19 43c0-9 5-15 13-20l-5-1-8 8-7-5 12-13 2-7 8 6c11 2 16 13 16 32Z','M26 17h.1'],
  b:['M32 10c-3 5-11 10-11 18 0 5 3 8 7 9l-7 6h22l-7-6c4-1 7-4 7-9 0-8-8-13-11-18Z','M35 18l-6 9'],
  r:['M16 13h8v7h4v-7h8v7h4v-7h8v14l-6 6v10H22V33l-6-6Z','M23 29h18'],
  q:['M15 20l10 10 7-15 7 15 10-10-6 23H21Z','M25 37h14',[[14,16],[32,11],[50,16]]],
  k:['M32 22c-5-6-14-6-17 0-4 7 2 13 8 15l-2 6h22l-2-6c6-2 12-8 8-15-3-6-12-6-17 0Z','M27 36h10'],
};
function pieceIcon(type,color) {
  const [body,detail,dots=[]] = pieceShapes[type];
  const icon = svg('svg',{class:'chess-icon '+color,viewBox:'0 0 64 64','aria-hidden':'true'});
  icon.append(svg('path',{d:body,class:'piece-body'}));
  icon.append(svg('rect',{x:15,y:47,width:34,height:8,rx:2,class:'piece-body'}));
  if (type === 'k') icon.append(svg('path',{d:'M32 6v12m-6-7h12',class:'king-cross'}));
  if (detail) icon.append(svg('path',{d:detail,class:'piece-detail'}));
  for (const [cx,cy] of dots) icon.append(svg('circle',{cx,cy,r:2.5,class:'piece-body'}));
  return icon;
}

function unitVector([x,y], [a,b]) {
  const length = Math.hypot(a-x,b-y);
  return [(a-x)/length,(b-y)/length];
}

function arrowGeometry(from, to, capture) {
  const [x,y] = from;
  const [a,b] = to;
  const horizontal = Math.abs(a-x);
  const vertical = Math.abs(b-y);
  // Knight arrows follow the long side of the L first.
  const elbow = horizontal === 200 && vertical === 100 ? [a,y] :
    horizontal === 100 && vertical === 200 ? [x,b] : null;
  const [startX,startY] = unitVector(from,elbow ?? to);
  const [endX,endY] = unitVector(elbow ?? from,to);
  const inset = capture ? 31 : 0;
  const tip = [a-endX*inset,b-endY*inset];
  const headLength = 27;
  const headHalfWidth = 16;
  const [baseX,baseY] = [tip[0]-endX*headLength,tip[1]-endY*headLength];
  const shaft = [[x+startX*34,y+startY*34], ...(elbow ? [elbow] : []), [baseX,baseY]];
  const head = [tip,[baseX-endY*headHalfWidth,baseY+endX*headHalfWidth],
    [baseX+endY*headHalfWidth,baseY-endX*headHalfWidth]];
  return {shaft,head};
}

function overlay(arrows,flip,visible) {
  const layer = svg('svg',{class:'arrows',viewBox:'0 0 800 800','aria-hidden':'true'});
  const point = ([x,y]) => flip ? [750-x*100,750-y*100] : [50+x*100,50+y*100];
  const coordinates = points => points.map(pair => pair.join(',')).join(' ');
  for (const {from,to,color,capture} of arrows) {
    if (!visible[color]) continue;
    const {shaft,head} = arrowGeometry(point(from),point(to),capture);
    const arrow = svg('g',{opacity:0.27});
    arrow.append(
      svg('polyline',{points:coordinates(shaft),fill:'none',stroke:inks[color],
        'stroke-width':16,'stroke-linejoin':'round'}),
      svg('polygon',{points:coordinates(head),fill:inks[color]})
    );
    layer.append(arrow);
  }
  return layer;
}

async function choosePromotion() {
  const dialog = $('promotion');
  dialog.returnValue = '';
  for (const button of dialog.querySelectorAll('button')) {
    button.className = 'promotion-piece '+chess.turn();
    button.replaceChildren(pieceIcon(button.value,chess.turn()));
  }
  const close = new Promise(resolve => dialog.addEventListener('close',() => resolve(dialog.returnValue),{once:true}));
  dialog.showModal();
  return close;
}

$('board').addEventListener('click',async event => {
  const square = event.target.closest('.cell')?.dataset.square;
  if (!square || busy || reviewPly !== null || chess.isGameOver() || (room && (!room.ready || room.undo || !synchronized || room.color !== chess.turn()))) return;
  const piece = chess.get(square);
  if (piece?.color === chess.turn()) {
    selected = square === selected ? null : square;
    render();
    return;
  }
  if (!selected) return;
  const candidates = chess.moves({square:selected,verbose:true}).filter(move => move.to === square);
  if (!candidates.length) return;
  busy = true;
  try {
    const move = {from:selected,to:square};
    if (candidates[0].promotion) {
      move.promotion = await choosePromotion();
      if (!move.promotion) return;
    }
    if (room) sync(await api('/'+room.code+'/move','POST',{...move,revision:room.revision}));
    else lastMove = chess.move(move);
    selected = null;
    $('error').textContent = '';
    render();
  } catch (error) { $('error').textContent = error.message; }
  finally { busy = false; }
});

async function enter(path) {
  if (busy) return;
  busy = true;
  $('homeError').textContent = '';
  try { start(await api(path,'POST')); }
  catch (error) { $('homeError').textContent = error.message; }
  finally { busy = false; }
}

$('local').onclick = () => { if (!busy) start(); };
async function sendUndo(action, data = {}) {
  if (busy || !room || !synchronized) return;
  busy = true;
  try {
    sync(await api('/'+room.code+'/'+action,'POST',{revision:room.revision,...data}));
    $('error').textContent = '';
    render();
  } catch (error) { $('error').textContent = error.message; }
  finally { busy = false; }
}

$('undo').onclick = () => {
  if (busy || reviewPly !== null) return;
  if (room) return sendUndo('undo');
  if (!chess.undo()) return;
  lastMove = chess.history({verbose:true}).at(-1) ?? null;
  selected = null;
  render();
};
$('undoYes').onclick = () => sendUndo('undo-response',{accept:true});
$('undoNo').onclick = () => sendUndo('undo-response',{accept:false});
$('restart').onclick = () => { if (!busy && !room && confirm('重新开始本局？')) start(); };
$('create').onclick = () => enter('');
$('join').onsubmit = event => {
  event.preventDefault();
  const code = $('code').value.trim().toUpperCase();
  if (!/^[0-9A-F]{8}$/.test(code)) {
    $('homeError').textContent = '请输入 8 位房间码。';
    return;
  }
  enter('/'+code+'/join');
};
$('pink').onchange = render;
$('blue').onchange = render;
// A four-square-wide study: two pawns contest the same central square.
const studyPieces = new Map([[2,['b','n']], [6,['b','p']], [12,['w','p']], [15,['w','r']]]);
const studyTerritory = new Map([[2,'b'],[6,'b'],[11,'b'],[12,'w'],[13,'w'],[14,'w'],[15,'w']]);
for (let i=0; i<16; i++) {
  const tile = document.createElement('div');
  tile.className = 'tile'+((Math.floor(i/4)+i)%2 ? ' dark' : '');
  if (studyTerritory.has(i)) tile.classList.add('control-'+studyTerritory.get(i));
  if (studyPieces.has(i)) {
    const [color,type] = studyPieces.get(i);
    tile.append(pieceIcon(type,color));
  }
  $('studyBoard').append(tile);
}
const studyLines = svg('svg',{viewBox:'0 0 400 400',class:'arrows'});
for (const [origin,color] of [[[50,350],'w'],[[250,150],'b']]) {
  const {shaft,head} = arrowGeometry(origin,[150,250],false);
  const group = svg('g',{opacity:0.45});
  group.append(svg('polyline',{points:shaft.join(' '),fill:'none',stroke:inks[color],'stroke-width':13}),
    svg('polygon',{points:head.join(' '),fill:inks[color]}));
  studyLines.append(group);
}
$('studyBoard').append(studyLines);
setInterval(poll,800);

function setTheme(dark) {
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  $('theme').setAttribute('aria-pressed', String(dark));
}
try { setTheme(localStorage.getItem('chess-theme') === 'dark'); } catch {}
$('theme').onclick = () => {
  const dark = document.documentElement.dataset.theme !== 'dark';
  setTheme(dark);
  try { localStorage.setItem('chess-theme', dark ? 'dark' : 'light'); } catch {}
};
