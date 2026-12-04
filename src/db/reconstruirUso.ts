import dotenv from 'dotenv';
import { cargarEntornoBaseDeDatos } from '../config/entorno.js';
import { reconstruirUsoPasado } from '../modules/uso/uso.tarea.js';
import { confirmar, registrarComandoSinFallar } from './comandos.js';
import { crearPool } from './pool.js';

// npm run uso:reconstruir
// Reconstruye uso_mensual de los meses PASADOS con created_at y completada_en (citas creadas, del panel y de clientes,
// citas completadas y clientes nuevos), en la zona horaria de cada negocio. Las cifras del equipo no se reconstruyen: no
// se sabe cómo era, quedan sin dato. Se puede repetir sin duplicar filas. Nunca se ejecuta solo (no lo llaman el
// arranque, el build ni las migraciones) y pide confirmación; deja una fila en la actividad del superadmin.
dotenv.config({ quiet: true });

const pool = crearPool(cargarEntornoBaseDeDatos());
try {
  const aceptado = await confirmar(
    'Se reconstruirán las cifras de citas y clientes de los meses pasados de todos los negocios en uso_mensual (no borra nada; repetirlo no duplica). ¿Continuar?',
  );
  if (!aceptado) {
    console.log('Cancelado: no se cambió nada.');
  } else {
    const filas = await reconstruirUsoPasado(pool);
    await registrarComandoSinFallar(pool, { comando: 'uso:reconstruir', accion: 'reconstruir_uso', detalle: { filas } });
    console.log(`✔ Se escribieron ${filas} fila(s) negocio-mes. Las cifras del equipo de esos meses quedan sin dato.`);
  }
} catch (error) {
  console.error(`✖ No se pudo reconstruir el uso: ${(error as Error).message}`);
  process.exitCode = 1;
} finally {
  await pool.end();
}
