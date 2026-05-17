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
import { evento, trades } from '../db/schema';
import { isNotNull, isNull, eq } from 'drizzle-orm';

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

    const eventosConResultado = await db
        .select()
        .from(evento)
        .where(isNotNull(evento.resultado_final));

    console.log(`📋 Eventos con resultado en BD: ${eventosConResultado.length}\n`);

    let actualizados      = 0;
    let conAnomalia       = 0;
    let sinPendientes     = 0;

    for (const ev of eventosConResultado) {
        const todosTrades = await db
            .select()
            .from(trades)
            .where(eq(trades.id_evento, ev.id));

        const pendientes = todosTrades.filter(t => t.resultado_final === null);

        if (pendientes.length === 0) {
            sinPendientes++;
            continue;
        }

        for (const trade of pendientes) {
            const horas     = horasHastaEvento(trade.timestamp, ev.fecha_tipoff);
            const esLejano  = horas > UMBRAL_HORAS;
            const anomalia  = esLejano ? 'BUG(evento lejano)' : null;
            const resultado = calcResultado(
                ev.resultado_final!,
                ev.equipo_local,
                ev.equipo_visitante,
                trade.equipo_evaluado,
                trade.tipo_operacion
            );

            const bugTag    = esLejano ? ` ⚠️ +${horas.toFixed(0)}h antes` : '';
            const opTag     = trade.tipo_operacion === 'BUY' ? '🟢 BUY' : '🔴 SELL';
            console.log(
                `  ${resultado === 'win' ? '✅' : '❌'} [${opTag}] #${trade.id} ` +
                `${trade.equipo_evaluado} | ${ev.equipo_local} vs ${ev.equipo_visitante} ` +
                `(${ev.resultado_final}) → ${resultado}${bugTag}`
            );

            if (!DRY_RUN) {
                await db
                    .update(trades)
                    .set({ resultado_final: resultado, anomalia })
                    .where(eq(trades.id, trade.id));
            }

            actualizados++;
            if (esLejano) conAnomalia++;
        }
    }

    console.log('\n════════════════════════════════════════════════════');
    console.log(`📊 Resumen${DRY_RUN ? ' (DRY-RUN)' : ''}:`);
    console.log(`   ✅ Trades actualizados:          ${actualizados}`);
    console.log(`   ⚠️  Con anomalía (>48h):          ${conAnomalia}`);
    console.log(`   ⏭️  Eventos sin trades pendientes: ${sinPendientes}`);
}

main().catch(err => {
    console.error('❌ Error:', err);
    process.exit(1);
});
