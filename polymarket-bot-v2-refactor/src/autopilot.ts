/**
 * AUTOPILOT v2.0
 * 
 * Scheduler inteligente que programa escaneos antes de cada partido.
 * Cambios: Renombrado SGO -> TheOddsAPI
 */

import schedule from 'node-schedule';
import dayjs from 'dayjs';
import utc from 'dayjs/plugin/utc';
import timezone from 'dayjs/plugin/timezone';
import { fetchOddsWithFallback } from './api/theoddsapi';
import { runOrchestratorCycle } from './orchestrator';

// Plugin loading
dayjs.extend(utc);
dayjs.extend(timezone);

const ET_TIMEZONE = 'America/New_York';

console.log('🤖 Autopilot v2.0 Iniciado');
console.log('   Oráculo: Pinnacle (The Odds API)');
console.log('   Esperando al Job Maestro Diario (09:00 AM ET)...\n');

// Job Maestro: Se ejecuta todos los días a las 09:00 AM Hora del Este
const dailyRule = new schedule.RecurrenceRule();
dailyRule.hour = 9;
dailyRule.minute = 0;
dailyRule.tz = ET_TIMEZONE;

async function runMasterJob() {
    console.log(`\n${'='.repeat(60)}`);
    console.log(`[${new Date().toISOString()}] 📅 JOB MAESTRO: Calendario diario`);
    console.log(`${'='.repeat(60)}`);

    try {
        // Obtener partidos del día usando Pinnacle via The Odds API
        const oddsData = await fetchOddsWithFallback('basketball_nba');
        
        if (!oddsData || !Array.isArray(oddsData)) {
            console.log(`⚠️ No se pudo obtener el calendario hoy.`);
            return;
        }

        const now = dayjs();
        let gamesScheduled = 0;

        for (const match of oddsData) {
            const tipoffTime = dayjs(match.commence_time);

            // Ignorar partidos pasados o de más de 48 horas en el futuro
            if (tipoffTime.isBefore(now) || tipoffTime.diff(now, 'hour') > 48) {
                continue;
            }

            gamesScheduled++;
            console.log(`\n🏀 ${match.home_team} vs ${match.away_team}`);
            console.log(`   Tipoff: ${tipoffTime.tz(ET_TIMEZONE).format('YYYY-MM-DD HH:mm:ss')} ET`);

            // Programar ventanas de ejecución
            scheduleOrchestratorRun(match.id, tipoffTime, 12 * 60); // T-12 horas
            scheduleOrchestratorRun(match.id, tipoffTime, 4 * 60);  // T-4 horas
            scheduleOrchestratorRun(match.id, tipoffTime, 2 * 60);  // T-2 horas
            scheduleOrchestratorRun(match.id, tipoffTime, 60);      // T-60 minutos
            scheduleOrchestratorRun(match.id, tipoffTime, 45);      // T-45 minutos
            scheduleOrchestratorRun(match.id, tipoffTime, 30);      // T-30 minutos
            scheduleOrchestratorRun(match.id, tipoffTime, 15);      // T-15 minutos
        }

        console.log(`\n✅ ${gamesScheduled} partidos programados para hoy`);

    } catch (error) {
        console.error("❌ Error en el Job Maestro:", error);
    }
}

schedule.scheduleJob(dailyRule, runMasterJob);

// Bootstrap: ejecutar inmediatamente al iniciar
runMasterJob();

// Memoria para evitar llamadas redundantes a la API
const scheduledTimes = new Set<string>();

function scheduleOrchestratorRun(gameId: string, tipoffTime: dayjs.Dayjs, minutesBefore: number) {
    const runTime = tipoffTime.subtract(minutesBefore, 'minute');

    // Solo programar si está al menos 30 segundos en el futuro
    if (runTime.valueOf() > Date.now() + 30000) {
        const timeKey = runTime.tz(ET_TIMEZONE).format('YYYY-MM-DD HH:mm');

        // Agrupar ejecuciones del mismo minuto para ahorrar API calls
        if (!scheduledTimes.has(timeKey)) {
            scheduledTimes.add(timeKey);

            schedule.scheduleJob(runTime.toDate(), async () => {
                console.log(`\n⏳ [AUTOPILOT T-${minutesBefore}m] Bloque ${timeKey}`);
                try {
                    await runOrchestratorCycle();
                } catch (error) {
                    console.error(`❌ Fallo en bloque ${timeKey}:`, error);
                }
            });
            console.log(`   🗓️  T-${minutesBefore}m → ${runTime.tz(ET_TIMEZONE).format('HH:mm')} ET`);
        } else {
            console.log(`   🔗  T-${minutesBefore}m acoplado a bloque existente`);
        }
    }
}
