# Fase 1 — Multi-deporte y Autopilot Inteligente

**Versión:** v2.0 → v2.1
**Fecha:** Abril 2026

---

## Resumen

La Fase 1 transforma el bot de un sistema mono-deporte (NBA) con un scheduler ineficiente en un sistema multi-deporte con gestión dinámica de presupuesto de API. Los cambios afectan a cuatro archivos y se articulan en torno a un problema central: **cómo cubrir más deportes consumiendo menos llamadas a The Odds API**.

---

## Problema que resuelve

El autopilot original (v2.0) hacía **7 llamadas por partido** (T-12h, T-4h, T-2h, T-1h, T-45m, T-30m, T-15m). Con un calendario típico de 8 NBA + 10 EPL + 10 La Liga, el modelo anterior habría generado ~196 llamadas diarias. El plan de The Odds API tiene un límite estricto.

Además, el esquema de ventanas de la v2 estaba diseñado para NBA y no tenía en cuenta la naturaleza específica de cada deporte:
- En **fútbol**, el evento de información más relevante es la publicación de alineaciones a T-60min, no una cadencia horaria genérica.
- En **NBA**, el evento crítico es el deadline del injury report (~T-90min) y la confirmación en warm-ups (~T-40min).

---

## Cambios por archivo

---

### 1. `src/config/filters.ts`

**Añadido: `SPORTS_CONFIG`**

Array centralizado que define todos los deportes del sistema. Es la única fuente de verdad para saber qué deportes procesar, con qué clave de API consultarlos, qué slug usar en Gamma y qué tipo de mercado tienen.

```typescript
export const SPORTS_CONFIG: SportConfig[] = [
  { name: 'NBA',     apiKey: 'basketball_nba',         gammaSlug: 'nba',    marketType: 'h2h', enabled: true  },
  { name: 'EPL',     apiKey: 'soccer_epl',             gammaSlug: 'soccer', marketType: '1x2', enabled: true  },
  { name: 'LA_LIGA', apiKey: 'soccer_spain_la_liga',   gammaSlug: 'soccer', marketType: '1x2', enabled: true  },
  { name: 'NHL',     apiKey: 'icehockey_nhl',          gammaSlug: 'hockey', marketType: 'h2h', enabled: false },
  { name: 'UFC',     apiKey: 'mma_mixed_martial_arts', gammaSlug: 'mma',    marketType: 'h2h', enabled: false },
];
```

La distinción `marketType: 'h2h' | '1x2'` es necesaria porque el fútbol tiene tres outcomes (local, empate, visitante) y el cálculo vig-free requiere pasar el tercer parámetro (`drawOdds`) a `calculateVigFreeProbabilities`. Los deportes h2h solo tienen dos outcomes.

**Modificado: `minHoursBeforeEvent`** — de `1` a `0.08` (~5 minutos)

El valor original de 1 hora bloqueaba las ventanas de T-55min (fútbol) y T-40min (NBA) porque el orquestador rechazaba eventos con menos de 60 minutos hasta el inicio. El nuevo valor mantiene el guard anti-live-trading sin interferir con las ventanas operativas. Los 5 minutos son suficientes porque el tiempo de procesamiento del bot es de segundos.

---

### 2. `src/api/theoddsapi.ts`

**Ampliado: `TeamDictionary`** — de 16 a ~80 entradas

El diccionario de normalización de nombres es necesario para el fuzzy matching entre los nombres que usa Pinnacle y los que usa Polymarket en los títulos de sus mercados. Se han añadido:
- NBA completa (30 equipos con variantes comunes)
- EPL (20 equipos con abreviaciones frecuentes)
- La Liga (20 equipos con variantes en español e inglés)
- NHL (32 equipos con apodos)

Sin este diccionario, equipos como "Atlético de Madrid" (Pinnacle) nunca hacen match con "Atletico Madrid" (Polymarket) y el bot no encuentra oportunidades donde sí las hay.

---

### 3. `src/api/gamma.ts`

**Modificado: slugs hardcodeados → derivados de `SPORTS_CONFIG`**

```typescript
// Antes
const sportSlugs = ['soccer', 'nba'];

// Después
const sportSlugs = [...new Set(
    SPORTS_CONFIG.filter(s => s.enabled).map(s => s.gammaSlug)
)];
```

Al activar NHL o UFC en `SPORTS_CONFIG`, Gamma los buscará automáticamente sin ningún cambio adicional. El campo `sport` del mercado devuelve ahora el slug crudo (`'nba'`, `'soccer'`) en lugar de la versión en mayúsculas, para ser consistente con `SPORTS_CONFIG.gammaSlug`.

---

### 4. `src/orchestrator.ts`

**Modificado: de mono-deporte a multi-deporte**

El orquestador itera ahora sobre `SPORTS_CONFIG.filter(s => s.enabled)` en lugar de llamar fijo a `'basketball_nba'`. Para cada deporte:

- Si `marketType === '1x2'`, busca el outcome `Draw` en los resultados de Pinnacle y lo pasa como tercer argumento a `calculateVigFreeProbabilities`. Esto produce probabilidades vig-free correctas para fútbol (homeProb + drawProb + awayProb = 1).
- El fuzzy matching recibe el `marketType` para diferenciar el patrón de NBA (usar la última palabra/"mascota": Lakers, Celtics) del patrón de fútbol (nombre completo con palabras distintivas: Madrid, Liverpool, Arsenal). Sin esto, "Real" o "City" darían falsos positivos masivos.

**Añadido: `targetSport?: SportConfig`**

El autopilot puede disparar el orquestador para un deporte concreto en lugar de todos. Esto es fundamental para el modelo de presupuesto: cuando llega la ventana de EPL a T-55min, solo se consume una llamada a The Odds API para EPL, no para todos los deportes activos.

**Añadido: `marketPriceCache`**

Cache exportado que el Sentinel consulta para detectar divergencias. El orquestador lo actualiza cada vez que calcula probabilidades vig-free, registrando `{ oddsApiProb, commenceTime, sport }` por evento.

---

### 5. `src/autopilot.ts`

**Reescritura completa — de v2.0 a v3.0**

El autopilot anterior programaba 7 ventanas por partido. La v3.0 opera con tres componentes:

#### Job Maestro (08:30 ET)
Una llamada por deporte activo al arrancar el día. Construye el calendario de partidos y programa las ventanas. Con NBA + EPL + La Liga son 3 llamadas de reconocimiento.

#### Window Scheduler
Programa **una sola llamada batch por deporte por franja horaria**. Si hay tres partidos de EPL a las 15:00, las tres ventanas T-55min convergen en el mismo disparo de las 14:05. Esto es posible porque una llamada a The Odds API devuelve *todos* los partidos del deporte, no solo uno.

Las ventanas óptimas por deporte son:

| Deporte | Ventana | Justificación |
|---------|---------|---------------|
| Fútbol (EPL, La Liga) | T-55min | Alineaciones salen a T-60min. Pinnacle reprecisa en 2-5 min. A T-55min Pinnacle ya ha corregido y Polymarket no ha reaccionado. |
| NBA | T-40min | Injury reports finales antes del calentamiento. A T-40min están confirmadas las bajas y warm-up en marcha. Polymarket tarda 20-40min en absorberlo. |

La razón de no usar T-60min exacto para fútbol es que Pinnacle necesita entre 2 y 5 minutos para ajustar su modelo al once oficial. Llamar en el mismo instante que se publican las alineaciones significaría leer precios pre-alineación, justo lo contrario de lo que buscamos.

#### Polymarket Sentinel
Polling cada 5 minutos sobre los mercados activos de Gamma (ilimitado). Compara el precio actual de cada mercado con el precio del ciclo anterior. Si la variación supera el 4%, significa que información relevante ha llegado al mercado (lesión en calentamiento, alineación filtrada antes de tiempo, cambio de condiciones) y dispara una llamada de emergencia a The Odds API para ese deporte.

El Sentinel incorpora el guard anti-live: descarta cualquier mercado cuyo `commence_time` ya haya pasado antes de calcular la divergencia o disparar una emergencia.

**Presupuesto diario resultante:**

```
Día entre semana (solo NBA):
  Reconocimiento:       1 llamada
  Ventanas NBA:         2 llamadas (franja temprana + tardía)
  Emergencias:          hasta 3
  ─────────────────────────────────
  Máximo:               6 llamadas

Fin de semana (NBA + EPL + La Liga):
  Reconocimiento:       3 llamadas
  Ventanas EPL:         2 llamadas (2 franjas horarias típicas)
  Ventanas La Liga:     2 llamadas
  Ventanas NBA:         2 llamadas
  Emergencias:          hasta 3
  ─────────────────────────────────
  Máximo:               12 llamadas
```

Siempre por debajo del límite de 15.

---

## Lo que NO cambia

- La lógica de Kelly/EV en `analyzer.ts` — no tocada
- Los filtros de calidad (30-70%, edge >3%, liquidez >$500) — no tocados
- La prohibición de Average Down — no tocada
- El schema de base de datos — no tocado
- El cliente CLOB — no tocado

---

## Cómo activar NHL o UFC cuando estén listos

```typescript
// src/config/filters.ts
{ name: 'NHL', apiKey: 'icehockey_nhl', gammaSlug: 'hockey', marketType: 'h2h', enabled: true },
```

Un solo cambio de `false` a `true`. El resto del sistema (Gamma, orquestador, autopilot, Sentinel) lo detecta automáticamente.
