import type { Consultable } from '../../db/pool.js';
import { registro } from '../../shared/registro.js';

// Cada cuánto se vuelve a escribir el último acceso de la misma cuenta: no se escribe en cada inicio de sesión
export const HORAS_ENTRE_REGISTROS = 6;

// Guarda el momento del último inicio de sesión correcto (solo el instante: ni IP ni ningún dato que identifique).
// Como máximo una vez cada HORAS_ENTRE_REGISTROS horas por cuenta. Nunca impide entrar: si falla, solo queda en el log.
// El nombre de la tabla sale de una lista fija, nunca del cliente.
export const registrarUltimoAcceso = async (db: Consultable, tabla: 'barberos' | 'usuarios', id: string) => {
  try {
    await db.query(
      `UPDATE ${tabla} SET ultimo_acceso_en = now()
       WHERE id = $1 AND (ultimo_acceso_en IS NULL OR ultimo_acceso_en < now() - make_interval(hours => $2::int))`,
      [id, HORAS_ENTRE_REGISTROS],
    );
  } catch (error) {
    registro.error('ultimo_acceso_fallo', { tabla, mensaje: (error as Error).message });
  }
};
