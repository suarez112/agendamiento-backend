import type { Consultable } from '../../db/pool.js';

// Sin password_hash: nunca sale de la base hacia la API
export type FilaMiembro = {
  id: string;
  nombre: string;
  // null en el perfil vinculado a la cuenta de la administradora (no tiene inicio de sesión propio)
  usuario: string | null;
  usuario_id: string | null;
  es_admin: boolean;
  especialidad: string | null;
  porcentaje_ganancia: string;
  foto_url: string | null;
  atiende_clientes: boolean;
};

const COLUMNAS = 'id, nombre, usuario, usuario_id, es_admin, especialidad, porcentaje_ganancia, foto_url, atiende_clientes';

// Solo el equipo activo; quienes fueron eliminados se conservan para las citas pasadas
export const listarEquipo = async (db: Consultable, empresaId: string) =>
  (
    await db.query<FilaMiembro>(
      `SELECT ${COLUMNAS} FROM barberos WHERE empresa_id = $1 AND activo ORDER BY nombre`,
      [empresaId],
    )
  ).rows;

export const crearMiembro = async (
  db: Consultable,
  m: {
    id: string;
    empresaId: string;
    nombre: string;
    usuario: string;
    passwordHash: string;
    esAdmin: boolean;
    atiendeClientes: boolean;
    especialidad: string | null;
    porcentajeGanancia: number;
    // Orden del cargo que lo activa: con ella el profesional queda pendiente de pago (inactivo)
    ordenPagoId?: string | null;
  },
) =>
  (
    await db.query<FilaMiembro>(
      `INSERT INTO barberos (id, empresa_id, nombre, usuario, password_hash, es_admin, atiende_clientes,
         especialidad, porcentaje_ganancia, activo, orden_pago_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::bigint IS NULL, $10::bigint)
       RETURNING ${COLUMNAS}`,
      [
        m.id,
        m.empresaId,
        m.nombre,
        m.usuario,
        m.passwordHash,
        m.esAdmin,
        m.atiendeClientes,
        m.especialidad,
        m.porcentajeGanancia,
        m.ordenPagoId ?? null,
      ],
    )
  ).rows[0];

// ---- Pendientes de pago: profesionales nuevos (inactivos) y atenciones pendientes (activos que aún no atienden),
// los dos con la orden de su cargo en orden_pago_id ----

export type FilaPendiente = FilaMiembro & {
  activo: boolean;
  referencia: string;
  monto_centavos: string;
  moneda: string;
  estado_pago: string;
};

const COLUMNAS_B = COLUMNAS.split(', ').map((c) => `b.${c}`).join(', ');

export const listarPendientes = async (db: Consultable, empresaId: string) =>
  (
    await db.query<FilaPendiente>(
      `SELECT ${COLUMNAS_B}, b.activo, o.referencia, o.monto_centavos::text, o.moneda, o.estado AS estado_pago
       FROM barberos b JOIN ordenes_pago o ON o.id = b.orden_pago_id
       WHERE b.empresa_id = $1
       ORDER BY b.nombre`,
      [empresaId],
    )
  ).rows;

export type FilaOrdenCargo = {
  id: string;
  referencia: string;
  monto_centavos: string;
  estado: string;
  profesionales: number;
  periodo: 'mensual' | 'anual';
  dias_restantes: number;
  dias_periodo: number;
  tarifa_id: string;
};

// Bloquea las órdenes de cargo del profesional ANTES que la empresa: es el mismo orden en que la confirmación del
// pago las bloquea (orden → empresa → profesional), así reintentar o cancelar a la vez que llega el pago no se traba.
export const bloquearOrdenesDeCargo = async (db: Consultable, barberoId: string, empresaId: string) =>
  (
    await db.query<FilaOrdenCargo>(
      `SELECT id::text, referencia, monto_centavos::text, estado, profesionales, periodo, dias_restantes, dias_periodo,
              tarifa_id::text AS tarifa_id
       FROM ordenes_pago WHERE barbero_id = $1 AND empresa_id = $2 AND tipo = 'cargo_profesional'
       ORDER BY id FOR UPDATE`,
      [barberoId, empresaId],
    )
  ).rows;

export const bloquearProfesional = async (db: Consultable, id: string, empresaId: string) =>
  (
    await db.query<FilaMiembro & { activo: boolean; orden_pago_id: string | null }>(
      `SELECT ${COLUMNAS}, activo, orden_pago_id::text AS orden_pago_id FROM barberos WHERE id = $1 AND empresa_id = $2 FOR UPDATE`,
      [id, empresaId],
    )
  ).rows[0];

// Pone o quita la orden que lo activa. A un activo solo se le pone si no atiende (atención pendiente de pago).
export const cambiarOrdenDePendiente = async (db: Consultable, id: string, ordenPagoId: string | null) =>
  db.query(
    'UPDATE barberos SET orden_pago_id = $2::bigint WHERE id = $1 AND ($2::bigint IS NULL OR NOT activo OR NOT atiende_clientes)',
    [id, ordenPagoId],
  );

// La administradora canceló la invitación: sus órdenes abiertas quedan marcadas (si la pasarela las aprueba
// después, no se activa nada y quedan "requiere revisión")
export const cancelarOrdenesDeCargo = async (db: Consultable, barberoId: string, empresaId: string) =>
  db.query(
    `UPDATE ordenes_pago SET cancelada_en = now(), actualizada_en = now()
     WHERE barbero_id = $1 AND empresa_id = $2 AND tipo = 'cargo_profesional' AND estado <> 'aprobada' AND cancelada_en IS NULL`,
    [barberoId, empresaId],
  );

// Orden guardada de un pendiente (para mostrarla sin bloquear nada)
export const ordenDePendiente = async (db: Consultable, ordenPagoId: string) =>
  (
    await db.query<{ referencia: string; monto_centavos: string; moneda: string; estado: string }>(
      'SELECT referencia, monto_centavos::text, moneda, estado FROM ordenes_pago WHERE id = $1',
      [ordenPagoId],
    )
  ).rows[0];

export const codigoDeEmpresa = async (db: Consultable, empresaId: string) =>
  (await db.query<{ codigo_acceso: string }>('SELECT codigo_acceso FROM empresas WHERE id = $1', [empresaId])).rows[0]?.codigo_acceso;

export type CambiosMiembro = {
  nombre?: string;
  usuario?: string;
  passwordHash?: string;
  esAdmin?: boolean;
  atiendeClientes?: boolean;
  especialidad?: string | null;
  porcentajeGanancia?: number;
};

// Solo cambia los campos enviados. especialidad: undefined = no cambia, null = se borra.
// Una contraseña nueva sube la versión de sesión: las sesiones abiertas del integrante dejan de servir.
export const actualizarMiembro = async (db: Consultable, id: string, empresaId: string, c: CambiosMiembro) =>
  (
    await db.query<FilaMiembro & { version_sesion: number }>(
      `UPDATE barberos
       SET nombre = COALESCE($3, nombre),
           usuario = COALESCE($4, usuario),
           password_hash = COALESCE($5, password_hash),
           version_sesion = version_sesion + CASE WHEN $5::text IS NULL THEN 0 ELSE 1 END,
           es_admin = COALESCE($6, es_admin),
           especialidad = CASE WHEN $7::boolean THEN $8::varchar ELSE especialidad END,
           porcentaje_ganancia = COALESCE($9, porcentaje_ganancia),
           atiende_clientes = COALESCE($10, atiende_clientes)
       WHERE id = $1 AND empresa_id = $2 AND activo
       RETURNING ${COLUMNAS}, version_sesion`,
      [
        id,
        empresaId,
        c.nombre ?? null,
        c.usuario ?? null,
        c.passwordHash ?? null,
        c.esAdmin ?? null,
        c.especialidad !== undefined,
        c.especialidad ?? null,
        c.porcentajeGanancia ?? null,
        c.atiendeClientes ?? null,
      ],
    )
  ).rows[0];

// Quita los tokens de notificaciones de los celulares de un integrante (al cambiar su contraseña dejan de recibir avisos)
export const borrarDispositivosDeMiembro = async (db: Consultable, id: string) =>
  db.query('DELETE FROM dispositivos_push WHERE barbero_id = $1', [id]);

// Bloquea la fila de la empresa: dos cambios al equipo a la vez se esperan y el segundo ve al primero.
// Los topes (profesionales cobrados y administradores que no atienden) están en modules/empresas/cobro.ts.
export const bloquearLimiteEquipo = async (db: Consultable, empresaId: string) =>
  (await db.query<{ id: string }>('SELECT id FROM empresas WHERE id = $1 FOR UPDATE', [empresaId])).rows[0];

// Citas confirmadas desde hoy: si tiene alguna, no se puede eliminar
export const contarCitasPendientes = async (db: Consultable, id: string, empresaId: string) =>
  (
    await db.query<{ total: number }>(
      `SELECT count(*)::int AS total FROM citas
       WHERE barbero_id = $1 AND empresa_id = $2 AND estado = 'CONFIRMADA' AND fecha >= (now() AT TIME ZONE (SELECT zona_horaria FROM empresas WHERE id = $2))::date`,
      [id, empresaId],
    )
  ).rows[0].total;

// Borrado lógico: ya no inicia sesión ni recibe reservas, pero sus citas pasadas
// y la cartera siguen mostrando su nombre. Devuelve su foto para borrar el archivo.
export const desactivarMiembro = async (db: Consultable, id: string, empresaId: string) =>
  (
    await db.query<{ foto_url: string | null }>(
      `UPDATE barberos b SET activo = false, foto_url = NULL
       FROM (SELECT id, foto_url FROM barberos WHERE id = $1 AND empresa_id = $2 AND activo FOR UPDATE) anterior
       WHERE b.id = anterior.id
       RETURNING anterior.foto_url`,
      [id, empresaId],
    )
  ).rows[0];

// Cambia la foto y devuelve la anterior para borrar el archivo
export const cambiarFotoMiembro = async (db: Consultable, id: string, empresaId: string, fotoUrl: string) =>
  (
    await db.query<{ foto_anterior: string | null }>(
      `UPDATE barberos b SET foto_url = $3
       FROM (SELECT id, foto_url FROM barberos WHERE id = $1 AND empresa_id = $2 AND activo FOR UPDATE) anterior
       WHERE b.id = anterior.id
       RETURNING anterior.foto_url AS foto_anterior`,
      [id, empresaId, fotoUrl],
    )
  ).rows[0];

// ---- "Yo también atiendo clientes": perfil de profesional de la cuenta de la administradora ----

// Perfil vinculado a la cuenta (activo o no)
export const buscarPerfilDeCuenta = async (db: Consultable, usuarioId: string, bloquear = false) =>
  (
    await db.query<FilaMiembro & { activo: boolean; orden_pago_id: string | null }>(
      `SELECT ${COLUMNAS}, activo, orden_pago_id::text AS orden_pago_id FROM barberos WHERE usuario_id = $1${bloquear ? ' FOR UPDATE' : ''}`,
      [usuarioId],
    )
  ).rows[0];

export const crearPerfilDeCuenta = async (
  db: Consultable,
  // Con ordenPagoId la atención queda pendiente de pago: el perfil se crea sin atender clientes
  p: { id: string; empresaId: string; usuarioId: string; nombre: string; ordenPagoId?: string | null },
) =>
  (
    await db.query<FilaMiembro>(
      `INSERT INTO barberos (id, empresa_id, usuario_id, nombre, es_admin, atiende_clientes, orden_pago_id)
       VALUES ($1, $2, $3, $4, false, $5::bigint IS NULL, $5::bigint)
       RETURNING ${COLUMNAS}`,
      [p.id, p.empresaId, p.usuarioId, p.nombre, p.ordenPagoId ?? null],
    )
  ).rows[0];

// Activa o desactiva el perfil (activo = sigue en el equipo; atiende = recibe reservas nuevas)
export const cambiarPerfilDeCuenta = async (db: Consultable, empresaId: string, id: string, activo: boolean, atiende: boolean) =>
  (
    await db.query<FilaMiembro>(
      `UPDATE barberos SET activo = $3, atiende_clientes = $4 WHERE id = $1 AND empresa_id = $2 RETURNING ${COLUMNAS}`,
      [id, empresaId, activo, atiende],
    )
  ).rows[0];

export const nombreDeLaAdministradora = async (db: Consultable, empresaId: string) =>
  (
    await db.query<{ nombre: string | null }>('SELECT nombre_administradora AS nombre FROM empresas WHERE id = $1', [empresaId])
  ).rows[0]?.nombre ?? null;
