import pg from 'pg';
import { z } from 'zod';
import type { Tarifa } from '../../config/planes.js';
import { ZONA_PLATAFORMA } from '../../config/plataforma.js';
import { type Consultable, enTransaccion } from '../../db/pool.js';
import { errores } from '../../shared/errores.js';
import { aIsoEnZona } from '../../shared/zonaHoraria.js';
import { registrarActividad } from '../superadmin/superadmin.repositorio.js';

const pgPool = pg.Pool;

// Tarifas con historial (tabla tarifas, migración 039). Las filas nunca se editan ni se borran: un cambio de precio
// es una fila nueva. La vigente es la de vigente_desde más reciente que ya llegó (vigente_desde <= now()).
// tarifaVigente() es la ÚNICA fuente de los precios: todo cálculo de cobro sale de lo que devuelve.

type FilaTarifa = {
  id: string;
  precio_primer_profesional: number;
  precio_adicional: number;
  descuento_anual: string;
  cargo_minimo: number;
  max_profesionales: number;
  vigente_desde: Date;
  creada_por: string;
  motivo: string;
  creada_en: Date;
};

const COLUMNAS = `id::text AS id, precio_primer_profesional, precio_adicional, descuento_anual, cargo_minimo, max_profesionales,
                  vigente_desde, creada_por, motivo, creada_en`;

const aTarifa = (f: FilaTarifa): Tarifa => ({
  id: f.id,
  precioPrimerProfesional: f.precio_primer_profesional,
  precioProfesionalAdicional: f.precio_adicional,
  descuentoAnual: Number(f.descuento_anual),
  cargoProporcionalMinimo: f.cargo_minimo,
  maxProfesionales: f.max_profesionales,
  vigenteDesde: f.vigente_desde,
});

// Caché corta, por pool: evita una consulta por cada cálculo en las lecturas frecuentes (/planes, suscripción,
// panel). Se invalida al crear una tarifa y nunca dura más allá del momento en que empieza una tarifa programada.
// Dentro de una transacción (un cliente, no el pool) siempre se lee de la base: el cobro usa el dato del momento.
// Es por proceso: otra instancia del servidor ve el cambio a más tardar en SEGUNDOS_CACHE.
export const SEGUNDOS_CACHE = 5;
let caches = new WeakMap<pg.Pool, { tarifa: Tarifa; venceEn: number }>();
// Sube con cada invalidación: una lectura que empezó antes de invalidar no puede dejar en caché un valor viejo
let generacion = 0;

export const invalidarCacheTarifas = () => {
  caches = new WeakMap();
  generacion++;
};

export const tarifaVigente = async (db: Consultable): Promise<Tarifa> => {
  const pool = db instanceof pgPool ? db : null;
  const guardada = pool ? caches.get(pool) : undefined;
  if (guardada && Date.now() < guardada.venceEn) return guardada.tarifa;
  const desde = generacion;
  const f = (
    await db.query<FilaTarifa & { segundos_proxima: string | null }>(
      `SELECT ${COLUMNAS},
              (SELECT extract(epoch FROM min(p.vigente_desde) - now()) FROM tarifas p WHERE p.vigente_desde > now()) AS segundos_proxima
       FROM tarifas WHERE vigente_desde <= now()
       ORDER BY vigente_desde DESC, id DESC LIMIT 1`,
    )
  ).rows[0];
  // La migración 039 siembra la tarifa inicial: sin ninguna no se puede cobrar nada
  if (!f) throw new Error('No hay ninguna tarifa vigente en la tabla tarifas');
  const tarifa = aTarifa(f);
  const proxima = f.segundos_proxima === null ? Infinity : Number(f.segundos_proxima) * 1000;
  if (pool && desde === generacion) caches.set(pool, { tarifa, venceEn: Date.now() + Math.min(SEGUNDOS_CACHE * 1000, proxima) });
  return tarifa;
};

// Una tarifa del historial (la de una orden o una activación). null si no existe.
export const buscarTarifa = async (db: Consultable, id: string): Promise<Tarifa | null> => {
  const f = (await db.query<FilaTarifa>(`SELECT ${COLUMNAS} FROM tarifas WHERE id = $1`, [id])).rows[0];
  return f ? aTarifa(f) : null;
};

// ---- Crear (solo superadmin) ----

const MAX_PRECIO = 100_000_000;
const pesos = (campo: string) => {
  const mensaje = `El campo "${campo}" debe ser un número entero de pesos mayor que 0 (máximo ${MAX_PRECIO})`;
  return z.number({ error: mensaje }).int(mensaje).positive(mensaje).max(MAX_PRECIO, mensaje);
};
const MENSAJE_DESCUENTO = 'El descuento anual debe ser un número entre 0 y 0.5 (0.1 = 10 %), con máximo 4 decimales';
const MENSAJE_MAXIMO = 'El máximo de profesionales debe ser un número entero entre 1 y 50';
const MENSAJE_VIGENCIA = 'La fecha "vigenteDesde" debe ser una fecha y hora ISO 8601 con zona (ej. 2027-01-01T00:00:00-05:00)';
const MENSAJE_MOTIVO = 'El campo "motivo" es obligatorio';
export const MENSAJE_CARGO_MINIMO =
  'El cargo mínimo no puede ser mayor que el precio del profesional adicional ("cargoMinimo" debe ser menor o igual que "precioProfesionalAdicional")';

export const esquemaCrearTarifa = z.object(
  {
    precioPrimerProfesional: pesos('precioPrimerProfesional'),
    precioProfesionalAdicional: pesos('precioProfesionalAdicional'),
    descuentoAnual: z
      .number({ error: MENSAJE_DESCUENTO })
      .min(0, MENSAJE_DESCUENTO)
      .max(0.5, MENSAJE_DESCUENTO)
      .refine((d) => Math.abs(d * 10000 - Math.round(d * 10000)) < 1e-6, MENSAJE_DESCUENTO),
    cargoMinimo: pesos('cargoMinimo'),
    maxProfesionales: z.number({ error: MENSAJE_MAXIMO }).int(MENSAJE_MAXIMO).min(1, MENSAJE_MAXIMO).max(50, MENSAJE_MAXIMO),
    // Opcional: sin ella, la tarifa rige desde ya
    vigenteDesde: z.iso.datetime({ offset: true, error: MENSAJE_VIGENCIA }).optional(),
    motivo: z.string({ error: MENSAJE_MOTIVO }).trim().min(1, MENSAJE_MOTIVO).max(300, 'El motivo admite máximo 300 caracteres'),
  },
  { error: 'Envía los valores de la tarifa' },
)
  // Un cargo proporcional nunca debe poder superar el precio completo de un profesional adicional
  .refine((t) => t.cargoMinimo <= t.precioProfesionalAdicional, {
    message: MENSAJE_CARGO_MINIMO,
    path: ['cargoMinimo'],
  });
export type DatosTarifa = z.infer<typeof esquemaCrearTarifa>;

// Margen para relojes un poco desfasados: una fecha "de ahora mismo" enviada por la app no se rechaza
const SEGUNDOS_TOLERANCIA_PASADO = 60;

type SesionSuperadmin = { id: string; correo: string };

export const crearServicioTarifas = ({ pool }: { pool: pg.Pool }) => {
  const armar = (f: FilaTarifa, estado: 'vigente' | 'programada' | 'anterior') => ({
    id: f.id,
    precioPrimerProfesional: f.precio_primer_profesional,
    precioProfesionalAdicional: f.precio_adicional,
    descuentoAnual: Number(f.descuento_anual),
    cargoMinimo: f.cargo_minimo,
    maxProfesionales: f.max_profesionales,
    vigenteDesde: aIsoEnZona(f.vigente_desde, ZONA_PLATAFORMA),
    creadaPor: f.creada_por,
    motivo: f.motivo,
    creadaEn: aIsoEnZona(f.creada_en, ZONA_PLATAFORMA),
    estado,
  });

  // Historial completo (de la vigencia más reciente a la más antigua) con el estado de cada una
  const listar = async (db: Consultable = pool) => {
    const { rows } = await db.query<FilaTarifa & { ya_rige: boolean }>(
      `SELECT ${COLUMNAS}, vigente_desde <= now() AS ya_rige FROM tarifas ORDER BY vigente_desde DESC, id DESC`,
    );
    // La primera que ya rige (en este orden) es la vigente; las que ya rigen después de ella son anteriores
    const idVigente = rows.find((f) => f.ya_rige)?.id ?? null;
    const historial = rows.map((f) => armar(f, !f.ya_rige ? 'programada' : f.id === idVigente ? 'vigente' : 'anterior'));
    return {
      vigente: historial.find((t) => t.estado === 'vigente') ?? null,
      // Programadas a futuro, de la más próxima a la más lejana
      programadas: historial.filter((t) => t.estado === 'programada').reverse(),
      historial,
      zonaHoraria: ZONA_PLATAFORMA,
    };
  };

  return {
    listar: () => listar(),

    async crear(admin: SesionSuperadmin, d: DatosTarifa) {
      const creada = await enTransaccion(pool, async (tx) => {
        // La fecha se compara con el reloj de la base, el mismo que decide cuál tarifa rige
        const { rows } = await tx.query<{ vigente_desde: Date; pasada: boolean; muy_lejos: boolean }>(
          // Dentro de la tolerancia, una fecha apenas pasada se toma como "ahora" (nunca queda antes de la vigente)
          `SELECT GREATEST(v, now()) AS vigente_desde,
                  v < now() - make_interval(secs => $2) AS pasada,
                  v > now() + interval '1 year' AS muy_lejos
           FROM (SELECT COALESCE($1::timestamptz, now()) AS v) x`,
          [d.vigenteDesde ?? null, SEGUNDOS_TOLERANCIA_PASADO],
        );
        const fecha = rows[0];
        if (fecha.pasada) {
          throw errores.solicitudInvalida('La fecha "vigenteDesde" no puede estar en el pasado: las tarifas no cambian la historia');
        }
        if (fecha.muy_lejos) throw errores.solicitudInvalida('La fecha "vigenteDesde" no puede ser más de 1 año en el futuro');
        const anterior = await tarifaVigente(tx);
        const f = (
          await tx.query<FilaTarifa>(
            `INSERT INTO tarifas (precio_primer_profesional, precio_adicional, descuento_anual, cargo_minimo, max_profesionales,
                                  vigente_desde, creada_por, motivo)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
             RETURNING ${COLUMNAS}`,
            [
              d.precioPrimerProfesional,
              d.precioProfesionalAdicional,
              d.descuentoAnual,
              d.cargoMinimo,
              d.maxProfesionales,
              fecha.vigente_desde,
              admin.correo,
              d.motivo,
            ],
          )
        ).rows[0];
        await registrarActividad(tx, {
          superadminId: admin.id,
          superadminCorreo: admin.correo,
          accion: 'crear_tarifa',
          referencia: f.id,
          motivo: d.motivo,
          detalle: {
            tarifa: {
              precioPrimerProfesional: f.precio_primer_profesional,
              precioProfesionalAdicional: f.precio_adicional,
              descuentoAnual: Number(f.descuento_anual),
              cargoMinimo: f.cargo_minimo,
              maxProfesionales: f.max_profesionales,
              vigenteDesde: f.vigente_desde.toISOString(),
            },
            anteriorVigente: {
              id: anterior.id,
              precioPrimerProfesional: anterior.precioPrimerProfesional,
              precioProfesionalAdicional: anterior.precioProfesionalAdicional,
              descuentoAnual: anterior.descuentoAnual,
              cargoMinimo: anterior.cargoProporcionalMinimo,
              maxProfesionales: anterior.maxProfesionales,
            },
          },
        });
        return f;
      });
      // Después del COMMIT: la próxima lectura ya ve la tarifa nueva
      invalidarCacheTarifas();
      const ahora = (await pool.query<{ rige: boolean }>('SELECT $1::timestamptz <= now() AS rige', [creada.vigente_desde])).rows[0];
      const estado = ahora.rige ? 'vigente' : 'programada';
      return {
        mensaje: estado === 'vigente' ? 'Tarifa creada: ya está vigente' : 'Tarifa programada',
        tarifa: armar(creada, estado),
      };
    },
  };
};

export type ServicioTarifas = ReturnType<typeof crearServicioTarifas>;
