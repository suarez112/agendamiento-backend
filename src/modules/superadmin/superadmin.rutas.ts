import { type RequestHandler, Router } from 'express';
import { z } from 'zod';
import { errores } from '../../shared/errores.js';
import { esquemaId, fecha, obligatorio, precio, texto } from '../../shared/http/esquemas.js';
import { ipDe } from '../../shared/http/ip.js';
import type { Limitadores } from '../../shared/http/limitadores.js';
import { parsear } from '../../shared/http/validacion.js';
import { tokenDe } from '../auth/guardias.js';
import { METODOS_PAGO_MANUAL } from '../empresas/activacion.js';
import type { ServicioCategorias } from '../categorias/categorias.servicio.js';
import { esquemaCrearTarifa, type ServicioTarifas } from '../tarifas/tarifas.js';
import { NIVELES, ORDENES, type Orden } from '../uso/uso.repositorio.js';
import type { ServicioUso } from '../uso/uso.servicio.js';
import { ESTADOS_PQRS, TIPOS_PQRS } from '../pqrs/pqrs.repositorio.js';
import { ESTADOS_NEGOCIO, ESTADOS_PAGO } from './superadmin.repositorio.js';
import type { ServicioSuperadmin, SesionSuperadmin } from './superadmin.servicio.js';

const FALTAN_DATOS = 'Debes enviar tu correo, tu contraseña y el código de tu app autenticadora';

const esquemaLogin = z.object(
  {
    correo: z.string({ error: FALTAN_DATOS }).trim().min(1, FALTAN_DATOS).max(254, FALTAN_DATOS),
    // bcrypt solo usa los primeros 72 bytes; 128 deja margen para una clave larga
    clave: z.string({ error: FALTAN_DATOS }).min(1, FALTAN_DATOS).max(128, FALTAN_DATOS),
    codigo: z
      .string({ error: FALTAN_DATOS })
      .trim()
      .regex(/^\d{6}$/, 'El código de la app autenticadora debe tener 6 dígitos'),
  },
  { error: FALTAN_DATOS },
);

// Paginación de las listas: ?pagina=1&limite=25 (máximo 100)
const esquemaPagina = z.object({
  pagina: z.coerce
    .number({ error: 'La página debe ser un número entero desde 1' })
    .int('La página debe ser un número entero desde 1')
    .min(1, 'La página debe ser un número entero desde 1')
    .max(100_000, 'La página es demasiado grande')
    .default(1),
  limite: z.coerce
    .number({ error: 'El límite debe ser un número entero entre 1 y 100' })
    .int('El límite debe ser un número entero entre 1 y 100')
    .min(1, 'El límite debe ser un número entero entre 1 y 100')
    .max(100, 'El límite debe ser un número entero entre 1 y 100')
    .default(25),
});

// Un filtro vacío (?buscar=) cuenta como si no se hubiera enviado
const filtro = <T extends z.ZodType>(esquema: T) =>
  z.preprocess((v) => (v === '' ? undefined : v), esquema.optional());

const MENSAJE_ESTADO_NEGOCIO = `El estado debe ser uno de: ${ESTADOS_NEGOCIO.join(', ')}`;
const esquemaListaNegocios = esquemaPagina.extend({
  buscar: filtro(z.string().trim().max(100, 'La búsqueda admite máximo 100 caracteres')),
  estado: filtro(z.enum(ESTADOS_NEGOCIO, { error: MENSAJE_ESTADO_NEGOCIO })),
});

const MENSAJE_ESTADO_PQRS = `El estado debe ser uno de: ${ESTADOS_PQRS.join(', ')}`;
const esquemaListaPqrs = esquemaPagina.extend({
  estado: filtro(z.enum(ESTADOS_PQRS, { error: MENSAJE_ESTADO_PQRS })),
  tipo: filtro(z.enum(TIPOS_PQRS, { error: `El tipo debe ser uno de: ${TIPOS_PQRS.join(', ')}` })),
});

const esquemaListaActividad = esquemaPagina.extend({
  accion: filtro(z.string().trim().max(40, 'La acción admite máximo 40 caracteres')),
  empresaId: filtro(z.string().trim().max(64, 'Identificador de negocio inválido')),
  desde: filtro(fecha('desde')),
  hasta: filtro(fecha('hasta')),
});

const MENSAJE_ESTADO_PAGO = `El estado debe ser uno de: ${ESTADOS_PAGO.join(', ')}`;
const esquemaListaPagos = esquemaPagina.extend({
  estado: filtro(z.enum(ESTADOS_PAGO, { error: MENSAJE_ESTADO_PAGO })),
  negocio: filtro(z.string().trim().max(64, 'Identificador de negocio inválido')),
  mes: filtro(z.string().trim().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'El mes debe tener el formato AAAA-MM, por ejemplo 2026-11')),
});
const esquemaReferenciaPago = z.object({
  referencia: z.string({ error: 'Referencia inválida' }).trim().min(1, 'Referencia inválida').max(40, 'Referencia inválida'),
});

const MENSAJE_MES = 'El mes debe tener el formato AAAA-MM, por ejemplo 2026-11';
const mesUso = (campo: string) => filtro(z.string().trim().regex(/^\d{4}-(0[1-9]|1[0-2])$/, campo === 'mes' ? MENSAJE_MES : `El campo "${campo}" debe tener el formato AAAA-MM, por ejemplo 2026-11`));
const ORDENES_USO = Object.keys(ORDENES) as [Orden, ...Orden[]];
const esquemaListaUso = esquemaPagina.extend({
  mes: mesUso('mes'),
  nivel: filtro(z.enum(NIVELES, { error: `El nivel debe ser uno de: ${NIVELES.join(', ')}` })),
  estado: filtro(z.enum(ESTADOS_NEGOCIO, { error: MENSAJE_ESTADO_NEGOCIO })),
  orden: filtro(z.enum(ORDENES_USO, { error: `El orden debe ser uno de: ${ORDENES_USO.join(', ')}` })).transform((o) => o ?? 'citas'),
});
const esquemaRangoUso = z.object({ desde: mesUso('desde'), hasta: mesUso('hasta') });

const esquemaIdNegocio = esquemaId('Identificador de negocio inválido');
const esquemaRadicado = z.object({
  radicado: z
    .string({ error: 'Radicado inválido' })
    .trim()
    .min(1, 'Radicado inválido')
    .max(20, 'Radicado inválido')
    .transform((r) => r.toUpperCase()),
});

const motivoOpcional = z
  .string({ error: 'El motivo debe ser texto' })
  .trim()
  .max(300, 'El motivo admite máximo 300 caracteres')
  .optional()
  .transform((m) => m || undefined);

const MENSAJE_METODO = 'El método de pago debe ser "transferencia", "efectivo" o "cortesia"';
const MENSAJE_WOMPI =
  'Los pagos con Wompi se registran solos cuando la pasarela los confirma. Aquí usa "transferencia", "efectivo" o "cortesia".';
const MENSAJE_SIN_METODO = 'Envía el método de pago en "metodoPago" junto con el monto o la referencia del pago';
const aCentavosDePeso = (pesos: number) => Math.round(pesos * 100);
const MENSAJE_MONTO = 'Para una transferencia o un pago en efectivo, envía el monto cobrado en "monto" (mayor que 0)';
const MAX_REFERENCIA = 100;

// Referencia del pago: se quitan los caracteres de control o invisibles y los espacios repetidos. Vacía = sin referencia.
const referenciaPago = z
  .string({ error: 'La referencia del pago debe ser texto' })
  .transform((r) => r.replace(/[\p{C}]/gu, ' ').replace(/\s+/g, ' ').trim())
  .refine((r) => r.length <= MAX_REFERENCIA, `La referencia del pago admite máximo ${MAX_REFERENCIA} caracteres`)
  .optional()
  .transform((r) => r || undefined);

// Sin "metodoPago" es el comportamiento de antes (panel viejo): se activa al precio de lista con origen 'panel'.
// Con "metodoPago" es un pago manual: transferencia o efectivo exigen el monto; la cortesía siempre queda en 0.
const esquemaPlan = z
  .object(
    {
      periodo: z.enum(['mensual', 'anual'], { error: 'El periodo debe ser "mensual" o "anual"' }),
      motivo: motivoOpcional,
      metodoPago: z
        .string({ error: MENSAJE_METODO })
        .trim()
        .toLowerCase()
        .refine((m) => m !== 'wompi', MENSAJE_WOMPI)
        .pipe(z.enum(METODOS_PAGO_MANUAL, { error: MENSAJE_METODO }))
        .optional(),
      // Se valida aparte según el método (la cortesía lo ignora)
      monto: z.unknown().optional(),
      referenciaPago,
    },
    { error: 'Envía el periodo del plan ("mensual" o "anual")' },
  )
  .superRefine((d, ctx) => {
    if (!d.metodoPago) {
      if (d.monto !== undefined || d.referenciaPago !== undefined) ctx.addIssue({ code: 'custom', message: MENSAJE_SIN_METODO });
      return;
    }
    if (d.metodoPago === 'cortesia') return;
    const monto = precio('monto').safeParse(d.monto);
    if (d.monto === undefined || d.monto === null) ctx.addIssue({ code: 'custom', message: MENSAJE_MONTO });
    else if (!monto.success) ctx.addIssue({ code: 'custom', message: monto.error.issues[0].message });
    // Mínimo un centavo (un monto positivo por debajo de eso se guardaría como 0)
    else if (aCentavosDePeso(monto.data) < 1) ctx.addIssue({ code: 'custom', message: MENSAJE_MONTO });
  })
  .transform(({ monto, ...d }) => ({
    ...d,
    // La cortesía fuerza 0 aunque llegue otro monto. Al servicio llega el monto ya redondeado a centavos
    montoCobrado: d.metodoPago === 'cortesia' ? 0 : d.metodoPago ? aCentavosDePeso(monto as number) / 100 : undefined,
  }));

const esquemaExtender = z.object(
  {
    dias: z
      .number({ error: 'Los días deben ser un número entero entre 1 y 365' })
      .int('Los días deben ser un número entero entre 1 y 365')
      .min(1, 'Los días deben ser un número entero entre 1 y 365')
      .max(365, 'Los días deben ser un número entero entre 1 y 365'),
    motivo: motivoOpcional,
  },
  { error: 'Envía los días a extender en "dias"' },
);

// Suspender y reactivar siempre llevan motivo: queda en el registro de actividad
const esquemaMotivo = z.object({ motivo: texto('motivo', 300) }, { error: obligatorio('motivo') });

const esquemaResponder = z.object(
  {
    estado: z.enum(ESTADOS_PQRS, { error: MENSAJE_ESTADO_PQRS }),
    respuesta: z
      .string({ error: 'La respuesta debe ser texto' })
      .trim()
      .max(2000, 'El campo "respuesta" admite máximo 2000 caracteres')
      .optional()
      .transform((r) => r || undefined),
  },
  { error: 'Envía el nuevo estado de la PQRS en "estado"' },
);

const MENSAJE_ACTIVA = 'El campo "activa" debe ser true o false';
const esquemaCrearCategoria = z.object({ nombre: texto('nombre', 60) }, { error: 'Envía el nombre de la categoría en "nombre"' });
const esquemaEditarCategoria = z
  .object(
    { nombre: texto('nombre', 60).optional(), activa: z.boolean({ error: MENSAJE_ACTIVA }).optional() },
    { error: 'Envía el nombre o el estado de la categoría' },
  )
  .refine((d) => d.nombre !== undefined || d.activa !== undefined, { error: 'Envía al menos un dato para actualizar' });

const sesionDe = (res: { locals: Record<string, unknown> }): SesionSuperadmin => {
  const sesion = res.locals.superadmin as SesionSuperadmin | undefined;
  if (!sesion) throw errores.noAutenticado('Sesión no válida. Inicia sesión de nuevo.');
  return sesion;
};

// Panel del dueño de la plataforma. Solo el token del superadmin (login con segundo paso) sirve aquí.
export const crearRutasSuperadmin = (
  servicio: ServicioSuperadmin,
  categorias: ServicioCategorias,
  limitadores: Limitadores,
  tarifas: ServicioTarifas,
  uso: ServicioUso,
) => {
  const rutas = Router();

  // Estas respuestas traen datos de toda la plataforma: que nadie las guarde en caché
  rutas.use((_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  // Solo cuentan los intentos fallidos (límite por IP, propio de esta ruta); además se bloquea la pareja cuenta + IP
  // tras varios fallos seguidos (ver iniciarSesion), así nadie puede dejar fuera al dueño desde otra conexión
  rutas.post('/login', limitadores.loginSuperadmin, async (req, res) => {
    res.json(await servicio.iniciarSesion(parsear(esquemaLogin, req.body), ipDe(req)));
  });

  const requerirSuperadmin: RequestHandler = async (req, res, next) => {
    res.locals.superadmin = await servicio.validarSesion(tokenDe(req));
    next();
  };
  rutas.use(requerirSuperadmin);

  // Invalida la sesión en el servidor (el token ya no sirve, aunque no haya vencido)
  rutas.post('/logout', async (_req, res) => {
    res.json(await servicio.cerrarSesion(sesionDe(res)));
  });

  rutas.get('/resumen', async (_req, res) => {
    res.json(await servicio.resumen());
  });

  rutas.get('/estadisticas', async (_req, res) => {
    res.json(await servicio.estadisticas());
  });

  rutas.get('/ingresos', async (_req, res) => {
    res.json(await servicio.ingresos());
  });

  rutas.get('/negocios', async (req, res) => {
    const { pagina, limite, ...filtros } = parsear(esquemaListaNegocios, req.query);
    res.json(await servicio.listarNegocios(filtros, { pagina, limite }));
  });

  rutas.get('/negocios/:id', async (req, res) => {
    res.json(await servicio.detalleNegocio(parsear(esquemaIdNegocio, req.params).id));
  });

  rutas.post('/negocios/:id/plan', async (req, res) => {
    const { id } = parsear(esquemaIdNegocio, req.params);
    res.json(await servicio.activarPlan(sesionDe(res), id, parsear(esquemaPlan, req.body)));
  });

  rutas.post('/negocios/:id/extender-prueba', async (req, res) => {
    const { id } = parsear(esquemaIdNegocio, req.params);
    res.json(await servicio.extenderPrueba(sesionDe(res), id, parsear(esquemaExtender, req.body)));
  });

  rutas.post('/negocios/:id/suspender', async (req, res) => {
    const { id } = parsear(esquemaIdNegocio, req.params);
    res.json(await servicio.suspender(sesionDe(res), id, parsear(esquemaMotivo, req.body).motivo));
  });

  rutas.post('/negocios/:id/reactivar', async (req, res) => {
    const { id } = parsear(esquemaIdNegocio, req.params);
    res.json(await servicio.reactivar(sesionDe(res), id, parsear(esquemaMotivo, req.body).motivo));
  });

  rutas.get('/pqrs', async (req, res) => {
    const { pagina, limite, ...filtros } = parsear(esquemaListaPqrs, req.query);
    res.json(await servicio.listarPqrs(filtros, { pagina, limite }));
  });

  rutas.get('/pqrs/:radicado', async (req, res) => {
    res.json(await servicio.detallePqrs(parsear(esquemaRadicado, req.params).radicado));
  });

  rutas.patch('/pqrs/:radicado', async (req, res) => {
    const { radicado } = parsear(esquemaRadicado, req.params);
    res.json(await servicio.responderPqrs(sesionDe(res), radicado, parsear(esquemaResponder, req.body)));
  });

  // Categorías de negocio: solo el superadmin las crea, edita o desactiva (nunca se borran)
  rutas.get('/categorias', async (_req, res) => {
    res.json(await categorias.listarTodas());
  });

  rutas.post('/categorias', async (req, res) => {
    res.status(201).json(await categorias.crear(sesionDe(res), parsear(esquemaCrearCategoria, req.body).nombre));
  });

  rutas.patch('/categorias/:id', async (req, res) => {
    const { id } = parsear(esquemaId('Identificador de categoría inválido'), req.params);
    res.json(await categorias.actualizar(sesionDe(res), id, parsear(esquemaEditarCategoria, req.body)));
  });

  // Órdenes de pago de la pasarela (pantalla "Pagos"), de la más reciente a la más antigua
  rutas.get('/pagos', async (req, res) => {
    const { pagina, limite, negocio, ...filtros } = parsear(esquemaListaPagos, req.query);
    res.json(await servicio.listarPagos({ ...filtros, empresaId: negocio }, { pagina, limite }));
  });

  rutas.post('/pagos/:referencia/resincronizar', async (req, res) => {
    const { referencia } = parsear(esquemaReferenciaPago, req.params);
    res.json(await servicio.resincronizarPago(sesionDe(res), referencia));
  });

  // Tarifas: historial (con la vigente y las programadas) y crear una nueva. Las filas nunca se editan ni se borran:
  // no hay PUT, PATCH ni DELETE.
  rutas.get('/tarifas', async (_req, res) => {
    res.json(await tarifas.listar());
  });

  rutas.post('/tarifas', async (req, res) => {
    res.status(201).json(await tarifas.crear(sesionDe(res), parsear(esquemaCrearTarifa, req.body)));
  });

  // Uso mensual por negocio: solo cifras (nunca datos de clientes). Cada consulta queda en la actividad.
  rutas.get('/uso', async (req, res) => {
    const { pagina, limite, ...filtros } = parsear(esquemaListaUso, req.query);
    res.json(await uso.listar(sesionDe(res), filtros, { pagina, limite }));
  });

  rutas.get('/uso/:id', async (req, res) => {
    const { id } = parsear(esquemaIdNegocio, req.params);
    res.json(await uso.detalle(sesionDe(res), id, parsear(esquemaRangoUso, req.query)));
  });

  rutas.get('/actividad', async (req, res) => {
    const { pagina, limite, ...filtros } = parsear(esquemaListaActividad, req.query);
    res.json(await servicio.actividad(filtros, { pagina, limite }));
  });

  return rutas;
};
