# Diseño de Base de Datos - Polymarket Trading Bot

## Fuente
Este diseño está basado en el **Anteproyecto TFG de Daniel Rey Rostro**: "Sistema de Trading Algorítmico para Mercados de Predicción Basado en Ineficiencias Matemáticas".

---

## Modelo Entidad-Relación

```
┌─────────────────┐         ┌─────────────────┐
│     MODELO      │         │     EVENTO      │
├─────────────────┤         ├─────────────────┤
│ id_modelo (PK)  │         │ id_evento (PK)  │
│ nombre_estrategia│        │ equipo_local    │
│ descripcion_logica│       │ equipo_visitante│
│ estado_simulacion│        │ fecha_tipoff    │
└────────┬────────┘         │ resultado_real  │
         │                  └────────┬────────┘
         │ genera                    │ produce
         │ (1:N)                     │ (1:N)
         │                           │
         ▼                           ▼
┌─────────────────────────────────────────────┐
│                   SIGNAL                    │
├─────────────────────────────────────────────┤
│ id_signal (PK)                              │
│ id_evento (FK) ─────────────────────────────┤
│ id_modelo (FK) ─────────────────────────────┤
│ timestamp                                   │
│ prob_oddsapi                                │
│ cuota_polymarket                            │
│ ev_calculado                                │
│ kelly_sugerido                              │
└─────────────────────┬───────────────────────┘
                      │
                      │ desencadena
                      │ (1:N)
                      ▼
┌─────────────────────────────────────────────┐
│                   TRADE                     │
├─────────────────────────────────────────────┤
│ id_trade (PK)                               │
│ id_signal (FK) ─────────────────────────────┤
│ tipo_orden (BUY/SELL)                       │
│ cantidad_simulada                           │
│ cuota_ejecutada                             │
│ estado_posicion                             │
│ pnl_simulado                                │
└─────────────────────────────────────────────┘
```

---

## Descripción de Tablas

### 1. Tabla `modelo`

**Propósito:** Define las reglas y metadatos de las estrategias cuantitativas en ejecución. Permite ejecutar múltiples modelos simultáneamente para comparar rendimiento empíricamente.

| Campo | Tipo | Restricciones | Descripción |
|-------|------|---------------|-------------|
| `id_modelo` | INTEGER | PK, AUTO_INCREMENT | Identificador único del modelo |
| `nombre_estrategia` | TEXT | NOT NULL, UNIQUE | Nombre identificativo (ej: "pinnacle_kelly25_filtro30-70") |
| `descripcion_logica` | TEXT | NULL | Descripción de la lógica del modelo |
| `estado_simulacion` | TEXT | NOT NULL, DEFAULT 'activo' | Estado: 'activo', 'pausado', 'archivado' |
| `config_json` | TEXT | NULL | Configuración serializada (filtros, kelly, etc.) |
| `created_at` | TIMESTAMP | NOT NULL | Fecha de creación |
| `updated_at` | TIMESTAMP | NOT NULL | Fecha de última modificación |

**Ejemplo de modelos a implementar:**
```
Modelo 1: "baseline_sin_filtros" - EV+ sin restricciones
Modelo 2: "conservador_30_70" - Solo probabilidades 30-70%
Modelo 3: "agresivo_edge_5" - Edge mínimo 5%, sin filtro de probabilidad
Modelo 4: "kelly_variable" - Kelly dinámico según probabilidad
```

---

### 2. Tabla `evento`

**Propósito:** Fuente de verdad del mundo físico. Registra los eventos deportivos y sus resultados reales para calcular P&L.

| Campo | Tipo | Restricciones | Descripción |
|-------|------|---------------|-------------|
| `id_evento` | TEXT | PK | ID único del evento (de The Odds API) |
| `deporte` | TEXT | NOT NULL | Clave del deporte (basketball_nba, soccer_epl, etc.) |
| `liga` | TEXT | NULL | Liga específica |
| `equipo_local` | TEXT | NOT NULL | Nombre del equipo local |
| `equipo_visitante` | TEXT | NOT NULL | Nombre del equipo visitante |
| `fecha_tipoff` | TIMESTAMP | NOT NULL | Fecha y hora del evento |
| `resultado_local` | INTEGER | NULL | Puntuación del local (post-evento) |
| `resultado_visitante` | INTEGER | NULL | Puntuación del visitante (post-evento) |
| `ganador` | TEXT | NULL | 'home', 'away', 'draw', NULL si pendiente |
| `estado` | TEXT | NOT NULL, DEFAULT 'scheduled' | 'scheduled', 'live', 'completed', 'cancelled' |
| `polymarket_condition_id` | TEXT | NULL | ID del mercado en Polymarket |
| `created_at` | TIMESTAMP | NOT NULL | Fecha de registro |
| `updated_at` | TIMESTAMP | NOT NULL | Fecha de última actualización |

**Índices recomendados:**
- `idx_evento_deporte` en `deporte`
- `idx_evento_fecha` en `fecha_tipoff`
- `idx_evento_estado` en `estado`

---

### 3. Tabla `signal`

**Propósito:** Data Lake masivo. Registra TODAS las lecturas asíncronas del mercado, independientemente de si generaron una compra o no, para evitar el sesgo de supervivencia.

| Campo | Tipo | Restricciones | Descripción |
|-------|------|---------------|-------------|
| `id_signal` | INTEGER | PK, AUTO_INCREMENT | Identificador único |
| `id_evento` | TEXT | FK → evento.id_evento, NOT NULL | Evento asociado |
| `id_modelo` | INTEGER | FK → modelo.id_modelo, NOT NULL | Modelo que generó la señal |
| `timestamp` | TIMESTAMP | NOT NULL | Momento exacto de la lectura |
| `equipo_evaluado` | TEXT | NOT NULL | Equipo sobre el que va la señal |
| `outcome` | TEXT | NOT NULL | 'home', 'away', 'draw' |
| `prob_oddsapi` | REAL | NOT NULL | Probabilidad vig-free del oráculo (0.0-1.0) |
| `cuota_polymarket` | REAL | NOT NULL | Precio en Polymarket (0.0-1.0) |
| `ev_calculado` | REAL | NOT NULL | Expected Value calculado |
| `kelly_sugerido` | REAL | NOT NULL | Fracción de Kelly sugerida |
| `edge` | REAL | NOT NULL | prob_oddsapi - cuota_polymarket |
| `bookmaker_fuente` | TEXT | NOT NULL | Bookmaker usado como oráculo |
| `overround` | REAL | NULL | Overround del bookmaker |
| `liquidez_usd` | REAL | NULL | Liquidez disponible en Polymarket |
| `spread` | REAL | NULL | Spread del orderbook |
| `es_ejecutable` | INTEGER | NOT NULL | 1 si pasó filtros, 0 si no |
| `razon_no_ejecutable` | TEXT | NULL | Si no ejecutable, por qué |
| `json_raw` | TEXT | NULL | Datos crudos para debugging |

**Índices recomendados:**
- `idx_signal_evento` en `id_evento`
- `idx_signal_modelo` en `id_modelo`
- `idx_signal_timestamp` en `timestamp`
- `idx_signal_ejecutable` en `es_ejecutable`

**Nota importante:** Esta tabla debe registrar TODAS las señales, no solo las que resultan en trades. Esto permite:
1. Evitar sesgo de supervivencia
2. Backtesting con diferentes configuraciones
3. Análisis de oportunidades perdidas

---

### 4. Tabla `trade`

**Propósito:** Registra las operaciones de simulación financiera que el bot decide ejecutar.

| Campo | Tipo | Restricciones | Descripción |
|-------|------|---------------|-------------|
| `id_trade` | INTEGER | PK, AUTO_INCREMENT | Identificador único |
| `id_signal` | INTEGER | FK → signal.id_signal, NOT NULL | Señal que generó el trade |
| `tipo_orden` | TEXT | NOT NULL | 'BUY' o 'SELL' |
| `cantidad_simulada` | REAL | NOT NULL | Cantidad en USD apostada |
| `tokens_adquiridos` | REAL | NOT NULL | Cantidad de tokens |
| `cuota_ejecutada` | REAL | NOT NULL | Precio al que se ejecutó |
| `kelly_aplicado` | REAL | NOT NULL | Kelly que se usó realmente |
| `estado_posicion` | TEXT | NOT NULL, DEFAULT 'open' | 'open', 'closed', 'expired' |
| `resultado_final` | TEXT | NULL | 'win', 'loss', NULL si pendiente |
| `pnl_simulado` | REAL | NULL | Profit/Loss en USD |
| `timestamp_entrada` | TIMESTAMP | NOT NULL | Momento de entrada |
| `timestamp_salida` | TIMESTAMP | NULL | Momento de cierre |
| `ejecutado_real` | INTEGER | NOT NULL, DEFAULT 0 | 1 si fue real, 0 si simulado |
| `json_raw` | TEXT | NULL | Respuesta del CLOB si fue real |

**Índices recomendados:**
- `idx_trade_signal` en `id_signal`
- `idx_trade_estado` en `estado_posicion`
- `idx_trade_resultado` en `resultado_final`

---

## Relaciones

```
modelo (1) ──────genera──────► (N) signal
evento (1) ──────produce──────► (N) signal
signal (1) ────desencadena────► (N) trade
```

**Cardinalidades:**
- Un **modelo** genera muchas **señales** (1:N)
- Un **evento** produce muchas **señales** (1:N)
- Una **señal** puede desencadenar varios **trades** (1:N) - aunque en v2 limitamos a 1

---

## Tabla Auxiliar: `bankroll_history`

**Propósito:** Tracking del bankroll por modelo para calcular ROI y curva de equity.

| Campo | Tipo | Restricciones | Descripción |
|-------|------|---------------|-------------|
| `id` | INTEGER | PK, AUTO_INCREMENT | Identificador único |
| `id_modelo` | INTEGER | FK → modelo.id_modelo, NOT NULL | Modelo asociado |
| `id_trade` | INTEGER | FK → trade.id_trade, NULL | Trade que causó el cambio |
| `bankroll_antes` | REAL | NOT NULL | Bankroll antes del cambio |
| `bankroll_despues` | REAL | NOT NULL | Bankroll después del cambio |
| `cambio` | REAL | NOT NULL | Diferencia |
| `tipo_cambio` | TEXT | NOT NULL | 'trade_win', 'trade_loss', 'deposit', 'withdrawal' |
| `timestamp` | TIMESTAMP | NOT NULL | Momento del cambio |

---

## Queries Importantes

### Calcular ROI por modelo
```sql
SELECT 
    m.nombre_estrategia,
    COUNT(t.id_trade) as total_trades,
    SUM(CASE WHEN t.resultado_final = 'win' THEN 1 ELSE 0 END) as wins,
    SUM(CASE WHEN t.resultado_final = 'loss' THEN 1 ELSE 0 END) as losses,
    ROUND(SUM(CASE WHEN t.resultado_final = 'win' THEN 1.0 ELSE 0 END) / COUNT(*) * 100, 2) as win_rate,
    SUM(t.cantidad_simulada) as total_apostado,
    SUM(t.pnl_simulado) as pnl_total,
    ROUND(SUM(t.pnl_simulado) / SUM(t.cantidad_simulada) * 100, 2) as roi_percent
FROM trade t
JOIN signal s ON t.id_signal = s.id_signal
JOIN modelo m ON s.id_modelo = m.id_modelo
WHERE t.resultado_final IS NOT NULL
GROUP BY m.id_modelo;
```

### Calcular Yield por modelo
```sql
SELECT 
    m.nombre_estrategia,
    COUNT(t.id_trade) as total_trades,
    SUM(t.pnl_simulado) as pnl_total,
    ROUND(SUM(t.pnl_simulado) / COUNT(*), 2) as yield_por_trade
FROM trade t
JOIN signal s ON t.id_signal = s.id_signal
JOIN modelo m ON s.id_modelo = m.id_modelo
WHERE t.resultado_final IS NOT NULL
GROUP BY m.id_modelo;
```

### Error de calibración por modelo
```sql
SELECT 
    m.nombre_estrategia,
    COUNT(t.id_trade) as total_trades,
    SUM(s.prob_oddsapi) as victorias_esperadas,
    SUM(CASE WHEN t.resultado_final = 'win' THEN 1 ELSE 0 END) as victorias_reales,
    ABS(
        SUM(CASE WHEN t.resultado_final = 'win' THEN 1.0 ELSE 0 END) / COUNT(*) -
        SUM(s.prob_oddsapi) / COUNT(*)
    ) * 100 as error_calibracion_percent
FROM trade t
JOIN signal s ON t.id_signal = s.id_signal
JOIN modelo m ON s.id_modelo = m.id_modelo
WHERE t.resultado_final IS NOT NULL
GROUP BY m.id_modelo;
```

### Señales no ejecutadas (análisis de oportunidades perdidas)
```sql
SELECT 
    m.nombre_estrategia,
    s.razon_no_ejecutable,
    COUNT(*) as cantidad,
    AVG(s.ev_calculado) as ev_promedio_perdido
FROM signal s
JOIN modelo m ON s.id_modelo = m.id_modelo
WHERE s.es_ejecutable = 0
GROUP BY m.id_modelo, s.razon_no_ejecutable
ORDER BY cantidad DESC;
```

---

## Implementación en Drizzle ORM

El schema debe implementarse en `src/db/schema.ts` usando Drizzle ORM con SQLite.

**Notas de implementación:**
1. Usar `integer` con `mode: 'boolean'` para campos booleanos
2. Usar `integer` con `mode: 'timestamp'` o `mode: 'timestamp_ms'` para fechas
3. Usar `real` para números decimales
4. Usar `text` para enums (SQLite no tiene enum nativo)
5. Implementar índices para campos frecuentemente consultados

---

## Modelos Propuestos para Comparación

Según el anteproyecto, se deben implementar **al menos 3 modelos diferentes**:

### Modelo 1: `baseline_ev_positivo`
- **Lógica:** Ejecutar cualquier señal con EV > 0
- **Filtros:** Ninguno
- **Kelly:** 25% fraccional
- **Propósito:** Baseline para comparar

### Modelo 2: `conservador_filtrado`
- **Lógica:** Señales con EV > 0 + filtros de calidad
- **Filtros:** Probabilidad 30-70%, Edge > 3%, Liquidez > $500
- **Kelly:** 25% fraccional, cap 3%
- **Propósito:** Modelo conservador, menor varianza

### Modelo 3: `agresivo_alto_edge`
- **Lógica:** Solo señales con edge muy alto
- **Filtros:** Edge > 5%, sin filtro de probabilidad
- **Kelly:** 25% fraccional
- **Propósito:** Probar si edges altos compensan riesgo de extremos

### Modelo 4: `kelly_variable`
- **Lógica:** Kelly dinámico según probabilidad
- **Filtros:** Extremos (<20% o >80%) requieren edge > 5%
- **Kelly:** 15% para extremos, 25% para medios
- **Propósito:** Compensar incertidumbre con sizing conservador

---

## Migración desde Schema Actual

El schema actual del proyecto tiene diferencias con el del anteproyecto. Cambios necesarios:

| Actual | Anteproyecto | Acción |
|--------|--------------|--------|
| No existe tabla `modelo` | Tabla `modelo` requerida | **Crear** |
| `markets` | Similar a `evento` | **Renombrar/Adaptar** |
| `signals` | Similar pero faltan campos | **Añadir campos** |
| `trades` | Similar pero faltan campos | **Añadir campos** |
| `orderbookSnapshots` | No en anteproyecto | **Mantener** (útil para debugging) |
| `traditionalOddsSnapshots` | No en anteproyecto | **Mantener** (útil para debugging) |
| No existe | `bankroll_history` | **Crear** |

---

## Checklist de Implementación

- [ ] Crear tabla `modelo` con campos del anteproyecto
- [ ] Adaptar tabla `markets` → `evento` 
- [ ] Añadir campo `id_modelo` a `signals`
- [ ] Añadir campos faltantes a `signals` (edge, es_ejecutable, razon_no_ejecutable)
- [ ] Añadir campos faltantes a `trades` (kelly_aplicado, tokens_adquiridos)
- [ ] Crear tabla `bankroll_history`
- [ ] Crear índices recomendados
- [ ] Implementar relaciones con Drizzle
- [ ] Crear script de migración
- [ ] Insertar modelos iniciales (al menos 3)
