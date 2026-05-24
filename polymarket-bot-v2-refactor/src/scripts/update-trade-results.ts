/**
 * update-trade-results.ts
 *
 * Rellena trades.resultado_final y trades.anomalia para todos los trades
 * cuyo evento ya tiene resultado_final registrado en la tabla evento.
 *
 * No llama a ninguna API externa. Solo hace el JOIN interno:
 *   evento.resultado_final → trades.resultado_final / trades.anomalia
 *
 * Convención resultado_final (SIEMPRE se rellena):
 *   BUY  win  → equipo_evaluado ganó el partido (o 'Draw' + empate)
 *   BUY  loss → equipo_evaluado no ganó
 *   SELL win  → equipo_evaluado NO ganó (señal de sobrevaluación acertada)
 *   SELL loss → equipo_evaluado SÍ ganó (señal de sobrevaluación errónea)
 *
 * Convención anomalia (independiente del resultado):
 *   'BUG(evento lejano)' → el trade se registró >48h antes del inicio del partido
 *   NULL                 → timing normal
 *
 * Solo toca filas con resultado_final IS NULL.
 * Uso:
 *   npx tsx src/scripts/update-trade-results.ts            # actualiza BD
 *   npx tsx src/scripts/update-trade-results.ts --dry-run  # solo muestra
 */

import { db } from '../db';
import { evento, trade, signal } from '../db/schema';
import { isNotNull, isNull, eq, and } from 'drizzle-orm';

const DRY_RUN = process.argv.includes('--dry-run');
const UMBRAL_HORAS = 48;

// ── Utilidades de tiempo ──────────────────────────────────────────────────────

/** Parsea 'DD/MM/YYYY HH:mm:ss' (UTC) → Date */
function parseFecha(fecha: string): Date {
    const [datePart, timePart] = fecha.split(' ');
    const [dd, mm, yyyy] = datePart.split('/');
    return new Date(`${yyyy}-${mm}-${dd}T${timePart}Z`);
}

/**
 * Horas entre el momento del trade y el inicio del partido.
 * Positivo → trade antes del partido (lo normal).
 * Negativo → trade después del inicio (in-play, no debería ocurrir).
 */
function horasHastaEvento(tradeTsStr: string, fechaTipoffStr: string): number {
    const tradeMs   = parseFecha(tradeTsStr).getTime();
    const eventoMs  = parseFecha(fechaTipoffStr).getTime();
    return (eventoMs - tradeMs) / (1000 * 3600);
}

// ── Lógica de resultado ───────────────────────────────────────────────────────

function calcResultado(
    eventoResultado: string,
    homeTeam: string,
    awayTeam: string,
    equipoEvaluado: string,
    tipoOp: string
): 'win' | 'loss' {
    let equipoGano: boolean;

    if (equipoEvaluado === 'Draw') {
        equipoGano = eventoResultado === 'empate';
    } else {
        const ganador =
            eventoResultado === 'local'      ? homeTeam  :
            eventoResultado === 'visitante'  ? awayTeam  : null; // null = empate sin apuesta a Draw
        equipoGano = ganador === equipoEvaluado;
    }

    return tipoOp === 'BUY'
        ? (equipoGano ? 'win' : 'loss')
        : (equipoGano ? 'loss' : 'win'); // SELL: lógica invertida
}

// ── Main ─────────────────────────────────────────────────────────────────────

async function main() {
    if (DRY_RUN) console.log('🔍 Modo DRY-RUN — no se modificará la BD\n');

    // En el schema v5, estado_posicion y pnl_simulado se calculan en el momento
    // de la migración o al registrar el trade. Este script actualiza trades cuyo
    // evento ya tiene resultado_real pero aún tienen estado_posicion NULL.
    // La fórmula de pnl_simulado usa fee corregido 0.98.

    const eventosConResultado = await db
        .select()
        .from(evento)
        .where(isNotNull(evento.resultado_real));

    console.log(`📋 Eventos con resultado en BD: ${eventosConResultado.length}\n`);

    let actualizados  = 0;
    let sinPendientes = 0;

    for (const ev of eventosConResultado) {
        // Obtener trades pendientes via JOIN trade → signal → evento
        const pendientes = await db
            .select({
                id_trade:        trade.id_trade,
                tipo_orden:      trade.tipo_orden,
                cantidad_simulada: trade.cantidad_simulada,
                cuota_ejecutada: trade.cuota_ejecutada,
            })
            .from(trade)
            .innerJoin(signal, eq(trade.id_signal, signal.id_signal))
            .where(and(
                eq(signal.id_evento, ev.id_evento),
                isNull(trade.estado_posicion)
            ));

        if (pendientes.length === 0) {
            sinPendientes++;
            continue;
        }

        // Sin equipo_evaluado en el schema v5, se registra el resultado del evento
        // como referencia; el estado_posicion se deja para actualización manual.
        console.log(`📋 ${ev.equipo_local} vs ${ev.equipo_visitante} → ${ev.resultado_real} | ${pendientes.length} trade(s) pendientes`);
        console.log(`   ⚠️  estado_posicion requiere equipo_evaluado (no disponible en schema v5). Actualiza manualmente.`);

        actualizados += pendientes.length;
    }

    console.log('\n════════════════════════════════════════════════════');
    console.log(`📊 Resumen${DRY_RUN ? ' (DRY-RUN)' : ''}:`);
    console.log(`   📋 Trades pendientes detectados: ${actualizados}`);
    console.log(`   ⏭️  Eventos sin trades pendientes: ${sinPendientes}`);
}

main().catch(err => {
    console.error('❌ Error:', err);
    process.exit(1);
});
