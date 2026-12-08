import type pg from 'pg';
import { enTransaccion } from '../../db/pool.js';
import { fotografiarEquipo, hayFotoReciente, recalcularCitasYClientes } from './uso.repositorio.js';

// Rellena uso_mensual para el mes en curso. La llama la tarea programada (recordatorios.ts, cada 15 minutos), pero el
// uso se guarda una sola vez al día: si ya hay una foto del equipo de las últimas 20 horas, no hace nada. Repetirla
// nunca duplica filas (upsert por negocio y mes). También refresca las citas y clientes del mes anterior, para que lo
// que pasó después de la última vuelta del mes (una cita completada el último día) quede contado.
// Devuelve true si corrió. Con varias instancias a la vez puede correr dos veces: el resultado es el mismo.
export const actualizarUsoMensual = async (pool: pg.Pool, { ahora = new Date(), forzar = false } = {}) => {
  if (!forzar && (await hayFotoReciente(pool, ahora))) return false;
  await enTransaccion(pool, async (tx) => {
    await recalcularCitasYClientes(tx, { ahora, desdeMesesAtras: 1, hastaMesesAtras: 0 });
    await fotografiarEquipo(tx, ahora);
  });
  return true;
};

// Reconstruye los meses PASADOS (desde el registro de cada negocio hasta el mes anterior) con created_at y
// completada_en. Las cifras del equipo no se reconstruyen: quedan en NULL. Nunca la ejecuta el servidor ni las
// migraciones; solo el comando npm run uso:reconstruir. Devuelve cuántas filas negocio-mes escribió.
export const reconstruirUsoPasado = (db: pg.Pool | pg.PoolClient, ahora = new Date()) =>
  recalcularCitasYClientes(db, { ahora, desdeMesesAtras: null, hastaMesesAtras: 1 });
