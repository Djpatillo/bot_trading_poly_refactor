/**
 * AUTOPILOT v3.0
 *
 * Diseño dinámico multi-deporte con presupuesto de 15 llamadas/día a The Odds API.
 *
 * Componentes:
 * 1. Job Maestro (08:30 ET) — reconocimiento diario, programa ventanas por deporte
 * 2. Window Scheduler — un único crono por partido × deporte
 *
 * Ventanas óptimas:
 * - Fútbol (1x2): T-58min — post-alineación (Pinnacle repreciado, Polymarket no)
 * - NBA/h2h:     T-28min — post-deadline de lesiones + warm-up confirmado
 */

import schedule from 'node-schedule';
import fs from 'fs';
import path from 'path';
import dayjs from 'dayjs';
import utc from 'dayjs/plugin/utc';
import timezone from 'dayjs/plugin/timezone';
import { fetchOddsWithFallback } from './api/theoddsapi';
import { runOrchestratorCycle, isScanInProgress } from './orchestrator';
import { SPORTS_CONFIG, SportConfig } from './config/filters';

dayjs.extend(utc);
dayjs.extend(timezone);

const ET_TIMEZONE = 'America/New_York';

// ============================================
// GESTOR DE PRESUPUESTO
// ============================================

const DAILY_BUDGET    = 15;
const SOCCER_OFFSET_MIN = 58;  // T-58min para fútbol (post-alineación ~T-60min)
const NBA_OFFSET_MIN    = 28;  // T-28min para NBA (alineaciones ~T-30min)

let dailyCallsUsed = 0;

function syncBudgetFromFile() {
    const counterFile = path.resolve(__dirname, '../.theoddsapi_usage.json');
    const todayStr = new Date().toISOString().split('T')[0];
    try {
        if (fs.existsSync(counterFile)) {
            const data = JSON.parse(fs.readFileSync(counterFile, 'utf-8'));
            if (data.date === todayStr) {
                dailyCallsUsed = data.count;
                console.log(`📊 [BUDGET] Sincronizado desde disco: ${dailyCallsUsed}/${DAILY_BUDGET} llamadas usadas hoy`);
            }
        }
    } catch (e) { /* fichero corrupto o ausente → empieza en 0 */ }
}

function canMakeCall(): boolean {
    if (dailyCallsUsed >= DAILY_BUDGET) {
        console.log(`🛑 [BUDGET] Límite diario alcanzado (${dailyCallsUsed}/${DAILY_BUDGET})`);
        return false;
    }
    return true;
}

function recordCall() {
    dailyCallsUsed++;
    console.log(`📊 [BUDGET] ${dailyCallsUsed}/${DAILY_BUDGET} llamadas usadas hoy`);
}

// Reset del contador a medianoche — cancela también los cronos del día anterior
schedule.scheduleJob('0 0 * * *', () => {
    dailyCallsUsed = 0;
    const cancelledCount = windowJobs.size;
    for (const job of windowJobs.values()) job.cancel();
    windowJobs.clear();
    scheduledWindows.clear();
    console.log(`🔄 [BUDGET] Presupuesto diario reiniciado (${cancelledCount} cronos cancelados)`);
});

// ============================================
// WINDOW SCHEDULER
// ============================================

const scheduledWindows = new Set<string>();
// Fix B: mapa de jobs activos para poder cancelarlos en el reset de medianoche
const windowJobs = new Map<string, schedule.Job>();

function getWindowOffset(sport: SportConfig): number {
    return sport.marketType === '1x2' ? SOCCER_OFFSET_MIN : NBA_OFFSET_MIN;
}

function scheduleWindow(sport: SportConfig, kickoffTime: dayjs.Dayjs) {
    const offsetMinutes = getWindowOffset(sport);
    const triggerTime = kickoffTime.subtract(offsetMinutes, 'minute');

    if (triggerTime.valueOf() <= Date.now()) return;

    // Agrupar partidos cuya ventana cae en el mismo minuto (mismo deporte, misma franja)
    const windowKey = `${sport.apiKey}_${triggerTime.format('YYYY-MM-DD HH:mm')}`;
    if (scheduledWindows.has(windowKey)) {
        console.log(`   🔗 [${sport.name}] T-${offsetMinutes}m acoplado → ${triggerTime.tz(ET_TIMEZONE).format('HH:mm')} ET`);
        return;
    }

    scheduledWindows.add(windowKey);

    // Fix A: guardamos el job para poder cancelarlo en el reset de medianoche (Fix B)
    const job = schedule.scheduleJob(triggerTime.toDate(), async () => {
        if (!canMakeCall()) return;

        // Fix A: verificar el mutex ANTES de consumir presupuesto.
        // Si hay un escaneo en curso (ej. EPL y LA_LIGA tienen ventana al mismo minuto),
        // salimos sin gastar crédito — el scan activo ya cubre el ciclo.
        if (isScanInProgress()) {
            console.log(`⚠️ [WINDOW] ${sport.name} T-${offsetMinutes}m: escaneo en curso, ventana omitida (presupuesto preservado)`);
            return;
        }

        console.log(`\n${'─'.repeat(50)}`);
        console.log(`⏳ [AUTOPILOT] Ventana ${sport.name} T-${offsetMinutes}min`);
        console.log(`   Hora: ${triggerTime.tz(ET_TIMEZONE).format('HH:mm')} ET`);
        recordCall();

        try {
            await runOrchestratorCycle(sport, undefined, `WINDOW_${sport.name}_T${offsetMinutes}`);
        } catch (error) {
            console.error(`❌ [${sport.name}] Error en ventana T-${offsetMinutes}m:`, error);
        }
    });
    // Fix B: registrar el job para cancelación en medianoche
    if (job) windowJobs.set(windowKey, job);

    console.log(`   🗓️  [${sport.name}] T-${offsetMinutes}m → ${triggerTime.tz(ET_TIMEZONE).format('HH:mm')} ET (kick-off ${kickoffTime.tz(ET_TIMEZONE).format('HH:mm')} ET)`);
}

// ============================================
// JOB MAESTRO DIARIO — 08:30 AM ET
// ============================================

async function runMasterJob() {
    console.log(`\n${'='.repeat(60)}`);
    console.log(`[${new Date().toISOString()}] 📅 JOB MAESTRO — Calendario diario`);
    console.log(`${'='.repeat(60)}`);

    const activeSports = SPORTS_CONFIG.filter(s => s.enabled);
    let totalGames = 0;

    for (const sport of activeSports) {
        if (!canMakeCall()) {
            console.log(`⚠️ Budget agotado durante reconocimiento. Abortando.`);
            break;
        }

        console.log(`\n🔍 Reconocimiento ${sport.name}...`);
        recordCall();

        const oddsData = await fetchOddsWithFallback(sport.apiKey);

        if (!oddsData || !Array.isArray(oddsData) || oddsData.length === 0) {
            console.log(`   ⚠️ Sin eventos disponibles hoy`);
            continue;
        }

        const now = dayjs();
        let gamesForSport = 0;

        for (const game of oddsData) {
            const kickoff = dayjs(game.commence_time);

            // Solo próximas 48h, sin eventos ya iniciados
            if (kickoff.isBefore(now) || kickoff.diff(now, 'hour') > 48) continue;

            scheduleWindow(sport, kickoff);
            gamesForSport++;
        }

        totalGames += gamesForSport;
        console.log(`   ✅ ${gamesForSport} partidos de ${sport.name} en las próximas 48h`);
    }

    console.log(`\n📅 Total: ${totalGames} partidos programados`);
    console.log(`📊 [BUDGET] Post-reconocimiento: ${dailyCallsUsed}/${DAILY_BUDGET} llamadas usadas`);
    console.log(`   Cronos programados: ${scheduledWindows.size}`);
}

// ============================================
// ARRANQUE
// ============================================

console.log(`\n${'='.repeat(60)}`);
console.log(`🤖 AUTOPILOT v3.0 — Multi-deporte`);
console.log(`${'='.repeat(60)}`);
console.log(`   Budget diario:    ${DAILY_BUDGET} llamadas a The Odds API`);
console.log(`   Ventana fútbol:   T-${SOCCER_OFFSET_MIN}min (post-alineación)`);
console.log(`   Ventana NBA/h2h:  T-${NBA_OFFSET_MIN}min (post-injury report)`);
console.log(`   Deportes activos: ${SPORTS_CONFIG.filter(s => s.enabled).map(s => s.name).join(', ')}`);
console.log(`${'='.repeat(60)}\n`);

// Job Maestro a las 08:30 ET cada día
schedule.scheduleJob({ hour: 8, minute: 30, tz: ET_TIMEZONE }, runMasterJob);

// Bootstrap: sincronizar presupuesto desde disco y arrancar el reconocimiento inicial
syncBudgetFromFile();
runMasterJob();
