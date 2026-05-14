/**
 * fetch-results.ts
 *
 * Obtiene el resultado final de partidos pasados y actualiza la BD:
 *   - evento.resultado_final : 'local' | 'visitante' | 'empate'
 *   - trades.resultado_final : 'win' | 'loss'
 *     (solo toca filas con resultado_final IS NULL o 'PENDIENTE')
 *
 * Fuentes de datos (por orden de prioridad):
 *   1. The Odds API /scores — match por ID exacto, cubre últimos 3 días (~4 créditos)
 *   2. ESPN API pública    — gratuita, sin auth, histórico ilimitado, match por nombre+fecha
 *
 * Convención BUY/SELL:
 *   BUY  win  = equipo_evaluado ganó (o 'Draw' + empate)
 *   BUY  loss = equipo_evaluado no ganó
 *   SELL win  = equipo_evaluado NO ganó (vendiste tokens sobrevelorados, acertaste)
 *   SELL loss = equipo_evaluado SÍ ganó (vendiste antes de que subiera a 1)
 *
 * Uso:
 *   npx tsx src/scripts/fetch-results.ts            # actualiza BD
 *   npx tsx src/scripts/fetch-results.ts --dry-run  # solo muestra, no modifica
 */

import 'dotenv/config';
import { db } from '../db';
import { evento, trades } from '../db/schema';
import { isNull, and, or, eq } from 'drizzle-orm';
import fetch from 'node-fetch';
import { SPORTS_CONFIG } from '../config/filters';

const DRY_RUN = process.argv.includes('--dry-run');

// ── Configuración ESPN ────────────────────────────────────────────────────────

const ESPN_CONFIG: Record<string, { sport: string; league: string }> = {
    NBA:       { sport: 'basketball', league: 'nba' },
    EPL:       { sport: 'soccer',     league: 'eng.1' },
    LA_LIGA:   { sport: 'soccer',     league: 'esp.1' },
    CHAMPIONS: { sport: 'soccer',     league: 'uefa.champions' },
};

// Mapeo ESPN displayName → nombre en The Odds API (solo los que difieren)
const ESPN_TO_ODDSAPI: Record<string, string> = {
    // EPL
    'Brighton & Hove Albion':       'Brighton and Hove Albion',
    'AFC Bournemouth':              'Bournemouth',
    // La Liga
    'Athletic Club':                'Athletic Bilbao',
    'Athletic de Bilbao':           'Athletic Bilbao',
    'Atlético de Madrid':           'Atlético Madrid',
    'Atletico de Madrid':           'Atlético Madrid',
    'Deportivo Alavés':             'Alavés',
    'Deportivo Alaves':             'Alavés',
    'RC Celta':                     'Celta Vigo',
    'RC Celta de Vigo':             'Celta Vigo',
    'Celta de Vigo':                'Celta Vigo',
    'Rayo Vallecano de Madrid':     'Rayo Vallecano',
    'FC Barcelona':                 'Barcelona',
    'Girona FC':                    'Girona',
    'Getafe CF':                    'Getafe',
    'Villarreal CF':                'Villarreal',
    'Valencia CF':                  'Valencia',
    'RCD Espanyol':                 'Espanyol',
    'RCD Espanyol de Barcelona':    'Espanyol',
    'Levante UD':                   'Levante',
    'Sevilla FC':                   'Sevilla',
    'Real Oviedo':                  'Oviedo',
    'Osasuna':                      'CA Osasuna',
    'Elche':                        'Elche CF',
    'CD Leganés':                   'Leganes',
    'UD Las Palmas':                'Las Palmas',
    'Real Valladolid':              'Real Valladolid',
    // UCL
    'Paris Saint-Germain':          'Paris Saint Germain',
    'Paris SG':                     'Paris Saint Germain',
    'Atlético Madrid':              'Atlético Madrid', // ya correcto
};

// ── Utilidades ────────────────────────────────────────────────────────────────

/** Parsea 'DD/MM/YYYY HH:mm:ss' (UTC almacenado) → Date */
function parseFecha(fecha: string): Date {
    const [datePart, timePart] = fecha.split(' ');
    const [dd, mm, yyyy] = datePart.split('/');
    return new Date(`${yyyy}-${mm}-${dd}T${timePart}Z`);
}

/**
 * Genera la fecha YYYYMMDD para la query ESPN.
 * NBA ajusta UTC→EDT (−4h) porque ESPN usa hora local del partido.
 */
function espnDate(dt: Date, liga: string): string {
    let d = dt;
    if (liga === 'NBA') {
        // Partidos NBA en horario del Este: EDT = UTC−4 (primavera/verano)
        d = new Date(dt.getTime() - 4 * 3600 * 1000);
    }
    const y = d.getUTCFullYear();
    const m = String(d.getUTCMonth() + 1).padStart(2, '0');
    const day = String(d.getUTCDate()).padStart(2, '0');
    return `${y}${m}${day}`;
}

/** Normaliza un nombre de equipo para comparación difusa */
function normTeam(name: string): string {
    return (ESPN_TO_ODDSAPI[name] ?? name)
        .toLowerCase()
        .normalize('NFD')
        .replace(/[̀-ͯ]/g, '') // quita acentos
        .replace(/[^a-z0-9 ]/g, '')      // quita caracteres especiales
        .replace(/\s+/g, ' ')
        .trim();
}

/** Compara un nombre ESPN con un nombre de la BD */
function teamsMatch(espnName: string, dbName: string): boolean {
    if (espnName === dbName) return true;
    const mapped = ESPN_TO_ODDSAPI[espnName];
    if (mapped === dbName) return true;
    return normTeam(espnName) === normTeam(dbName);
}

// ── The Odds API /scores ──────────────────────────────────────────────────────

/**
 * Devuelve un Map<id_evento, resultado> con eventos completados en los últimos N días.
 * Usa ~1 crédito de API por deporte.
 */
async function fetchOddsApiScores(
    apiKey: string,
    sportApiKey: string,
    daysFrom: number
): Promise<Map<string, 'local' | 'visitante' | 'empate'>> {
    const resultMap = new Map<string, 'local' | 'visitante' | 'empate'>();
    const url = `https://api.the-odds-api.com/v4/sports/${sportApiKey}/scores/?apiKey=${apiKey}&daysFrom=${daysFrom}`;

    try {
        const resp = await fetch(url);
        if (!resp.ok) {
            console.warn(`   ⚠️  The Odds API /scores HTTP ${resp.status} para ${sportApiKey}`);
            return resultMap;
        }
        const data = await resp.json() as any[];
        for (const ev of data) {
            if (!ev.completed || !Array.isArray(ev.scores) || ev.scores.length < 2) continue;
            const homeScore = ev.scores.find((s: any) => s.name === ev.home_team);
            const awayScore = ev.scores.find((s: any) => s.name === ev.away_team);
            if (!homeScore || !awayScore) continue;
            const h = parseFloat(homeScore.score);
            const a = parseFloat(awayScore.score);
            if (h > a) resultMap.set(ev.id, 'local');
            else if (a > h) resultMap.set(ev.id, 'visitante');
            else resultMap.set(ev.id, 'empate');
        }
    } catch (err) {
        console.warn(`   ⚠️  Error The Odds API /scores ${sportApiKey}:`, (err as Error).message);
    }

    return resultMap;
}

// ── ESPN API ──────────────────────────────────────────────────────────────────

interface EspnGame {
    homeTeam: string; // normalizado con ESPN_TO_ODDSAPI
    awayTeam: string;
    completed: boolean;
    result: 'local' | 'visitante' | 'empate' | null;
}

/** Obtiene todos los partidos ESPN para un deporte y fecha YYYYMMDD */
async function fetchEspnGames(sport: string, league: string, dateStr: string): Promise<EspnGame[]> {
    const url = `https://site.api.espn.com/apis/site/v2/sports/${sport}/${league}/scoreboard?dates=${dateStr}`;
    const games: EspnGame[] = [];

    try {
        const resp = await fetch(url, {
            headers: { 'User-Agent': 'Mozilla/5.0' },
        });
        if (!resp.ok) return games;
        const data = await resp.json() as any;

        for (const ev of data.events ?? []) {
            const comp = ev.competitions?.[0];
            if (!comp) continue;

            const completed: boolean = comp.status?.type?.completed ?? false;
            const homeComp = comp.competitors?.find((c: any) => c.homeAway === 'home');
            const awayComp = comp.competitors?.find((c: any) => c.homeAway === 'away');
            if (!homeComp || !awayComp) continue;

            const homeTeam = ESPN_TO_ODDSAPI[homeComp.team.displayName] ?? homeComp.team.displayName;
            const awayTeam = ESPN_TO_ODDSAPI[awayComp.team.displayName] ?? awayComp.team.displayName;

            let result: EspnGame['result'] = null;
            if (completed) {
                const h = parseFloat(homeComp.score ?? '0');
                const a = parseFloat(awayComp.score ?? '0');
                if (h > a) result = 'local';
                else if (a > h) result = 'visitante';
                else result = 'empate';
            }

            games.push({ homeTeam, awayTeam, completed, result });
        }
    } catch (err) {
        console.warn(`   ⚠️  ESPN error ${league} ${dateStr}:`, (err as Error).message);
    }

    return games;
}

// ── Lógica de resultado de trade ──────────────────────────────────────────────

function calcTradeResult(
    eventoResultado: 'local' | 'visitante' | 'empate',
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
            eventoResultado === 'local'    ? homeTeam :
            eventoResultado === 'visitante' ? awayTeam : null; // null = empate
        equipoGano = ganador === equipoEvaluado;
    }

    if (tipoOp === 'BUY') {
        return equipoGano ? 'win' : 'loss';
    } else {
        // SELL: ganas si el equipo evaluado NO ganó (vendiste la sobrevaluación)
        return equipoGano ? 'loss' : 'win';
    }
}

// ── Main ──────────────────────────────────────────────────────────────────────

async function main() {
    if (DRY_RUN) console.log('🔍 Modo DRY-RUN — no se modificará la BD\n');

    const apiKey = (process.env.THE_ODDS_API_KEY ?? '').replace(/"/g, '');
    const now = new Date();

    // 1. Eventos pasados sin resultado
    const todosEventos = await db.select().from(evento).where(isNull(evento.resultado_final));
    const pasados = todosEventos.filter(e => parseFecha(e.fecha_tipoff) < now);
    const futuros = todosEventos.filter(e => parseFecha(e.fecha_tipoff) >= now);

    console.log(`📋 Eventos sin resultado: ${todosEventos.length} total`);
    console.log(`   ⏳ Pasados a completar: ${pasados.length}`);
    console.log(`   🔮 Futuros (se omiten): ${futuros.length}\n`);

    if (pasados.length === 0) {
        console.log('✅ No hay eventos pasados pendientes.');
        return;
    }

    // 2. The Odds API /scores — cubre los últimos 3 días por ID exacto
    console.log('🌐 [Paso 1] The Odds API /scores (últimos 3 días)...');
    const oddsMap = new Map<string, 'local' | 'visitante' | 'empate'>();

    if (apiKey) {
        for (const sc of SPORTS_CONFIG) {
            const partial = await fetchOddsApiScores(apiKey, sc.apiKey, 3);
            for (const [id, res] of partial) oddsMap.set(id, res);
            if (partial.size > 0) console.log(`   ✅ ${sc.name}: ${partial.size} resultado(s)`);
        }
    } else {
        console.log('   ⚠️  THE_ODDS_API_KEY no configurada, saltando este paso');
    }
    console.log(`   → Total por ID: ${oddsMap.size} eventos\n`);

    // 3. ESPN — histórico por nombre de equipo + fecha
    console.log('📡 [Paso 2] ESPN API (histórico)...');
    // Cache: liga+fecha → EspnGame[]
    const espnCache = new Map<string, EspnGame[]>();

    // 4. Procesar cada evento
    let actualizados = 0;
    let noEncontrados = 0;
    let aún_en_progreso = 0;

    console.log('\n────────────────────────────────────────────────────');

    for (const ev of pasados) {
        let resultado: 'local' | 'visitante' | 'empate' | null = null;
        let fuente = '';

        // A) The Odds API por ID
        if (oddsMap.has(ev.id)) {
            resultado = oddsMap.get(ev.id)!;
            fuente = 'OddsAPI';
        }

        // B) ESPN por equipo + fecha
        if (!resultado) {
            const conf = ESPN_CONFIG[ev.liga];
            if (conf) {
                const dt = parseFecha(ev.fecha_tipoff);
                const dateStr = espnDate(dt, ev.liga);
                const cacheKey = `${ev.liga}_${dateStr}`;

                if (!espnCache.has(cacheKey)) {
                    const games = await fetchEspnGames(conf.sport, conf.league, dateStr);
                    espnCache.set(cacheKey, games);
                }

                const games = espnCache.get(cacheKey)!;
                const match = games.find(
                    g => teamsMatch(g.homeTeam, ev.equipo_local) &&
                         teamsMatch(g.awayTeam, ev.equipo_visitante)
                );

                if (match) {
                    if (!match.completed) {
                        aún_en_progreso++;
                        console.log(`⏳ En progreso: ${ev.equipo_local} vs ${ev.equipo_visitante} (${ev.liga})`);
                        continue;
                    }
                    resultado = match.result;
                    fuente = 'ESPN';
                }
            }
        }

        if (!resultado) {
            noEncontrados++;
            console.log(`❓ No encontrado: ${ev.equipo_local} vs ${ev.equipo_visitante} (${ev.liga} | ${ev.fecha_tipoff})`);
            continue;
        }

        // C) Actualizar evento y trades
        const label = resultado === 'local'     ? ev.equipo_local :
                      resultado === 'visitante'  ? ev.equipo_visitante : 'EMPATE';

        // Trades vinculados que necesitan resultado (NULL o 'PENDIENTE')
        const relatedTrades = await db
            .select()
            .from(trades)
            .where(and(
                eq(trades.id_evento, ev.id),
                or(isNull(trades.resultado_final), eq(trades.resultado_final, 'PENDIENTE'))
            ));

        if (!DRY_RUN) {
            await db.update(evento)
                .set({ resultado_final: resultado })
                .where(eq(evento.id, ev.id));

            for (const t of relatedTrades) {
                const res = calcTradeResult(resultado, ev.equipo_local, ev.equipo_visitante, t.equipo_evaluado, t.tipo_operacion);
                await db.update(trades)
                    .set({ resultado_final: res })
                    .where(eq(trades.id, t.id));
            }
        }

        actualizados++;
        const tradesTag = relatedTrades.length > 0 ? ` | ${relatedTrades.length} trade(s)` : ' | sin trades pendientes';
        console.log(`✅ [${fuente}] ${ev.equipo_local} vs ${ev.equipo_visitante} → ${label}${tradesTag}`);
    }

    // 5. Resumen
    console.log('\n════════════════════════════════════════════════════');
    console.log(`📊 Resumen${DRY_RUN ? ' (DRY-RUN)' : ''}:`);
    console.log(`   ✅ Actualizados:          ${actualizados} eventos`);
    console.log(`   ❓ No encontrados:         ${noEncontrados} eventos`);
    console.log(`   ⏳ Aún en progreso:        ${aún_en_progreso} eventos`);
    console.log(`   🔮 Futuros (omitidos):     ${futuros.length} eventos`);

    if (noEncontrados > 0) {
        console.log('\n💡 Los "no encontrados" pueden ser:');
        console.log('   - Partidos de 2ª división (Oviedo, Elche) — no aparecen en feeds La Liga');
        console.log('   - Nombres de equipo sin mapeo en ESPN_TO_ODDSAPI');
        console.log('   - Añade el mapeo en ESPN_TO_ODDSAPI y vuelve a ejecutar');
    }
}

main().catch(err => {
    console.error('❌ Error fatal:', err);
    process.exit(1);
});
