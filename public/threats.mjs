const diagonal = [[1,1],[1,-1],[-1,1],[-1,-1]];
const straight = [[1,0],[-1,0],[0,1],[0,-1]];
const knight = [[1,2],[2,1],[-1,2],[-2,1],[1,-2],[2,-1],[-1,-2],[-2,-1]];
const directions = { b: diagonal, r: straight, q: [...straight,...diagonal], k: [...straight,...diagonal], n: knight };

export function threatMap(board, { opening = false } = {}) {
  const squares = Array.from({length:8}, () => Array.from({length:8}, () => ({w:[],b:[]})));
  const pawnAdvances = [];
  board.forEach((row,y) => row.forEach((piece,x) => {
    if (!piece) return;
    const forward = piece.color === 'w' ? -1 : 1;
    if (piece.type === 'p' && !opening) {
      const startRank = piece.color === 'w' ? 6 : 1;
      const steps = y === startRank ? 2 : 1;
      for (let step = 1; step <= steps; step++) {
        const rank = y + step * forward;
        if (!board[rank] || board[rank][x]) break;
        pawnAdvances.push({from:[x,y],to:[x,rank],color:piece.color,occupied:false,advance:true});
      }
    }
    const vectors = piece.type === 'p' ? [[1,forward],[-1,forward]] : directions[piece.type];
    const limit = 'brq'.includes(piece.type) ? 7 : 1;
    for (const [dx,dy] of vectors) {
      for (let step = 1; step <= limit; step++) {
        const col = x + step*dx;
        const rank = y + step*dy;
        if (col < 0 || col > 7 || rank < 0 || rank > 7) break;
        const target = board[rank][col];
        if (target || !opening || piece.type === 'p') {
          squares[rank][col][piece.color].push({from:[x,y],to:[col,rank],color:piece.color,occupied:Boolean(target)});
        }
        if (target) break;
      }
    }
  }));
  // A pawn advance contests an attacked empty square, but never attacks or defends by itself.
  for (const move of pawnAdvances) {
    const [x,y] = move.to;
    const target = squares[y][x];
    const opponent = move.color === 'w' ? 'b' : 'w';
    if (target[opponent].some(arrow => !arrow.advance)) target[move.color].push(move);
  }
  return squares;
}
