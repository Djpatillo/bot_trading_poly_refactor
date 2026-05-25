/**
 * resumen-modelos.ts
 *
 * Muestra un resumen comparativo de todos los modelos en una sola tabla.
 * Excluye trades con pnl_simulado NULL (datos anómalos conocidos).
 *
 * Uso:
 *   npx tsx src/scripts/resumen-modelos.ts
 */

import Database from 'better-sqlite3';
import path from 'path';

const db = new Database(path.join(process.cwd(), 'polymarket_bot.sqlite'), { readonly: true });

// ── Tipos ──────────────────────────────────────────────────────────────────────

interface ModeloRow {
    id_modelo:          number;
    nombre_estrategia:  string;
    estado_simulacion:  string;
}

interface StatsRow {
    id_modelo:   number;
    tipo_orden:  string;
    n:           number;
    wins:        number;
    staked:      number;
    pnl:         number;
}

interface PendientesRow {
    id_modelo: number;
    pendientes: number;
}

interface AnomaliaRow {
    id_modelo: number;
    anomalias: number;
}

// ── Helpers ────────────────────────────────────────────────────────────────────

function pct(n: number, d: number): string {
    return d === 0 ? '  n/a ' : (n / d * 100).toFixed(1).padStart(5) + '%';
}

function usd(n: number): string {
    const sign = n >= 0 ? '+' : '-';
    return sign + '$' + Math.abs(n).toFixed(2);
}

function yieldStr(pnl: number, staked: number): string {
    if (staked === 0) return '  n/a ';
    const sign = pnl >= 0 ? '+' : '-';
    return sign + (Math.abs(pnl) / staked * 100).toFixed(2) + '%';
}

function pad(s: string, n: number): string {
    return s.length >= n ? s : s + ' '.repeat(n - s.length);
}

function rpad(s: string, n: number): string {
    return s.length >= n ? s : ' '.repeat(n - s.length) + s;
}

// ── Consultas ──────────────────────────────────────────────────────────────────

const modelos = db.prepare(
    'SELECT * FROM modelo ORDER BY id_modelo'
).all() as ModeloRow[];

const stats = db.prepare(`
    SELECT
        s.id_modelo,
        t.tipo_orden,
        COUNT(*)                                               AS n,
        SUM(CASE WHEN t.estado_posicion = 'win' THEN 1 ELSE 0 END) AS wins,
        SUM(t.cantidad_simulada)                               AS staked,
        SUM(t.pnl_simulado)                                    AS pnl
    FROM trade t
    JOIN signal s ON t.id_signal = s.id_signal
    WHERE t.estado_posicion IS NOT NULL
      AND t.pnl_simulado    IS NOT NULL
    GROUP BY s.id_modelo, t.tipo_orden
    ORDER BY s.id_modelo, t.tipo_orden
`).all() as StatsRow[];

const pendientes = db.prepare(`
    SELECT s.id_modelo, COUNT(*) AS pendientes
    FROM trade t
    JOIN signal s ON t.id_signal = s.id_signal
    WHERE t.estado_posicion IS NULL
    GROUP BY s.id_modelo
`).all() as PendientesRow[];

const anomalias = db.prepare(`
    SELECT s.id_modelo, COUNT(*) AS anomalias
    FROM trade t
    JOIN signal s ON t.id_signal = s.id_signal
    WHERE t.estado_posicion IS NOT NULL
      AND t.pnl_simulado    IS NULL
    GROUP BY s.id_modelo
`).all() as AnomaliaRow[];

// ── Combinar datos por modelo ──────────────────────────────────────────────────

interface ResumenModelo {
    id:          number;
    nombre:      string;
    estado:      string;
    nBuy:        number;
    nSell:       number;
    wins:        number;
    totalN:      number;
    staked:      number;
    pnl:         number;
    pendientes:  number;
    anomalias:   number;
}

const resumen: ResumenModelo[] = modelos.map(m => {
    const buyRow  = stats.find(r => r.id_modelo === m.id_modelo && r.tipo_orden === 'BUY');
    const sellRow = stats.find(r => r.id_modelo === m.id_modelo && r.tipo_orden === 'SELL');
    const pend    = pendientes.find(r => r.id_modelo === m.id_modelo);
    const anom    = anomalias.find(r => r.id_modelo === m.id_modelo);

    const nBuy  = buyRow?.n    ?? 0;
    const nSell = sellRow?.n   ?? 0;
    const wins  = (buyRow?.wins ?? 0) + (sellRow?.wins ?? 0);

    return {
        id:         m.id_modelo,
        nombre:     m.nombre_estrategia,
        estado:     m.estado_simulacion,
        nBuy,
        nSell,
        wins,
        totalN:     nBuy + nSell,
        staked:     (buyRow?.staked ?? 0) + (sellRow?.staked ?? 0),
        pnl:        (buyRow?.pnl   ?? 0) + (sellRow?.pnl   ?? 0),
        pendientes: pend?.pendientes ?? 0,
        anomalias:  anom?.anomalias  ?? 0,
    };
});

// ── Imprimir tabla ─────────────────────────────────────────────────────────────

const LINE  = '═'.repeat(82);
const DIVL  = '─'.repeat(82);

console.log(`\n${LINE}`);
console.log('  RENTABILIDAD POR MODELO');
console.log(`${LINE}`);

const hdr = [
    pad('Modelo', 26),
    pad('Estado',  8),
    rpad('BUY',  4),
    rpad('SELL', 4),
    rpad('WR',   7),
    rpad('Staked', 10),
    rpad('P&L',   10),
    rpad('Yield',  8),
].join('  ');
console.log(`\n  ${hdr}`);
console.log(`  ${DIVL}`);

for (const r of resumen) {
    const activo = r.estado === 'activo' ? ' ★' : '  ';
    const nombre = pad(r.nombre + activo, 26);
    const estado = pad(r.estado, 8);
    const nBuy   = rpad(String(r.nBuy),   4);
    const nSell  = rpad(String(r.nSell),  4);
    const wr     = rpad(pct(r.wins, r.totalN), 7);
    const staked = rpad(r.staked > 0 ? '$' + r.staked.toFixed(2) : '—', 10);
    const pnl    = rpad(r.totalN > 0 ? usd(r.pnl) : '—', 10);
    const yld    = rpad(r.staked > 0 ? yieldStr(r.pnl, r.staked) : '—', 8);

    console.log(`  ${nombre}  ${estado}  ${nBuy}  ${nSell}  ${wr}  ${staked}  ${pnl}  ${yld}`);
}

console.log(`  ${DIVL}`);

// Totales globales (suma de todos los modelos — informativo)
const totalN      = resumen.reduce((s, r) => s + r.totalN,  0);
const totalWins   = resumen.reduce((s, r) => s + r.wins,    0);
const totalStaked = resumen.reduce((s, r) => s + r.staked,  0);
const totalPnl    = resumen.reduce((s, r) => s + r.pnl,     0);
const totalPend   = resumen.reduce((s, r) => s + r.pendientes, 0);
const totalAnom   = resumen.reduce((s, r) => s + r.anomalias,  0);

const totNombre = pad('TOTAL (todos los modelos)', 26);
const totEst    = pad('',    8);
const totN      = rpad(String(totalN), 4);
const totWr     = rpad(pct(totalWins, totalN), 7);
const totSt     = rpad('$' + totalStaked.toFixed(2), 10);
const totPnl    = rpad(usd(totalPnl), 10);
const totYld    = rpad(yieldStr(totalPnl, totalStaked), 8);
console.log(`  ${totNombre}  ${totEst}  ${totN}        ${totWr}  ${totSt}  ${totPnl}  ${totYld}`);

// ── Pie de tabla ───────────────────────────────────────────────────────────────

console.log(`\n  ★  modelo activo (ejecuta órdenes reales cuando DRY_RUN=false)`);

if (totalPend > 0) {
    console.log(`\n  ⏳ Trades pendientes de resultado: ${totalPend}`);
    console.log(`     (el partido aún no ha terminado o no se ha actualizado la BD)`);
    console.log(`     → Actualizar con: npx tsx src/scripts/fetch-results.ts`);
}

if (totalAnom > 0) {
    console.log(`\n  ⚠️  Trades excluidos por datos anómalos (pnl_simulado=NULL): ${totalAnom}`);
    console.log(`     (tokens erróneos detectados en auditoría; no afectan al cálculo)`);
}

console.log(`\n  Detalle completo de un modelo:`);
console.log(`     npx tsx src/scripts/analisis-modelo.ts <nombre_o_id>`);
console.log(`\n${LINE}\n`);

db.close();
