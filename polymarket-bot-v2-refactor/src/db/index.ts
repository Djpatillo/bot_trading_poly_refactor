import { drizzle } from 'drizzle-orm/better-sqlite3';
import Database from 'better-sqlite3';
import * as schema from './schema';

// Instanciar la base de datos SQLite (se creará el archivo en la raíz si no existe)
const sqlite = new Database('polymarket_bot.sqlite');

// Activar modo WAL (Write-Ahead Logging) para mejor rendimiento/concurrencia
sqlite.pragma('journal_mode = WAL');

// Exportar la instancia de db conectada al esquema para usar en consultas
export const db = drizzle(sqlite, { schema });
