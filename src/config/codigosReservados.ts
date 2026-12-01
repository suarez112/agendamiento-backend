// Códigos de negocio que nadie puede usar. El enlace público de cada negocio es <ENLACE_PUBLICO_BASE>/<CÓDIGO>, en el
// mismo sitio que las pantallas de la app: un negocio con el código "LOGIN" chocaría con la pantalla de inicio de
// sesión. Lista única (en mayúsculas; la comparación no distingue mayúsculas) que usan el registro de empresa y el
// cambio de código en "Mi negocio" (PATCH /admin/empresa).
//
// Origen de la lista:
// 1. Rutas de la app (src/app del frontend): las que caben en el formato del código (letras y números, máximo 10)
//    tal cual, y las que llevan guion sin él (acerca-de → ACERCADE).
// 2. Archivos de public/ (index.html, og-preview.jpg) y carpetas que sirve la web de Expo (assets, _expo).
// 3. Palabras comunes del sistema.
// Un código con guion, tilde o de más de 10 caracteres ya es inválido por formato: no hace falta listarlo.
// Para agregar uno, súmalo aquí (en mayúsculas). Los negocios que ya lo tengan lo conservan: solo se rechaza al
// registrar un negocio o al cambiar el código.

const RUTAS_DE_LA_APP = [
  'ACERCADE', // acerca-de
  'ADMIN',
  'AVISO', // aviso-privacidad
  'AYUDA',
  'CLIENTE',
  'CUENTA', // cuenta-cliente
  'INDEX',
  'LEGALES',
  'LOGIN',
  'MISCITAS', // mis-citas
  'PAGAR',
  'PANEL',
  'POLITICA', // politica-de-datos
  'PQRS',
  'RECUPERAR', // recuperar-clave
  'REGISTRO',
  'SUPERADMIN',
  'TERMINOS',
  'NOTFOUND', // +not-found
  'HTML', // +html
  'LAYOUT', // _layout
];

const ARCHIVOS_PUBLICOS = ['OGPREVIEW', 'ASSETS', 'EXPO', 'FAVICON', 'STATIC', 'PUBLIC', 'ROBOTS', 'SITEMAP', 'MANIFEST'];

const PALABRAS_DEL_SISTEMA = [
  'ACERCA',
  'ADMINS',
  'AGENDA',
  'AGENDALITY',
  'AGENDAYA',
  'AJUSTES',
  'API',
  'APP',
  'AUTH',
  'BLOG',
  'CHECKOUT',
  'CLIENTES',
  'CONFIG',
  'CONTACTO',
  'CORREO',
  'CUENTAS',
  'DASHBOARD',
  'DEMO',
  'ENTRAR',
  'ERROR',
  'EMPRESA',
  'EMPRESAS',
  'HEALTH',
  'HOME',
  'INICIO',
  'LEGAL',
  'LOGOUT',
  'MICUENTA',
  'MISNEGOCIO',
  'NEGOCIO',
  'NEGOCIOS',
  'NULL',
  'PAGO',
  'PAGOS',
  'PERFIL',
  'PLANES',
  'PRECIOS',
  'PRIVACIDAD',
  'REGISTRAR',
  'RESERVA',
  'RESERVAR',
  'ROOT',
  'SALIR',
  'SALUD',
  'SESION',
  'SISTEMA',
  'SOPORTE',
  'STATUS',
  'SUPER',
  'TEST',
  'UNDEFINED',
  'UPLOADS',
  'USUARIO',
  'USUARIOS',
  'V1',
  'WEBHOOK',
  'WWW',
];

export const CODIGOS_RESERVADOS: ReadonlySet<string> = new Set([...RUTAS_DE_LA_APP, ...ARCHIVOS_PUBLICOS, ...PALABRAS_DEL_SISTEMA]);

export const esCodigoReservado = (codigo: string) => CODIGOS_RESERVADOS.has(codigo.trim().toUpperCase());

export const MENSAJE_CODIGO_RESERVADO = 'Ese código está reservado por la plataforma y no se puede usar. Elige otro.';
