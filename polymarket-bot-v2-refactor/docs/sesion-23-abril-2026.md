# Sesión de desarrollo — 23 de abril de 2026

**Proyecto:** TFG — Bot de trading cuantitativo para Polymarket  
**Autor:** Daniel Rey Rostro  
**Fecha:** 23 de abril de 2026  
**Objetivo:** Limpieza de código — eliminar código muerto, archivos obsoletos y dependencias redundantes sin alterar ninguna funcionalidad de producción.

**Resultado:** de 20 ficheros `.ts` a 13, eliminadas ~400 líneas de código muerto, reducida 1 dependencia npm.

---

## Archivos eliminados

### Scripts de test simples

| Archivo | Motivo |
|---------|--------|
| `src/index.ts` | Test básico de integración CLOB + Gamma. Superado por `test-analyzer.ts`, que hace lo mismo con más detalle. No referenciado desde ningún módulo. |
| `src/test-match.ts` | Test de matching de 30 líneas. La lógica de matching determinista completa vive en `orchestrator.ts`. Este archivo no añadía cobertura real. |

### Migraciones ya ejecutadas

| Archivo | Motivo |
|---------|--------|
| `src/db/migrate.ts` | Migración v2 del schema (eliminación de tablas obsoletas, reconstrucción de signals/trades/evento). Ejecutada en su momento. La BD ya tiene el schema correcto. |
| `src/db/migrate-add-liquidez.ts` | Migración que añadió la columna `liquidez` a la tabla `trades`. Ejecutada el 20/04/2026. Mantenerla era un riesgo de re-ejecución accidental. |

### Script de riesgo financiero

| Archivo | Motivo |
|---------|--------|
| `src/execute-real-order.ts` | Script manual para enviar una orden real a Mainnet de Polygon. Tenía hardcodeados `DRY_RUN=false` y `ENABLE_TRADING=true`. Su presencia en el repositorio era un riesgo: una ejecución accidental habría enviado una orden real. No hay ningún escenario de producción donde sea necesario. |

### Documentación duplicada

| Archivo | Motivo |
|---------|--------|
| `docs/CLAUDE.md` | Copia antigua del contexto del agente. El archivo canónico y actualizado es `CLAUDE.md` en la raíz del proyecto. |

---

## Código muerto eliminado en `src/api/theoddsapi.ts`

### `TeamDictionary` (~122 líneas)

Diccionario de normalización de nombres de equipo heredado de v1.0. En v2, el matching entre Polymarket y The Odds API se hace con `POLYMARKET_TO_ODDS`, que tiene un propósito más preciso: mapear los nombres exactos del `event_title` de Polymarket a los nombres canónicos de The Odds API.

`TeamDictionary` usaba apodos cortos (`'Lakers'`, `'Barça'`, `'Leafs'`) para normalización general, lo que no encaja con el matching determinista de v2 que trabaja con nombres completos parseados del `event_title`. El diccionario llevaba sin usarse desde la refactorización de v2.

### `normalizeTeamName()` (4 líneas)

Función que envolvía `TeamDictionary`. Eliminada junto con el diccionario.

### `fetchSportsGameOddsData` (1 línea)

Alias de compatibilidad hacia atrás que apuntaba a `fetchOddsWithFallback`. Era un remanente del renombrado SGO → TheOddsAPI de v1 a v2. No referenciado desde ningún módulo activo.

### Import `normalizeTeamName` en `src/test-analyzer.ts`

La función se importaba pero no se usaba en el cuerpo del archivo. Eliminado el import.

---

## Documentación archivada en `docs/archive/`

| Archivo | Motivo |
|---------|--------|
| `docs/fase1-multi-deporte.md` | Plan de la Fase 1 (multi-deporte). La fase está completamente implementada. El documento tenía valor durante el desarrollo pero genera ruido como referencia activa. |
| `docs/fix-soccer-binary-markets.md` | Notas sobre la corrección de mercados binarios Yes/No en fútbol. El fix está aplicado y estabilizado en el código. |

Ambos documentos se conservan en `docs/archive/` para referencia histórica del TFG.

---

## Dependencia eliminada: `sqlite3`

El proyecto usa `better-sqlite3` como driver SQLite (API sincrónica, más adecuada para scripts de un solo hilo como este bot). `sqlite3` es la versión asíncrona basada en callbacks y no se referenciaba en ningún archivo del proyecto. Era una dependencia residual que aumentaba el tamaño de `node_modules` sin aportar nada.

```bash
npm uninstall sqlite3
```

---

## Estado del proyecto tras la limpieza

### Archivos `.ts` en `src/`

| Archivo | Categoría |
|---------|-----------|
| `orchestrator.ts` | Producción — core |
| `autopilot.ts` | Producción — scheduler |
| `api/theoddsapi.ts` | Producción — oráculo |
| `api/gamma.ts` | Producción — mercados |
| `api/clob.ts` | Producción — ejecución |
| `config/filters.ts` | Producción — configuración |
| `core/analyzer.ts` | Producción — Kelly/EV |
| `db/schema.ts` | Producción — schema BD |
| `db/index.ts` | Producción — instancia BD |
| `db/seed.ts` | Mantenimiento — inicialización modelos |
| `check.ts` | Diagnóstico — balance USDC/MATIC |
| `approve.ts` | Setup — allowance USDC en CLOB |
| `test-theoddsapi.ts` | Desarrollo — test conexión oráculo |
| `test-analyzer.ts` | Desarrollo — test integración completa |

### Dependencias activas

| Paquete | Uso |
|---------|-----|
| `dayjs` | Timezone en autopilot |
| `node-fetch` | Llamadas HTTP a The Odds API |
| `node-schedule` | Cron jobs del autopilot |

### Métricas

| Métrica | Antes | Después |
|---------|-------|---------|
| Ficheros `.ts` en `src/` | 20 | 14 |
| Líneas eliminadas | — | ~400 |
| Dependencias `dependencies` | 4 | 3 |
| Exports no utilizados | 4 | 0 |
| Imports no utilizados | 1 | 0 |
| Migraciones pendientes de limpiar | 2 | 0 |

---

## Qué NO se tocó

- Todo el código de producción (`orchestrator`, `autopilot`, APIs, `analyzer`, `filters`)
- `src/check.ts` y `src/approve.ts` — scripts de mantenimiento necesarios para operar en Mainnet
- `src/db/seed.ts` — necesario si hay que reinicializar los modelos en una BD nueva
- `src/test-theoddsapi.ts` y `src/test-analyzer.ts` — útiles para verificar conectividad antes de ejecutar el bot
- Toda la documentación activa en `docs/`
