# Bot de Trading Cuantitativo — Polymarket

**Autor:** Daniel Rey Rostro  
**Proyecto:** Proyecto de Fin de Ciclo  
**Versión:** 2.5 — Mayo 2026

---

## ¿Qué hace este sistema?

El bot detecta ineficiencias matemáticas entre el bookmaker sharp **Pinnacle** (oráculo de probabilidades) y el mercado de predicción descentralizado **Polymarket**. Cuando la probabilidad implícita de Pinnacle supera el precio de Polymarket en al menos un margen mínimo (*edge*), el sistema calcula el tamaño óptimo de apuesta con el criterio de Kelly fraccional y registra el trade en una base de datos SQLite.

Todo opera en **modo simulación** por defecto (`DRY_RUN=true`): no se mueve dinero real.

---

## Inicio rápido — guía para el evaluador

### Paso 1 — Requisitos

- **Node.js v18+** → [nodejs.org](https://nodejs.org)
- **Git** → [git-scm.com](https://git-scm.com)

### Paso 2 — Clonar e instalar

```bash
git clone https://github.com/Djpatillo/bot_trading_poly_refactor.git
cd bot_trading_poly_refactor/polymarket-bot-v2-refactor
npm install
```

### Paso 3 — Preparar la base de datos de ejemplo

El repositorio incluye `polymarket_bot_example.sqlite` con datos representativos del sistema. Copiarlo con el nombre que espera la aplicación:

```bash
# Linux / macOS
cp polymarket_bot_example.sqlite polymarket_bot.sqlite

# Windows (PowerShell)
Copy-Item polymarket_bot_example.sqlite polymarket_bot.sqlite
```

### Paso 4 — Consultar la rentabilidad por modelo

**Resumen comparativo de todos los modelos:**
```bash
npx tsx src/scripts/resumen-modelos.ts
```

**Detalle completo de un modelo:**
```bash
npx tsx src/scripts/analisis-modelo.ts baseline_ev_positivo
npx tsx src/scripts/analisis-modelo.ts kelly_variable
```

### Paso 5 — Explorar la base de datos (opcional)

Abre `polymarket_bot.sqlite` con **DBeaver Community** (gratuito):

1. Descarga DBeaver en [dbeaver.io/download](https://dbeaver.io/download/)
2. `Database → New Database Connection → SQLite`
3. Browse hasta `polymarket_bot.sqlite` dentro de la carpeta del proyecto
4. Clic en **Finish**

Tablas disponibles: `modelo` · `evento` · `signal` · `trade`

> Los scripts de rentabilidad **no requieren ninguna clave de API**.  
> El fichero `.env` solo es necesario para ejecutar el bot en vivo.

---

## Modelos de estrategia

El sistema ejecuta cuatro modelos en paralelo en modo simulación y compara su rendimiento:

| ID | Nombre | Estado | Descripción |
|----|--------|--------|-------------|
| 1  | `conservador_filtrado` | pausado | EV+ con filtros estrictos: prob 19–81 %, edge ≥ 2.5 % |
| 2  | `baseline_ev_positivo` | **activo ★** | Captura toda señal con EV positivo, sin restricciones adicionales |
| 3  | `agresivo_alto_edge` | pausado | Solo señales con edge > 5 %, sin filtro de probabilidad |
| 4  | `kelly_variable` | pausado | Kelly dinámico: 25 % en extremos de probabilidad, 50 % en zona central |

---

## Documentación completa

El README detallado con toda la arquitectura, configuración y comandos se encuentra en:

```
polymarket-bot-v2-refactor/README.md
```

Los documentos técnicos de cada sesión de desarrollo están en:

```
polymarket-bot-v2-refactor/docs/
```

---

*Proyecto de Fin de Ciclo — Daniel Rey Rostro — 2026*
