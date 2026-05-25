/**
 * analisis-modelo.ts — schema v5
 *
 * Consulta la rentabilidad de un modelo con dos niveles de filtro:
 *
 *   Filtro 1 — Trades con pnl_simulado válido (excluye 3 trades con tokens=20.000 bug)
 *   Filtro 2 — Todos los trades resueltos (incluye los 3 anómalos)
 *
 * pnl_simulado ya usa la fórmula con fee 0.98 (calculado en migrate-v5.ts)
 *
 * Uso:
 *   npx tsx src/scripts/analisis-modelo.ts <id_modelo|nombre>
 *
 * Ejemplos:
 *   npx tsx src/scripts/analisis-modelo.ts 2
 *   npx tsx src/scripts/analisis-modelo.ts baseline_ev_positivo
 *   npx tsx src/scripts/analisis-modelo.ts kelly_variable
 */

import Database from 'better-sqlite3';

const arg = process.argv[2];
if (!arg) {
    console.error('❌ Uso: npx tsx src/scripts/analisis-modelo.ts <id_modelo|nombre_estrategia>');
    process.exit(1);
}

const db = new Database('polymarket_bot.sqlite');

// ── Resolver modelo ────────────────────────────────────────────────────────────

const modelo = isNaN(Number(arg))
    ? db.prepare('SELECT * FROM modelo WHERE nombre_estrategia = ?').get(arg) as any
    : db.prepare('SELECT * FROM modelo WHERE id_modelo = ?').get(Number(arg)) as any;

if (!modelo) {
    console.error(`❌ Modelo no encontrado: "${arg}"`);
    const todos = db.prepare('SELECT id_modelo, nombre_estrategia, estado_simulacion FROM modelo ORDER BY id_modelo').all() as any[];
    console.error('   Modelos en BD:');
    todos.forEach(m => console.error(`   ${m.id_modelo}. ${m.nombre_estrategia} [${m.estado_simulacion}]`));
    process.exit(1);
}

// ── Tipos ──────────────────────────────────────────────────────────────────────

interface TradeRow {
    id_trade:          number;
    tipo_orden:        string;
    cuota_ejecutada:   number;
    cantidad_simulada: number;
    estado_posicion:   string;
    pnl_simulado:      number | null;
    prob_oddsapi:      number;
    cuota_polymarket:  number;
    ev_calculado:      number;
    kelly_sugerido:    number;
}

// ── Helpers ────────────────────────────────────────────────────────────────────

function pct(n: number, d: number) {
    return d === 0 ? 'n/a' : (n / d * 100).toFixed(1) + '%';
}
function usd(n: number) {
    return (n >= 0 ? '+$' : '-$') + Math.abs(n).toFixed(2);
}
function yieldStr(pnl: number, staked: number) {
    return staked === 0 ? 'n/a' : (pnl >= 0 ? '+' : '-') + (Math.abs(pnl) / staked * 100).toFixed(2) + '%';
}

// ── Cálculo de resultados ──────────────────────────────────────────────────────

function calcResultados(trades: TradeRow[]) {
    const buy  = { n: 0, wins: 0, staked: 0, pnl: 0 };
    const sell = { n: 0, wins: 0, staked: 0, pnl: 0 };

    for (const t of trades) {
        const pnl    = t.pnl_simulado ?? 0;
        const valido = t.pnl_simulado !== null; // excluye datos anómalos del cálculo financiero
        if (t.tipo_orden === 'BUY') {
            buy.n++;
            if (valido) buy.staked += t.cantidad_simulada;
            if (t.estado_posicion === 'win') buy.wins++;
            buy.pnl += pnl;
        } else {
            sell.n++;
            if (valido) sell.staked += t.cantidad_simulada;
            if (t.estado_posicion === 'win') sell.wins++;
            sell.pnl += pnl;
        }
    }
    return { buy, sell };
}

// ── Imprimir bloque ────────────────────────────────────────────────────────────

function printResultados(label: string, trades: TradeRow[]) {
    const { buy, sell } = calcResultados(trades);
    const totalN      = buy.n + sell.n;
    const totalPnL    = buy.pnl + sell.pnl;
    const totalStaked = buy.staked + sell.staked;

    console.log(`\n${'═'.repeat(60)}`);
    console.log(`  ${label}`);
    console.log(`${'═'.repeat(60)}`);
    console.log(`  Trades evaluados: ${totalN} (${buy.n} BUY + ${sell.n} SELL)\n`);

    // Resumen global
    console.log('  ── RESUMEN GLOBAL ──────────────────────────────────────');
    if (buy.n > 0) {
        console.log(`  BUY  │ n=${String(buy.n).padEnd(3)} │ WR=${pct(buy.wins, buy.n).padEnd(7)} │ Staked=${('$'+buy.staked.toFixed(2)).padEnd(10)} │ P&L=${usd(buy.pnl).padEnd(10)} │ Yield=${yieldStr(buy.pnl, buy.staked)}`);
    }
    if (sell.n > 0) {
        console.log(`  SELL │ n=${String(sell.n).padEnd(3)} │ WR=${pct(sell.wins, sell.n).padEnd(7)} │ Staked=${('$'+sell.staked.toFixed(2)).padEnd(10)} │ P&L=${usd(sell.pnl).padEnd(10)} │ Yield=${yieldStr(sell.pnl, sell.staked)}`);
    }
    console.log(`  ${'─'.repeat(55)}`);
    console.log(`  TOTAL│ n=${String(totalN).padEnd(3)} │ ${''.padEnd(7)} │ Staked=${('$'+totalStaked.toFixed(2)).padEnd(10)} │ P&L=${usd(totalPnL).padEnd(10)} │ Yield=${yieldStr(totalPnL, totalStaked)}`);

    // Métricas de señal (BUY)
    const buyTrades = trades.filter(t => t.tipo_orden === 'BUY');
    if (buyTrades.length > 0) {
        const avgEdge  = buyTrades.reduce((s, t) => s + (t.prob_oddsapi - t.cuota_polymarket), 0) / buyTrades.length;
        const avgEv    = buyTrades.reduce((s, t) => s + t.ev_calculado,   0) / buyTrades.length;
        const avgCuota = buyTrades.reduce((s, t) => s + t.cuota_ejecutada, 0) / buyTrades.length;
        console.log(`\n  ── MÉTRICAS DE SEÑAL (BUY) ─────────────────────────────`);
        console.log(`  Edge medio:    ${(avgEdge * 100).toFixed(2)}%`);
        console.log(`  EV medio:      ${(avgEv * 100).toFixed(2)}%`);
        console.log(`  Cuota media:   ${avgCuota.toFixed(3)}`);
        console.log(`  Break-even WR: ${(avgCuota * 100).toFixed(1)}%  (WR real: ${pct(buy.wins, buy.n)})`);
    }

    // Trades con pnl_simulado nulo (bugs)
    const sinPnl = trades.filter(t => t.pnl_simulado === null);
    if (sinPnl.length > 0) {
        console.log(`\n  ⚠️  ${sinPnl.length} trade(s) con pnl_simulado=NULL (datos anómalos, excluidos del P&L)`);
    }
}

// ── Query principal ────────────────────────────────────────────────────────────

function getTrades(whereExtra: string): TradeRow[] {
    return db.prepare(`
        SELECT
            t.id_trade, t.tipo_orden, t.cuota_ejecutada,
            t.cantidad_simulada, t.estado_posicion, t.pnl_simulado,
            s.prob_oddsapi, s.cuota_polymarket, s.ev_calculado, s.kelly_sugerido
        FROM trade t
        JOIN signal s ON t.id_signal = s.id_signal
        WHERE s.id_modelo = ${modelo.id_modelo}
          AND t.estado_posicion IS NOT NULL
          ${whereExtra}
        ORDER BY t.id_trade
    `).all() as TradeRow[];
}

// ── Ejecución ──────────────────────────────────────────────────────────────────

console.log(`\n${'═'.repeat(60)}`);
console.log(`  ANÁLISIS DE MODELO: ${modelo.nombre_estrategia} [${modelo.estado_simulacion}]`);
console.log(`${'═'.repeat(60)}`);

// Filtro 1: excluye trades con pnl_simulado NULL (3 trades con 20.000 tokens bug)
const tradesF1 = getTrades('AND t.pnl_simulado IS NOT NULL');

// Filtro 2: todos los trades resueltos (incluye los anómalos)
const tradesF2 = getTrades('');

printResultados('Filtro 1 — Sin datos anómalos (pnl_simulado válido)', tradesF1);
printResultados('Filtro 2 — Todos los trades resueltos', tradesF2);

console.log(`\n${'═'.repeat(60)}\n`);
db.close();
