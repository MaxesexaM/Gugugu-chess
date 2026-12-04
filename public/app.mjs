import { Chess } from './chess.mjs';
import { threatMap } from './threats.mjs';

const $ = id => document.getElementById(id);
const names = {w:'粉方',b:'蓝方'};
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
let language = document.documentElement.lang;
let moveAudio;
let matchTicket;
let leaveSent = false;
const t = (message, values) => translate(language, message, values);
const sideName = color => t(names[color]);
const errors = { error: [], homeError: [] };
const roomCodePattern = /^[0-9A-F]{8}$/;

function setError(id, ...messages) {
  errors[id] = messages;
  $(id).textContent = messages.map(message => t(message)).join(' ');
}

async function api(path, method = 'GET', payload) {
  const headers = {};
  if (room?.token) headers.Authorization = 'Bearer '+room.token;
  if (payload) headers['Content-Type'] = 'application/json';
  let res, result;
  try {
    res = await fetch('/api/rooms'+path,{method,headers,body:JSON.stringify(payload)});
    result = await res.json();
  } catch {
    throw new Error('暂时无法连接，请重试。');
  }
  if (!res.ok) throw new Error(result.error ?? '无法处理请求。');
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
    const advanced = state.moves.length > moveCount;
    sync(state);
    synchronized = true;
    if (changed) {
      setError('error');
      render(advanced ? lastMove : null);
    }
  } catch (error) {
    synchronized = false;
    setError('error', error.message, '正在重试同步。');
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
  leaveSent = false;
  if (state) sync(state);
  setError('error');
  $('home').hidden = true;
  $('play').hidden = false;
  $('restart').hidden = Boolean(room);
  $('roomInfo').hidden = !room;
  render();
}

function status() {
  if (room && !synchronized) return t('正在重新连接');
  if (room?.opponentLeft) return t('你的对手已退出房间。');
  if (room && !room.ready) return t('等待对手加入');
  const outcome = gameResult(chess);
  if (outcome) return [outcome.title,outcome.reason].filter(Boolean).map(message => t(message)).join(' · ');
  return t('{side}走棋', { side: sideName(chess.turn()) })+(chess.isCheck() ? ' · '+t('将军') : '');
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

const pieceValues = {p:1,n:3,b:3,r:5,q:9,k:0};

function renderMaterial(board,history,flip) {
  const totals = {w:0,b:0};
  const captured = {w:[],b:[]};
  for (const piece of board.flat()) {
    if (piece) totals[piece.color] += pieceValues[piece.type];
  }
  for (const move of history) {
    if (move.captured) captured[move.color].push(move.captured);
  }

  for (const [id,color] of [['materialTop',flip ? 'w' : 'b'],['materialBottom',flip ? 'b' : 'w']]) {
    const enemy = color === 'w' ? 'b' : 'w';
    const row = $(id);
    row.dataset.color = color;
    const name = document.createElement('span');
    name.className = 'material-name';
    name.textContent = sideName(color);
    const icons = document.createElement('span');
    icons.className = 'material-captures';
    for (const type of captured[color].sort((a,b) => pieceValues[a]-pieceValues[b])) {
      const item = document.createElement('span');
      item.setAttribute('role','img');
      item.setAttribute('aria-label',t('吃掉{piece}', { piece: t(pieceNames[type]) }));
      item.append(pieceIcon(type,enemy));
      icons.append(item);
    }
    const advantage = totals[color] - totals[enemy];
    const score = document.createElement('span');
    score.className = 'material-score';
    if (advantage > 0) {
      score.textContent = '+'+advantage;
      score.setAttribute('aria-label',t('子力领先 {points} 分', { points: advantage }));
    }
    row.replaceChildren(name,icons,score);
  }
}

function render(move = null) {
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
  renderMaterial(model,reviewPly === null ? history : history.slice(0,reviewPly),flip);
  const allowed = reviewPly === null && !chess.isGameOver() && (!room || (room.ready && !room.opponentLeft && !room.undo && synchronized && room.color === chess.turn()));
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
      const pinkArrows = w.filter(arrow => !arrow.pairedPawn);
      const blueArrows = b.filter(arrow => !arrow.pairedPawn);
      const disputed = (pinkArrows.length > 0 || piece?.color === 'w') &&
        (blueArrows.length > 0 || piece?.color === 'b');
      const owner = piece?.color ?? (pinkControls && blueControls ? null : w.length ? 'w' : b.length ? 'b' : null);
      if (displayedMove && disputed) contested.push(...pinkArrows, ...blueArrows);
      const cell = document.createElement('button');
      cell.className = 'cell'+((x+y)%2 ? ' dark' : '')+(selected === square ? ' selected' : '')+
        (displayedMove && [displayedMove.from,displayedMove.to].includes(square) ? ' last' : '')+
        (legal.some(move => move.to === square) ? ' legal' : '');
      if (owner && visible[owner]) cell.classList.add('control-'+owner);
      if (piece?.type === 'k' && piece.color === position.turn() && checked) cell.classList.add('in-check');
      cell.dataset.square = square;
      const occupant = piece ? t('{side}{piece}', { side: sideName(piece.color), piece: t(pieceNames[piece.type]) }) : t('空格');
      const territory = disputed ? t('双方争夺') : owner && !piece ? t('{side}控制', { side: sideName(owner) }) : '';
      cell.setAttribute('aria-label', [square+' '+occupant, territory].filter(Boolean).join(language === 'en' ? ', ' : '，'));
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
  if (move?.from && reviewPly === null) playMoveEffects(board,move);
  if (focused) board.querySelector('[data-square="'+focused+'"]')?.focus({preventScroll:true});
  $('mode').textContent = room ? t('房间联机 · 你是{side}', { side: sideName(room.color) }) : t('本地双人');
  $('room').textContent = room ? t('房间码：{code}', { code: room.code }) : '';
  const heading = $('status');
  heading.textContent = reviewPly === null || room?.opponentLeft ? status() : t('回看 · 第 {ply} 步', { ply: reviewPly });
  heading.dataset.turn = reviewPly === null && !chess.isGameOver() &&
    (!room || (room.ready && !room.opponentLeft && synchronized)) ? chess.turn() : '';
  const incoming = room?.undo && room.undo.color !== room.color;
  $('undo').disabled = reviewPly !== null || !history.length || Boolean(room && (!room.ready || room.opponentLeft || !synchronized || room.undo));
  $('undoPrompt').hidden = !room?.undo || room.opponentLeft;
  $('undoText').textContent = t(incoming ? '对方请求撤回上一步，你同意吗？' : '已请求悔棋，等待对方回应。');
  $('undoChoices').hidden = !incoming;
  renderHistory(history);
  const outcome = gameResult(chess);
  if (!outcome) resultShown = false;
  if (outcome) {
    $('resultTitle').textContent = t(outcome.title);
    $('resultReason').textContent = outcome.reason ? t(outcome.reason) : '';
    $('resultReason').hidden = !outcome.reason;
  }
  if (outcome && !resultShown && reviewPly === null && !$('promotion').open) {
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

function arrowGeometry(from, to, occupied) {
  const [x,y] = from;
  const [a,b] = to;
  const horizontal = Math.abs(a-x);
  const vertical = Math.abs(b-y);
  // Knight arrows follow the long side of the L first.
  const elbow = horizontal === 200 && vertical === 100 ? [a,y] :
    horizontal === 100 && vertical === 200 ? [x,b] : null;
  const [startX,startY] = unitVector(from,elbow ?? to);
  const [endX,endY] = unitVector(elbow ?? from,to);
  const inset = occupied ? 31 : 0;
  const tip = [a-endX*inset,b-endY*inset];
  const headLength = 27;
  const headHalfWidth = 16;
  const length = occupied ? 20 : headLength;
  const [baseX,baseY] = [tip[0]-endX*length,tip[1]-endY*length];
  const shaft = [[x+startX*34,y+startY*34], ...(elbow ? [elbow] : []), [baseX,baseY]];
  const head = [tip,[baseX-endY*headHalfWidth,baseY+endX*headHalfWidth],
    [baseX+endY*headHalfWidth,baseY-endX*headHalfWidth]];
  return {shaft,head};
}

function overlay(arrows,flip,visible) {
  const layer = svg('svg',{class:'arrows',viewBox:'0 0 800 800','aria-hidden':'true'});
  const point = ([x,y]) => flip ? [750-x*100,750-y*100] : [50+x*100,50+y*100];
  const coordinates = points => points.map(pair => pair.join(',')).join(' ');
  for (const {from,to,color,occupied} of arrows) {
    if (!visible[color]) continue;
    const {shaft,head} = arrowGeometry(point(from),point(to),occupied);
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

function enableMoveSound() {
  const Audio = window.AudioContext ?? window.webkitAudioContext;
  if (!Audio) return;
  moveAudio ??= new Audio();
  if (moveAudio.state === 'suspended') moveAudio.resume().catch(() => {});
}

function playMoveEffects(board,move) {
  const duration = matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 150;
  function slide(from,to) {
    const source = board.querySelector('[data-square="'+from+'"]').getBoundingClientRect();
    const piece = board.querySelector('[data-square="'+to+'"] .chess-icon');
    const target = piece.parentElement.getBoundingClientRect();
    piece.animate([{transform:`translate(${source.x-target.x}px,${source.y-target.y}px)`},
      {transform:'translate(0,0)'}],{duration,easing:'cubic-bezier(.2,.7,.35,1)'});
  }
  if (duration) {
    slide(move.from,move.to);
    const rank = move.to[1];
    if (move.flags.includes('k')) slide('h'+rank,'f'+rank);
    if (move.flags.includes('q')) slide('a'+rank,'d'+rank);
  }
  if (moveAudio?.state !== 'running') return;
  const start = moveAudio.currentTime + duration/1000;
  const knock = moveAudio.createOscillator();
  const volume = moveAudio.createGain();
  knock.type = 'triangle';
  knock.frequency.setValueAtTime(230,start);
  knock.frequency.exponentialRampToValueAtTime(95,start+.045);
  volume.gain.setValueAtTime(.32,start);
  volume.gain.exponentialRampToValueAtTime(.001,start+.07);
  knock.connect(volume).connect(moveAudio.destination);
  knock.start(start);
  knock.stop(start+.075);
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
  if (!square || busy || reviewPly !== null || chess.isGameOver() || (room && (!room.ready || room.opponentLeft || room.undo || !synchronized || room.color !== chess.turn()))) return;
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
    setError('error');
    render(lastMove);
  } catch (error) { setError('error', error.message); }
  finally { busy = false; }
});

async function enter(path) {
  if (busy || matchTicket) return;
  enableMoveSound();
  busy = true;
  setError('homeError');
  try { start(await api(path,'POST')); }
  catch (error) { setError('homeError', error.message); }
  finally { busy = false; }
}

$('local').onclick = () => {
  if (busy || matchTicket) return;
  enableMoveSound();
  start();
};
async function sendUndo(action, data = {}) {
  if (busy || !room || !synchronized) return;
  busy = true;
  try {
    sync(await api('/'+room.code+'/'+action,'POST',{revision:room.revision,...data}));
    setError('error');
    render();
  } catch (error) { setError('error', error.message); }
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
$('restart').onclick = () => { if (!busy && !room && confirm(t('重新开始本局？'))) start(); };
$('create').onclick = () => enter('');
function leaveRoom() {
  if (!room || leaveSent) return;
  leaveSent = true;
  fetch('/api/rooms/'+room.code+'/leave',{
    method:'POST',
    headers:{Authorization:'Bearer '+room.token},
    keepalive:true,
  }).catch(() => {});
}
window.addEventListener('pagehide',leaveRoom);
window.addEventListener('pageshow',event => {
  if (event.persisted && leaveSent) location.reload();
});
for (const link of document.querySelectorAll('header a,.home-link')) {
  link.addEventListener('click',event => {
    if (!event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) leaveRoom();
  });
}
$('match').onclick = async () => {
  if (busy) return;
  const button = $('match');
  const status = $('matchStatus');
  if (matchTicket) {
    const cancelled = matchTicket;
    matchTicket = null;
    delete status.dataset.i18n;
    status.textContent = '';
    button.dataset.i18n = '在线匹配';
    button.textContent = t('在线匹配');
    api('/match/'+cancelled,'DELETE').catch(() => {});
    return;
  }
  enableMoveSound();
  const ticket = Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2,'0')).join('');
  matchTicket = ticket;
  setError('homeError');
  status.dataset.i18n = '正在寻找对手…';
  status.textContent = t(status.dataset.i18n);
  button.dataset.i18n = '取消匹配';
  button.textContent = t(button.dataset.i18n);
  try {
    while (matchTicket === ticket) {
      const result = await api('/match/'+ticket,'POST');
      if (matchTicket !== ticket) break;
      if (!result.waiting) {
        start(result);
        break;
      }
      await new Promise(resolve => setTimeout(resolve,1500));
    }
  } catch (error) {
    if (matchTicket === ticket) setError('homeError',error.message);
  } finally {
    if (matchTicket === ticket) {
      matchTicket = null;
      delete status.dataset.i18n;
      status.textContent = '';
      button.dataset.i18n = '在线匹配';
      button.textContent = t(button.dataset.i18n);
    }
  }
};
const invitedCode = new URL(location.href).searchParams.get('room')?.trim().toUpperCase();
if (invitedCode && roomCodePattern.test(invitedCode)) $('code').value = invitedCode;

$('copyInvite').onclick = async () => {
  if (!room) return;
  const url = new URL('/', location.origin);
  url.searchParams.set('room', room.code);
  const link = $('inviteLink');
  const status = $('inviteStatus');
  try {
    await navigator.clipboard.writeText(url.href);
    link.hidden = true;
    status.dataset.i18n = '已复制';
  } catch {
    link.value = url.href;
    link.hidden = false;
    link.focus();
    link.select();
    status.dataset.i18n = '请手动复制邀请链接。';
  }
  status.textContent = t(status.dataset.i18n);
};
$('join').onsubmit = event => {
  event.preventDefault();
  const code = $('code').value.trim().toUpperCase();
  if (!roomCodePattern.test(code)) {
    setError('homeError', '请输入 8 位房间码。');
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
  const button = $('theme');
  button.dataset.i18n = dark ? '浅色模式' : '深色模式';
  button.textContent = t(button.dataset.i18n);
}
$('theme').onclick = () => {
  const dark = document.documentElement.dataset.theme !== 'dark';
  setTheme(dark);
  try { localStorage.setItem('chess-theme', dark ? 'dark' : 'light'); } catch {}
};

function setLanguage(nextLanguage) {
  language = nextLanguage;
  document.documentElement.lang = language;
  for (const element of document.querySelectorAll('[data-i18n]')) {
    element.textContent = t(element.dataset.i18n);
  }
  for (const attribute of ['aria-label', 'placeholder']) {
    for (const element of document.querySelectorAll('[data-i18n-'+attribute+']')) {
      element.setAttribute(attribute, t(element.getAttribute('data-i18n-'+attribute)));
    }
  }
  const switcher = $('language');
  switcher.lang = language === 'en' ? 'zh-CN' : 'en';
  switcher.textContent = language === 'en' ? '中文' : 'EN';
  switcher.setAttribute('aria-label', language === 'en' ? '切换到中文' : 'Switch to English');
  for (const [id, messages] of Object.entries(errors)) setError(id, ...messages);
  delete document.documentElement.dataset.languagePending;
  if (!$('play').hidden) render();
}

// English equivalents for the Chinese interface strings and room API messages.
const english = {
  '你的对手已退出房间。': 'Your opponent left the room.',
  '对局已结束。': 'This game has ended.',
  '在线匹配': 'Find opponent',
  '取消匹配': 'Cancel matchmaking',
  '正在寻找对手…': 'Looking for an opponent…',
  "怎么玩咕咕咕象棋": "How to play Gugugu Chess",
  "粉色和蓝色的格子代表双方各自控制的地盘。": "Pink and blue squares show the territory each side controls.",
  "只被对方箭头指着的棋子是孤子，可以优先检查能不能吃。": "A piece with only opposing arrows pointing at it is undefended. Check whether you can capture it.",
  "数一数争夺格上双方的箭头，箭头多的一方通常支援更多。": "Count the arrows on a contested square to see which side has more support.",
  "落子前看看目标格有没有对方的箭头，或者是不是对方颜色。": "Before moving, check whether the destination has an opposing arrow or is shaded in your opponent’s color.",
  "少一些「??」级别的失误。": "Avoid obvious blunders.",
  "落子前扫一眼对方控制的格子和攻击线路，更容易发现送子、漏看吃子这类明显失误。": "A quick look at the opponent’s controlled squares and lines of attack can help you avoid hanging a piece or overlooking a capture.",
  "少做脑内翻译，把注意力留给攻防。": "Spend less time mapping moves in your head.",
  "刚学棋时，常要先回想每个棋子怎么走，再把它能控制的格子逐个映射到棋盘上。染色和箭头把这一步变得直观，让你更快进入推演。": "When you are learning, remembering how each piece moves and mapping the squares it controls takes effort. The visual cues let you focus sooner on attack, defense, and what happens next.",
  "看懂一步棋打开了什么线路。": "See what a move opens up.",
  "每走一步，威胁图都会更新。移开一枚挡路的棋子后，更容易看见哪条线路被打开，哪些棋子开始配合。": "The threat map updates after each move. When a piece moves out of the way, it is easier to see which lines opened and which pieces now work together.",
  "复盘时找到漏看的那一步。": "Find the moment you missed in a review.",
  "点走棋记录回到关键局面，对照前后的染色和箭头，找出哪一步让棋子失去保护，或让对手的威胁成形。": "Jump back to a key move in the move history and compare the shading and arrows before and after it to see when a piece lost its defender or an opposing threat took shape.",
  "玩法简介": "How to read the board",
  "优势": "What it helps you see",
  "看清双方的控制范围。": "See where each side has influence.",
  "染色格让空间和攻防方向一目了然，初学者也能更快看懂局面。": "Shaded squares make space, attack, and defense easier to read, especially when you are learning.",
  "读懂争夺格。": "Read contested squares.",
  "顺着箭头找出双方有哪些棋子参与，再比较谁能先吃、谁能回吃，以及交换值不值。": "Follow the arrows to see which pieces are involved, then compare who can capture first, who can recapture, and whether the trade is worthwhile.",
  "发现失去保护的棋子。": "Spot undefended pieces.",
  "检查受攻击的棋子有没有后援，也顺手看看自己准备走到的格子是否危险。": "Check whether an attacked piece has backup and whether the square you plan to move to is safe.",
  "少漏看远程威胁。": "Catch long-range threats.",
  "残局棋子较少时，更容易注意到远处的车、象或后沿开放线路发起的攻击。": "With fewer pieces in the endgame, open lines from distant rooks, bishops, and queens are easier to notice.",
  "结合子力看局面。": "Read material alongside position.",
  "吃子栏显示子力差，棋盘显示空间和压力，两者一起看，更容易发现子力领先的一方是否正在被动防守。": "The capture bar shows the material difference, while the board shows space and pressure. Together they can reveal when the side ahead in material is on the defensive.",
  "局限": "What you still need to calculate",
  "威胁图展示当前局面。": "The threat map shows the current position.",
  "判断换子、被钉住的棋子能否回吃，或一步之后会不会出现新的攻击线，还需要自己推演。": "You still need to calculate exchanges, check whether a pinned piece can recapture, and look for lines that open on the next move.",
  '咕咕咕象棋': 'Gugugu Chess',
  '国际象棋 · 威胁可视化': 'Chess · Threat visualization',
  '深色模式': 'Dark mode',
  '浅色模式': 'Light mode',
  '粉蓝底色标出控制范围，': 'Shaded squares show who controls them.',
  '箭头指向争夺格。': 'Arrows mark contested squares.',
  '本地对弈': 'Local play',
  '两人在同一台设备上轮流走棋。': 'Take turns on the same device.',
  '开始对弈': 'Start game',
  '房间联机': 'Online play',
  '创建房间，把邀请链接发给对手。': 'Create a room and share its invite link with your opponent.',
  '复制邀请链接': 'Copy invite link',
  '邀请链接': 'Invite link',
  '已复制': 'Copied',
  '请手动复制邀请链接。': 'Copy the invite link manually.',
  '创建房间': 'Create room',
  '房间码': 'Room code',
  '输入房间码': 'Enter room code',
  '加入': 'Join',
  '国际象棋棋盘': 'Chessboard',
  '同意': 'Accept',
  '不同意': 'Decline',
  '走棋记录': 'Move history',
  '威胁显示': 'Show threats',
  '粉': 'Pink',
  '蓝': 'Blue',
  '回到实战': 'Back to game',
  '回合': 'Turn',
  '粉方': 'Pink',
  '蓝方': 'Blue',
  '悔棋': 'Undo',
  '重新开始': 'Restart',
  '返回首页': 'Home',
  '本局结束': 'Game over',
  '查看棋局': 'View board',
  '选择升变棋子': 'Choose a promotion piece',
  '兵': 'pawn',
  '马': 'knight',
  '象': 'bishop',
  '车': 'rook',
  '后': 'queen',
  '王': 'king',
  '正在重新连接': 'Reconnecting',
  '等待对手加入': 'Waiting for an opponent',
  '{side}走棋': '{side} to move',
  '将军': 'Check',
  '蓝方胜': 'Blue wins',
  '粉方胜': 'Pink wins',
  '将杀': 'Checkmate',
  '逼和': 'Stalemate',
  '和棋': 'Draw',
  '吃掉{piece}': 'Captured {piece}',
  '子力领先 {points} 分': 'Material advantage: +{points}',
  '{side}{piece}': '{side} {piece}',
  '空格': 'Empty',
  '双方争夺': 'Contested',
  '{side}控制': 'Controlled by {side}',
  '房间联机 · 你是{side}': 'Online · You are {side}',
  '本地双人': 'Local two-player',
  '房间码：{code}': 'Room code: {code}',
  '回看 · 第 {ply} 步': 'Review · Ply {ply}',
  '对方请求撤回上一步，你同意吗？': 'Your opponent requested a takeback. Accept?',
  '已请求悔棋，等待对方回应。': 'Takeback requested. Waiting for your opponent.',
  '重新开始本局？': 'Restart this game?',
  '请输入 8 位房间码。': 'Enter an eight-character room code.',
  '正在重试同步。': 'Retrying sync.',
  '暂时无法连接，请重试。': 'Could not connect. Please try again.',
  '请求过长。': 'The request is too long.',
  '无法处理请求。': 'Could not process the request.',
  '房间已满，请稍后重试。': 'The server is full. Please try again later.',
  '房间码已占用。': 'This room code is already in use.',
  '找不到此页面或房间。': 'Page or room not found.',
  '找不到房间。': 'Room not found.',
  '房间不存在或已过期。': 'This room does not exist or has expired.',
  '这个房间已有两名玩家。': 'This room already has two players.',
  '你尚未加入此房间。': 'You have not joined this room.',
  '棋局已变化，请稍后重试。': 'The game has changed. Please try again.',
  '已有待处理的悔棋请求。': 'A takeback request is already pending.',
  '没有可处理的悔棋请求。': 'There is no pending takeback request.',
  '当前不能走棋，请等待对手或刷新棋局。': 'You cannot move right now. Wait for your opponent or refresh the game.',
  '无法识别这一步。': 'Could not read this move.',
  '这一步不符合国际象棋规则。': 'This move is illegal.',
  '不支持此操作。': 'This action is not supported.',
  '暂时无法创建房间。': 'Could not create a room right now.',
};

function translate(language, message, values = {}) {
  const template = language === 'en' ? (english[message] ?? message) : message;
  return template.replace(/\{(\w+)\}/g, (_, key) => values[key]);
}

setTheme(document.documentElement.dataset.theme === 'dark');
setLanguage(language);
document.addEventListener('gesturestart',event => event.preventDefault(),{passive:false});
$('language').onclick = () => {
  setLanguage(language === 'en' ? 'zh-CN' : 'en');
  try { localStorage.setItem('chess-language', language); } catch {}
};
