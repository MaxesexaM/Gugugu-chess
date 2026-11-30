const diagonal = [[1,1],[1,-1],[-1,1],[-1,-1]];
const straight = [[1,0],[-1,0],[0,1],[0,-1]];
const knight = [[1,2],[2,1],[-1,2],[-2,1],[1,-2],[2,-1],[-1,-2],[-2,-1]];
const directions = { b: diagonal, r: straight, q: [...straight,...diagonal], k: [...straight,...diagonal], n: knight };

export function threatMap(board, { opening = false } = {}) {
  const squares = Array.from({length:8}, () => Array.from({length:8}, () => ({w:[],b:[]})));
  board.forEach((row,y) => row.forEach((piece,x) => {
    if (!piece || (opening && piece.type !== 'p')) return;
    const forward = piece.color === 'w' ? -1 : 1;
    const vectors = piece.type === 'p' ? [[1,forward],[-1,forward]] : directions[piece.type];
    const limit = 'brq'.includes(piece.type) ? 7 : 1;
    for (const [dx,dy] of vectors) {
      for (let step = 1; step <= limit; step++) {
        const col = x + step*dx;
        const rank = y + step*dy;
        if (col < 0 || col > 7 || rank < 0 || rank > 7) break;
        const target = board[rank][col];
        if (target?.color === piece.color) break;
        squares[rank][col][piece.color].push({from:[x,y],to:[col,rank],color:piece.color,capture:Boolean(target)});
        if (target) break;
      }
    }
  }));
  return squares;
}
