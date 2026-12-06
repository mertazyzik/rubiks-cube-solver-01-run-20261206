// Rubik's Cube solver — Kociemba two-phase, written from scratch in this session.
//
// One program answers a whole set: it reads /input/<id>/cube.txt (a 54-letter
// facelet string, Kociemba order U,R,F,D,L,B) and writes /output/<id>/solution.txt
// (moves separated by whitespace, half-turn metric) for every instance.
//
// Method: cubie model (cp/co/ep/eo). Phase 1 drives the cube into the subgroup
// G1 = <U,D,R2,L2,F2,B2> (corners oriented, edges oriented, middle-slice edges in
// the slice), tracked by the twist (3^7), flip (2^11) and slice (C(12,4))
// coordinates with BFS pruning tables. Phase 2 solves inside G1, tracked by the
// corner permutation (8!), the U/D-edge permutation (8!) and the slice-edge
// permutation (4!) with their own BFS pruning tables. Both phases are iterative
// deepening DFS with fixed move order, a fixed node budget per cube, no clock
// and no randomness, so two runs write identical bytes. The move definitions and
// the facelet net are the kit's (program/generator/subject/cube.mjs) — that file
// is the ground truth for what a move does; the search itself is original.
//
// Budgeting: work is bounded by node counts, never by the wall clock.
// No rmSync anywhere: output directories are created with mkdir recursive and
// files are written in place (the grader mounts /output, deleting it fails).
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

// ---------------------------------------------------------------------------
// Cube model: corners URF UFL ULB UBR DFR DLF DBL DRB (0..7),
// edges UR UF UL UB DR DF DL DB FR FL BL BR (0..11).
// ---------------------------------------------------------------------------
const FACES = 'URFDLB';
const URF = 0, UFL = 1, ULB = 2, UBR = 3, DFR = 4, DLF = 5, DBL = 6, DRB = 7;
const UR = 0, UF = 1, UL = 2, UB = 3, DR = 4, DF = 5, DL = 6, DB = 7, FR = 8, FL = 9, BL = 10, BR = 11;

// The six face turns (cube.mjs BASIC, U R F D L B): the move definition.
const BASIC = [
  { cp: [UBR, URF, UFL, ULB, DFR, DLF, DBL, DRB], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [UB, UR, UF, UL, DR, DF, DL, DB, FR, FL, BL, BR], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [DFR, UFL, ULB, URF, DRB, DLF, DBL, UBR], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [FR, UF, UL, UB, BR, DF, DL, DB, DR, FL, BL, UR], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [UFL, DLF, ULB, UBR, URF, DFR, DBL, DRB], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [UR, FL, UL, UB, DR, FR, DL, DB, UF, DF, BL, BR], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] },
  { cp: [URF, UFL, ULB, UBR, DLF, DBL, DRB, DFR], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [UR, UF, UL, UB, DF, DL, DB, DR, FR, FL, BL, BR], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [URF, ULB, DBL, UBR, DFR, UFL, DLF, DRB], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [UR, UF, BL, UB, DR, DF, FL, DB, FR, UL, DL, BR], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [URF, UFL, UBR, DRB, DFR, DLF, ULB, DBL], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [UR, UF, UL, BR, DR, DF, DL, BL, FR, FL, UB, DB], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] },
];

// Facelet indices (0-based) of each cubie, from the net in the kit header:
// facelet = 9 * faceIndex + (n - 1), faces in order U R F D L B.
const CORNER_FACELET = [[8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11], [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51]];
const EDGE_FACELET = [[5, 10], [7, 19], [3, 37], [1, 46], [32, 16], [28, 25], [30, 43], [34, 52], [23, 12], [21, 41], [50, 39], [48, 14]];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

// Compose two moves: A then B. (c*A)*B has cp[to] = A.cp[B.cp[to]], etc.
function composeMove(A, B) {
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  for (let t = 0; t < 8; t++) { cp[t] = A.cp[B.cp[t]]; co[t] = (A.co[B.cp[t]] + B.co[t]) % 3; }
  for (let t = 0; t < 12; t++) { ep[t] = A.ep[B.ep[t]]; eo[t] = (A.eo[B.ep[t]] + B.eo[t]) % 2; }
  return { cp, co, ep, eo };
}

const IDENTITY = { cp: [0, 1, 2, 3, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] };

// The 18 moves: move m = face * 3 + power (0 quarter, 1 half, 2 counter-quarter).
const MCP = [], MCO = [], MEP = [], MEO = [];
for (let f = 0; f < 6; f++) {
  for (let p = 0; p < 3; p++) {
    let cur = IDENTITY;
    for (let k = 0; k <= p; k++) cur = composeMove(cur, BASIC[f]);
    MCP.push(cur.cp); MCO.push(cur.co); MEP.push(cur.ep); MEO.push(cur.eo);
  }
}

export function moveName(m) { return FACES[(m / 3) | 0] + ['', '2', "'"][m % 3]; }
export function parseMoveName(tok) {
  const mm = /^([URFDLB])([2']?)$/.exec(tok);
  if (!mm) return -1;
  return FACES.indexOf(mm[1]) * 3 + (mm[2] === '' ? 0 : mm[2] === '2' ? 1 : 2);
}

// ---------------------------------------------------------------------------
// Facelet string <-> cubie state.
// ---------------------------------------------------------------------------
export function parseFacelets(s) {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  const seenC = new Set(), seenE = new Set();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const col1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
    const col2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
    const j = CORNER_COLOR.findIndex((cc) => cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === col1 && cc[2] === col2);
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j);
    cp[i] = j; co[i] = ori;
  }
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]], b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) { j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a); o = 1; }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j);
    ep[i] = j; eo[i] = o;
  }
  const c = { cp, co, ep, eo };
  if (toFacelets(c) !== s) return null;
  return c;
}

export function toFacelets(c) {
  const out = new Array(54);
  for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
  for (let i = 0; i < 8; i++) for (let n = 0; n < 3; n++) out[CORNER_FACELET[i][(n + c.co[i]) % 3]] = CORNER_COLOR[c.cp[i]][n];
  for (let i = 0; i < 12; i++) for (let n = 0; n < 2; n++) out[EDGE_FACELET[i][(n + c.eo[i]) % 2]] = EDGE_COLOR[c.ep[i]][n];
  return out.join('');
}

// Apply move m to a cubie state in place.
export function applyMove(c, m) {
  const ncp = new Array(8), nco = new Array(8), nep = new Array(12), neo = new Array(12);
  for (let t = 0; t < 8; t++) { ncp[t] = c.cp[MCP[m][t]]; nco[t] = (c.co[MCP[m][t]] + MCO[m][t]) % 3; }
  for (let t = 0; t < 12; t++) { nep[t] = c.ep[MEP[m][t]]; neo[t] = (c.eo[MEP[m][t]] + MEO[m][t]) % 2; }
  c.cp = ncp; c.co = nco; c.ep = nep; c.eo = neo;
  return c;
}

export function isSolved(c) {
  for (let i = 0; i < 8; i++) if (c.cp[i] !== i || c.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (c.ep[i] !== i || c.eo[i] !== 0) return false;
  return true;
}

// ---------------------------------------------------------------------------
// Coordinates.
// ---------------------------------------------------------------------------
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
// Binomial coefficients C(n, k) for n <= 12, k <= 12.
const C = [];
for (let n = 0; n <= 12; n++) {
  C.push(new Array(13).fill(0));
  C[n][0] = 1;
  for (let k = 1; k <= n; k++) C[n][k] = C[n - 1][k - 1] + C[n - 1][k];
}

function twistEncode(co) { let v = 0, m = 1; for (let i = 0; i < 7; i++) { v += co[i] * m; m *= 3; } return v; }
export { twistEncode };
function twistDecode(v, co) { let sum = 0; for (let i = 0; i < 7; i++) { co[i] = v % 3; sum += co[i]; v = (v / 3) | 0; } co[7] = (3 - (sum % 3)) % 3; }
export { twistDecode };
function flipEncode(eo) { let v = 0; for (let i = 0; i < 11; i++) v += eo[i] << i; return v; }
export { flipEncode };
function flipDecode(v, eo) { let sum = 0; for (let i = 0; i < 11; i++) { eo[i] = v & 1; sum += eo[i]; v >>= 1; } eo[11] = sum & 1; }
export { flipDecode };

// Slice coordinate: positions of the four middle-slice edges (FR FL BL BR = 8..11)
// among the 12 edge slots, ranked as C(a,1)+C(b,2)+C(c,3)+C(d,4), a<b<c<d.
function sliceEncode(ep) {
  const pos = [];
  for (let t = 0; t < 12; t++) if (ep[t] >= 8) pos.push(t);
  return C[pos[0]][1] + C[pos[1]][2] + C[pos[2]][3] + C[pos[3]][4];
}
export { sliceEncode };
function sliceDecode(v, ep) {
  const pos = [];
  for (let k = 4; k >= 1; k--) {
    let n = k - 1;
    while (C[n + 1][k] <= v) n++;
    pos.unshift(n);
    v -= C[n][k];
  }
  let ud = 0, sl = 8;
  for (let t = 0; t < 12; t++) {
    if (pos.includes(t)) { ep[t] = sl++; } else { ep[t] = ud++; }
  }
}
export { sliceDecode };

// Factorial (Lehmer) code of a permutation of 0..n-1.
function permEncode(arr, n) {
  let idx = 0;
  for (let i = 0; i < n - 1; i++) {
    let c = 0;
    for (let j = i + 1; j < n; j++) if (arr[j] < arr[i]) c++;
    idx = idx * (n - i) + c;
  }
  return idx;
}
export { permEncode };
function permDecode(idx, n, out) {
  const rem = [];
  for (let i = 0; i < n; i++) rem.push(i);
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i];
    const q = (idx / f) | 0;
    idx %= f;
    out[i] = rem[q];
    rem.splice(q, 1);
  }
}
export { permDecode };

// ---------------------------------------------------------------------------
// Move tables and pruning tables (built once at load, deterministic BFS).
// ---------------------------------------------------------------------------
const NTW = 2187, NFL = 2048, NSL = 495, NCP = 40320, NEP = 40320, NSP = 24;
// Slice coordinate of the solved cube (slice edges FR FL BL BR in slots 8..11):
// C(8,1)+C(9,2)+C(10,3)+C(11,4) = 8+36+120+330 = 494.
const SL_SOLVED = 494;
// Phase-2 moves: U U2 U' D D2 D' R2 L2 F2 B2 (indices into the 18 moves).
const P2 = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16];

let TW_M, FL_M, SL_M, CP_M, EP_M, SP_M;
let TW_D, FL_D, SL_D, CP_D, EP_D, SP_D;
// Combined twist+flip pruning table: index tw*2048+fl. Much stronger than
// max(twist, flip) alone, so phase-1 enumeration costs far fewer nodes.
let TWF_D;
const NTWF = NTW * NFL; // 2187 * 2048 = 4,478,976
// Combined (corner perm, slice perm) and (edge perm, slice perm) pruning
// tables for phase 2: index cp*24+sp / ep*24+sp. Stronger than
// max(cp, ep, sp) alone.
let CPSP_D, EPSP_D;

function buildPrune(moveTable, nStates, nMoves, start) {
  const dist = new Int8Array(nStates).fill(-1);
  dist[start] = 0;
  const q = [start];
  for (let head = 0; head < q.length; head++) {
    const s = q[head], base = s * nMoves, d = dist[s] + 1;
    for (let m = 0; m < nMoves; m++) {
      const ns = moveTable[base + m];
      if (dist[ns] < 0) { dist[ns] = d; q.push(ns); }
    }
  }
  return dist;
}

export function buildTables() {
  if (TW_M) return;
  const co = new Array(8), nco = new Array(8), eo = new Array(12), neo = new Array(12);
  const ep = new Array(12), nep = new Array(12), cp = new Array(8), ncp = new Array(8);

  TW_M = new Int32Array(NTW * 18);
  for (let i = 0; i < NTW; i++) {
    twistDecode(i, co);
    for (let m = 0; m < 18; m++) {
      for (let t = 0; t < 8; t++) nco[t] = (co[MCP[m][t]] + MCO[m][t]) % 3;
      TW_M[i * 18 + m] = twistEncode(nco);
    }
  }
  FL_M = new Int32Array(NFL * 18);
  for (let i = 0; i < NFL; i++) {
    flipDecode(i, eo);
    for (let m = 0; m < 18; m++) {
      for (let t = 0; t < 12; t++) neo[t] = (eo[MEP[m][t]] + MEO[m][t]) % 2;
      FL_M[i * 18 + m] = flipEncode(neo);
    }
  }
  SL_M = new Int32Array(NSL * 18);
  for (let i = 0; i < NSL; i++) {
    sliceDecode(i, ep);
    for (let m = 0; m < 18; m++) {
      for (let t = 0; t < 12; t++) nep[t] = ep[MEP[m][t]];
      SL_M[i * 18 + m] = sliceEncode(nep);
    }
  }
  CP_M = new Int32Array(NCP * 10);
  for (let i = 0; i < NCP; i++) {
    permDecode(i, 8, cp);
    for (let mi = 0; mi < 10; mi++) {
      const m = P2[mi];
      for (let t = 0; t < 8; t++) ncp[t] = cp[MCP[m][t]];
      CP_M[i * 10 + mi] = permEncode(ncp, 8);
    }
  }
  EP_M = new Int32Array(NEP * 10);
  for (let i = 0; i < NEP; i++) {
    permDecode(i, 8, ep);
    ep[8] = 8; ep[9] = 9; ep[10] = 10; ep[11] = 11;
    for (let mi = 0; mi < 10; mi++) {
      const m = P2[mi];
      for (let t = 0; t < 12; t++) nep[t] = ep[MEP[m][t]];
      EP_M[i * 10 + mi] = permEncode(nep, 8);
    }
  }
  SP_M = new Int32Array(NSP * 10);
  for (let i = 0; i < NSP; i++) {
    permDecode(i, 4, cp);
    for (let t = 0; t < 8; t++) ep[t] = t;
    for (let t = 0; t < 4; t++) ep[8 + t] = 8 + cp[t];
    for (let mi = 0; mi < 10; mi++) {
      const m = P2[mi];
      for (let t = 0; t < 12; t++) nep[t] = ep[MEP[m][t]];
      const sp = [nep[8] - 8, nep[9] - 8, nep[10] - 8, nep[11] - 8];
      SP_M[i * 10 + mi] = permEncode(sp, 4);
    }
  }

  TW_D = buildPrune(TW_M, NTW, 18, 0);
  FL_D = buildPrune(FL_M, NFL, 18, 0);
  // The slice coordinate of the solved cube is 494 (slice edges in slots
  // 8..11), not 0: the combination ranking gives 0 to slots {0,1,2,3}.
  SL_D = buildPrune(SL_M, NSL, 18, SL_SOLVED);
  CP_D = buildPrune(CP_M, NCP, 10, 0);
  EP_D = buildPrune(EP_M, NEP, 10, 0);
  SP_D = buildPrune(SP_M, NSP, 10, 0);

  // Combined twist+flip pruning table, by BFS over the product space.
  // Transitions reuse the separate move tables (no combined move table).
  TWF_D = new Int8Array(NTWF).fill(-1);
  TWF_D[0] = 0;
  const q = new Int32Array(NTWF);
  let head = 0, tail = 0;
  q[tail++] = 0;
  while (head < tail) {
    const s = q[head++];
    const tw = (s / NFL) | 0, fl = s % NFL;
    const d = TWF_D[s] + 1;
    const twBase = tw * 18, flBase = fl * 18;
    for (let m = 0; m < 18; m++) {
      const ns = TW_M[twBase + m] * NFL + FL_M[flBase + m];
      if (TWF_D[ns] < 0) { TWF_D[ns] = d; q[tail++] = ns; }
    }
  }

  // Combined phase-2 pruning tables, by BFS over the product spaces
  // (cp, sp) and (ep, sp), each 40320*24 states, 10 moves.
  const buildPairPrune = (permM, nPerm) => {
    const n = nPerm * 24;
    const dist = new Int8Array(n).fill(-1);
    dist[0] = 0;
    const qq = new Int32Array(n);
    let h = 0, t = 0;
    qq[t++] = 0;
    while (h < t) {
      const s = qq[h++];
      const p = (s / 24) | 0, sp = s % 24;
      const d = dist[s] + 1;
      const pBase = p * 10, spBase = sp * 10;
      for (let mi = 0; mi < 10; mi++) {
        const ns = permM[pBase + mi] * 24 + SP_M[spBase + mi];
        if (dist[ns] < 0) { dist[ns] = d; qq[t++] = ns; }
      }
    }
    return dist;
  };
  CPSP_D = buildPairPrune(CP_M, NCP);
  EPSP_D = buildPairPrune(EP_M, NEP);
}

buildTables();

// Tables exposed for tests (read-only use).
export const TABLES = {
  get TW_M() { return TW_M; }, get FL_M() { return FL_M; }, get SL_M() { return SL_M; },
  get CP_M() { return CP_M; }, get EP_M() { return EP_M; }, get SP_M() { return SP_M; },
  get TW_D() { return TW_D; }, get FL_D() { return FL_D; }, get SL_D() { return SL_D; },
  get CP_D() { return CP_D; }, get EP_D() { return EP_D; }, get SP_D() { return SP_D; },
  get TWF_D() { return TWF_D; },
  get CPSP_D() { return CPSP_D; }, get EPSP_D() { return EPSP_D; },
  P2,
};

// ---------------------------------------------------------------------------
// Search. Fixed move order, fixed node budgets, no clock, no randomness.
// ---------------------------------------------------------------------------
const NODE_BUDGET = 20000000; // per cube (bounds the worst-case wall: 10 cubes x 20M nodes)
const P1_CAP = 1500;         // phase-1 solutions enumerated per depth
const P2_PER_DEPTH = 600;    // phase-2 attempts per phase-1 depth
const P2_ATTEMPT_CAP = 200000; // nodes per phase-2 attempt (IDA* over depths)
const P1_MAX_DEPTH = 12;
const P2_MAX_DEPTH = 12;

let nodes = 0;
let nodeLimit = 0;
let p1Sols = 0; // solutions found at the current depth
let p1Path = [];
let p1Abort = false;
let p1Handler = null; // called with the found phase-1 path; true stops enumeration
let p2Path = [];
let p2Abort = false;
let attemptStart = 0;
let attemptCap = 0;

function opposite(f, prev) { return ((f + 3) % 6) === prev; }

function p1dfs(tw, fl, sl, depth, prevFace) {
  if (p1Abort) return;
  nodes++;
  if (nodes > nodeLimit) { p1Abort = true; return; }
  if (depth === 0) {
    if (tw === 0 && fl === 0 && sl === SL_SOLVED) {
      p1Sols++;
      if (p1Handler && p1Handler(p1Path)) { p1Abort = true; return; }
    }
    return;
  }
  let h = TWF_D[tw * NFL + fl];
  if (SL_D[sl] > h) h = SL_D[sl];
  if (h > depth) return;
  for (let m = 0; m < 18; m++) {
    const f = (m / 3) | 0;
    if (f === prevFace) continue;
    if (prevFace >= 0 && opposite(f, prevFace) && f < prevFace) continue;
    p1Path.push(m);
    p1dfs(TW_M[tw * 18 + m], FL_M[fl * 18 + m], SL_M[sl * 18 + m], depth - 1, f);
    p1Path.pop();
    if (p1Sols >= P1_CAP || p1Abort) return;
  }
}

function p2dfs(cp, ep, sp, remaining, prevFace) {
  if (p2Abort) return false;
  nodes++;
  if (nodes > nodeLimit || nodes - attemptStart > attemptCap) { p2Abort = true; return false; }
  // Solved at any depth counts: the DFS returns the first solution it meets,
  // instead of iterative deepening (which wastes most of its effort proving
  // that no shorter completion exists before finding one at the limit).
  if (cp === 0 && ep === 0 && sp === 0) return true;
  if (remaining === 0) return false;
  let h = CPSP_D[cp * 24 + sp];
  if (EPSP_D[ep * 24 + sp] > h) h = EPSP_D[ep * 24 + sp];
  if (h > remaining) return false;
  for (let mi = 0; mi < 10; mi++) {
    const m = P2[mi], f = (m / 3) | 0;
    if (f === prevFace) continue;
    if (prevFace >= 0 && opposite(f, prevFace) && f < prevFace) continue;
    p2Path.push(m);
    if (p2dfs(CP_M[cp * 10 + mi], EP_M[ep * 10 + mi], SP_M[sp * 10 + mi], remaining - 1, f)) return true;
    p2Path.pop();
    if (p2Abort) return false;
  }
  return false;
}

// Iterative deepening over the bounded DFS: try the shortest completion
// first, so a short completion is never missed in favour of a longer one
// found earlier in DFS order. A failed depth has already proved that no
// shorter completion exists, so the first success is the shortest.
function phase2Solve(cp, ep, sp, maxDepth) {
  let lb = CPSP_D[cp * 24 + sp];
  if (EPSP_D[ep * 24 + sp] > lb) lb = EPSP_D[ep * 24 + sp];
  for (let d = lb; d <= maxDepth; d++) {
    attemptStart = nodes;
    attemptCap = P2_ATTEMPT_CAP;
    p2Abort = false;
    p2Path = [];
    if (p2dfs(cp, ep, sp, d, -1)) return p2Path.slice();
    if (p2Abort) return null;
  }
  return null;
}

// Merge consecutive same-face moves (U U -> U2, U U' -> cancel, ...).
export function simplify(moves) {
  const out = [];
  for (const m of moves) {
    const f = (m / 3) | 0, q = (m % 3) + 1;
    if (out.length && ((out[out.length - 1] / 3) | 0) === f) {
      const pq = (out[out.length - 1] % 3) + 1;
      const sum = (pq + q) % 4;
      out.pop();
      if (sum === 1) out.push(f * 3 + 0);
      else if (sum === 2) out.push(f * 3 + 1);
      else if (sum === 3) out.push(f * 3 + 2);
    } else {
      out.push(m);
    }
  }
  return out;
}

// Per-cube search statistics (diagnostics; does not affect the solutions).
export const STATS = [];

export function solveCube(facelets) {
  const cube = parseFacelets(facelets);
  if (!cube) return null;
  const tw0 = twistEncode(cube.co), fl0 = flipEncode(cube.eo), sl0 = sliceEncode(cube.ep);
  let lb1 = TWF_D[tw0 * NFL + fl0];
  if (SL_D[sl0] > lb1) lb1 = SL_D[sl0];
  let best = null, bestLen = 99;
  nodes = 0;
  nodeLimit = NODE_BUDGET;
  STATS.length = 0;
  for (let d1 = lb1; d1 <= P1_MAX_DEPTH; d1++) {
    if (nodes > nodeLimit) break;
    const nodesBefore = nodes;
    const stat = { d1, lb1, p1Found: 0, nodesP1: 0, p2Attempts: 0, p2Solved: 0, bestLenAfter: bestLen };
    p1Sols = 0;
    p1Abort = false;
    p1Path = [];
    // Try phase 2 on each phase-1 solution as soon as it is found, so the
    // enumeration stops early once a good total is in hand instead of burning
    // the whole budget collecting solutions first.
    p1Handler = (p1) => {
      stat.p1Found++;
      // Apply p1 to fresh copies (cp/ep permutations only; orientation is
      // irrelevant for the phase-2 coordinates).
      const cp2 = cube.cp.slice(), ep2 = cube.ep.slice();
      for (const m of p1) {
        const ocp = cp2.slice(), oep = ep2.slice();
        for (let t = 0; t < 8; t++) cp2[t] = ocp[MCP[m][t]];
        for (let t = 0; t < 12; t++) ep2[t] = oep[MEP[m][t]];
      }
      const cpI = permEncode(cp2, 8);
      const epI = permEncode(ep2.slice(0, 8), 8);
      const spI = permEncode(ep2.slice(8, 12).map((x) => x - 8), 4);
      let lb2 = CPSP_D[cpI * 24 + spI];
      if (EPSP_D[epI * 24 + spI] > lb2) lb2 = EPSP_D[epI * 24 + spI];
      const maxD2 = Math.min(bestLen - d1 - 1, P2_MAX_DEPTH);
      if (maxD2 >= lb2) {
        stat.p2Attempts++;
        const sol2 = phase2Solve(cpI, epI, spI, maxD2);
        if (sol2) {
          stat.p2Solved++;
          const total = simplify(p1.concat(sol2));
          if (total.length < bestLen) { best = total; bestLen = total.length; }
          if (bestLen <= 18) return true; // good enough: stop everything
        }
      }
      return stat.p2Attempts >= P2_PER_DEPTH || nodes > nodeLimit;
    };
    p1dfs(tw0, fl0, sl0, d1, -1);
    p1Handler = null;
    stat.nodesP1 = nodes - nodesBefore;
    stat.bestLenAfter = bestLen;
    STATS.push(stat);
    if (bestLen <= 18) return best;
    if (bestLen <= 19 && d1 >= 11) break;
  }
  return best;
}

export function nodeCount() { return nodes; }

// ---------------------------------------------------------------------------
// Entry point: solve every instance in the input directory.
// ---------------------------------------------------------------------------
function main() {
  const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
  const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
  for (const id of readdirSync(I).sort()) {
    let text = '';
    try {
      const facelets = readFileSync(join(I, id, 'cube.txt'), 'utf8').trim();
      const sol = solveCube(facelets);
      if (sol) text = sol.map(moveName).join(' ');
    } catch { text = ''; }
    mkdirSync(join(O, id), { recursive: true });
    writeFileSync(join(O, id, 'solution.txt'), text + '\n');
  }
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) main();
