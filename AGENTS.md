# AGENTS.md — agendamiento-backend

API REST (Express 5 + TypeScript + PostgreSQL) para agendar citas en barberías. Varios negocios comparten la base; cada uno solo ve sus datos. Detalle completo en `README.md`.

**Este repositorio es solo el backend.** El frontend (Expo/React Native) está en `C:\Users\eduar_9\app`; no lo modifiques desde aquí.

**Servidor durante el desarrollo:** el backend ya está encendido en el puerto 4000 con `npm run dev` (se recarga solo al guardar). **No lo inicies ni lo apagues.** Para comprobar un cambio, llama a los endpoints (`http://localhost:4000`). No hay emulador: lo visual lo prueba el usuario en su celular.

**Ramas:** `main` es la rama principal y la única que se mantiene. **Todo cambio nuevo se hace en una rama nueva creada desde `main`** (`git checkout main && git pull && git checkout -b tipo/nombre-corto`, por ejemplo `fix/limite-login` o `feat/pagos`), nunca directamente en `main` ni sobre una rama vieja. Antes de crearla, `main` debe estar al día (`git pull`). La rama se sube a GitHub, se une a `main` con un Pull Request cuando las pruebas pasan (`npm run typecheck` y `npm test`) y, una vez unida, se borra en local y en GitHub. **Las ramas se unen con squash**, así que git no reconoce sus commits en `main` y `git branch -d` se niega: antes de borrarla, comprueba que `main` ya tiene todo (`git diff main <rama> --stat` vacío) y entonces usa `git branch -D <rama>`. Si la rama tuvo cambios después de unirse, pasa lo mismo al unir `main` de vuelta: los conflictos son entre la versión corregida y la del squash, y si `main` no tiene nada nuevo se conserva la de la rama.

## Estructura

```
src/
  server.ts          arranque y apagado ordenado
  app.ts             crea servicios y conecta rutas (recibe pool y entorno)
  config/entorno.ts  variables de entorno validadas con zod
  config/zonas.ts    zona horaria que se asigna según el país; config/plataforma.ts: zona de la plataforma (ZONA_PLATAFORMA)
  shared/zonaHoraria.ts  utilidades de zona horaria (hoy en una zona, ISO 8601 con desfase)
  config/codigosReservados.ts  códigos de negocio que nadie puede usar (chocan con pantallas de la app): registro y cambio de código
  config/planes.ts   cálculo del cobro por profesional con una tarifa (sin precios escritos: salen de la tabla tarifas), único punto de redondeo (dividirRedondeando, aCentavos), niveles automáticos (Emprendedor 1, Equipo 2-5, Pro 6-10) y comisión de la pasarela
  modules/uso/                    uso mensual por negocio: uso.tarea.ts (tarea diaria y reconstrucción), uso.repositorio.ts, uso.servicio.ts (GET /superadmin/uso) y ultimoAcceso.ts (ver "Uso mensual por negocio")
  modules/tarifas/tarifas.ts      tarifas con historial (tabla tarifas): tarifaVigente() con caché corta, GET/POST /superadmin/tarifas
  config/funciones.ts  tabla de funciones por plan (una sola tabla: para mover una función de plan, cambia su "planMinimo")
  config/pqrs.ts    plazos de las PQRS según el plan y topes de la Ley 1581
  db/                pool, migraciones (migrar.ts) y scripts de mantenimiento
  shared/            errores, logs JSON, middlewares HTTP (CORS, límites, validación, errores)
  shared/telefonos.ts  validación y formato E.164 de los teléfonos (libphonenumber-js)
  shared/correo.ts     envío de correos detrás de una interfaz (Resend con RESEND_API_KEY; sin ella, a la consola en desarrollo)
  shared/push.ts       envío de notificaciones push detrás de una interfaz (Expo Push; en las pruebas no envía nada)
  modules/<modulo>/  auth, cuentas, empresas, citas, clientes, equipo, servicios, productos, bloqueos, cartera: <m>.rutas.ts (HTTP + zod) → <m>.servicio.ts (reglas) → <m>.repositorio.ts (SQL)
  modules/auth/acceso.ts          login único (correo o usuario)
  modules/auth/intentos.ts        contador de inicios de sesión fallidos por cuenta, guardado en la base (tabla intentos_login)
  modules/auth/logout.ts          POST /api/v1/logout: cierra la sesión en el servidor (version_sesion)
  shared/http/ip.ts               IP de la conexión (TRUST_PROXY, DETRAS_DE_CLOUDFLARE); la usan los límites y la prueba de las autorizaciones
  config/reservas.ts              tope de citas pendientes por teléfono y negocio (MAX_CITAS_PENDIENTES)
  db/comandos.ts                  piezas comunes de los comandos de consola: negar en producción, confirmar y registrar en la actividad del superadmin
  modules/superadmin/recifrado.ts + db/recifrar2fa.ts   npm run db:recifrar-2fa: vuelve a cifrar el segundo paso con TOTP_SECRET
  modules/empresas/horario.ts     horario por día (tabla horarios_empresa)
  modules/citas/disponibilidad.ts  cálculo de las horas libres de un profesional según la duración del servicio (funciones puras)
  modules/planes/planes.ts        GET /api/v1/planes (cobro por profesional, niveles y precios, público)
  modules/empresas/cobro.ts       profesionales cobrados, topes, nivel automático y cargos proporcionales (reajustarCobro)
  modules/planes/funciones.ts     GET /api/v1/funciones, guardia `requerirFuncion` y el 403 `funcion_no_incluida`
  modules/ubicaciones/            departamentos y municipios de Colombia (DIVIPOLA del DANE, divipola.ts generado) y estados y municipios de Venezuela (INE vía OCHA, venezuela.ts generado; la fuente y las correcciones están en su encabezado)
  modules/empresas/suscripcion.ts estado de la suscripción y guardia 402
  modules/legal/legal.ts          política y términos vigentes, prueba de las autorizaciones (Ley 1581)
  modules/pqrs/                   PQRS: peticiones, quejas, reclamos y sugerencias con radicado y estado
  modules/notificaciones/         centro de notificaciones de la app, push (dispositivos), avisos de citas y tarea de recordatorios (recordatorios.ts)
  modules/categorias/             categorías de negocio (Barbería, Peluquería, Salón de belleza): públicas las activas, las administra el superadmin
  modules/superadmin/             panel del dueño de la plataforma: login con TOTP, negocios, PQRS y registro de actividad (totp.ts: segundo paso)
  modules/pagos/                  pagos de la suscripción con Wompi: interfaz de proveedor (wompi y simulado), órdenes, confirmación y webhook (ver "Pagos de la suscripción" y "Historial de los pagos manuales")
  modules/empresas/activacion.ts  activar un plan a una empresa (lo usan dev:activar-plan y el panel) y anotarlo en el historial de ingresos (activaciones_plan)
  modules/cuentas/eliminacion.servicio.ts  eliminar la cuenta y los datos personales (Ley 1581)
  modules/micuenta/               cuenta del cliente: negocios guardados, sus citas (cancelar, reprogramar e historial)
  modules/reportes/               reportes de administrador: ocupación, servicios rentables y demanda; avanzados (Pro): mejores clientes, retención y tendencia; exportación a Excel y PDF (exportacion.ts)
  modules/empresas/guia.ts        guía inicial del negocio (3 pasos)
  modules/empresas/fotos.ts       subida de fotos: valida, reduce al tamaño de pantalla de cada tipo (TAMANOS_FOTO), convierte a WebP y quita el EXIF (sharp)
  modules/empresas/optimizacionFotos.ts + db/optimizarFotos.ts   npm run fotos:optimizar: convierte las fotos ya guardadas (ver "Comandos de desarrollador")
  modules/clientes/privacidad.ts  quién del personal recibe el teléfono de los clientes (puedeVerTelefonos; ver "Teléfono de los clientes para los empleados")
  modules/citas/politica.ts       anticipación mínima para cancelar o reprogramar (mensajes)
  modules/cuentas/recuperacion.servicio.ts  recuperar la contraseña con un código por correo
  db/activarPlan.ts, db/simularVencimiento.ts, db/pqrs.ts, db/crearSuperadmin.ts, db/restablecerSuperadmin.ts, db/eliminarSuperadmin.ts   comandos de desarrollador (ver "Comandos de desarrollador")
db/migraciones/      numeradas NNN_nombre.sql (o .ts si SQL no alcanza); cada archivo en su propia transacción
test/                node:test; cada archivo crea y borra su propia base temporal
odd/tasks/           bitácoras de trabajo (specs, tareas, evidencia)
render.yaml          Blueprint de Render (servicio, base y disco); guía en docs/despliegue-render.md
```

Un módulo nuevo copia la forma rutas → servicio → repositorio y se conecta en `src/app.ts`.

## Ejecutar

```bash
npm install
npm run db:migrate   # aplica migraciones pendientes (anotadas en schema_migrations)
npm run dev          # http://localhost:4000  (para comprobar que responde: GET /api/v1/planes)
npm run typecheck    # tipos de src/ y test/
npm test             # integración; requiere PostgreSQL, TEST_DB_NAME en el .env y permiso CREATEDB
```

### Base de datos de las pruebas

Las pruebas **nunca** usan la base de desarrollo (`agendamiento_db`). Cada archivo de prueba crea una base temporal llamada `<TEST_DB_NAME>_<proceso>_<hora>`, la migra, la llena con datos falsos y la borra al terminar. Para crear y borrar esas bases se conectan a la base indicada en `TEST_DB_NAME`.

1. En PostgreSQL crea una base vacía: `CREATE DATABASE agendamiento_test;`
2. En el `.env` agrega: `TEST_DB_NAME=agendamiento_test`
3. Opcional y recomendado: un usuario propio para las pruebas (`CREATE ROLE agendamiento_test LOGIN PASSWORD '…' CREATEDB;`, dueño de esa base) y en el `.env` `TEST_DB_USER` y `TEST_DB_PASSWORD`. También existen `TEST_DB_HOST` y `TEST_DB_PORT`. Lo que no se defina se toma de `DB_HOST`, `DB_PORT`, `DB_USER` y `DB_PASSWORD`.

La suite **se niega a correr** si falta `TEST_DB_NAME`, si es `agendamiento_db` o igual a `DB_NAME`, o si no incluye "test" o "prueba" (`test/apoyo/configuracionPruebas.ts`; probado en `test/guardiaBaseDePrueba.test.ts`). Solo borra bases que empiecen con `<TEST_DB_NAME>_`.

### Comandos de desarrollador (suscripciones)

No hay pagos reales. Para probar las suscripciones se usan dos comandos. `CODIGO` es el código del negocio (sin distinguir mayúsculas). Lee la base del `.env`; no hace falta tener el servidor encendido.

**Registro y producción (B-6)**: todo comando que cambia algo deja una fila en la actividad del superadmin (`GET /superadmin/actividad`; superadmin `comando:dev:<nombre>`, acción `cmd_<acción>`, solo inserción), sin contraseñas ni claves. Con `NODE_ENV=production` se **niegan** (salen con `✖ … no se ejecuta con NODE_ENV=production` y no cambian ni registran nada) `dev:cargos pagar`, `dev:pqrs responder`, `dev:simular-vencimiento`, `dev:crear-superadmin`, `dev:restablecer-superadmin` y `dev:eliminar-superadmin`; sí funcionan `dev:activar-plan` (pide confirmación), los de solo lectura (`listar`) y `db:cifrar-contrasenas` / `db:recifrar-2fa`. Ojo: `NODE_ENV` lo define quien ejecuta el comando; es un cinturón contra errores, no un candado contra quien ya controla el servidor. Para crear el primer superadmin de producción se ejecuta `dev:crear-superadmin` desde una máquina de confianza apuntando a esa base con `NODE_ENV=development` (queda anotado igual). El código común está en `src/db/comandos.ts` y se prueba en `test/comandosDeDesarrollador.test.ts`.

```bash
npm run dev:activar-plan -- CODIGO equipo anual # plan: emprendedor | equipo | pro (opcional); periodo: mensual | anual
npm run dev:simular-vencimiento -- CODIGO DIAS # ej. 3, 0 o -2
```

- **`dev:activar-plan`**: antes de cambiar nada pregunta `¿Activar el plan … de <negocio> (<CODIGO>) por <precio> COP, con N profesional(es) cobrado(s)? Quedará como pagado sin un pago real. (s/N)` (solo `s`, `si` o `sí` confirman; cualquier otra respuesta, o no responder, cancela sin cambiar ni registrar nada). Si lo ejecutas mal (o sin argumentos) muestra el uso, los periodos (`mensual | anual`) y un ejemplo (`npm run dev:activar-plan -- INFINITY anual`). Recibe solo el código y el periodo: el **precio y el nivel salen de los profesionales que atienden clientes** en ese momento (ver "Planes y cobro por profesional"). Deja la empresa `activa` de inmediato (ya no aparece como prueba) y deja **pagados los cargos proporcionales pendientes** del negocio. Fecha de pago = hoy (Colombia). Fecha de fin = 1 mes o 1 año contados desde: el **fin de la prueba**, si paga durante la prueba (no pierde los días gratis que le quedaban; se guardan en `dias_prueba_sumados` y `/suscripcion` los muestra en `diasPruebaSumados`); el fin del plan actual, si aún no vencía (una renovación anticipada no pierde días); o hoy, en otro caso. Sirve también para activar a mano un negocio en producción mientras no haya pagos. Cada activación queda en el historial de ingresos (`activaciones_plan`, origen `comando`, con los profesionales y el precio). Ejemplo: `npm run dev:activar-plan -- CENTRAL10 anual` → `✔ Barbería Central (CENTRAL10): nivel Equipo, plan anual activo (3 profesional(es) cobrado(s), 918.000 COP). Pago: 2026-10-19. Fin: 2027-10-19. Días restantes: 365.` Durante una prueba con 15 días restantes, `-- CENTRAL10 mensual` → `… Fin: 2026-12-03. Días restantes: 45. Días de prueba sumados: 15.`
- **`dev:cargos`**: `npm run dev:cargos -- listar CODIGO` muestra los cargos proporcionales del negocio (número, fecha, estado, monto y concepto); `npm run dev:cargos -- pagar CODIGO [ID]` marca como pagados todos los pendientes del negocio, o solo el cargo `ID`. Mal usado muestra el uso. Un negocio sin cargos pendientes responde `✖ … no tiene cargos pendientes`.
- **`dev:simular-vencimiento`**: deja a la empresa con `DIAS` días restantes de su prueba (si está en prueba) o de su plan (si está activa), cambiando la fecha de fin. `0` o negativo = vencida. Para un negocio vencido, actívale antes un plan. **No funciona con `NODE_ENV=production`** (responde con error y no cambia nada). Ejemplos: `-- CENTRAL10 5` (recordatorio de los últimos 7 días), `-- CENTRAL10 0` (vencida hoy).

Los dos muestran cómo quedó: estado, fecha de fin y días restantes.

```bash
npm run dev:pqrs -- listar [estado]                          # estado: recibida | en_proceso | resuelta | cerrada
npm run dev:pqrs -- responder RADICADO estado ["respuesta"]  # ej. -- responder PQRS-2026-000001 resuelta "Ya lo corregimos"
```

- **`dev:pqrs`**: `listar` muestra las PQRS (las sin resolver primero, por prioridad del plan y fecha límite; con un estado, solo las de ese estado) con radicado, tipo, quién la envió, mensaje y respuesta. `responder` cambia el estado de la PQRS con ese radicado (sin distinguir mayúsculas) y, si se envía texto (máx. 2000), guarda la respuesta y la fecha; sin texto conserva la respuesta anterior. Un radicado que no existe responde `No existe una PQRS con el radicado …`. La app ve el cambio en `GET /pqrs/mias`.

```bash
npm run dev:crear-superadmin -- correo              # crea tu cuenta de superadmin
npm run dev:crear-superadmin -- correo --reiniciar  # si perdiste la contraseña o el segundo paso
npm run dev:restablecer-superadmin -- correo         # olvidaste la contraseña: genera una nueva
npm run dev:restablecer-superadmin -- correo --totp  # además, una clave nueva de la verificación en dos pasos
npm run dev:eliminar-superadmin -- correo            # elimina un superadmin (pide confirmación)
```

- **`dev:crear-superadmin`**: única forma de crear un superadmin (no hay registro ni endpoint). Genera una contraseña al azar (20 caracteres) y la clave de la verificación en dos pasos, y muestra las dos **una sola vez**: la clave como código QR (para escanear con Google Authenticator, Authy…) y también escrita (`F7DO BPG2 …`) por si no se puede escanear. Si el correo ya existe responde `✖ Ya existe un superadmin con el correo …`. Con `--reiniciar` cambia la contraseña y el segundo paso de uno que ya existe y cierra sus sesiones abiertas. No funciona con `NODE_ENV=production` (ver "Registro y producción"): en producción se crea desde una máquina de confianza con `NODE_ENV=development`. Lee la base y `JWT_SECRET` del `.env`.
- **`dev:restablecer-superadmin`**: para cuando olvidas la contraseña. Genera una contraseña nueva (20 caracteres, se muestra **una sola vez**), cierra las sesiones abiertas y desbloquea la cuenta; la verificación en dos pasos sigue igual. Con `--totp` también genera una clave nueva del segundo paso (por ejemplo si perdiste el celular; la anterior deja de servir): la muestra como código QR **y escrita** (`F7DO BPG2 …`) y guarda el QR como imagen PNG en `secretos-superadmin/` (carpeta en `.gitignore`: no se sube a GitHub; borra la imagen cuando ya configuraste la app). `dev:crear-superadmin` guarda su QR en la misma carpeta. Un correo que no existe responde `✖ No existe un superadmin con el correo …`. **No hay recuperación por correo para el superadmin**: este comando es la única vía. No funciona con `NODE_ENV=production`.
- **`dev:eliminar-superadmin`**: elimina un superadmin (por ejemplo uno creado por error). Pregunta `¿Eliminar al superadmin …? No se puede deshacer. (s/N)` y solo borra con `s`. **Nunca borra al último** (`✖ Es el único superadmin y no se puede eliminar: …`: sin superadmins nadie podría entrar al panel); la comprobación se repite dentro de la transacción con las filas bloqueadas. Al terminar muestra los que quedan. El registro de actividad no se toca.

```bash
npm run fotos:optimizar                          # convierte las fotos ya guardadas (pide confirmación)
npm run fotos:optimizar -- --simulacro           # solo muestra qué fotos convertiría; no cambia nada
npm run fotos:optimizar -- --respaldo=CARPETA    # con otra carpeta para la copia de las originales
```

- **`fotos:optimizar`**: convierte a WebP y reduce al tamaño de pantalla (`TAMANOS_FOTO`, igual que las subidas nuevas) las fotos ya guardadas de negocios, equipo y productos, y cambia su ruta en la base (`foto_url`) por la del archivo nuevo. Primero muestra cuántas revisó y cuántas hay por convertir, ya optimizadas, direcciones web externas, sin archivo o ilegibles (estas últimas nunca se tocan), y pregunta `¿Convertir N foto(s) (X MB) a WebP y reducirlas al tamaño de pantalla? Antes se copiarán las originales a <carpeta>. (s/N)`; sin un sí no cambia nada. **Simulacro** (`-- --simulacro`, combinable con `--respaldo=`): muestra el mismo resumen y la lista de las fotos por convertir (`<tabla> <id> <ruta> (<MB>)`) y termina con `Simulacro: se convertirían N foto(s) (X MB) a WebP, con copia de las originales en <carpeta>. No se cambió nada.` (sin `--respaldo`, la carpeta se muestra como `<CARPETA_SUBIDAS>-respaldo/<fecha y hora de la corrida>`, porque la corrida real usará su propia hora); no pregunta, no crea la carpeta de respaldo, no toca la base ni los archivos y no deja registro. Cualquier otro argumento, o uno repetido, muestra el uso y sale con código 1. **Antes de tocar cada foto copia la original** a `<CARPETA_SUBIDAS>-respaldo/<fecha y hora>/<tipo>/` (una carpeta por corrida; nunca pisa una copia; en local `uploads-respaldo/`, ignorada por git; en Render queda en el disco, `/var/data/uploads-respaldo`), o a `--respaldo=CARPETA`; la copia **nunca** puede quedar dentro de la carpeta pública de fotos (`✖ … no puede estar dentro de la carpeta de fotos`). Luego guarda la versión nueva con otro nombre y, con la fila bloqueada y **solo si sigue apuntando a la original**, anota el cambio en `cambios.csv` **antes** de cambiar la base (si no se puede anotar, esa foto no se toca y cuenta como fallida), cambia la base (si alguien subió otra foto mientras tanto, no la pisa y borra la versión nueva) y quita la original de la carpeta pública (solo cuando ninguna otra fila la usa; si dos filas comparten el archivo, se borra al convertir la última). Al final: `✔ Convertidas: N de M. Espacio: X MB → Y MB.` y dónde quedó la copia. **Se puede correr varias veces**: lo que ya es WebP y cabe en su tamaño no se toca (`✔ No hay fotos por convertir. No se cambió nada.`). Una foto que falla queda como estaba (sale con código 1). **Nunca se ejecuta solo** (no lo llaman el arranque, el build ni las migraciones; lo prueba `test/optimizarFotos.test.ts`). Funciona también con `NODE_ENV=production` (para convertir las fotos del disco de Render), siempre con confirmación, y queda en la actividad del superadmin (`comando:fotos:optimizar`, `cmd_optimizar_fotos`, solo cifras). Para volver atrás, la carpeta de respaldo tiene los archivos originales con su mismo nombre y `cambios.csv` (`tabla,id,ruta_anterior,ruta_nueva`, una línea por foto convertida): se copia la original a su carpeta y se devuelve `ruta_anterior` a esa fila. Código: `src/modules/empresas/optimizacionFotos.ts`.

Puerto por defecto `4000` (`PORT`). Rutas bajo `/api/v1`.

## Base de datos y entorno

- PostgreSQL vía `pg` (`src/db/pool.ts`), con las extensiones `btree_gist` (migración 002) y `gen_random_uuid()` (PostgreSQL 13 o superior).
- **Dos usuarios de base de datos** (hallazgo A-3): `DB_USER`/`DB_PASSWORD` son el rol limitado `agendamiento_app` que usa la app y los comandos de desarrollador (solo SELECT, INSERT, UPDATE y DELETE; sin cambiar estructura; `auditoria_autorizaciones` y `actividad_superadmin` solo SELECT e INSERT). Se crea con `db/mantenimiento/crear-rol-aplicacion.sql` (la contraseña se escribe a mano y no se sube a git). `DB_PASSWORD` nunca puede faltar ni estar vacía (el arranque lo dice con el nombre de la variable). `DB_MIGRACION_USER`/`DB_MIGRACION_PASSWORD` (opcionales; sin ellas se usa `DB_USER`; con `DB_MIGRACION_USER` la contraseña es obligatoria) son el usuario con más permisos que solo usa `npm run db:migrate` y, sin `TEST_DB_USER`, las pruebas (cada usuario de pruebas va con la contraseña de su propio grupo: `TEST_DB_*`, luego `DB_MIGRACION_*`, luego `DB_*`; nunca se mezclan). Una tabla nueva que deba ser "solo inserción" necesita su propio `REVOKE UPDATE, DELETE` en su migración.
- Variables en `.env` en la raíz (ignorado por git; nunca lo subas). Se validan al arrancar en `src/config/entorno.ts`: `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, `DB_NAME`, `DB_POOL_MAX`, `DB_MIGRACION_USER`, `DB_MIGRACION_PASSWORD`, `JWT_SECRET` (firma las sesiones), `RECUPERACION_SECRET` (códigos de recuperación) y `TOTP_SECRET` (cifra el segundo paso del superadmin): **los tres son obligatorios, distintos entre sí** y los dos nuevos de al menos 32 caracteres (cambiar `TOTP_SECRET` exige `npm run db:recifrar-2fa`; ver `.env.example`), `TOTP_SECRET_ANTERIOR` (opcional, solo para ese comando), `JWT_EXPIRA_EN`, `CORS_ORIGINS`, `TRUST_PROXY` (por defecto `0`: se ignoran `X-Forwarded-For` y `CF-Connecting-IP`; máximo 10), `DETRAS_DE_CLOUDFLARE` (por defecto `false`; `true` exige `TRUST_PROXY` mayor que 0), `DIAGNOSTICO_IP` (por defecto `false`; temporal: con `true` cada solicitud a `/api` registra `diagnostico_ip` con solo la IP de la conexión, `X-Forwarded-For`, `CF-Connecting-IP`, `True-Client-IP` y `req.ip`; nunca va en `render.yaml`; ver `docs/despliegue/trust-proxy.md`), `MAX_CITAS_PENDIENTES` (por defecto 3: citas pendientes por teléfono y negocio), `NODE_ENV`, `PORT`, `CARPETA_SUBIDAS` (opcional, por defecto `uploads`: carpeta de las fotos subidas, ignorada por git) `ENLACE_PUBLICO_BASE` (opcional, por defecto `agendaya.app`: dirección base de los enlaces públicos de los negocios; sin `http(s)://` se asume `https://`; ver "Enlace público del negocio"), `ZONA_PLATAFORMA` (opcional, por defecto `America/Bogota`: zona para lo que no es de ningún negocio; ver "Zonas horarias"), `URL_PUBLICA` (opcional: dirección pública del servidor, ej. `https://api.mibarberia.co`, para armar las URL de las fotos; si falta se usa la dirección de cada solicitud, así que configúrala en producción) `EXPO_ACCESS_TOKEN` (opcional: token de acceso de Expo para las notificaciones push; sin él también se envían) y `RESEND_API_KEY`, `CORREO_REMITENTE` y `CORREO_RESPONDER_A` (opcionales: correos del sistema por Resend; con la clave, el remitente es obligatorio; ver "Recuperar contraseña"). `EXPO_ACCESS_TOKEN`, `URL_PAGOS` y las tres de correo escritas en blanco cuentan como no definidas.
- El esquema solo cambia con un archivo nuevo en `db/migraciones/` (siguiente número). Nunca edites una migración ya aplicada. Casi siempre es `.sql`; si hace falta código (ej. una librería), puede ser `.ts` y exportar por defecto `async (db: pg.PoolClient) => {…}`, que corre en la misma transacción (ver la 011). Una migración `.ts` no importa nada de `src/`, para que siga haciendo lo mismo aunque el código cambie.
- Migración 007: horario por día en `horarios_empresa` (un día sin fila = cerrado; reemplaza `dias_atencion`, `horario_apertura` y `horario_cierre`, que se copiaron ahí), quita `nit`, `telefono` y `correo` de `empresas`, agrega `empresas.departamento`, empleados de 1 a 10, código del negocio `^[A-Z0-9]{1,10}$`, `usuarios.usuario` y bloqueos semanales o de una fecha (`bloqueos_tipo_valido`). La 008 corrige el trigger de usuario único.
- Migración 009: `barberos.atiende_clientes`; plan de la suscripción (`empresas.plan_suscripcion` `mensual`|`anual`, `fecha_pago`, `suscripcion_fin`); cuentas de cliente (`usuarios.nombre`, `telefono`, `indicativo`; `correo` pasa a opcional: correo o usuario); `negocios_guardados`; `citas.usuario_id` (cliente que reservó con su sesión); `documentos_legales` y `autorizaciones_datos`. La 010 publica el borrador `0.1-borrador` de la política y los términos.
- Migración 011 (`.ts`): **teléfonos en E.164** (`+573162781393`) en `varchar(16)` en `clientes`, `lista_negra`, `usuarios` y `autorizaciones_datos`. `clientes` pasa a ser único por `(empresa_id, telefono)`; índice único `usuarios_telefono_cliente_key` en `usuarios (telefono) WHERE rol = 'cliente'`. `lista_negra` sigue única por negocio. Los teléfonos que no se pudieron convertir **no se borraron**: quedaron solo con sus dígitos (no empiezan con `+`). Para verlos: `SELECT id, empresa_id, nombre, telefono FROM clientes WHERE telefono !~ '^\+'` (igual en las otras tablas). Al aplicarla quedaron 2 pendientes en `clientes`: `3768300614` (Popo) y `357491541` (DESQ), ambos del negocio INFINITY.
- Migración 012: `empresas.latitud` y `empresas.longitud` (opcionales, siempre juntas, rangos validados) y `empresas.dias_prueba_sumados` (días de prueba que quedaban al pagar durante la prueba).
- Migración 013: `empresas.precision_ubicacion` (precisión del GPS en metros, opcional, solo con coordenadas); `usuarios.version_sesion` (sube al cambiar la contraseña e invalida los tokens anteriores); tabla `codigos_recuperacion` (códigos para recuperar la contraseña: HMAC del código, vencimiento, intentos y uso).
- Migración 014: `empresas.plan_equipo` (`basico` | `equipo` | `pro`, por defecto `pro`): plan por tamaño de equipo. `plan_suscripcion` sigue siendo el periodo (`mensual` | `anual`). A las empresas existentes se les asignó el plan más pequeño que alcanza para su equipo activo (las de prueba, además, el número de empleados del registro si era mayor); no se borró a nadie. Al aplicarla, las tres quedaron en `basico`.
- Migración 015: tabla `pqrs` (radicado único `PQRS-AAAA-NNNNNN` desde la secuencia `pqrs_numero_seq`, `tipo`, `mensaje`, `nombre`, `contacto`, `usuario_id` opcional con `ON DELETE SET NULL`, `estado`, `respuesta`, `respondida_en`).
- Migración 016: panel del superadmin. `empresas.suspendida_en` y `empresas.suspension_motivo` (van juntas); tabla `superadmins` (aparte de `usuarios`: ningún login de la app llega a ellos; `totp_secreto` cifrado, `totp_ultimo_paso`, `version_sesion`, `intentos_fallidos`, `bloqueado_hasta`); tabla `actividad_superadmin` (solo se agregan filas: un disparador rechaza `UPDATE`, `DELETE` y `TRUNCATE`; sin llaves foráneas a propósito, copia el correo y los datos del negocio de ese momento).
- Migración 017: textos legales **versión 1.0** (reemplazan los borradores 0.1) a partir de `docs/legal/documentos-legales.md`: Política de Tratamiento de Datos, Términos y Condiciones y Aviso de privacidad (texto corto). `documentos_legales.tipo` admite un tercer valor, `aviso_privacidad`. Los clientes con cuenta deben aceptar la 1.0 en su próxima reserva.
- Migración 018: notificaciones push. Tabla `dispositivos_push` (`token` único, de un integrante del equipo `barbero_id` o de una cuenta `usuario_id`, nunca los dos; se borra con su dueño) y `citas.recordatorio_enviado_en` (marca el recordatorio de 24 h ya enviado).
- Migración 019: `superadmins.ultima_actividad` (momento de la última solicitud del superadmin; con más de 15 minutos de diferencia, o `NULL`, la sesión ya no sirve).
- Migración 020: tabla `activaciones_plan` (historial de activaciones de plan: negocio, `plan_equipo`, `periodo`, `precio` de ese momento, `fecha` en zona horaria del negocio, `origen` `panel` | `comando` | `historico`). Sin llave foránea (copia el código y el nombre del negocio, como `actividad_superadmin`). La llena `activarPlanEmpresa` en cada activación; al aplicarla se copió la **última** activación de cada negocio que ya había pagado (`origen = 'historico'`, con los precios de `src/config/planes.ts` de ese día). Las activaciones anteriores a esta migración no se guardaron, así que no se pueden recuperar.
- Migración 021: la duración de los servicios pasa a múltiplos de 10 de 10 a 150 (`servicios_duracion_valida`); los servicios que ya existían se redondearon hacia arriba al múltiplo de 10 más cercano dentro de ese rango (45 → 50; más de 150 → 150), las citas ya agendadas no cambian. `empresas.intervalo_minutos` (10, 20, 30, 40, 50 o 60; por defecto 30): cada cuántos minutos pueden agendar los clientes.
- Migración 022: tabla `categorias_negocio` (`nombre` único sin distinguir mayúsculas, `activa`; se cargan Barbería, Peluquería y Salón de belleza; `empresas.categoria` sigue guardando el nombre, así que los negocios que ya existían no cambian) y tabla `notificaciones` (centro de notificaciones: de una cuenta `usuario_id` o de un integrante `barbero_id`, nunca los dos; `tipo`, `titulo`, `texto`, `cita_id` que se desvincula si la cita se borra, `leida_en`).
- Migración 023: tabla `auditoria_autorizaciones` (prueba de cada aceptación de la política y los términos; ver "Autorización de tratamiento de datos"). Sin llaves foráneas y **solo de inserción**: un trigger rechaza `UPDATE`, `DELETE` y `TRUNCATE`. Copió las filas de `autorizaciones_datos`, que quedó solo como historial (ya no se escribe ni se lee).
- Migración 024: **zonas horarias**. `empresas.pais` (ISO alfa-2, por defecto `CO`) y `empresas.zona_horaria` (IANA, por defecto `America/Bogota`; las empresas existentes quedaron así). Las columnas `timestamp` sin zona (`created_at` de empresas, barberos, bloqueos, clientes, lista_negra, productos, servicios y citas; `citas.completada_en` y `cancelada_en`) pasaron a `timestamptz`, interpretando los valores viejos como hora de Bogotá (el servidor ya trabajaba en esa zona): los instantes no cambian. No hubo que migrar nada más.
- Migración 026: **planes nuevos** (Emprendedor, Equipo, Pro): `empresas.plan_equipo` pasa a `varchar(20)` con los valores `emprendedor` | `equipo` | `pro`; cada empresa quedó en el plan de su equipo activo (en la prueba, el mayor entre el equipo activo y `numero_empleados`); no se borró a nadie. El historial `activaciones_plan` pasó al plan nuevo de cada negocio y se **recalculó con los precios nuevos** (son estimados, no pagos). `barberos.usuario_id` (perfil de profesional vinculado a la cuenta de la administradora; `usuario` y `password_hash` ahora admiten `NULL`: ese perfil no tiene inicio de sesión propio). `pqrs.empresa_id`, `plan_equipo`, `prioridad` (1 a 3), `dias_habiles` y `fecha_limite` (las PQRS anteriores quedaron con prioridad 3 y plazo en días corridos desde su fecha).
- Migración 025: `empresas.anticipacion_cancelacion_horas` (0 a 48, por defecto 3; los negocios existentes quedaron en 3), `empresas.whatsapp_contacto` (E.164, opcional) y tabla `citas_reprogramaciones` (historial de cambios de fecha y hora de una cita, con `ON DELETE CASCADE` desde la cita).
- Migración 027: `citas.recordatorio_2h_enviado_en` (marca del recordatorio de 2 horas; reprogramar la deja en `NULL`), tabla `avisos_prueba` (clave `(empresa_id, dia)` con `dia` 10 o 14: impide enviar el mismo aviso de la prueba dos veces; sin llave foránea) y en `empresas` `guia_horario_revisado_en`, `guia_enlace_compartido_en` y `guia_oculta_en` (guía inicial).
- Migración 028: **cobro por profesional**. `empresas.profesionales_pagados` (profesionales que cubre lo ya pagado en el periodo; las empresas activas quedaron con su equipo actual, mínimo 1); `empresas.plan_equipo` se recalculó con los profesionales que atienden clientes (en la prueba, el mayor entre ese número y `numero_empleados`); no se borró a nadie. Tabla `cargos` (cargos proporcionales por agregar profesionales: `monto`, `estado` `pendiente` | `pagado`, `pagado_por` `comando` | `activacion` | `panel`, `fecha`, `fecha_pago`; sin llave foránea, copia código y nombre del negocio). `activaciones_plan.profesionales` y su `precio` se **recalcularon con el modelo nuevo** según los profesionales actuales de cada negocio (son estimados, no pagos).
- Migración 029: `barberos.version_sesion` (igual que `usuarios.version_sesion`: sube al cambiar la contraseña del integrante o al cerrar sesión en el servidor; los tokens anteriores sin versión cuentan como 0) y tabla `intentos_login` (contador de inicios de sesión fallidos por cuenta: `clave` es un hash del correo o usuario, nunca el texto; `intentos`, `bloqueos`, `bloqueado_hasta`). No se borró ni cambió nada más.
- Migración 030: tabla `ordenes_pago` (referencia única, negocio, proveedor `simulado` | `wompi`, profesionales, periodo, monto en centavos, estado `pendiente` | `aprobada` | `rechazada` | `anulada`, `id_externo`, `activada_en`; sin llave foránea, como `cargos`) y el origen `pasarela` en `activaciones_plan`. No cambia datos existentes.
- Migración 031: `auditoria_autorizaciones` admite el canal `registro_negocio` (citas creadas desde el panel) y `avisos_prueba.dia` admite 15 (aviso al vencer la prueba). La tabla de auditoría sigue siendo de solo inserción: solo se amplió la lista de canales válidos. No cambia datos existentes.
- Migración 032: `auditoria_autorizaciones.registrada_por_barbero_id` y `registrada_por_usuario_id` (quién del negocio declaró la autorización en el canal `registro_negocio`; columnas aparte de `usuario_id` / `barbero_id`, que identifican a quien aceptó). Un CHECK exige exactamente una de las dos en `registro_negocio` y ninguna en los otros canales (`NOT VALID`: no revisa las filas que ya existían). Las filas anteriores quedan en `NULL`. No cambia datos existentes.
- Migración 033: **pagos manuales**. Tabla `formas_pago_manual` (una sola fila: titular, WhatsApp en E.164, número de Nequi, llave Bre-B, imágenes de los dos QR guardadas en la base como `bytea` de hasta 1 MB, un interruptor por forma de pago y quién la cambió y cuándo; un CHECK exige al menos una forma activa y que cada forma activa tenga sus datos). `ordenes_pago` gana `revisada_por_id`, `revisada_por_correo`, `revisada_en` y `motivo_revision`, y un índice único que impide dos órdenes manuales pendientes del mismo negocio. `activaciones_plan.origen` admite `manual`. No cambia datos existentes. **Desde el retiro del flujo manual el código ya no usa `formas_pago_manual` ni las columnas `revisada_*` / `motivo_revision`**: se conservan en la base como historial (ver "Historial de los pagos manuales").
- Migración 034: `empresas.empleados_ven_telefono` (boolean, por defecto `false`): si los empleados del negocio ven el teléfono de los clientes (ver "Teléfono de los clientes para los empleados"). Todos los negocios, también los que ya existían, quedan con la opción apagada. Solo agrega la columna; no cambia ni borra datos.
- Migración 035: `documentos_legales.vigente_desde` (date, opcional: fecha de vigencia de cada versión; las anteriores a la 1.1 quedan en `NULL`). Solo agrega la columna.
- Migración 036 (generada): textos legales **versión 1.1** (vigente) de la Política de Tratamiento de Datos, los Términos y Condiciones y el Aviso de privacidad, con el texto exacto de `docs/legal/agendality_documentos_legales_v1.1.md`. La 1.0 y la 0.1 se conservan como historial. Quien aceptó la 1.0 debe aceptar la 1.1 (`/legal/estado`, `debeAceptarDocumentos`, próxima reserva). La generó `npm run legal:generar-migracion -- <archivo .md> <versión> <NNN_nombre.sql>` (`src/db/generarMigracionLegal.ts`): cada `# DOCUMENTO N · <título>` da el `titulo` (la línea no va en `contenido`), se quita el separador `---`, y la primera línea `**Versión X · Vigente(s) desde el D de <mes> de AAAA**` da `vigente_desde` y tampoco va en `contenido` (la app muestra versión y fecha bajo el título); si esa línea trae otra versión o una fecha inválida, el script se detiene. El resto queda igual. `test/documentosLegalesV11.test.ts` comprueba que la migración coincide con lo que genera el script y que no falta ninguna palabra.
- Migración 037: `citas.cliente_nombre` (varchar(100), opcional): nombre del cliente tal como lo escribió (o lo vio) quien agendó desde el panel. Un empleado ve ese nombre en vez del guardado del cliente (ver "Crear citas desde el panel"). Las citas que ya existían quedan en `NULL` y siguen mostrando el nombre guardado. Solo agrega la columna; no cambia ni borra datos.
- Migración 038: **pagos reales**. `activaciones_plan` gana `metodo_pago` (`wompi` | `transferencia` | `efectivo` | `cortesia`), `monto_cobrado` (numeric(12,2), lo realmente cobrado), `referencia_pago` (varchar(100)) y `registrado_por` (correo del superadmin). Todas pueden quedar vacías y **las filas que ya existían no cambian**: quedan sin método (no se les inventa uno) y `/superadmin/ingresos` las muestra aparte en `sinClasificar`. CHECK: método válido, monto ≥ 0, una cortesía siempre en 0, transferencia y efectivo con monto > 0 (un monto `NULL` no pasa). Solo agrega columnas.
- Migración 039: **tarifas con historial**. Tabla `tarifas` (`precio_primer_profesional`, `precio_adicional` y `cargo_minimo` en pesos enteros > 0, `descuento_anual` numeric(5,4) de 0 a 0.5, `max_profesionales` de 1 a 50, `vigente_desde`, `creada_por`, `motivo` obligatorio, `creada_en`), **solo de inserción** (trigger que rechaza `UPDATE`, `DELETE` y `TRUNCATE`, y `REVOKE UPDATE, DELETE, TRUNCATE` al rol `agendamiento_app` si existe). Se sembró la tarifa inicial con los valores exactos que tenía `src/config/planes.ts` (35.000 / 25.000 / 0.1 / 10.000 / 10), vigente desde 2000-01-01. `ordenes_pago.tarifa_id` y `activaciones_plan.tarifa_id` (llave foránea a `tarifas`, opcionales): las filas que ya existían se amarraron a la tarifa inicial **solo si su precio coincide exactamente** con el de esa tarifa para sus profesionales y periodo; las demás quedan en `NULL`. El CHECK de profesionales de `ordenes_pago` pasa de 1-10 a 1-50 (el tope real es el de la tarifa). No cambia precios, montos ni estados.
- Migración 040: **uso mensual por negocio**. Tabla `uso_mensual` (clave `(empresa_id, mes)`, `mes` = primer día del mes en la zona del negocio; `admins`, `empleados`, `profesionales_cobrados` —pueden ser `NULL`: no medido—, `citas_creadas`, `citas_panel`, `citas_cliente`, `citas_completadas`, `clientes_nuevos`, `actualizado_en` y `equipo_medido_en`) y `ultimo_acceso_en` (`timestamptz`, solo el instante) en `barberos` y `usuarios`. Solo agrega; no cambia datos ni toca cobros, planes ni tarifas.
- Migración 041: **profesional pendiente de pago**. `ordenes_pago` gana `tipo` (`plan` por defecto, el de todas las órdenes que ya existían | `cargo_profesional`), `barbero_id`, `dias_restantes`, `dias_periodo` (los tres solo en `cargo_profesional`), `cancelada_en` (la administradora canceló la invitación) y `requiere_revision` (`invitacion_cancelada` | `profesional_ya_activo` | `profesional_no_existe`: pago aprobado que no se aplicó; solo con `estado = 'aprobada'` y `activada_en` vacío). Índice único `ordenes_pago_cargo_pendiente_key`: una sola orden de cargo pendiente (no cancelada) por profesional. `barberos.orden_pago_id` (orden que lo activa; un CHECK impide que esté activo con ella) y el índice único del usuario pasa a `WHERE activo OR orden_pago_id IS NOT NULL`, igual que el trigger `verificar_usuario_login_unico` (el usuario de un pendiente queda ocupado). `cargos.orden_pago_id` y `cargos.pagado_por` admite `pasarela`. No cambia datos: los cargos pendientes de antes se siguen perdonando como hasta hoy.
- Migración 042: **atención pendiente de pago**. Solo relaja el CHECK `barberos_pendiente_inactivo` a `orden_pago_id IS NULL OR NOT activo OR NOT atiende_clientes`: un integrante activo puede tener `orden_pago_id` mientras **no** atienda clientes (pidió atender y eso tiene cargo; ver "Atención pendiente de pago"). No cambia datos.
- Migración 043: `empresas.bloqueo_oferta_desde_fin` y `empresas.bloqueo_permite_cruce` (opciones de los bloqueos por negocio). **Reemplazada por la 044** (nunca llegó a producción).
- Migración 044: **opciones por bloqueo**. `bloqueos.oferta_desde_fin` y `bloqueos.permite_cruce` (boolean, `NOT NULL DEFAULT false`: todos los bloqueos que ya existían quedan en `false`) y quita de `empresas` las dos columnas de la 043 (`DROP COLUMN IF EXISTS`, así funciona aunque la 043 no se haya aplicado). Ver "Opciones de cada bloqueo". No cambia otros datos.
- **Publicar una versión nueva de la política, los términos o el aviso**: genera la migración con `npm run legal:generar-migracion` a partir del `.md` (ver la 036); es una migración nueva que inserte filas en `documentos_legales` con otra `version` (nunca edites las filas publicadas). La más reciente de cada tipo es la vigente; los clientes con cuenta aceptan la política y los términos nuevos en su próxima reserva. Conviene publicar los tres tipos juntos con el mismo número.

## Endpoints

Todas las respuestas son JSON. Los errores siempre llegan como `{ "error": "mensaje" }`, listo para mostrar al usuario.

| Método | Ruta | Acceso |
| --- | --- | --- |
| GET | `/salud` | público, fuera de `/api` (sin límite general). Comprobación de salud de Render: **200** `{ "estado": "ok" }` si la base responde; si no, **503** `{ "error": "Servicio no disponible" }` (sin detalles) |
| POST | `/api/v1/login` | público, limitado. **Login único**: administradora, personal o cliente con cuenta. Cuerpo `{ usuario: "correo o usuario", clave }` |
| POST | `/api/v1/auth/login` | público, limitado. Personal (barberos). Cuerpo `{ usuario, clave }` (se mantiene) |
| POST | `/api/v1/logout` | cualquier sesión (personal, administradora o cliente con cuenta). Cierra la sesión en el servidor (ver "Límites, bloqueos y sesiones") |
| GET | `/api/v1/ubicaciones` | público. Departamentos de Colombia con sus municipios; con `?pais=VE`, estados de Venezuela con los suyos |
| GET | `/api/v1/planes` | público. Planes por tamaño de equipo con sus precios (ver "Planes") |
| POST | `/api/v1/pagos/ordenes` | personal admin (los dos tipos), aunque esté vencida. Recibe `{ profesionales, periodo }`, calcula el monto en el servidor y devuelve la orden con `urlPago` de Wompi (ver "Pagos de la suscripción"). Sin `PROVEEDOR_PAGO` en producción responde 503 |
| GET | `/api/v1/pagos/ordenes/:referencia` | personal admin. Estado guardado de su orden |
| POST | `/api/v1/pagos/ordenes/:referencia/confirmar` | personal admin. Consulta a la pasarela y, si aprobó con el mismo monto y referencia, activa el plan (una sola vez) |
| GET | `/api/v1/pagos/ordenes/:referencia/estado?id=` | **público**, limitado por IP (`estadoPago`, 30 por 15 min). `id` = transacción que devuelve la pasarela. Consulta y confirma con el proveedor como `confirmar` y responde solo `{ estado: "aprobado" \| "pendiente" \| "rechazado", tipo: "plan" \| "cargo_profesional" }` y, si está aprobado, `nivel` `{ id, nombre }` y `vencimiento` (AAAA-MM-DD). Sin montos ni datos personales. La referencia lleva 96 bits aleatorios |
| GET | `/api/v1/pagos/configuracion` | **público**, limitado. `{ disponible, proveedor, esDePrueba }` (simulado o llaves `*_test_*` = de prueba). Nunca expone llaves |
| POST | `/api/v1/pagos/webhook` | público, firmado por Wompi; 404 mientras Wompi no esté activo |
| GET | `/api/v1/funciones` | cualquier sesión del personal o la administradora, aunque esté vencida. Funciones que incluye el plan del negocio (ver "Funciones por plan") |
| GET | `/api/v1/categorias` | público. Categorías de negocio activas (ver "Categorías de negocio") |
| GET | `/api/v1/legal/politica-datos` | público. Texto vigente de la Política de Tratamiento de Datos, con su versión |
| GET | `/api/v1/legal/terminos` | público. Texto vigente de los Términos y Condiciones, con su versión |
| GET | `/api/v1/legal/estado` | cualquier sesión (administrador, equipo o cliente). ¿Tiene aceptada la versión vigente? (ver "Autorización de tratamiento de datos") |
| POST | `/api/v1/legal/aceptar` | cualquier sesión. Registra la aceptación de la versión vigente como una fila nueva de auditoría |
| GET | `/api/v1/legal/aviso-privacidad` | público. Texto corto vigente del Aviso de privacidad (va junto a la casilla de autorización), con su versión |
| PUT | `/api/v1/dispositivos` | cualquier sesión (personal, administradora o cliente con cuenta). Guarda el token de notificaciones push del celular (ver "Notificaciones push") |
| DELETE | `/api/v1/dispositivos` | cualquier sesión. Borra ese token al cerrar sesión |
| GET | `/api/v1/notificaciones` | cualquier sesión. Centro de notificaciones: las suyas, paginadas (ver "Centro de notificaciones") |
| GET | `/api/v1/notificaciones/no-leidas` | cualquier sesión. Cuántas tiene sin leer |
| PATCH | `/api/v1/notificaciones/:id/leida` | cualquier sesión. Marca una como leída |
| PATCH | `/api/v1/notificaciones/leidas` | cualquier sesión. Marca todas como leídas |
| PATCH | `/api/v1/mi-cuenta/citas/:id/cancelar` | cuenta de cliente. Cancela una cita suya con la anticipación mínima del negocio (ver "Política de cancelación y reprogramación") |
| PATCH | `/api/v1/mi-cuenta/citas/:id/reprogramar` | cuenta de cliente. Cambia la fecha u hora de una cita pendiente |
| GET | `/api/v1/mi-cuenta/citas/:id/historial` | cuenta de cliente. Cambios de fecha y hora de una cita suya |
| GET | `/api/v1/empresas/codigo-disponible/:codigo` | público, limitado. ¿Algún negocio usa ya ese código? |
| GET | `/api/v1/empresas/validar/:codigo` | público, limitado |
| GET | `/api/v1/empresas/perfil/:codigo` | público, limitado. Información del negocio con su foto, para clientes |
| GET | `/api/v1/empresas/actual` | sesión del personal |
| POST | `/api/v1/citas` | público, limitado. Invitado o cliente con sesión. Exige aceptar la política y los términos (ver "Reservas"). Solo de hoy a 14 días después (zona horaria del negocio) y dentro del horario de ese día. 403 si el teléfono está en la lista negra o el negocio está vencido; 409 si choca con un bloqueo |
| POST | `/api/v1/citas/panel` | sesión del personal, suscripción vigente. El empleado agenda para sí mismo y el administrador para cualquier profesional del negocio (ver "Crear citas desde el panel") |
| GET | `/api/v1/citas/panel/disponibilidad?barberoId=&servicioId=&fecha=` | sesión del personal, suscripción vigente. Horas libres para agendar desde el panel (ver "Crear citas desde el panel") |
| GET | `/api/v1/citas/ocupadas?empresaId=` | público (sin datos de clientes) |
| GET | `/api/v1/citas/disponibilidad?empresaId=&barberoId=&servicioId=&fecha=` | público. Horas libres de un profesional para un servicio ese día (ver "Horas disponibles") |
| GET | `/api/v1/citas/bloqueos?empresaId=` | público. Horarios bloqueados del equipo, semanales y de una fecha (sin el motivo) |
| GET | `/api/v1/citas/agenda` | sesión del personal (admin: todo el negocio; empleado: sus citas), suscripción vigente. Al empleado, `telefono` en `null` salvo que el negocio lo permita (ver "Teléfono de los clientes para los empleados") |
| PATCH | `/api/v1/citas/:id/completar` | sesión del personal: el barbero de la cita, o la cuenta admin (cualquier cita del negocio), suscripción vigente |
| PATCH | `/api/v1/citas/:id/cancelar` | sesión del personal, solo admin del negocio, suscripción vigente (402 si no) |
| POST | `/api/v1/cuentas/registro/empresa` | público, limitado. Crea empresa + administrador. Exige aceptar la política y los términos |
| POST | `/api/v1/cuentas/registro/cliente` | público, limitado. Exige aceptar la política y los términos |
| POST | `/api/v1/cuentas/login` | público, limitado. Administradores de empresa y clientes (con correo) |
| POST | `/api/v1/cuentas/solicitar-recuperacion` | público, limitado por conexión y por correo. Envía un código para recuperar la contraseña (ver "Recuperar contraseña") |
| POST | `/api/v1/cuentas/restablecer-contrasena` | público, limitado. Cambia la contraseña con el código y cierra las sesiones abiertas |
| POST | `/api/v1/cuentas/eliminar` | cuenta (administradora o cliente), limitado. Elimina la cuenta y sus datos personales (ver "Eliminar la cuenta") |
| POST | `/api/v1/pqrs` | público, limitado. Radica una petición, queja, reclamo o sugerencia, como invitado o con sesión (ver "PQRS") |
| GET | `/api/v1/pqrs/mias` | cuenta (administradora o cliente). Las PQRS que radicó con su sesión |
| POST | `/api/v1/superadmin/login` | público, limitado, **solo el superadmin**. `{ correo, clave, codigo }` con el código de 6 dígitos de la app autenticadora. Sesión de 1 hora que se cierra sola tras 15 minutos sin actividad (ver "Panel del superadministrador") |
| POST | `/api/v1/superadmin/logout` | superadmin. Cierra la sesión e invalida el token en el servidor |
| GET | `/api/v1/superadmin/resumen` | superadmin. Cifras de toda la plataforma |
| GET | `/api/v1/superadmin/estadisticas` | superadmin. Cifras agregadas para los gráficos del panel |
| GET | `/api/v1/superadmin/ingresos` | superadmin. Ingresos **reales** (pasarela, transferencia y efectivo) por mes (últimos 12), por año, mejor mes, mejor año y total; lo que no tiene método de pago, aparte |
| GET | `/api/v1/superadmin/negocios` | superadmin. Lista con búsqueda, filtros y paginación |
| GET | `/api/v1/superadmin/negocios/:id` | superadmin. Detalle de un negocio (solo cifras) |
| POST | `/api/v1/superadmin/negocios/:id/plan` | superadmin. Activa o cambia el plan; opcionalmente registra el pago manual (transferencia, efectivo o cortesía) |
| POST | `/api/v1/superadmin/negocios/:id/extender-prueba` | superadmin. Alarga la prueba X días |
| POST | `/api/v1/superadmin/negocios/:id/suspender` | superadmin. Suspende el negocio (con motivo) |
| POST | `/api/v1/superadmin/negocios/:id/reactivar` | superadmin. Quita la suspensión (con motivo) |
| GET | `/api/v1/superadmin/pqrs` | superadmin. Todas las PQRS, con filtros y paginación |
| GET | `/api/v1/superadmin/pqrs/:radicado` | superadmin. Detalle de una PQRS |
| PATCH | `/api/v1/superadmin/pqrs/:radicado` | superadmin. Cambia el estado y responde |
| GET | `/api/v1/superadmin/categorias` | superadmin. Todas las categorías, con su estado |
| POST | `/api/v1/superadmin/categorias` | superadmin. Crea una categoría |
| PATCH | `/api/v1/superadmin/categorias/:id` | superadmin. Edita el nombre o la desactiva o reactiva |
| GET | `/api/v1/superadmin/pagos` | superadmin. Órdenes de pago de la pasarela (pantalla "Pagos"), de la más reciente a la más antigua. Filtros opcionales `estado`, `negocio` (id), `mes` (AAAA-MM) y `pagina` / `limite` (máx. 100). Ver "Pagos en el panel del superadmin" |
| POST | `/api/v1/superadmin/pagos/:referencia/resincronizar` | superadmin. Pregunta a la pasarela por una orden no aprobada y, si está aprobada, activa el plan con la misma función idempotente del webhook. Queda en la actividad (`resincronizar_pago`) |
| GET | `/api/v1/superadmin/tarifas` | superadmin. Historial de tarifas, la vigente y las programadas (ver "Tarifas") |
| POST | `/api/v1/superadmin/tarifas` | superadmin. Crea una tarifa nueva (ya o programada); queda en la actividad (`crear_tarifa`). No hay PUT, PATCH ni DELETE |
| GET | `/api/v1/superadmin/uso?mes=&nivel=&estado=&orden=&pagina=&limite=` | superadmin. Uso de un mes por negocio, solo cifras (ver "Uso mensual por negocio"). Cada consulta queda en la actividad (`consultar_uso`) |
| GET | `/api/v1/superadmin/uso/:id?desde=&hasta=` | superadmin. Serie mensual de un negocio (meses `AAAA-MM`; por defecto los últimos 12) |
| GET | `/api/v1/superadmin/actividad` | superadmin. Registro de actividad del superadmin |
| GET | `/api/v1/admin/empresa/suscripcion` | personal admin (los dos tipos), **aunque esté vencida**. Estado, plan, fechas, días restantes y recordatorio |
| GET | `/api/v1/admin/empresa/guia` | personal admin, aunque esté vencida. Avance de la guía inicial en 3 pasos (ver "Guía inicial") |
| POST | `/api/v1/admin/empresa/guia/enlace-compartido` | personal admin. Marca el paso "compartió su enlace" (al tocar Compartir o Copiar) |
| POST | `/api/v1/admin/empresa/guia/ocultar` / `/guia/mostrar` | personal admin. Oculta o vuelve a mostrar la guía |
| GET | `/api/v1/admin/empresa/intervalo` | personal admin, aunque esté vencida. Cada cuántos minutos pueden agendar los clientes |
| PUT | `/api/v1/admin/empresa/intervalo` | personal admin, aunque esté vencida. Cambia ese intervalo |
| GET / PUT | `/api/v1/admin/empresa/privacidad-clientes` | personal admin, aunque esté vencida. ¿Los empleados ven el teléfono de los clientes? (ver "Teléfono de los clientes para los empleados") |
| GET | `/api/v1/admin/empresa/prueba` | personal admin, aunque esté vencida (se mantiene; usa `/suscripcion`) |
| GET | `/api/v1/admin/empresa` | personal admin, aunque esté vencida ("Mi negocio") |
| PATCH | `/api/v1/admin/empresa` | personal admin, aunque esté vencida |
| PUT | `/api/v1/admin/empresa/foto` | personal admin, aunque esté vencida. Sube o cambia la foto del negocio |
| GET | `/api/v1/mi-cuenta/negocios` | cuenta de cliente. Negocios guardados |
| POST | `/api/v1/mi-cuenta/negocios` | cuenta de cliente, limitado. Guarda un negocio con su código |
| DELETE | `/api/v1/mi-cuenta/negocios/:id` | cuenta de cliente. Quita un negocio de la lista |
| GET | `/api/v1/mi-cuenta/citas` | cuenta de cliente. Citas que reservó con su sesión |
| GET | `/api/v1/clientes?limite=&cursor=&q=` | personal admin, suscripción vigente. Clientes del negocio; con `limite`, `cursor` o `q`, por páginas y con búsqueda (ver "Clientes") |
| GET | `/api/v1/clientes/buscar?q=` | sesión del personal (admin y empleado), suscripción vigente. Selector de cliente existente: 3 a 100 caracteres, máximo 10 resultados; el administrador busca entre todos los clientes y el empleado solo entre los que tienen o tuvieron citas con él (teléfono en `null` salvo que el negocio lo permita; ver `docs/clientes-selector.md`) |
| GET | `/api/v1/clientes/:id/historial` | personal admin, suscripción vigente |
| GET | `/api/v1/clientes/lista-negra` | personal admin, suscripción vigente |
| POST | `/api/v1/clientes/lista-negra` | personal admin, suscripción vigente |
| DELETE | `/api/v1/clientes/lista-negra/:id` | personal admin, suscripción vigente |
| GET | `/api/v1/equipo` | personal admin, suscripción vigente |
| POST | `/api/v1/equipo` | personal admin, suscripción vigente. Con cargo proporcional, el profesional queda **pendiente de pago** y la respuesta trae `pago.urlPago` (ver "Profesional pendiente de pago") |
| POST | `/api/v1/equipo/:id/pago` | personal admin, suscripción vigente. Volver a pagar el cargo de un profesional pendiente (devuelve `urlPago`) |
| DELETE | `/api/v1/equipo/:id/invitacion` | personal admin, **aunque esté vencida**. "Cancelar invitación" de un profesional pendiente |
| PATCH | `/api/v1/equipo/:id` | personal admin, suscripción vigente. `atiendeClientes: true` con cargo deja la atención **pendiente de pago** (ver "Atención pendiente de pago") |
| DELETE | `/api/v1/equipo/:id` | personal admin, suscripción vigente |
| GET / PUT | `/api/v1/equipo/yo-atiendo` | solo la cuenta de administración (la de correo), suscripción vigente. "Yo también atiendo clientes" (ver "Equipo"); con cargo, la atención queda pendiente de pago |
| PUT | `/api/v1/equipo/:id/foto` | personal admin, suscripción vigente |
| GET | `/api/v1/servicios` | personal admin, suscripción vigente |
| POST | `/api/v1/servicios` | personal admin, suscripción vigente |
| PATCH | `/api/v1/servicios/:id` | personal admin, suscripción vigente |
| DELETE | `/api/v1/servicios/:id` | personal admin, suscripción vigente |
| GET | `/api/v1/productos/catalogo/:codigo` | público, limitado. Catálogo para clientes |
| GET | `/api/v1/productos` | personal admin, suscripción vigente |
| POST | `/api/v1/productos` | personal admin, suscripción vigente |
| PATCH | `/api/v1/productos/:id` | personal admin, suscripción vigente |
| DELETE | `/api/v1/productos/:id` | personal admin, suscripción vigente |
| PUT | `/api/v1/productos/:id/foto` | personal admin, suscripción vigente |
| DELETE | `/api/v1/productos/:id/foto` | personal admin, suscripción vigente |
| GET | `/api/v1/bloqueos` | personal admin, suscripción vigente (los empleados no ven ni usan bloqueos) |
| GET | `/api/v1/bloqueos/calendario?desde=&hasta=&barberoId=` | personal admin, suscripción vigente. Bloqueos y citas de un rango, con el inicio y fin reales de cada cita |
| POST | `/api/v1/bloqueos` | personal admin, suscripción vigente |
| DELETE | `/api/v1/bloqueos/:id` | personal admin, suscripción vigente |
| GET | `/api/v1/cartera?desde=&hasta=&barberoId=` | personal (admin: todo el negocio o un integrante; empleado: lo suyo), suscripción vigente |
| GET | `/api/v1/reportes/ocupacion`, `/servicios-rentables`, `/demanda` | personal admin, suscripción vigente. Mismos filtros de período que la cartera (ver "Reportes para administradores") |
| GET | `/api/v1/reportes/mejores-clientes`, `/retencion-clientes`, `/tendencia` | personal admin, suscripción vigente, **plan Pro** (`reportes_avanzados`) |
| GET | `/api/v1/reportes/exportar?formato=xlsx\|pdf` | personal admin, suscripción vigente, **plan Pro** (`exportar_reportes`). Descarga el reporte del período |
| GET | `/api/v1/cartera/resumen?periodo=&desde=&hasta=&barberoId=` | personal (igual que `/cartera`), suscripción vigente. Resumen por período: `hoy`, `semana`, `mes` o `rango` (el rango va del registro del negocio a hoy) |
| GET | `/uploads/empresas/<archivo>`, `/uploads/barberos/<archivo>`, `/uploads/productos/<archivo>` | público. La imagen guardada (se usa la dirección que devuelve la API) |

"Sesión del personal" acepta **dos tokens**: el del barbero (`/api/v1/auth/login`) y el de la **cuenta del administrador de la empresa** (`/api/v1/cuentas/login`, `rol = admin`). La cuenta admin cuenta como administrador del negocio (`esAdmin`), siempre de su propia empresa. "Personal admin" = integrante del equipo con rol Administrador (`esAdmin`) o cuenta admin: **los dos tienen los mismos permisos** sobre su empresa (Mi negocio, suscripción, equipo, servicios, productos, bloqueos, clientes y la cartera completa). Un **empleado** (integrante con rol Empleado) solo usa su agenda y su propia cartera. Detalle en "Gestión del negocio".

### Contraseñas nuevas

Toda contraseña **nueva o cambiada** (registro de empresa, registro de cliente, restablecer con código, y crear o editar un integrante del equipo con `clave`) debe tener de 8 a 64 caracteres con al menos una **mayúscula**, una **minúscula**, un **número** y un **carácter especial** (algo que no sea letra, número ni espacio). Si no, **400** `La contraseña debe tener entre 8 y 64 caracteres e incluir una mayúscula, una minúscula, un número y un carácter especial`. La regla está en `claveNueva` (`src/shared/http/esquemas.ts`). Las contraseñas que ya existen **siguen funcionando** en los logins (que solo piden que la clave no esté vacía). Las del superadmin las genera el comando de desarrollador y ya cumplen la regla.

### Zonas horarias

- **En la base** todo instante es `timestamptz` (UTC) y las conexiones del pool trabajan en UTC (`options: -c timezone=UTC`). Nada usa `CURRENT_DATE` ni la hora del servidor.
- **Hora de pared del negocio**: `citas.fecha`, `hora_inicio`, `hora_fin`, el horario por día, los bloqueos y `suscripcion_fin`/`fecha_pago` son fecha y hora **locales de la zona del negocio** (así funciona un horario de atención). El instante real se calcula con `(fecha + hora_inicio) AT TIME ZONE empresas.zona_horaria`.
- **Zona del negocio** (`empresas.zona_horaria`, IANA): en el registro se envía `pais` (opcional, por defecto `CO`) y/o `zonaHoraria` (opcional); sin `zonaHoraria` se usa la del país (`src/config/zonas.ts`); un país desconocido sin `zonaHoraria` responde **400** `No conocemos la zona horaria de ese país. Envía "zonaHoraria" (ej. America/Bogota)`. Zona inválida: **400** `La zona horaria no es válida. Usa un nombre como America/Bogota`. Con `pais` `CO` o `VE`, departamento (o estado) y ciudad se validan con la lista oficial de ese país (ver `GET /api/v1/ubicaciones`); con otro país se guardan tal cual. `PATCH /admin/empresa` acepta `zonaHoraria`; si hay citas confirmadas que aún no empiezan responde **409** `Tienes N cita(s) pendiente(s). Cancélalas o espera a que pasen antes de cambiar la zona horaria: …` (sus horas están en la zona actual).
- **Qué usa la zona del negocio**: "hoy" y el límite de 14 días para reservar, las horas disponibles de hoy, los días de prueba y de plan (`/suscripcion`, `buscarSuscripcion`), activar plan y simular vencimiento, los bloqueos de hoy en adelante, la cartera (períodos, rangos y límites), clientes activos, cancelación del cliente, recordatorios de 24 h, "citas de hoy" y "este mes" del superadmin, y el estado de cada negocio.
- **ISO 8601 con desfase**: los instantes de las respuestas (`completadaEn`, `canceladaEn`, `trialEndsAt`, `creadaEn`, `guardadoEn`, `agregadoEn`, notificaciones, `aceptadoEn`…) salen como `2026-10-22T09:30:00.000-05:00`, con el desfase de la zona del negocio, y la respuesta trae `zonaHoraria` (en perfil/Mi negocio, `/empresas/validar`, suscripción, prueba, disponibilidad, reservas, agenda, completar/cancelar, cartera/resumen, mi-cuenta, lista negra y notificaciones). Se calcula con `aIsoEnZona` (`src/shared/zonaHoraria.ts`).
- **Zona de la plataforma** (`ZONA_PLATAFORMA`, por defecto `America/Bogota`): solo para lo que no pertenece a un negocio: año del radicado de las PQRS, fechas de PQRS y del registro de actividad del superadmin (también traen `zonaHoraria`), sus filtros `desde`/`hasta` y los gráficos/ingresos de toda la plataforma.

### Enlace público del negocio

Cada negocio tiene un enlace para compartir: `<ENLACE_PUBLICO_BASE>/<CÓDIGO>` (ej. `https://agendaya.app/CENTRAL10`). Llega como `enlacePublico` en la respuesta de `POST /cuentas/registro/empresa` (dentro de `empresa`) y en `GET`/`PATCH /admin/empresa` (Mi negocio). Si cambia el código del negocio, el enlace cambia con él.

### Categorías de negocio

- **GET `/api/v1/categorias`** (público): **200** `[{ "id", "nombre" }]` con las categorías **activas**, por orden alfabético (al inicio: Barbería, Peluquería y Salón de belleza).
- El registro de empresa (`POST /cuentas/registro/empresa`) solo acepta una categoría activa (no distingue mayúsculas y se guarda con el nombre oficial); si no, **400** `La categoría no es válida. Elige una de la lista.` `PATCH /admin/empresa` no cambia su validación de `categoria`. Desactivar una categoría no cambia a los negocios que ya la tienen.
- Solo el superadmin las administra (y queda en su registro de actividad como `crear_categoria` o `editar_categoria`): **GET `/superadmin/categorias`** (todas: `{ "id", "nombre", "activa" }`), **POST `/superadmin/categorias`** `{ "nombre" }` (máx. 60; **201** `{ "mensaje": "Categoría creada", "categoria" }`) y **PATCH `/superadmin/categorias/:id`** `{ "nombre"?, "activa"? }` (**200** `{ "mensaje": "Categoría actualizada", "categoria" }`). **409** `Ya existe una categoría con ese nombre`; **404** `Categoría no encontrada`. No se borran: se desactivan con `"activa": false`.

### Contrato de cuentas, prueba gratuita y administración

Hay dos tipos de sesión:

- **Personal** (`/api/v1/auth/login` o `/api/v1/login`, tabla `barberos`): sirve en `/empresas/actual`, `/citas/...` y los endpoints de gestión (`/clientes`, `/equipo`, `/servicios`, `/productos`, `/bloqueos`, `/cartera`). Un integrante con rol Administrador también sirve en `/api/v1/admin/empresa/...` (Mi negocio y suscripción); un empleado ahí responde 403 `Solo el administrador del negocio puede usar esta función.`
- **Cuenta** (`/api/v1/cuentas/...` o `/api/v1/login`, tabla `usuarios`, `rol` = `admin` | `cliente`): la cuenta **admin** sirve en `/api/v1/admin/...` y en todos los endpoints del personal, como administradora de su empresa. La de un **cliente** sirve en `/api/v1/mi-cuenta/...` y para reservar con su sesión; en los endpoints del personal y de `/api/v1/admin/...` responde 403 `Esta función es solo para el personal del negocio.`

Ambos se envían como `Authorization: Bearer <token>`.

**POST `/api/v1/login`** (login único): la administradora, alguien del personal o un **cliente con cuenta** entra con su **correo o usuario** y su contraseña; el backend detecta quién es. Los logins de antes (`/auth/login` y `/cuentas/login`) siguen funcionando igual.

- Recibe `{ "usuario": "ana.perez" | "ana@central.co", "clave": "…" }`. Si el texto tiene `@` se busca como correo (solo las cuentas tienen correo); si no, como usuario (no distingue mayúsculas). Un usuario nunca se repite entre cuentas (administradoras y clientes) y personal, así que no hay ambigüedad.
- Responde **200** con `tipo` y, según el caso, la misma respuesta del login de antes:
  - Administradora: `{ "tipo": "admin", "mensaje": "Autenticación exitosa", "token": "<jwt de cuenta>", "usuario": { "id", "correo", "usuario", "rol": "admin", "empresaId", "nombre": null, "telefono": null, "indicativo": null } }`
  - Cliente: `{ "tipo": "cliente", "mensaje": "Autenticación exitosa", "token": "<jwt de cuenta>", "usuario": { "id", "correo" | null, "usuario" | null, "rol": "cliente", "empresaId": null, "nombre", "telefono", "indicativo" }, "debeAceptarDocumentos": false }`. `debeAceptarDocumentos: true` = se publicó una versión nueva de la política o los términos y deberá aceptarla en su próxima reserva.
  - Personal: `{ "tipo": "personal", "mensaje": "Autenticación exitosa", "token": "<jwt del personal>", "barbero": { …igual que /auth/login… } }` (ahora incluye `rol` `"admin"` | `"empleado"` y `atiendeClientes`).
- Errores: **400** `Debes enviar tu correo o usuario y tu contraseña`; **401** `Correo, usuario o contraseña incorrectos` (igual si no existe); **402** `Este negocio está inactivo por ahora. Comunícate con el administrador del negocio.` (empleado de un negocio con la suscripción vencida; también en `/auth/login`); **429** demasiados intentos fallidos. Ya no responde 403 a los clientes.

**POST `/api/v1/cuentas/registro/empresa`**: registra la empresa, su horario y su administradora. La administradora entra después con su `correo` o su `usuario`, y la `clave`.

- Recibe:

  ```jsonc
  {
    "nombre": "Barbería Central",          // obligatorio, máx. 100
    "categoria": "Barbería",               // obligatorio: una categoría activa de GET /categorias
    "codigoAcceso": "central10",           // obligatorio: el código que usan los clientes (ver abajo)
    "direccion": "Calle 10 # 20-30",       // obligatorio, máx. 200
    "departamento": "Santander",           // obligatorio, departamento de Colombia
    "ciudad": "Bucaramanga",               // obligatorio, municipio de ese departamento
    "horario": [                           // obligatorio, los 7 días (ver abajo)
      { "dia": 0, "abierto": false },
      { "dia": 1, "abierto": true, "apertura": "08:00", "cierre": "19:00" },
      { "dia": 2, "abierto": true, "apertura": "08:00", "cierre": "19:00" },
      { "dia": 3, "abierto": true, "apertura": "08:00", "cierre": "19:00" },
      { "dia": 4, "abierto": true, "apertura": "08:00", "cierre": "19:00" },
      { "dia": 5, "abierto": true, "apertura": "08:00", "cierre": "20:00" },
      { "dia": 6, "abierto": true, "apertura": "09:00", "cierre": "14:00" }
    ],
    "nombreAdministradora": "Ana Pérez",   // obligatorio, máx. 120
    "numeroEmpleados": 4,                  // obligatorio, entero de 1 a 10; decide el plan de la prueba (1 Emprendedor, 2-5 Equipo, 6-10 Pro)
    "logoUrl": "https://cdn.central.co/logo.png", // opcional (o null); http:// o https://
    "correo": "ana@central.co",            // obligatorio: correo de inicio de sesión; único entre todas las cuentas
    "usuario": "ana.perez",                // obligatorio: 4 a 20, solo letras, números, punto y guion bajo; único (ver abajo)
    "clave": "clave-segura-123",           // obligatorio, 8 a 64 caracteres
    "aceptaPoliticaDatos": true,           // obligatorio: debe ser true (ver "Autorización de tratamiento de datos")
    "aceptaTerminos": true                 // obligatorio: debe ser true
  }
  ```

  - **Ya no existen** `nit`, `telefono` ni el correo de contacto del negocio (si llegan, se ignoran). `correo` ahora es solo el correo de inicio de sesión de la administradora.
  - **Código del negocio** (`codigoAcceso`): lo escribe la administradora. Solo letras (sin tildes ni ñ) y números, sin espacios, de 1 a 10 caracteres; no distingue mayúsculas (se guarda y se devuelve en mayúsculas: `central10` → `CENTRAL10`); no puede tenerlo otro negocio. Antes de enviar el formulario se puede revisar con `GET /api/v1/empresas/codigo-disponible/:codigo`.
  - **Usuario**: no puede repetirse con ninguna otra administradora ni con nadie del personal activo, sin distinguir mayúsculas (`Ana.Perez` = `ana.perez`). La base lo garantiza (índice único + trigger, migraciones 007 y 008). Lo mismo aplica al crear personal en `POST /equipo`: no puede usar el usuario de una administradora.
  - **Departamento y ciudad**: se validan con la lista oficial DIVIPOLA del DANE (`GET /api/v1/ubicaciones`). No distinguen tildes ni mayúsculas, y se guardan y devuelven con el nombre oficial en mayúsculas (`santander` / `bucaramanga` → `SANTANDER` / `BUCARAMANGA`). Se aceptan algunos nombres comunes: `Bogotá` (→ `BOGOTÁ, D.C.`), `Valle`, `San Andrés`, `Cartagena`, `Cúcuta`, `Tumaco`, `Buga`, `Mariquita`, `Ubaté`.
  - **Horario**: un elemento por cada día, `dia` de 0 (domingo) a 6 (sábado), cada día una sola vez. `abierto: false` = cerrado ese día (no lleva horas). Cada día abierto lleva `apertura` y `cierre` en HH:MM de 24 h, con el cierre posterior a la apertura. Al menos un día abierto. Las reservas respetan el horario de cada día.

- Responde **201**:

  ```json
  {
    "mensaje": "Empresa registrada. Tu prueba gratuita de 15 días comenzó hoy.",
    "token": "<jwt>",
    "usuario": { "id": "…", "correo": "ana@central.co", "usuario": "ana.perez", "rol": "admin", "empresaId": "…" },
    "empresa": {
      "id": "…", "nombre": "Barbería Central", "codigoAcceso": "CENTRAL10", "enlacePublico": "https://agendaya.app/CENTRAL10",
      "estadoSuscripcion": "trial", "trialEndsAt": "2026-11-02T18:00:00.000Z", "diasPruebaRestantes": 15
    }
  }
  ```

  `trialEndsAt` = momento del registro + 15 días.
- Errores: **400** dato faltante o inválido, por ejemplo:
  - `El campo "ciudad" es obligatorio`, `El correo no es válido`, `La contraseña debe tener entre 8 y 64 caracteres e incluir una mayúscula, una minúscula, un número y un carácter especial`
  - `El número de empleados debe ser un número entero entre 1 y 10`
  - `El usuario debe tener entre 4 y 20 caracteres: solo letras, números, punto y guion bajo`
  - `El código del negocio solo puede tener letras (sin tildes ni ñ) y números, sin espacios, máximo 10 caracteres`
  - `El departamento no es un departamento de Colombia`, `La ciudad no es un municipio de ese departamento`
  - `El campo "horario" es obligatorio`, `El horario debe traer los 7 días de la semana (0 = domingo … 6 = sábado), cada uno una sola vez`, `Indica en cada día del horario si está abierto ("abierto": true o false)`, `El martes está abierto: indica su hora de apertura y de cierre`, `El miércoles, la hora de cierre debe ser posterior a la de apertura`, `Las horas del horario deben tener el formato HH:MM (24 horas)`, `El negocio debe abrir al menos un día`

  - `Debes aceptar la Política de Tratamiento de Datos y los Términos y Condiciones` (falta `aceptaPoliticaDatos` o `aceptaTerminos`, o no es `true`)
  - `Ese código está reservado por la plataforma y no se puede usar. Elige otro.` (código reservado, ver "Códigos reservados")

  **409** `No pudimos crear la cuenta con esos datos. Si ya tienes una, inicia sesión o recupera tu contraseña.` (el mismo mensaje si se repite el correo o el usuario, para no revelar quién tiene cuenta) o `Ese código ya lo usa otro negocio. Elige otro.` (el código del negocio es público por diseño); **429** demasiados registros.

**GET `/api/v1/empresas/codigo-disponible/:codigo`**: público (sin token), mismo límite por IP que `/empresas/validar/:codigo`.

- Responde **200** `{ "codigo": "CENTRAL10", "disponible": true, "reservado": false }` (`codigo` normalizado en mayúsculas). `disponible: false` si ya lo tiene un negocio, incluido el propio (en "Mi negocio", enviar el mismo código de siempre no es un error), o si está reservado (`reservado: true`).
- Errores: **400** `El código del negocio solo puede tener letras (sin tildes ni ñ) y números, sin espacios, máximo 10 caracteres`; **429**.

**Códigos reservados** (`src/config/codigosReservados.ts`, lista única en mayúsculas; no distingue mayúsculas): el enlace público es `<ENLACE_PUBLICO_BASE>/<CÓDIGO>`, en el mismo sitio que las pantallas de la app, así que un negocio no puede llamarse como una de ellas. La lista sale de las rutas de la app (`login`, `registro`, `admin`, `panel`, `superadmin`, `cliente`, `ayuda`, `pqrs`, `terminos`, `legales`, `pagar`…; las que llevan guion, sin él: `acerca-de` → `ACERCADE`), de `public/` y de palabras del sistema (`api`, `planes`, `pagos`, `soporte`, `uploads`…). El registro de empresa y `PATCH /admin/empresa` responden **400** `Ese código está reservado por la plataforma y no se puede usar. Elige otro.` Solo se rechaza al registrar o al **cambiar** el código: un negocio que ya tenía uno hoy reservado lo conserva y puede seguir editando "Mi negocio". Para revisar negocios existentes: `SELECT id, nombre, codigo_acceso FROM empresas WHERE upper(codigo_acceso) IN (…lista…)`.

**GET `/api/v1/ubicaciones`**: público. **200** `[{ "codigo": "68", "nombre": "SANTANDER", "municipios": [{ "codigo": "68001", "nombre": "BUCARAMANGA" }, …] }, …]`: los 33 departamentos (incluye `BOGOTÁ, D.C.`) y sus 1122 municipios, ordenados por nombre. Envía `nombre` tal cual en el registro. La respuesta se puede guardar en caché un día. `?pais=` es opcional: sin él o con `CO` responde la lista de siempre; con `VE` responde, con la misma forma, las 24 entidades federales de Venezuela (23 estados y el Distrito Capital; sin las Dependencias Federales, que no tienen municipios) y sus 335 municipios, con el código del INE (`{ "codigo": "23", "nombre": "ZULIA", "municipios": [{ "codigo": "2313", "nombre": "MARACAIBO" }, …] }`); con otro país (ej. `?pais=MX`) responde **200** `[]` (el departamento y la ciudad se escriben a mano).

**Ubicación de un negocio de Venezuela** (`pais: "VE"` en el registro, o un negocio ya guardado con `VE` en `PATCH /admin/empresa`): `departamento` debe ser un estado de esa lista y `ciudad` un municipio de ese estado. Igual que en Colombia, no distinguen tildes ni mayúsculas y se guardan con el nombre oficial (`tachira` / `san cristobal` → `TÁCHIRA` / `SAN CRISTÓBAL`). Se aceptan algunos nombres comunes o anteriores: `Caracas` en el Distrito Capital (→ `LIBERTADOR`), el estado `Vargas` (→ `LA GUAIRA`) y los nombres sin el prefijo `Autónomo`/`Bolivariano` o anteriores a un cambio (`Heres` → `ANGOSTURA DEL ORINOCO`, `Guajira`, `Guaicaipuro`…; lista en `ALIAS_VENEZUELA`, `ubicaciones.ts`). Errores **400** neutros: `El estado no está en la lista oficial` y `La ciudad no es un municipio de ese estado`. Los negocios de Venezuela registrados antes con texto libre conservan lo que tenían hasta que editen su ubicación.

**POST `/api/v1/cuentas/registro/cliente`**: crea una cuenta de cliente (sin empresa). Es opcional: se puede seguir reservando como invitado.

- Recibe:

  ```jsonc
  {
    "nombre": "Juan Gómez",        // obligatorio, máx. 100 (se usa al reservar)
    "telefono": "3001234567",      // obligatorio; se valida y se guarda en E.164 (ver "Teléfonos"); único entre las cuentas de cliente
    "indicativo": "57",            // opcional, por defecto 57 (Colombia)
    "correo": "juan@correo.com",   // correo o usuario (o los dos): con eso inicia sesión
    "usuario": "juan.gomez",       // mismas reglas y unicidad que el usuario de la administradora
    "clave": "clave-segura-123",   // 8 a 64 caracteres
    "aceptaPoliticaDatos": true,   // obligatorio: true
    "aceptaTerminos": true         // obligatorio: true
  }
  ```

- Responde **201** `{ "mensaje": "Cuenta creada", "token": "<jwt>", "usuario": { "id", "correo" | null, "usuario" | null, "rol": "cliente", "empresaId": null, "nombre", "telefono": "+573001234567", "indicativo": "57" } }`. Inicia sesión después con `/api/v1/login` (correo o usuario).
- Errores: **400** (`Envía tus datos para crear la cuenta` si no hay cuerpo, `El campo "nombre" es obligatorio`, `El campo "teléfono" es obligatorio`, el mensaje de teléfono inválido (ver "Teléfonos"), `Envía tu correo o un nombre de usuario para iniciar sesión`, `El correo no es válido`, el mensaje de usuario inválido, `La contraseña debe tener entre 8 y 64 caracteres e incluir una mayúscula, una minúscula, un número y un carácter especial`, `Debes aceptar la Política de Tratamiento de Datos y los Términos y Condiciones`); **409** `No pudimos crear la cuenta con esos datos. Si ya tienes una, inicia sesión o recupera tu contraseña.` (el mismo mensaje para correo, usuario o teléfono repetidos, para no revelar quién tiene cuenta); **429**.

**POST `/api/v1/cuentas/login`**: login de administradoras y clientes con correo (se mantiene; para la administradora también sirve `/api/v1/login`).

- Recibe `{ "correo", "clave" }` (el correo no distingue mayúsculas).
- Responde **200** `{ "mensaje": "Autenticación exitosa", "token": "<jwt>", "usuario": { "id", "correo", "usuario", "rol", "empresaId", "nombre", "telefono", "indicativo" } }` (los clientes además llevan `debeAceptarDocumentos`). `usuario.rol` (`admin` o `cliente`) indica qué pantallas mostrar. Un cliente que se registró solo con usuario entra por `/api/v1/login`.
- Errores: **400** `Debes enviar correo y contraseña`; **401** `Correo o contraseña incorrectos` (igual si el correo no existe); **429**.

**GET `/api/v1/admin/empresa/suscripcion`** (los dos tipos de admin; responde aunque esté vencida): la suscripción de la empresa.

- Responde **200**:

  ```json
  { "estado": "activa", "plan": "mensual", "fechaPago": "2026-10-19", "fechaFin": "2026-11-19",
    "diasRestantes": 5, "diasPruebaSumados": null, "mostrarRecordatorio": true,
    "mensaje": "Te quedan 5 días de tu plan mensual. Renuévalo para no perder el acceso.",
    "planEquipo": { "id": "equipo", "nombre": "Equipo", "cupo": 5 }, "cupoUsado": 3, "cupoDisponible": 2,
    "fechaRegistro": "2026-10-05" }
  ```

- `plan` es el **periodo** (`"mensual"` o `"anual"`); `planEquipo` es el **nivel** (automático, ver "Planes y cobro por profesional"), también durante la prueba. `profesionalesCobrados` = profesionales que atienden clientes hoy (`cupoUsado` repite ese número); `profesionalesPagados` = los que cubre lo ya pagado en el periodo; `precioPeriodo` = precio del periodo con los profesionales de hoy (`null` en la prueba); `cupoDisponible` = cuántos más se pueden agregar (hasta 10).
- `fechaRegistro` (AAAA-MM-DD, zona horaria del negocio): día en que se registró el negocio. Es la fecha más antigua que acepta el resumen de la cartera con `rango`. `null` en empresas sin fecha de creación.

- `estado`: `"prueba"` (15 días gratis desde el registro), `"activa"` (plan `"mensual"` o `"anual"`) o `"vencida"`.
- Si la empresa activó el plan **durante la prueba**, pasa de inmediato a `"activa"` y el plan empieza a contar desde el fin de la prueba. `diasPruebaSumados` = días de prueba que le quedaban y se sumaron al plan (`0` si pagó con la prueba ya vencida). `null` en la prueba o si el plan no se activó durante una prueba. Se conserva al renovar.
- `fechaPago` y `plan` son `null` en la prueba. `fechaFin` (AAAA-MM-DD) es el día en que termina la prueba o el plan. Las empresas activas de antes de los planes tienen `plan`, `fechaPago`, `fechaFin` y `diasRestantes` en `null` y no vencen.
- `diasRestantes` = `fechaFin` − hoy, con la **fecha actual en la zona del negocio**: baja uno cada día a medianoche. El día de `fechaFin` ya es 0 y la suscripción queda **vencida**. Vencida = `0`.
- `mostrarRecordatorio`: `true` siempre durante la prueba y en los últimos 7 días de un plan (`diasRestantes` ≤ 7). `mensaje` es el texto para mostrar (o el aviso de vencida); `null` si no hay nada que mostrar.
- `suspendida`: `true` si soporte suspendió el negocio (ver "Panel del superadministrador"). Entonces `estado` es `"vencida"`, `diasRestantes` es `0` y `mensaje` es `Negocio suspendido; contacta a soporte`.
- Los planes se activan con `npm run dev:activar-plan` (no hay pagos reales; ver "Comandos de desarrollador").

**Planes y cobro por profesional** (`GET /api/v1/planes`, público). Los precios, el descuento anual, el cargo mínimo y el máximo de profesionales salen de la **tarifa vigente** (tabla `tarifas`, ver "Tarifas"); el cálculo está en `src/config/planes.ts` y el tope de administradores que no atienden (2) sigue en código. Valores de la tarifa inicial (los de antes):

- **Precio**: $35.000/mes el primer profesional y $25.000/mes cada adicional (máximo 10). Anual = mensual × 12 con 10 % de descuento (`descuento_anual` de la tarifa), redondeado a pesos enteros (mitad hacia arriba) en un solo punto (`dividirRedondeando`); a la pasarela va en centavos enteros (`aCentavos`). Un negocio paga como mínimo un profesional.
- **Qué se cobra**: cada integrante activo que atiende clientes, incluida la cuenta de administración si activó "Yo también atiendo clientes". Los administradores que no atienden no se cobran (hasta 2 por negocio).
- **Nivel automático**: 1 profesional = Emprendedor; 2 a 5 = Equipo; 6 a 10 = Pro. Las funciones de cada nivel están en "Funciones por plan".
- **Agregar un profesional** con el plan pagado y vigente (`POST /equipo`): si cabe en lo ya pagado (`empresas.profesionales_pagados`, p. ej. reemplaza a alguien que se quitó en el mismo periodo) no cuesta nada y queda activo; si no, el profesional queda **pendiente de pago** y se cobra por adelantado con una orden de la pasarela (ver "Profesional pendiente de pago"). Lo mismo al **empezar a atender clientes** (`PATCH /equipo/:id` con `atiendeClientes: true` o "Yo también atiendo clientes"): si genera cargo, la atención queda **pendiente de pago** y no atiende hasta que la pasarela aprueba (ver "Atención pendiente de pago"). Ya no se crean cargos `pendiente` nuevos por agregar o activar profesionales; los que ya existían se siguen perdonando al renovar. Monto del cargo: precio de ese puesto en el periodo × días que faltan / días del periodo, con el mínimo de la tarifa ($10.000 en la inicial). Usa la **tarifa con la que el negocio pagó** (la `tarifa_id` de su última activación); si esa activación es anterior al historial de tarifas, la vigente. En la prueba, vencido o sin plan pagado no hay cargo (el precio completo se paga al activar el plan).
- **Quitar**: sin reembolso; la siguiente activación o renovación se calcula con los profesionales activos.
- **Pagos**: todavía no hay pasarela. `npm run dev:activar-plan` (precio = profesionales de ese momento) deja pagados los cargos pendientes del negocio (su precio ya los incluye); `npm run dev:cargos -- listar CODIGO` y `-- pagar CODIGO [ID]` los marcan como pagados uno a uno o todos.
- **Comisión de la pasarela** (solo para las cifras estimadas del superadmin): 2,65 % + $700 por transacción, más 19 % de IVA sobre la comisión (`COMISION_PASARELA`).

- Responde **200** `{ "moneda": "COP", "precioPrimerProfesional": 35000, "precioProfesionalAdicional": 25000, "maximoProfesionales": 10, "maximoAdminsSinAtender": 2, "descuentoAnual": 0.1, "cargoMinimo": 10000, "niveles": [{ "id": "emprendedor", "nombre": "Emprendedor", "profesionalesDesde": 1, "profesionalesHasta": 1 }, { "id": "equipo", …2 a 5 }, { "id": "pro", …6 a 10 }], "precios": [{ "profesionales": 1, "mensual": 35000, "anual": 378000 }, { "profesionales": 2, "mensual": 60000, "anual": 648000 }, …hasta 10] }`.
- `cargoMinimo`: mínimo de un cargo proporcional según la **tarifa vigente** (el cargo real usa la tarifa con la que pagó cada negocio; ver "Tarifas"). Todos los valores salen de la tarifa vigente: `precioPrimerProfesional`, `precioProfesionalAdicional`, `maximoProfesionales` (y el largo de `precios`), `descuentoAnual` y `cargoMinimo`.
- Ver "Planes y cobro por profesional" justo arriba.
- El plan se cambia con `npm run dev:activar-plan` (no hay pagos reales). Cambiar a un plan menor se rechaza si el equipo activo no cabe.

**Cuando la suscripción está vencida**:
- Un negocio **suspendido** por el superadmin se comporta igual que uno vencido (misma lista de abajo), con estas diferencias de texto: a la administradora le responde 402 `Negocio suspendido; contacta a soporte`; a los empleados, el aviso de negocio inactivo de siempre; a los clientes, `recibiendoReservas: false` y 403 al reservar. Reactivarlo lo deja como estaba (la suspensión no cambia el plan ni las fechas: el tiempo suspendido sigue corriendo).
- La administradora (cuenta o integrante admin) **puede iniciar sesión** y usar Mi negocio (`GET`/`PATCH /admin/empresa`, `PUT /admin/empresa/foto`) y la consulta de suscripción. Todo lo demás responde **402** (equipo, servicios, productos, bloqueos, clientes, cartera, agenda, completar y cancelar citas).
- Los **empleados** no pueden entrar: el login, la agenda, completar citas y la cartera responden **402** `Este negocio está inactivo por ahora. Comunícate con el administrador del negocio.` (`/empresas/actual` sigue respondiendo: es la misma información pública de `/empresas/validar/:codigo`).
- Los **clientes no pueden reservar**: `POST /citas` responde **403** `Este negocio no está recibiendo reservas por ahora`. `/empresas/validar/:codigo` (`empresa.recibiendoReservas`), `/empresas/perfil/:codigo` y `/mi-cuenta/negocios` traen `recibiendoReservas: false` para avisar antes.

**GET `/api/v1/admin/empresa/intervalo`** y **PUT `/api/v1/admin/empresa/intervalo`** (solo administradores; funcionan aunque la suscripción esté vencida): el intervalo de horarios del negocio, o sea cada cuántos minutos pueden agendar los clientes. Con 10 las horas son 10:00, 10:10, 10:20…; con 30, 10:00, 10:30…
- GET responde **200** `{ "intervaloMinutos": 30, "opciones": [10, 20, 30, 40, 50, 60] }`. Por defecto 30.
- PUT recibe `{ "intervaloMinutos": 20 }` y responde **200** `{ "mensaje": "Intervalo de horarios actualizado", "intervaloMinutos": 20, "opciones": […] }`. **400** `El intervalo debe ser 10, 20, 30, 40, 50, 60 minutos` si no es una de las opciones. Aplica de inmediato a las horas disponibles; las citas ya agendadas no cambian.
- Las opciones de los bloqueos (ofrecer la hora en que termina, permitir cruce) **no** están aquí: son de cada bloqueo (ver "Opciones de cada bloqueo").
- También viene como `intervaloMinutos` en `GET`/`PATCH /admin/empresa` y en `GET /empresas/perfil/:codigo`.

**GET `/api/v1/admin/empresa/privacidad-clientes`** y **PUT `/api/v1/admin/empresa/privacidad-clientes`** (solo administradores: integrante con rol Administrador o cuenta de administración; funcionan aunque la suscripción esté vencida): la opción "los empleados pueden ver el teléfono de los clientes".
- GET responde **200** `{ "empleadosVenTelefono": false }`. **Apagada por defecto** (migración 034).
- PUT recibe `{ "empleadosVenTelefono": true }` y responde **200** `{ "mensaje": "Ahora los empleados pueden ver el teléfono de los clientes", "empleadosVenTelefono": true }` (o `Los empleados ya no ven el teléfono de los clientes` con `false`). **400** `Envía "empleadosVenTelefono": true o false`; **403** a un empleado. Cada cambio queda en el registro del servidor (`privacidad_clientes_cambiada`, con quién lo cambió; sin datos de clientes). Aplica de inmediato en la siguiente solicitud del empleado (ver "Teléfono de los clientes para los empleados").

**GET `/api/v1/admin/empresa/prueba`** (se mantiene para la app de antes; usa `/suscripcion`): días de prueba que le quedan a la empresa.

- Responde **200** `{ "estadoSuscripcion": "trial", "trialEndsAt": "<fecha ISO>", "diasRestantes": 12, "pruebaVencida": false }`.
- `diasRestantes` se cuenta igual que en `/suscripcion` (fecha en la zona del negocio) y nunca es negativo; es `null` si la empresa no está en prueba (por ejemplo `"activa"`). Con la prueba vencida responde `diasRestantes: 0` y `pruebaVencida: true`.

**GET `/api/v1/admin/empresa`** ("Mi negocio"): perfil de la empresa del administrador (siempre la suya; no recibe id). Lo usan la cuenta admin y los integrantes con rol Administrador. `estadoSuscripcion` es el estado guardado; el estado real (con la fecha de fin) está en `/admin/empresa/suscripcion`.

- Responde **200** `{ "id", "nombre", "codigoAcceso", "enlacePublico", "categoria", "direccion", "departamento", "ciudad", "horario", "diasAtencion", "horarioApertura", "horarioCierre", "nombreAdministradora", "numeroEmpleados", "logoUrl", "fotoUrl", "colorPrimario", "colorSecundario", "latitud", "longitud", "precisionUbicacion", "googleMapsUrl", "whatsappContacto", "whatsappUrl", "anticipacionCancelacionHoras", "estadoSuscripcion", "trialEndsAt", "creadaEn" }`.
- `whatsappContacto` (E.164) y `whatsappUrl` (`https://wa.me/...`): el WhatsApp de contacto guardado, o `null` (ver "WhatsApp de contacto del negocio"). En esta ruta solo lo recibe el administrador de su negocio (el perfil público también lo muestra, para que los clientes escriban al negocio); el panel lo usa para cargar el número en el formulario.
- `latitud` y `longitud`: números con hasta 6 decimales (≈ 11 cm) o `null` (ubicación en el mapa, opcional). `precisionUbicacion`: precisión del GPS en metros (un decimal) o `null`. `googleMapsUrl`: enlace de Google Maps (ver "Ubicación en Google Maps").
- `horario` siempre trae los 7 días, de domingo (0) a sábado (6): `{ "dia": 0, "abierto": false, "apertura": null, "cierre": null }` o `{ "dia": 1, "abierto": true, "apertura": "08:00", "cierre": "19:00" }`.
- `diasAtencion` (días abiertos), `horarioApertura` (la apertura más temprana de la semana) y `horarioCierre` (el cierre más tardío) se calculan a partir de `horario` y se mantienen para que la app actual siga funcionando; para el horario real de cada día usa `horario`.
- Ya no incluye `nit`, `telefono` ni `correo`. `departamento` es `null` en empresas registradas antes de la migración 007 hasta que lo completen.
- `fotoUrl` es la dirección completa de la foto subida (ej. `https://api.mibarberia.co/uploads/empresas/<uuid>.jpg`) o `null` si no tiene. `logoUrl` es otro campo: una dirección web que el administrador escribe a mano.

**PATCH `/api/v1/admin/empresa`**: modifica la empresa del administrador.

- Recibe uno o más de: `nombre`, `categoria`, `codigoAcceso`, `direccion`, `departamento` + `ciudad` (siempre juntos), `horario` (los 7 días, reemplaza el horario completo), `nombreAdministradora`, `numeroEmpleados`, `logoUrl`, `latitud` + `longitud` (siempre juntas; números, `null` en las dos las quita; si traen más de 6 decimales se redondean a 6), `precisionUbicacion` (opcional, metros: mayor que 0 y hasta 100000, redondeada a un decimal; solo junto con `latitud` y `longitud`; si se envían coordenadas nuevas sin ella queda en `null`, y al quitar las coordenadas también se quita). Mismas validaciones del registro. Se ignoran `id`, `empresaId`, `estadoSuscripcion`, `trialEndsAt`, `correo`, `usuario`, `clave` y cualquier otro campo (el acceso de la administradora no se cambia aquí).
- Cambiar `codigoAcceso` cambia el código que usan los clientes: el anterior deja de funcionar de inmediato. No se puede cambiar a un código reservado (**400**, ver "Códigos reservados").
- Responde **200** con el perfil actualizado (misma forma que el GET). Los datos y el horario se guardan juntos: si algo falla, no cambia nada.
- `numeroEmpleados` ya **no limita** el equipo. **Durante la prueba** cuenta para el nivel (1 Emprendedor, 2-5 Equipo, 6-10 Pro) junto con los profesionales cobrados; fuera de la prueba es solo informativo.
- Errores: **400** `Envía al menos un dato para actualizar`, `Envía el departamento y la ciudad juntos`, `Envía la latitud y la longitud juntas (o las dos en null para quitarlas)`, `Envía la precisión de la ubicación junto con la latitud y la longitud`, `La precisión de la ubicación debe ser un número de metros mayor que 0 y hasta 100000`, `La latitud debe ser un número entre -90 y 90`, `La longitud debe ser un número entre -180 y 180` y los de validación del registro; **409** `Ese código ya lo usa otro negocio. Elige otro.` o (en la prueba) `Tu equipo tiene 4 integrante(s) activo(s) y el plan Básico permite hasta 3. Elimina primero del equipo a quien ya no trabaje en el negocio, o elige un plan más grande.`

**PUT `/api/v1/admin/empresa/foto`**: sube la foto del negocio o reemplaza la que tenía (la anterior se borra del servidor).

- Recibe `multipart/form-data` con **un solo** archivo en el campo `foto` y nada más. Solo JPG, PNG o WEBP, máximo 5 MB. El tipo se comprueba por el contenido del archivo, no por su nombre. Ejemplo en Expo:

  ```ts
  const datos = new FormData();
  datos.append('foto', { uri, name: 'foto.jpg', type: 'image/jpeg' } as any);
  await fetch(`${API}/api/v1/admin/empresa/foto`, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${token}` }, // no pongas Content-Type: fetch lo arma
    body: datos,
  });
  ```

- Responde **200** `{ "mensaje": "Foto del negocio actualizada", "fotoUrl": "https://…/uploads/empresas/<uuid>.jpg" }`.
- Errores: **400** `La foto debe ser una imagen JPG, PNG o WEBP` o `Envía la imagen en el campo "foto" (multipart/form-data)` (sin archivo, otro campo, más de un archivo o cuerpo mal formado); **413** `La foto no puede pesar más de 5 MB`; además los errores comunes de `/api/v1/admin/...` (401, 403, 402).
- La foto queda en `<CARPETA_SUBIDAS>/empresas/` con un nombre aleatorio; la base guarda solo la ruta (`/uploads/empresas/<uuid>.<ext>`, columna `empresas.foto_url`, migración 004). Para mostrarla usa `fotoUrl` tal cual.

**GET `/api/v1/empresas/perfil/:codigo`**: información del negocio para los clientes, con su foto. Público (sin token), usa el mismo código de acceso de `/empresas/validar/:codigo` y el mismo límite por IP.

- Responde **200** `{ "id", "nombre", "codigoAcceso", "categoria", "direccion", "departamento", "ciudad", "horario", "diasAtencion", "horarioApertura", "horarioCierre", "logoUrl", "fotoUrl", "colorPrimario", "colorSecundario", "googleMapsUrl", "recibiendoReservas" }` (`recibiendoReservas: false` si la suscripción venció), con `horario` y los campos calculados igual que en `GET /admin/empresa`. Ya no incluye `telefono` ni `correo`. No incluye nombre de la administradora, número de empleados ni datos de la suscripción. Los campos sin dato llegan como `null`.
- Errores: **404** `Establecimiento no encontrado`; **429** demasiados intentos.

**Ubicación en Google Maps** (`googleMapsUrl`, en `GET /empresas/perfil/:codigo` y en `GET`/`PATCH /admin/empresa`): enlace `https://www.google.com/maps/search/?api=1&query=...` (no necesita clave de API). Con las coordenadas si el negocio las tiene (`query=7.119349%2C-73.122741`); si no, con la dirección, el municipio y el departamento (`query=Calle%2010%20%23%2020-30%2C%20BUCARAMANGA%2C%20SANTANDER`). `null` si no hay pin y la dirección no sirve para el mapa: menos de 5 caracteres o una sola palabra sin números (`Centro`); `Cra 5 #3` sí da enlace. Con pin siempre hay enlace. Las coordenadas se editan en Mi negocio (`PATCH /admin/empresa` con `latitud` y `longitud`); no se piden en el registro.

**Errores comunes de `/api/v1/admin/...`**

- **401**: sin token o token vencido.
- **403** `Solo el administrador del negocio puede usar esta función.` (empleado) o `Esta función es solo para el personal del negocio.` (cliente).
- `/api/v1/admin/empresa/...` ya no responde 402: funciona con la suscripción vencida.

**Mensajes 402 (suscripción no vigente)** en los endpoints de gestión, la agenda y las citas:
  - prueba vencida: `Tu prueba gratuita de 15 días terminó. Activa tu suscripción para seguir usando las funciones de administrador.`
  - plan vencido o `vencida`: `La suscripción de tu empresa venció. Renuévala para seguir usando las funciones de administrador.`
  - `cancelada`: `La suscripción de tu empresa está cancelada. Actívala para seguir usando las funciones de administrador.`
  - a un empleado, siempre: `Este negocio está inactivo por ahora. Comunícate con el administrador del negocio.`

### Gestión del negocio (personal y cuenta del administrador)

Todos usan `Authorization: Bearer <token>` del barbero o de la cuenta admin. El negocio sale siempre de la sesión: nunca va en la URL ni en el cuerpo, y un `:id` de otro negocio responde 404.

**Errores comunes de estos endpoints**

- **401** `Sesión no válida. Inicia sesión de nuevo.` o `Sesión vencida. Inicia sesión de nuevo.`
- **403** `Esta función es solo para el personal del negocio.` (token de cliente) o `Solo el administrador del negocio puede usar esta función.` (empleado en un endpoint de admin).
- **402**: prueba gratuita o plan vencido, con los mensajes de "Mensajes 402". Aplica a todos estos endpoints (también a los empleados), menos a los públicos.
- **400** `Envía al menos un dato para actualizar` en un `PATCH` sin campos, y el mensaje de validación del campo (ej. `El campo "nombre" es obligatorio`).

**Permisos por rol**: la cuenta admin y los integrantes con rol Administrador pueden todo lo de esta sección. Un **empleado** solo puede `GET /citas/agenda` (sus citas), `PATCH /citas/:id/completar` (las suyas), `GET /cartera` (solo la suya) y `GET /empresas/actual`; en lo demás responde 403.

**Fotos de equipo y productos**: `PUT .../foto` recibe `multipart/form-data` con un solo archivo en el campo `foto`, igual que la foto del negocio: JPG, PNG o WEBP (se comprueba por el contenido), máximo 5 MB. **Procesamiento de toda foto nueva** (negocio, equipo y productos; `crearAlmacenFotos().guardar` en `fotos.ts`, con `sharp`): se valida como imagen real (un archivo con firma de imagen pero dañado responde 400 con el mismo mensaje), se aplica la orientación del EXIF, se reduce al **tamaño con que la app la muestra**, con margen para pantallas nítidas (`TAMANOS_FOTO`; la imagen cabe en la caja sin recortarse ni agrandarse): integrante **720 × 900** (tarjeta 4:5 al 48 % del ancho y círculos de 40-56 dp), negocio **1200 × 900** (casi todo el ancho de la pantalla), producto 1080 × 1080; se convierte siempre a **WebP** (calidad 80, ruta `/uploads/<tipo>/<uuid>.webp`) y se descartan todos los metadatos (EXIF, incluida la ubicación GPS). Las fotos que ya estaban guardadas (JPG, PNG o WebP más grandes) siguen sirviendo tal cual; para convertirlas está `npm run fotos:optimizar`. Errores **400** `La foto debe ser una imagen JPG, PNG o WEBP` o `Envía la imagen en el campo "foto" (multipart/form-data)`; **413** `La foto no puede pesar más de 5 MB`. La foto anterior se borra del servidor. Los archivos quedan en `<CARPETA_SUBIDAS>/barberos/` o `<CARPETA_SUBIDAS>/productos/`; la API devuelve la dirección completa (`https://…/uploads/barberos/<uuid>.jpg`). Las fotos antiguas del equipo que ya eran direcciones web se devuelven tal cual. `/empresas/actual` y `/empresas/validar/:codigo` también devuelven `foto` del equipo como dirección completa. En esos dos, `empresa` trae además `horario` (los 7 días, misma forma que en `GET /admin/empresa`); `horarioApertura` y `horarioCierre` ahora son la apertura más temprana y el cierre más tardío de la semana.

#### Clientes (solo admin)

**GET `/api/v1/clientes`**: **200** clientes del negocio, del más reciente al más antiguo:

```json
[{ "id": "…", "nombre": "Juan", "telefono": "+573001234567", "indicativo": "57", "totalCitas": 4,
   "citasCompletadas": 3, "citasCanceladas": 1, "fechaUltimaCita": "2026-10-10", "estado": "activo",
   "enListaNegra": false, "listaNegraId": null }]
```

- **Páginas y búsqueda** (opcional): con cualquiera de `limite`, `cursor` o `q` la respuesta es una página, **200** `{ "datos": [ …misma forma… ], "siguienteCursor": "…" | null }`, en el mismo orden (con el `id` como desempate, así recorrer las páginas no repite ni salta clientes). `limite` de 1 a 50, por defecto 20 (**400** `El límite debe ser un número entero entre 1 y 50`). `cursor` = el `siguienteCursor` de la página anterior, tal cual (solo lleva el id del último cliente, así mide siempre lo mismo aunque el nombre sea largo; si ese cliente ya no existe o es de otro negocio, **400** `El cursor no es válido. Vuelve a pedir la primera página.`); `null` = no hay más. `q` (hasta 100 caracteres; **400** `La búsqueda puede tener hasta 100 caracteres`) busca en el nombre sin distinguir mayúsculas y, si el texto parece un número (solo dígitos, espacios, `+`, `-`, `.` o paréntesis), también en los dígitos del teléfono (`300 123-4567` encuentra `+573001234567`); `%` y `_` se buscan como texto. Para seguir una búsqueda se envían el mismo `q` y el cursor. **Sin ninguno de esos parámetros responde la lista completa, igual que siempre.** Ejemplo: `/clientes?q=juan&limite=20`, luego `/clientes?q=juan&limite=20&cursor=<siguienteCursor>`. Código: `listarClientesPagina` (`clientes.repositorio.ts`); pruebas en `test/clientesPaginacion.test.ts`.
- `estado`: `"activo"` si el cliente tiene una cita no cancelada desde hace 45 días hasta hoy, o una cita próxima (fecha en la zona del negocio; una visita de hoy cuenta como activo). Si no, `"inactivo"`. Se calcula en cada consulta a partir de sus citas.
- `citasCompletadas` y `citasCanceladas`: cuántas citas del cliente en el negocio están en cada estado. `totalCitas` son las reservas que hizo.
- `fechaUltimaCita`: la fecha más lejana que ha reservado (puede ser futura); reservar una fecha anterior ya no la hace retroceder.

**GET `/api/v1/clientes/:id/historial`**: **200** `{ "cliente": { …misma forma que la lista… }, "citas": [{ "id", "fecha": "2026-10-10", "hora": "03:30 PM", "servicio", "barberoId", "barberoNombre", "precio": 25000, "estado": "COMPLETADA" }] }`, citas de la más reciente a la más antigua. **404** `Cliente no encontrado`.

**GET `/api/v1/clientes/lista-negra`**: **200** `[{ "id", "nombre", "telefono", "agregadoEn": "<fecha ISO>" }]`.

**POST `/api/v1/clientes/lista-negra`**: recibe `{ "clienteId": "…" }` y guarda el nombre y teléfono de ese cliente. **201** `{ "mensaje": "Cliente agregado a la lista negra", "id", "nombre", "telefono", "agregadoEn" }`. Errores: **400** `Envía el identificador del cliente en "clienteId"`; **404** `Cliente no encontrado`; **409** `Este cliente ya está en la lista negra`.

**DELETE `/api/v1/clientes/lista-negra/:id`** (`:id` = `id` de la lista negra, o `listaNegraId` del cliente): **200** `{ "mensaje": "Cliente quitado de la lista negra" }`. **404** `Ese registro no está en la lista negra`.

Un teléfono de la lista negra (se comparan solo los dígitos; los dos están en E.164) no puede reservar: `POST /api/v1/citas` responde **403** `No es posible agendar con este número. Comunícate con el negocio.`

#### Teléfono de los clientes para los empleados

Opción del negocio **"los empleados pueden ver el teléfono de los clientes"** (`empresas.empleados_ven_telefono`, migración 034), **apagada por defecto**. Solo un administrador la consulta y la cambia: `GET`/`PUT /admin/empresa/privacidad-clientes` (ver "Contrato de cuentas…").

- **Apagada**: a un **empleado** (integrante con rol Empleado) el backend **no le envía** el teléfono ni el indicativo de ningún cliente: llegan en `null` (el campo se mantiene). Hoy eso aplica a `GET /citas/agenda` (`telefono`), a `GET /clientes/buscar` (`telefono` e `indicativo` de sus clientes; además el empleado busca solo por nombre, ver `docs/clientes-selector.md`) y a la respuesta de `POST /citas/panel` (`cita.telefono` y `cita.indicativo`, también si eligió un cliente existente por `clienteId` o escribió el número). No hay enlaces de WhatsApp de clientes en ninguna respuesta, y las notificaciones nunca llevan teléfonos ni nombres. Las demás rutas con datos de clientes (`/clientes`, su historial, su búsqueda `q`, lista negra, reportes, calendario de bloqueos) siguen siendo solo para administradores (403 al empleado).
- **Encendida**: el empleado recibe el teléfono en esas respuestas: en la agenda y en `POST /citas/panel`, solo de sus propias citas (como siempre); en el selector `GET /clientes/buscar`, el empleado solo ve (con la opción apagada o encendida) a los clientes que tienen o tuvieron citas (de cualquier estado) con él: los demás clientes del negocio no aparecen ni por nombre ni por teléfono (así la búsqueda no confirma de quién es un número ni si el cliente existe), y con la opción encendida los suyos traen el teléfono. El administrador ve y busca todos. Un empleado solo puede agendar con `clienteId` (`POST /citas/panel`) a un cliente que tiene o tuvo citas con él, con la opción encendida o apagada; si no, **404** `Cliente no encontrado`, igual que si no existiera (ver `docs/clientes-selector.md`).
- **Administradores** (integrante con rol Administrador o cuenta de administración): lo ven siempre, con la opción apagada o encendida.
- **Aplica de inmediato**: la opción y el rol se leen de la base en cada solicitud (`puedeVerTelefonos`, `src/modules/clientes/privacidad.ts`), así que el cambio se nota en la siguiente solicitud del empleado, con el mismo token, sin cerrar sesión ni reiniciar. Si no se puede leer la opción, no se muestra el teléfono y la respuesta sigue normal (nunca un 500; queda `privacidad_clientes_no_leida` en el registro). En `POST /citas/panel` se consulta antes de guardar la cita.
- **Regla para código nuevo**: toda respuesta al personal que incluya el teléfono, el indicativo o un enlace de WhatsApp de un cliente debe pasar por `puedeVerTelefonos` + `telefonoVisible`, y su ruta se agrega al barrido de `test/privacidadTelefonos.test.ts`, que recorre todas las rutas que puede usar un empleado y comprueba que con la opción apagada ninguna respuesta trae el número (y que con la opción encendida sí lo detecta, como control).

#### Equipo (solo admin)

Forma de un profesional: `{ "id", "nombre", "usuario", "cuentaAdministradora": false, "rol": "admin" | "empleado", "esAdmin": false, "atiendeClientes": true, "especialidad": "Barbero" | null, "porcentajeGanancia": 50, "foto": "<url>" | null, "estado": "activo" | "pendiente_pago" | "atencion_pendiente_pago", "pago": null | { "referencia", "monto", "moneda", "estado", "urlPago"? } }` (`pago` solo con un pago pendiente; ver "Profesional pendiente de pago" y "Atención pendiente de pago").

- **Rol**: `"admin"` (Administrador: los mismos permisos que la cuenta admin) o `"empleado"` (Empleado: solo su agenda y su cartera). `esAdmin` se mantiene igual a `rol === "admin"`.
- **Atiende clientes** (`atiendeClientes`): si recibe reservas como profesional. Quien no atiende no aparece en la vista pública del negocio (`/empresas/validar/:codigo`) y no se puede reservar con él (`POST /citas` responde 404 `Servicio o profesional no encontrado`). En `/empresas/actual` aparecen todos, con `atiendeClientes`.
- **Cobro y topes**: se cobra por cada integrante activo que atiende clientes (`atiendeClientes`), **máximo 10** por negocio. Un **administrador que no atiende** no se cobra, **máximo 2** por negocio; un empleado siempre debe atender clientes. La cuenta de correo de la administradora no cuenta, salvo que active "Yo también atiendo clientes" o esté agregada como integrante que atiende. Los eliminados no cuentan. Quitar a alguien no devuelve dinero. Si un negocio ya tenía más de lo permitido, conserva su equipo pero no puede agregar a nadie hasta quedar por debajo. Detalle en "Planes y cobro por profesional".

**"Yo también atiendo clientes"** (solo la cuenta de administración, la de correo; un integrante administrador ya es profesional y usa `atiendeClientes`; otro tipo de sesión: **403** `Esta opción es solo para la cuenta de administración…`):

- **GET `/api/v1/equipo/yo-atiendo`**: **200** `{ "atiendeClientes": false, "barberoId": null, "perfil": null }`. `barberoId` es el id del profesional de la administradora (para filtrar su cartera con `?barberoId=` o su agenda); `null` si nunca lo activó.
- **PUT `/api/v1/equipo/yo-atiendo`** `{ "atiende": true }`: crea (o vuelve a habilitar) su **perfil de profesional vinculado a su misma cuenta** (`barberos.usuario_id`), sin otro usuario ni contraseña: entra con su cuenta de siempre. Tiene agenda, horario del negocio, comisión (`porcentajeGanancia`, 50 por defecto; se edita con `PATCH /equipo/:id` si el plan tiene `comisiones`), horas disponibles y reservas como cualquier profesional, y aparece en `/empresas/validar`. **Cuenta como profesional cobrado**: con 10 ya, **409** `Un negocio puede tener hasta 10 profesionales que atienden clientes. …`; si el plan ya está pagado y no queda un puesto pagado libre, la atención queda **pendiente de pago** (ver "Atención pendiente de pago"). **200** `{ "mensaje": "Ahora también atiendes clientes", "atiendeClientes": true, "barberoId", "perfil": { …forma de un profesional…, "usuario": null, "cuentaAdministradora": true } }`.
- **`{ "atiende": false }`**: si la atención estaba pendiente de pago, cancela ese pago. Deja de recibir reservas nuevas (`atiendeClientes: false`) y **conserva sus citas**. Deja de contar como profesional cobrado (si tiene citas pendientes, su perfil sigue activo para ver su agenda hasta que pasen). **200** `{ "mensaje": "Dejaste de recibir reservas nuevas. Tus citas se conservan.", … }`.
- Ese perfil no se puede eliminar, ni cambiarle usuario, contraseña o rol desde Equipo (**400** `Este perfil es el de la cuenta de la administradora…`). Si la administradora elimina su cuenta, el perfil se desactiva (sus citas se conservan).

**GET `/api/v1/equipo`**: **200** lista del equipo activo.

**POST `/api/v1/equipo`**: recibe

```jsonc
{
  "nombre": "Carlos",            // obligatorio, máx. 100
  "usuario": "carlos.r",         // obligatorio, 3 a 60: letras, números, . _ -; único (sin distinguir mayúsculas)
  "clave": "clave-segura",       // obligatorio, 8 a 64 caracteres; con ella entra en /api/v1/auth/login
  "rol": "empleado",             // opcional: "admin" (Administrador) o "empleado" (Empleado, por defecto)
  "esAdmin": false,              // opcional, se mantiene para la app de antes; si llega "rol", manda "rol"
  "atiendeClientes": true,       // opcional; por defecto true para un empleado y false para un administrador
  "especialidad": "Barbero",     // opcional (o null), máx. 100
  "porcentajeGanancia": 50       // opcional, 0 a 100, por defecto 50
}
```

**201** con el profesional. Errores: **400** validación (ej. `La contraseña debe tener entre 8 y 64 caracteres e incluir una mayúscula, una minúscula, un número y un carácter especial`, `El rol debe ser "admin" (Administrador) o "empleado" (Empleado)`); **409** `Ese usuario ya está en uso. Elige otro.` (también si es el usuario de una administradora o de un cliente); **409** si ya hay 10 profesionales que atienden clientes (`Un negocio puede tener hasta 10 profesionales que atienden clientes. …`) o 2 administradores que no atienden (`Solo puedes tener hasta 2 administradores que no atienden clientes.`). **400** `Solo un administrador puede no atender clientes. Un empleado debe atender clientes.` Si el plan ya está pagado y vigente y el profesional no cabe en lo ya pagado, queda **pendiente de pago** (ver abajo). **503** si hay que cobrar y no hay pasarela configurada (no se crea nada).

**Rol y comisión al crear** (`POST /equipo`): `rol: "admin"` exige la función `roles` y enviar `porcentajeGanancia` (cualquier valor, también 50) exige `comisiones`; las dos están desde el nivel Equipo. Se validan contra el **nivel resultante**, el que tendría el negocio con la persona nueva: `planParaPersonas(max(cobrados + (atiende ? 1 : 0), en prueba ? numero_empleados : 0))`, la misma fórmula del nivel guardado (`nivelSegun` / `nivelAlAgregar` en `empresas/cobro.ts`; `reajustarCobro` usa la misma). Así el **2.º profesional que atiende** ya puede ser administrador o llevar comisión. Un **administrador que no atiende no suma** profesionales: en un negocio de 1 profesional sigue con **403** `funcion_no_incluida`. Si queda pendiente de pago, se guarda con el rol y la comisión elegidos pero no inicia sesión hasta que se aprueba el pago; al aprobarse se activa así y se recalcula el nivel. La revisión corre dentro de `equipo.crear`, en la misma transacción y con la empresa bloqueada (dos altas a la vez no se saltan la regla). `PATCH /equipo/:id` no cambia: valida contra el nivel actual. Pruebas en `test/cobro.test.ts` ("rol y comisión al crear un integrante").

#### Profesional pendiente de pago

Al agregar con `POST /equipo` un profesional que atiende clientes cuando el plan está pagado y vigente y no queda un puesto pagado libre, **no se activa de inmediato**: se cobra su cargo proporcional por adelantado con la pasarela (Wompi; en desarrollo, el simulado). Código: `crear`, `reintentarPago` y `cancelarInvitacion` en `equipo.servicio.ts`, `cargoAlAgregar` y `activarProfesionalPagado` en `empresas/cobro.ts`, `crearOrdenCargo` y `aplicarCargo` en `pagos.servicio.ts`. Pruebas en `test/profesionalPendientePago.test.ts`.

- **Al crear**: en una sola transacción con la empresa bloqueada se crea una orden en `ordenes_pago` (`tipo = 'cargo_profesional'`, `barbero_id`, `profesionales` = el número del puesto, `periodo`, `dias_restantes`, `dias_periodo`, `monto_centavos` y `tarifa_id`) con el monto de **la misma función** que muestra `/funciones` (`simularAgregarProfesional` → `cargoAlAgregar`), y el profesional con `activo = false` y `orden_pago_id`. El monto y la tarifa quedan guardados en la orden y nunca se recalculan. **No cambia** `profesionales_pagados`, el nivel ni los cargos. Sin cargo (prueba, puesto ya pagado o un administrador que no atiende) se crea activo, como siempre.
- **Respuesta 201** con cargo:

  ```json
  { "id": "…", "nombre": "Carlos", "usuario": "carlos.r", "cuentaAdministradora": false, "rol": "empleado", "esAdmin": false,
    "atiendeClientes": true, "especialidad": null, "porcentajeGanancia": 50, "foto": null,
    "estado": "pendiente_pago",
    "pago": { "referencia": "AGD-…", "monto": 41935, "moneda": "COP", "estado": "pendiente",
              "urlPago": "https://checkout.wompi.co/p/?public-key=…" } }
  ```

  Sin cargo: `"estado": "activo", "pago": null`. La app abre `urlPago`; al volver confirma con `POST /pagos/ordenes/:referencia/confirmar` (o `GET /pagos/ordenes/:referencia/estado?id=`), igual que el pago del plan.
- **Mientras está pendiente**: no inicia sesión, no aparece a los clientes, no se puede reservar con él, no se edita ni se le cambia la foto (404) y no cuenta como profesional cobrado ni para el nivel. **Sí ocupa** su lugar en el máximo de profesionales (`validarTopes`) y su usuario (nadie más lo puede tomar). `GET /equipo` lo muestra al final con `"estado": "pendiente_pago"` y `pago: { referencia, monto, moneda, estado }` (sin `urlPago`; `estado` `pendiente`, `rechazada` o `anulada`).
- **Al aprobar la pasarela** (webhook, confirmar, estado público o resincronizar del superadmin; misma función idempotente `aplicar`, con la orden bloqueada y comprobando referencia, monto y moneda): el profesional queda activo, `profesionales_pagados` sube 1, se guarda el cargo en `cargos` ya pagado (`pagado_por = 'pasarela'`, `orden_pago_id`), se recalcula el nivel y queda `pago_aprobado` en la actividad (`detalle.tipo = 'cargo_profesional'`). **Nunca** llama a `activarPlanEmpresa`: el plan, su periodo y su fecha de fin no cambian. Una orden aprobada no se vuelve a aplicar. Si cambiaron las condiciones (plan vencido, máximo alcanzado) lo activa igual, porque ya pagó, y deja `cargo_aprobado_condiciones_cambiadas` en el log.
- **Rechazo**: el profesional sigue pendiente. **POST `/equipo/:id/pago`** (sin cuerpo) → **200** `{ "mensaje": "Paga el cargo para activar al profesional", "pago": { "referencia", "monto", "moneda", "estado": "pendiente", "urlPago" } }`: si su orden sigue `pendiente` devuelve la misma (misma referencia y monto); si fue `rechazada` o `anulada` crea otra con el **mismo monto y tarifa**. Nunca hay dos órdenes pendientes del mismo profesional (índice único). **404** `Este profesional no tiene un pago pendiente`; **409** `Este pago ya fue aprobado. Actualiza la lista del equipo.`
- **Cancelar invitación**: **DELETE `/equipo/:id/invitacion`** (funciona **siempre**, también con el plan vencido, para no dejar pendientes atascados; reintentar el pago sí exige plan vigente: 402) → **200** `{ "mensaje": "Invitación cancelada" }`. Libera su usuario y su lugar, deja de aparecer en `GET /equipo` y sus órdenes abiertas quedan con `cancelada_en`. **404** `Este profesional no tiene una invitación pendiente`; **409** si ya se aprobó y está activo (se quita con `DELETE /equipo/:id`). **No hay limpieza automática**: un pendiente espera hasta pagar o hasta que lo cancelen.
- **Pago que llega tarde** (invitación cancelada, profesional ya activo por otra orden o inexistente): la orden queda `aprobada` **sin activar nada**, con `requiere_revision` y `activadaEn: null`, visible en `/superadmin/pagos` (`requiereRevision`), con `pago_requiere_revision` en el log. Soporte decide (por ejemplo, devolver el dinero).
- **Punto abierto: renovar con un pendiente sin pagar.** La activación o renovación del plan (`activarPlanEmpresa`: pasarela, panel o `dev:activar-plan`) cobra solo a los profesionales que **ya atienden**: no cuenta a los pendientes de pago (ni a las atenciones pendientes) ni cancela sus órdenes. Si después se aprueba la orden de un pendiente, `profesionales_pagados` sube 1 y esa persona queda con su puesto en el **periodo nuevo** pagando solo el prorrateo calculado sobre el **periodo viejo** (días y tarifa guardados en la orden). Hoy no se corrige solo; opciones para decidir: incluir a los pendientes en el precio de la renovación, cancelar sus órdenes al renovar (y que se reintente con el monto nuevo) o recalcular el cargo si la orden es de un periodo anterior. Mientras tanto, soporte lo ve en `/superadmin/pagos` (orden `cargo_profesional` con `activadaEn` posterior a la última activación del plan).
- **Orden de bloqueo** (para no trabarse con la confirmación del pago): orden(es) del profesional → empresa → profesional, igual que `aplicar`. Lo siguen también `PATCH /equipo/:id`, `DELETE /equipo/:id` y "Yo también atiendo".

#### Atención pendiente de pago

Misma lógica que el profesional pendiente, para quien **ya está en el equipo y no atiende clientes** (un administrador, o el perfil de "Yo también atiendo" de la cuenta de administración) y pide atenderlos con `PATCH /equipo/:id` `{ "atiendeClientes": true }` o `PUT /equipo/yo-atiendo` `{ "atiende": true }`. Código: `actualizar`, `cambiarAtiende`, `cancelarInvitacion` y `reintentarPago` en `equipo.servicio.ts`, y `activarProfesionalPagado` en `empresas/cobro.ts`. Pruebas en `test/atencionPendientePago.test.ts`.

- **Si genera cargo** (plan pagado y vigente, sin puesto pagado libre): `atiende_clientes` **sigue en `false`**, se crea la orden de la pasarela (`tipo = 'cargo_profesional'`, mismo monto que `proximoProfesional.cargoHoy` de `/funciones`) y queda en `barberos.orden_pago_id` (migración 042). La persona sigue en el equipo: entra y administra como siempre, pero no aparece a los clientes ni se puede reservar con ella. Ocupa su lugar en el máximo de profesionales. Sin cargo (prueba, puesto ya pagado) cambia de inmediato, como siempre.
- **Respuesta de `PATCH /equipo/:id`** con cargo (**200**), misma forma que `POST /equipo`, con `estado` **`atencion_pendiente_pago`** (distinto de `pendiente_pago`: la persona ya está activa):

  ```json
  { "id": "…", "nombre": "Ana", "usuario": "ana.admin", "cuentaAdministradora": false, "rol": "admin", "esAdmin": true,
    "atiendeClientes": false, "especialidad": null, "porcentajeGanancia": 50, "foto": null,
    "estado": "atencion_pendiente_pago",
    "pago": { "referencia": "AGD-…", "monto": 41935, "moneda": "COP", "estado": "pendiente",
              "urlPago": "https://checkout.wompi.co/p/?public-key=…" } }
  ```

  `PUT /equipo/yo-atiendo` responde `{ "mensaje": "Paga el cargo para empezar a atender clientes", "atiendeClientes": false, "barberoId", "perfil": { …misma forma, "cuentaAdministradora": true, "estado": "atencion_pendiente_pago", "pago": { …, "urlPago" } } }`. `GET /equipo` y `GET /equipo/yo-atiendo` muestran la orden guardada (sin `urlPago`); cualquier otro `PATCH` mientras está pendiente también.
- **Pedirla otra vez** (`atiendeClientes: true` o `atiende: true` de nuevo) devuelve **la misma orden** (con `urlPago` si sigue pendiente): nunca dos. **Reintentar** (`POST /equipo/:id/pago`, mensaje `Paga el cargo para que empiece a atender clientes`) y **cancelar** (`DELETE /equipo/:id/invitacion`, **200** `{ "mensaje": "Pago cancelado: sigue sin atender clientes" }`) funcionan igual que con un profesional pendiente. `atiendeClientes: false`, `atiende: false` y eliminar a la persona del equipo también cancelan el pago. El perfil de "Yo también atiendo" sin citas pendientes se desactiva al cancelar.
- **Al aprobar la pasarela**: `atiende_clientes = true`, `profesionales_pagados` sube 1 y queda el cargo pagado por la pasarela, igual que con un profesional pendiente (nunca cambia el plan). Un pago que llega tras cancelar queda `requiere_revision = 'invitacion_cancelada'`.
- **Rol**: pasar a empleado a quien no atiende, cuando atender tiene cargo, responde **400** `Un empleado debe atender clientes, y empezar a atender tiene un cargo que se paga primero. Activa que atienda clientes, paga el cargo y después cambia su rol.` (un empleado no puede quedar sin atender).

**PATCH `/api/v1/equipo/:id`**: uno o más campos del POST (`rol` cambia el rol, `atiendeClientes` activa o quita las reservas —con cargo, la activación queda pendiente de pago (ver "Atención pendiente de pago")—, `clave` cambia la contraseña; `especialidad: null` la quita). **200** con el profesional. Una `clave` nueva cierra las sesiones abiertas de ese integrante (`barberos.version_sesion`); si quien la cambia es él mismo, la respuesta trae además `token`: uno nuevo que la app debe guardar para seguir con su sesión (las de otros celulares quedan cerradas). Errores: **400** `No puedes quitarte a ti mismo el rol de administrador.`; **404** `Profesional no encontrado`; **409** usuario repetido.

**DELETE `/api/v1/equipo/:id`**: **200** `{ "mensaje": "Profesional eliminado" }`. Ya no inicia sesión ni recibe reservas; sus citas pasadas y la cartera lo siguen mostrando. Errores: **400** `No puedes eliminar tu propio usuario.`; **404** `Profesional no encontrado`; **409** `Este profesional tiene N cita(s) pendiente(s). Cancélalas antes de eliminarlo.`

**PUT `/api/v1/equipo/:id/foto`** (multipart, campo `foto`): **200** `{ "mensaje": "Foto del profesional actualizada", "foto": "<url>" }`. **404** `Profesional no encontrado`.

#### Servicios

Forma: `{ "id", "nombre", "duracionMin": 30, "duracion": "30 min", "precio": 25000 }`.

**GET `/api/v1/servicios`** (admin): **200** servicios activos.

**POST `/api/v1/servicios`** (admin): recibe `{ "nombre": "Corte", "duracionMin": 30, "precio": 25000 }`, todos obligatorios: `nombre` máx. 100; `duracionMin` múltiplo de 10 de 10 a 150 (2 h 30; **400** `La duración debe ser un múltiplo de 10 minutos, de 10 a 150 (2 h 30)`); `precio` 0 o más, máximo 2 decimales. **201** con el servicio.

**PATCH `/api/v1/servicios/:id`** (admin): uno o más de esos campos. **200** con el servicio. Las citas ya agendadas conservan su precio y duración. **404** `Servicio no encontrado`.

**DELETE `/api/v1/servicios/:id`** (admin): **200** `{ "mensaje": "Servicio eliminado" }`. Deja de ofrecerse; las citas pasadas lo siguen mostrando. **404** `Servicio no encontrado`.

#### Productos

Forma: `{ "id", "nombre", "descripcion": "…" | null, "precio": 30000, "fotoUrl": "<url>" | null }`.

**GET `/api/v1/productos/catalogo/:codigo`** (público, sin token; mismo código y límite por IP que `/empresas/validar/:codigo`): **200** productos del negocio (puede ser `[]`). **404** `Establecimiento no encontrado`; **429**.

**GET `/api/v1/productos`** (admin): **200** productos del negocio.

**POST `/api/v1/productos`** (admin): recibe `{ "nombre": "Cera", "precio": 30000, "descripcion": "Fijación fuerte" }`: `nombre` obligatorio (máx. 100), `precio` obligatorio (0 o más, máx. 2 decimales), `descripcion` opcional o null (máx. 500). **201** con el producto, sin foto. La foto (opcional) se agrega después con `PUT /productos/:id/foto`.

**PATCH `/api/v1/productos/:id`** (admin): uno o más de esos campos (`descripcion: null` la quita). **200** con el producto. **404** `Producto no encontrado`.

**DELETE `/api/v1/productos/:id`** (admin): **200** `{ "mensaje": "Producto eliminado" }`; también borra su foto. **404** `Producto no encontrado`.

**PUT `/api/v1/productos/:id/foto`** (admin, multipart, campo `foto`): **200** `{ "mensaje": "Foto del producto actualizada", "fotoUrl": "<url>" }`. **404** `Producto no encontrado`.

**DELETE `/api/v1/productos/:id/foto`** (admin): **200** `{ "mensaje": "Foto del producto eliminada", "fotoUrl": null }`. **404** `Producto no encontrado`.

#### Bloqueos de horario (semanales y de solo ese día)

**Solo la administradora** (integrante admin o cuenta admin) ve, crea y borra bloqueos. Los empleados no ven ni usan bloqueos (403). Hay dos tipos:

- **Semanal** (`tipo: "semanal"`): se repite cada semana el mismo día (ej. almuerzo de los lunes). Lleva `diaSemana` (0 = domingo … 6 = sábado) y `fecha: null`.
- **Solo ese día** (`tipo: "fecha"`): una fecha concreta. Lleva `fecha` (AAAA-MM-DD) y `diaSemana: null`.

Cualquiera de los dos puede ser de unas horas (`horaInicio`–`horaFin`) o del **día completo** (`todoElDia: true`, que se guarda y se devuelve como `"00:00"`–`"24:00"`).

Forma: `{ "id", "barberoId", "barberoNombre", "tipo": "semanal" | "fecha", "diaSemana": 1 | null, "fecha": "2026-10-21" | null, "todoElDia": false, "horaInicio": "12:00", "horaFin": "13:00", "motivo": "Almuerzo" | null, "ofertaDesdeFin": false, "permiteCruce": false }` (las dos opciones, ver "Opciones de cada bloqueo"; `GET /bloqueos`, `POST /bloqueos` y los `bloqueos` de `/bloqueos/calendario` usan esta forma; el público `GET /citas/bloqueos` no las trae).

**GET `/api/v1/bloqueos`** (solo admin): **200** lista: los semanales y los de fecha de hoy en adelante (zona horaria del negocio), de todo el equipo (opcional `?barberoId=` para filtrar).

**POST `/api/v1/bloqueos`** (solo admin): recibe uno de estos cuerpos (`motivo` opcional, máx. 200; `ofertaDesdeFin` y `permiteCruce` opcionales, booleanos, `false` si no llegan, en los dos tipos):

```jsonc
{ "barberoId": "…", "diaSemana": 1, "horaInicio": "12:00", "horaFin": "13:00", "motivo": "Almuerzo" } // semanal
{ "barberoId": "…", "fecha": "2026-10-21", "horaInicio": "10:00", "horaFin": "11:00" }            // unas horas de ese día
{ "barberoId": "…", "fecha": "2026-10-22", "todoElDia": true, "motivo": "Vacaciones" }          // ese día completo
{ "barberoId": "…", "fecha": "2026-10-21", "horaInicio": "13:00", "horaFin": "14:05", "ofertaDesdeFin": true, "permiteCruce": true } // con opciones
```

Horas HH:MM de 24 h, fin posterior al inicio; con `todoElDia: true` las horas se ignoran. **201** con el bloqueo. Errores: **400** `Elige el profesional en "barberoId"`, `Envía "diaSemana" para un bloqueo que se repite cada semana, o "fecha" para un bloqueo de solo ese día (solo uno de los dos)`, `Envía "horaInicio" y "horaFin", o "todoElDia": true para bloquear el día completo`, `La hora de fin debe ser posterior a la hora de inicio`, `Envía "ofertaDesdeFin": true o false` / `Envía "permiteCruce": true o false` (no booleano), `El campo "fecha" debe ser una fecha real con el formato AAAA-MM-DD`, `El día debe ser un número del 0 (domingo) al 6 (sábado)`, `El negocio está cerrado los domingos. Elige un día en que esté abierto.` (semanal) o `El negocio está cerrado el domingo 2026-10-25. Elige un día en que esté abierto.` (de una fecha), `El bloqueo debe estar dentro del horario del negocio: los lunes abre de 08:00 a 18:00.` (o `el martes 2026-10-20 abre de …`); **403** `Solo el administrador del negocio puede usar esta función.` (barbero sin `esAdmin`); **404** `Profesional no encontrado`; **409** `Hay una cita en ese horario` (ver abajo).

Un bloqueo solo se puede crear en un día que el negocio abre (según el `horario` de ese día de la semana; en uno de una fecha, el día de la semana de esa fecha) y, si es de unas horas, dentro de la apertura y el cierre de ese día (los bordes cuentan: de 08:00 a 18:00 es válido si abre de 08:00 a 18:00). Uno de día completo solo exige que ese día abra. Los bloqueos que ya existían no se tocan, aunque hayan quedado fuera del horario.

- **No se puede bloquear una hora con cita**: si el profesional tiene una cita pendiente (`CONFIRMADA`) o completada que se cruza con el bloqueo, responde **409** `Hay una cita en ese horario`. Un bloqueo de fecha mira las citas de ese día; uno semanal, las de hoy en adelante que caen en ese día de la semana (las canceladas no cuentan). La revisión y el guardado son una sola transacción con el profesional bloqueado (`FOR UPDATE`), igual que las reservas: una reserva y un bloqueo a la vez no pueden quedar encima.
- **Rango libre**: `horaInicio` y `horaFin` pueden ser cualquier hora HH:MM (ej. `12:00`–`13:00` o `11:50`–`12:25`), aunque no caigan en las horas del intervalo del negocio (`intervalo_minutos`). Solo deben quedar dentro del horario de ese día y no chocar con citas (las dos reglas de arriba). Las horas disponibles (`/citas/disponibilidad` y la del panel) ya restan cualquier cruce con un bloqueo, y una reserva, una cita del panel o una reprogramación que se cruce con el rango responde **409** (en el panel, `Esa hora no está disponible para este profesional y servicio. Elige una de las horas libres.`, porque esa hora no está entre las libres; en reservar y reprogramar, `El profesional no atiende en ese horario. Por favor elige otra hora.`). Pruebas en `test/bloqueosRangoLibre.test.ts`.
- **Opciones de cada bloqueo** (migración 044: columnas `oferta_desde_fin` y `permite_cruce` de `bloqueos`, las dos en `false` por defecto; se eligen al crear el bloqueo con `POST /bloqueos` y no se editan: para cambiarlas se borra y se crea otro; aplican igual a bloqueos de una fecha y semanales; cada bloqueo usa **solo las suyas**; código en `calcularHoras` (`Tramo`), `listarTramosOcupados` y `chocaConBloqueo`; pruebas en `test/bloqueosOpciones.test.ts`):
  - `ofertaDesdeFin`: `false` (**malla normal**) = tras ese bloqueo, si termina fuera de la malla (ej. 14:05 con malla 14:20, 15:00…) no se ofrece 14:05 sino desde la siguiente hora de la malla (14:20); los minutos sobrantes no se ofrecen. `true` = se ofrece 14:05 (pegada). Solo cambia lo que empieza al terminar un bloqueo: lo que sigue a una cita o a la apertura no cambia, y un bloqueo que termina justo en la malla ofrece esa hora con los dos valores. Como el panel solo acepta horas que ofrece, con `false` agendar 14:05 desde el panel responde 409; la reserva del cliente y reprogramar no exigen que la hora venga de la lista (igual que antes). Si varios bloqueos terminan a la misma hora, basta uno con `false` para seguir la malla.
  - `permiteCruce`: `true` = una cita puede empezar antes de ese bloqueo y terminar dentro de él, como máximo cuando termina; nunca empezar dentro ni terminar después. Con dos bloqueos seguidos solo se puede entrar en el primero, y solo si el primero lo permite (como máximo hasta su fin). Aplica igual en las horas disponibles (cliente y panel), `POST /citas`, `POST /citas/panel` y reprogramar. `false` = ninguna cita se cruza con ese bloqueo.
  - Ejemplo (apertura 9:00, intervalo 30, servicio de 60 min, panel): bloqueo A 10:00–11:10 con `ofertaDesdeFin` y bloqueo B 14:00–15:10 con `permiteCruce` → `09:00 11:10 11:30 12:00 12:30 13:00 13:30 15:30 16:00 16:30 17:00` (11:10 por A; 13:30 termina 14:30 dentro de B; tras B, malla: 15:30). Sin opciones: sin 11:10 ni 13:30.
  - Crear un bloqueo con `permiteCruce: true` acepta las citas existentes (pendientes o completadas) que empiezan antes del bloqueo y terminan dentro de él, como máximo en su fin: la misma regla que una cita nueva. Así, borrar un bloqueo con cruce que ya dejó entrar una cita y crear uno idéntico funciona. Una cita que empieza dentro del bloqueo o termina después sigue dando 409 `Hay una cita en ese horario`; con `permiteCruce: false` cualquier cita que se cruce da 409, igual que antes (`hayCitaEnHorario`).

**GET `/api/v1/bloqueos/calendario?desde=AAAA-MM-DD&hasta=AAAA-MM-DD&barberoId=`** (solo admin): los bloqueos y las citas de un rango (máximo 62 días; `barberoId` opcional) para mostrarlos juntos. **200**:

```json
{ "desde": "2026-10-21", "hasta": "2026-10-27", "intervaloMinutos": 30,
  "bloqueos": [ { …misma forma que GET /bloqueos: los semanales y los de fecha dentro del rango… } ],
  "citas": [ { "id", "barberoId", "barberoNombre", "fecha": "2026-10-21", "horaInicio": "10:00", "horaFin": "10:50", "servicio", "cliente", "estado": "CONFIRMADA" } ] }
```

`horaInicio` y `horaFin` son el inicio y el fin reales de la cita (según la duración de su servicio); no incluye las canceladas. `intervaloMinutos` es el de las franjas. Errores **400**: `La fecha "hasta" no puede ser anterior a "desde"`, `El rango no puede ser mayor que 62 días`. `GET /bloqueos` no cambia.

**DELETE `/api/v1/bloqueos/:id`** (solo admin): **200** `{ "mensaje": "Bloqueo eliminado" }`. **403** `Solo el administrador del negocio puede usar esta función.`; **404** `Bloqueo no encontrado`.

**GET `/api/v1/citas/bloqueos?empresaId=`** (público, para la pantalla de reservar): **200** los dos tipos, **sin el motivo**: `[{ "barberoId", "tipo": "semanal", "diaSemana": 1, "fecha": null, "todoElDia": false, "horaInicio": "12:00", "horaFin": "13:00" }, { "barberoId", "tipo": "fecha", "diaSemana": null, "fecha": "2026-10-22", "todoElDia": true, "horaInicio": "00:00", "horaFin": "24:00" }]`. Los de fecha solo de hoy en adelante (zona horaria del negocio). Una reserva que choca con un bloqueo responde **409** `El profesional no atiende en ese horario. Por favor elige otra hora.` **Esta lista es solo informativa: no decide si una reserva es posible.** No trae las opciones de cada bloqueo, así que la app no debe descartar horas a partir de ella; las horas que se pueden reservar las da **`GET /citas/disponibilidad`** (y la del panel), que puede ofrecer una hora que entra en un bloqueo con `permiteCruce` (ver "Opciones de cada bloqueo").

#### Horas disponibles (`GET /api/v1/citas/disponibilidad`)

Público. Parámetros: `empresaId`, `barberoId`, `servicioId` y `fecha` (AAAA-MM-DD). Reemplaza la cuadrícula fija de la app: calcula las horas **de ese profesional, ese día y ese servicio**, con el horario del negocio ese día, sus citas (no canceladas), sus bloqueos (semanales y de esa fecha) y la **duración del servicio elegido**. Responde **200**:

```json
{ "empresaId": "…", "barberoId": "…", "servicioId": "…", "fecha": "2026-10-22", "duracionMin": 30, "intervaloMinutos": 30,
  "horas": [ { "inicio": "08:00", "hora": "08:00 AM", "pegada": true }, { "inicio": "08:30", "hora": "08:30 AM", "pegada": false } ] }
```

- `inicio` es HH:MM de 24 h; `hora` es el mismo momento en el formato de `POST /citas` (`"08:30 AM"`). `pegada: true` = recomendada: queda pegada a la apertura, al fin de una cita o bloqueo, o termina justo cuando empieza la siguiente cita, el siguiente bloqueo o el cierre (no deja huecos). Ordenadas de menor a mayor; `[]` si el negocio no atiende ese día o no queda espacio.
- **Qué se ofrece** (solo si el servicio cabe completo en el espacio libre): (1) siempre las horas pegadas; (2) en el resto del espacio libre, las horas del intervalo del negocio (`intervalo_minutos`, contadas desde la **apertura** de ese día: con apertura 9:00 y 40, 9:00, 9:40, 10:20, 11:00…; con una apertura múltiplo del intervalo, como 8:00 con 30, son las mismas de antes: 8:00, 8:30…), **salvo** las que dejarían antes o después del servicio un hueco más corto que el servicio activo más corto del negocio (ese hueco no se podría vender; los servicios no están ligados a un profesional, así que "el más corto" es el del negocio). Ejemplo: 08:00 a 12:00 con una cita de 09:10 a 09:50, servicio de 30 min, intervalo 30 y servicio más corto 20 → `08:00* 08:40* 09:50* 10:30 11:00 11:30*` (`*` = pegada; 08:30 y 10:00 se descartan porque dejarían un hueco de 10 min).
- Hoy no se ofrecen las horas que ya pasaron (zona horaria del negocio). Cálculo en `src/modules/citas/disponibilidad.ts` (funciones puras).
- Errores: **400** `No se pueden agendar citas en fechas pasadas` o `Solo puedes reservar desde hoy hasta 14 días después (…)`, `La fecha debe tener el formato AAAA-MM-DD`, `Falta el identificador …`; **403** negocio sin suscripción vigente; **404** `Servicio o profesional no encontrado`.
- `POST /citas` **no** exige que la hora venga de esta lista: solo que no choque (ver "Reservas").

#### Reservas (`POST /api/v1/citas`)

Cuerpo: `{ "empresaId", "barberoId", "servicioId", "fecha": "2026-10-21", "hora": "10:00 AM", "nombre", "telefono", "indicativo"?, "aceptaPoliticaDatos": true, "aceptaTerminos": true }`.

El teléfono se valida y se guarda en E.164 (ver "Teléfonos"); la respuesta trae `cita.telefono` en E.164 (`"+573001234567"`) y `cita.indicativo`. El cliente del negocio es el mismo si el número es el mismo, aunque se escriba distinto (`300 123 4567`, `+57 3001234567`).

- **Como invitado** (sin token; con código, enlace o QR): igual que antes, más la aceptación. `nombre` y `telefono` son obligatorios (**400** `Faltan datos para agendar la cita`) y `aceptaPoliticaDatos` y `aceptaTerminos` deben ser `true` en cada reserva (**400** `Debes aceptar la Política de Tratamiento de Datos y los Términos y Condiciones`). Se guarda la prueba con el teléfono.
- **Con sesión de cliente** (`Authorization: Bearer <token de la cuenta del cliente>`): se usan el nombre, teléfono e indicativo de la cuenta (lo que llegue en el cuerpo se ignora; una cuenta antigua sin esos datos usa los del cuerpo). No vuelve a aceptar: solo si se publicó una versión nueva de la política o los términos desde que aceptó, debe enviar los dos en `true` (**400** `Publicamos una nueva versión de la Política de Tratamiento de Datos o de los Términos y Condiciones. Acéptala para continuar.`). La cita queda en "Mis citas" (`GET /mi-cuenta/citas`).
- Cualquier otro token (personal, admin o vencido) se ignora: la reserva es de invitado.
- Negocio con la suscripción vencida: **403** `Este negocio no está recibiendo reservas por ahora`.
- Solo con profesionales que atienden clientes (`atiendeClientes`); si no, **404** `Servicio o profesional no encontrado`.
- **Tope de citas pendientes (A-2)**: un mismo teléfono (invitado o cliente con cuenta, comparado en E.164) puede tener como máximo `MAX_CITAS_PENDIENTES` (3) citas pendientes en un negocio: confirmadas y que aún no terminan en la hora del negocio (una confirmada que ya pasó sin atenderse no cuenta). La 4.ª responde **409** `Ya tienes 3 citas pendientes en este negocio. Cancela una o espera a que se complete para reservar otra.` (con el número configurado). Cancelar o completar una libera un lugar. La revisión va en la misma transacción que el guardado, con un bloqueo por negocio y teléfono (`pg_advisory_xact_lock`): dos reservas a la vez con distintos profesionales no la saltan.
- **Límite por conexión**: además de los 20 intentos por 15 minutos por IP (`limitadores.reservas`), cada IP puede guardar como máximo 15 reservas por hora (`limitadores.reservasCreadas`; los intentos que terminan en error no cuentan). **429** `Hiciste muchas reservas desde esta conexión. Intenta de nuevo más tarde.` No hay verificación por SMS ni WhatsApp.
- **Cancelar como negocio** (`PATCH /citas/:id/cancelar`): primero se revisa que la cita exista en el negocio (**404** `Cita no encontrada`, también si es de otro negocio, aunque la suscripción esté vencida) y luego la suscripción (**402**). **409** `No se pudo cancelar: la cita ya fue atendida o cancelada.` solo si ya lo estaba.

**La revisión de la hora y el guardado son una sola transacción**: se bloquea la fila del profesional (`SELECT … FOR UPDATE` sobre `barberos`, que también espera a un bloqueo que se esté creando), y dentro se comprueba que la hora no choque con **un bloqueo** (**409** `El profesional no atiende en ese horario. Por favor elige otra hora.`) ni con **otra cita** no cancelada (**409** `Esa hora ya está ocupada. Por favor elige otra.`), y recién entonces se guardan el cliente y la cita. Así no se puede reservar sobre un bloqueo ni dos clientes pueden tomar la misma hora aunque lleguen a la vez. `citas_sin_solapamiento` sigue como última defensa (mismo 409). *Por qué antes se podía:* la revisión del bloqueo se hacía fuera de la transacción, así que un bloqueo creado entre la revisión y el guardado no se veía.

Además de las reglas de siempre (lista negra, bloqueos, choque con otra cita), una reserva debe cumplir:

- **Fecha**: desde hoy hasta 14 días después (15 días en total contando hoy), en zona horaria del negocio (`America/Bogota`). Errores **400** `No se pueden agendar citas en fechas pasadas` o `Solo puedes reservar desde hoy hasta 14 días después (hasta el 2026-11-02).` (con la fecha límite real).
- **Horario de ese día** (el `horario` del negocio): **400** `El negocio no atiende ese día. Por favor elige otra fecha.` si ese día está cerrado, o `La hora elegida está fuera del horario del negocio` si la cita empieza antes de la apertura o termina después del cierre de ese día.

#### Crear citas desde el panel (`POST /api/v1/citas/panel`)

Sesión del personal (integrante o cuenta admin) con la suscripción vigente (402 si no). Cuerpo:

```jsonc
{ "barberoId": "…",            // admin: el profesional (si es integrante y no lo envía, se agenda para él); empleado: opcional, solo puede ser él mismo
  "servicioId": "…", "fecha": "2026-10-21", "hora": "10:00 AM",
  "clienteId": "…",            // cliente existente del negocio… o bien:
  "nombre": "Juan", "telefono": "3001234567", "indicativo": "57",   // … cliente nuevo (se normaliza a E.164)
  "autorizacion_registrada_por_negocio": true }   // obligatorio y en true
```

- **Quién**: un empleado solo agenda para sí mismo (otro `barberoId` → **403** `Solo puedes agendar citas para ti. …`); un administrador, para cualquier profesional que atienda clientes de su negocio, incluido él si atiende. La cuenta admin sin perfil de profesional debe enviar `barberoId` (**400** `Elige el profesional en "barberoId"`). Un profesional, servicio o cliente de otro negocio responde 404.
- **Cliente**: `clienteId` o `nombre` + `telefono`, no los dos (**400**); ninguno → **400**. Un empleado solo puede elegir con `clienteId` a clientes que tienen o tuvieron citas (de cualquier estado) con él; otro cliente del negocio responde **404** `Cliente no encontrado` (también con la opción de teléfonos apagada). El administrador elige a cualquiera. Un cliente nuevo o repetido por teléfono usa el mismo registro que las reservas (`total_citas` sube).
- **Autorización**: sin `autorizacion_registrada_por_negocio: true` → **400** `Confirma que el cliente autorizó el tratamiento de sus datos en "autorizacion_registrada_por_negocio"`. Con ella se guarda una fila en `auditoria_autorizaciones` con canal `registro_negocio`, el teléfono del cliente, la empresa, la cita, las versiones vigentes, IP y User-Agent. No se guarda a nombre de la cuenta del cliente, para que no cuente como su aceptación en la app. Además guarda **quién del negocio la declaró** en `registrada_por_barbero_id` (integrante) o `registrada_por_usuario_id` (cuenta admin), nunca en `barbero_id` / `usuario_id`: así la declaración no cuenta como aceptación suya en `GET /legal/estado`.
- **Horas libres del panel** (`GET /citas/panel/disponibilidad?servicioId=&fecha=&barberoId=`, misma respuesta que `GET /citas/disponibilidad`; la empresa sale de la sesión y `barberoId` sigue las mismas reglas de quién: un empleado solo el suyo, otro → **403**): son las horas del intervalo de horarios que configuró el negocio (`intervalo_minutos`, p. ej. cada 30 minutos), dentro del horario de ese día, sin choques con citas ni bloqueos y sin las que ya pasaron hoy. **A diferencia de la reserva del cliente, NO se ocultan las horas que dejarían un hueco menor que el servicio más corto**; las "pegadas" siguen apareciendo y marcadas (`pegada: true`, recomendadas). Todo lo que ve el cliente también aparece en el panel. Código: `calcularHoras` con `ocultarHuecosCortos: false` (`disponibilidad.ts`).
- **Horas y choques**: la hora debe ser una de las horas libres del panel (si no, **409** `Esa hora no está disponible para este profesional y servicio. Elige una de las horas libres.`), dentro del horario (400), de hoy a 14 días (400) y sin choque: la revisión final va en una transacción con el profesional bloqueado (409 `Esa hora ya está ocupada…` o `El profesional no atiende en ese horario…`), igual que `POST /citas`.
- **No aplica** el tope de citas pendientes por teléfono. Sí se respeta la lista negra (**403** `Este cliente está en la lista negra del negocio.`).
- **Nombre del cliente en la cita** (`citas.cliente_nombre`, migración 037): la cita guarda el nombre que escribió quien agenda (con `nombre` + `telefono`) o, si un empleado eligió un cliente suyo con `clienteId`, el nombre que él ve; si un administrador elige con `clienteId`, queda en `NULL`. Si el teléfono ya es de un cliente del negocio se reutiliza ese cliente (su nombre guardado no cambia). **Un empleado** ve ese nombre escrito en la respuesta, en `GET /citas/agenda` y en `GET /clientes/buscar` (el de su cita más reciente con ese cliente; busca por ese mismo nombre); si la cita no lo tiene (citas anteriores o reservas de clientes), el nombre guardado. **El administrador** ve siempre el nombre guardado. Así la respuesta es idéntica exista o no un cliente con ese teléfono, y un empleado no ve cómo está guardado un cliente de otro.
- **Tope por empleado**: cada empleado puede crear hasta **10 citas por minuto** y **60 por hora** desde el panel (`citasPanelPorMinuto` y `citasPanelPorHora` en `LIMITES_POR_DEFECTO`; por profesional de la sesión, no por IP; solo cuentan las citas guardadas, los errores no; los administradores no tienen este tope). La ventana es **fija**, no deslizante: el contador de cada empleado vuelve a cero un minuto (o una hora) después de la primera solicitud de esa ventana. Al pasarse, **429** `Llegaste al máximo de citas por minuto. Espera un momento antes de agendar otra.` o `Llegaste al máximo de citas por hora. Intenta de nuevo más tarde o pídele al administrador que la agende.` Los contadores están en memoria (como los demás límites).
- **Cuenta del cliente**: la cita se asocia a una cuenta de cliente (aparece en su "Mis citas", `citas.usuario_id`, y se le notifica `cita_creada_por_negocio`, ver "Qué se avisa y a quién") **solo si** esa cuenta tiene el mismo teléfono **y ya tiene relación con este negocio**: lo guardó (`negocios_guardados`) o tuvo citas en él. Si no, la cita queda como de invitado y no se notifica a ninguna cuenta (así un teléfono mal escrito no pone una cita en la cuenta de otra persona). Al profesional y a los administradores les llega `cita_nueva`.
- **201** `{ "mensaje": "Cita agendada", "cita": { …misma forma que POST /citas… } }`. A un empleado, `cita.telefono` y `cita.indicativo` llegan en `null` si el negocio no le permite ver teléfonos (ver "Teléfono de los clientes para los empleados").

#### Cartera

**GET `/api/v1/cartera?desde=2026-10-01&hasta=2026-10-31&barberoId=`** (personal). Un admin ve todo el negocio, o un integrante con `barberoId` (también el suyo, si es integrante del equipo). Un empleado ve solo lo suyo (su `barberoId` se ignora si envía otro). La respuesta trae `barberoId` (el filtro aplicado; `null` = todo el negocio). Suma las citas **completadas** con fecha entre `desde` y `hasta` (incluidas). La ganancia de cada cita usa el porcentaje que tenía el profesional **cuando se completó** (se guarda en `citas.porcentaje_ganancia`, migración 006); cambiar después su porcentaje no cambia lo que ya ganó. El negocio se queda con el resto. En `porProfesional`, `porcentajeGanancia` es el porcentaje **actual** del profesional (informativo); `ganancia` puede no coincidir con `ventas × porcentajeGanancia` si el porcentaje cambió dentro del rango. Las citas completadas antes de la migración 006 tomaron el porcentaje que el profesional tenía ese día.

```json
{
  "desde": "2026-10-01", "hasta": "2026-10-31", "barberoId": null,
  "totalCitas": 42, "totalVentas": 1050000, "gananciaEquipo": 525000, "gananciaNegocio": 525000,
  "porProfesional": [
    { "barberoId": "…", "nombre": "Carlos", "activo": true, "porcentajeGanancia": 50,
      "citas": 20, "ventas": 500000, "ganancia": 250000 }
  ]
}
```

Errores: **400** `El campo "desde" es obligatorio`, `El campo "desde" debe ser una fecha real con el formato AAAA-MM-DD`, `La fecha "hasta" no puede ser anterior a "desde"`, `El rango no puede ser mayor que 366 días` o `Identificador de profesional inválido`; **404** `Profesional no encontrado` si un administrador envía el `barberoId` de otro negocio (también en `/cartera/resumen` y en los reportes).

**GET `/api/v1/cartera/resumen?periodo=mes`** (personal, suscripción vigente): resumen de un período. Mismas reglas de acceso que `/cartera` (un admin ve todo el negocio o un integrante con `barberoId`; un empleado solo lo suyo).

- `periodo` (obligatorio): `hoy`; `semana` (de lunes a domingo de esta semana); `mes` (del día 1 al último día de este mes); o `rango` con `desde` y `hasta` (AAAA-MM-DD, máximo 366 días). Fechas de Colombia. Con `rango`, `desde` no puede ser anterior al registro del negocio (`fechaRegistro` de `/admin/empresa/suscripcion`) y `hasta` no puede ser posterior a hoy.
- Responde **200**, con los profesionales de mayor a menor en ventas:

  ```json
  {
    "periodo": "mes", "desde": "2026-10-01", "hasta": "2026-10-31", "barberoId": null,
    "totalVentas": 60000, "gananciaNegocio": 32000, "citasCompletadas": 3,
    "porProfesional": [
      { "barberoId": "…", "nombre": "Carlos", "activo": true, "citas": 2, "ventas": 40000, "ganancia": 20000 },
      { "barberoId": "…", "nombre": "Luis", "activo": true, "citas": 1, "ventas": 20000, "ganancia": 8000 }
    ]
  }
  ```

  `ganancia` es lo que ganó el profesional (con el porcentaje guardado en cada cita, igual que `/cartera`); `gananciaNegocio` = `totalVentas` − lo que ganó el equipo.
- Además de lo anterior (que no cambia), la respuesta trae estos campos, calculados con el mismo filtro (un admin ve todo el negocio o un integrante con `barberoId`; un **empleado solo lo suyo**, aunque envíe otro `barberoId`) y las mismas fechas en la zona del negocio y límites de `rango`:

  ```jsonc
  {
    "ticketPromedio": 20000,                // totalVentas / citasCompletadas (0 si no hubo citas)
    "comparacion": {
      "tipo": "anterior",                     // con qué se comparó (ver "Con qué comparar")
      "aviso": null,                          // texto si el rango de comparación quedó antes del registro; si no, null
      "periodoAnterior": { "desde": "2026-09-01", "hasta": "2026-09-30", "totalVentas": 50000, "gananciaNegocio": 25000, "gananciaEquipo": 25000, "citasCompletadas": 2 },  // el período con el que se compara, sea cual sea el tipo
      "variacionPorcentaje": { "ventas": 20, "gananciaNegocio": 28, "gananciaEquipo": 12, "citas": 50 }  // % de subida (+) o bajada (−), un decimal
    },
    "ventasPorDia": [{ "fecha": "2026-10-01", "ventas": 0, "citas": 0 }, …],   // todos los días del período, con ceros
    "serviciosMasVendidos": [{ "servicioId": "…", "nombre": "Corte", "cantidad": 12, "ventas": 300000 }],  // hasta 10, por cantidad
    "ocupacion": {
      "diasSemana": [{ "dia": 0, "citas": 0 }, …],      // los 7 días (0 = domingo … 6 = sábado)
      "horas": [{ "hora": "10:00", "citas": 3 }, …],    // solo las horas con citas, en orden
      "diaMasOcupado": 2, "horaMasOcupada": "10:00"     // null si no hubo citas
    },
    "cancelaciones": { "totalCitas": 6, "canceladas": 3, "tasaPorcentaje": 50 },
    "clientes": { "nuevos": 2, "recurrentes": 1 },
    "pagoProfesionales": { "total": 12500, "detalle": [{ "barberoId": "…", "nombre": "Carlos", "activo": true, "porcentajeGanancia": 50, "citas": 1, "ventas": 25000, "aPagar": 12500 }] }
  }
  ```

  - **Período anterior**: completo y de la misma forma: `hoy` → ayer; `semana` → la semana pasada (lunes a domingo); `mes` → el mes anterior completo; `rango` → los mismos días justo antes de `desde`. Puede quedar antes del registro del negocio (llega en ceros). Si el período actual aún no termina (hoy, esta semana, este mes), se compara contra el anterior completo.
  - **Con qué comparar** (`comparar`, opcional, por defecto `anterior`): `anterior` (lo de arriba, sin cambios); `mes_pasado` (el mismo rango un mes antes; si el día no existe, el último del mes: 31 de marzo → 28 de febrero); `anio_pasado` (el mismo rango un año antes); `personalizado` (con `compararDesde` y `compararHasta`, AAAA-MM-DD, máximo 366 días; el rango puede tener otra duración que el período actual). Ejemplo: `/cartera/resumen?periodo=mes&comparar=anio_pasado`. `compararDesde` y `compararHasta` se ignoran en los otros tipos. El resultado siempre va en `comparacion.periodoAnterior` (con sus fechas reales) y `comparacion.tipo` dice cuál se usó.
  - **Antes del registro**: con `mes_pasado`, `anio_pasado` o `personalizado`, si el rango de comparación empieza antes del registro del negocio (`fechaRegistro`), `periodoAnterior` llega con sus fechas pero en ceros (`totalVentas`, `gananciaNegocio`, `gananciaEquipo` y `citasCompletadas` en 0) y `comparacion.aviso` trae el texto (`El período de comparación (2025-10-01 a 2025-10-31) empieza antes del registro del negocio (2026-10-05); se muestra en ceros.`). La variación contra cero sigue la regla de abajo. Con `anterior` no cambia nada: se calcula como siempre.
  - **Variación**: `(actual − anterior) / anterior × 100`, un decimal; negativa = bajó. Si el anterior es 0: `0` si ahora tampoco hay, y `null` si ahora sí hay (no se puede calcular un porcentaje).
  - `ventasPorDia`, `serviciosMasVendidos`, `ticketPromedio` y `pagoProfesionales` cuentan solo citas **completadas**. `aPagar` = lo que le corresponde al profesional con el porcentaje guardado en cada cita (igual que `ganancia`); `porcentajeGanancia` es el actual, informativo. `total` = lo que corresponde pagar a todo el equipo.
  - `ocupacion` cuenta las citas **no canceladas** del período (completadas y confirmadas, también las futuras) por día de la semana y por hora de inicio.
  - `cancelaciones` cuenta todas las citas del período, de cualquier estado; `tasaPorcentaje` = canceladas / totalCitas (las confirmadas que aún no llegan también cuentan en el total).
  - `clientes`: clientes con alguna cita no cancelada en el período. **Nuevos**: no tenían citas no canceladas antes de `desde`; **recurrentes**: sí. Con un profesional filtrado (o un empleado), se miran solo las citas de ese profesional.
- Errores: **400** `Elige el período en "periodo": "hoy", "semana", "mes" o "rango" (con "desde" y "hasta")`, y con `rango` los mismos de `/cartera` (`El campo "desde" es obligatorio`, …), `La fecha "desde" no puede ser anterior a la fecha de registro del negocio (2026-10-05).` y `La fecha "hasta" no puede ser posterior a hoy (2026-10-20).` Por `comparar`: `Elige con qué comparar en "comparar": "anterior", "mes_pasado", "anio_pasado" o "personalizado" (con "compararDesde" y "compararHasta")`, `Envía "compararDesde" y "compararHasta" para comparar con un rango personalizado`, `El campo "compararDesde" debe ser una fecha real con el formato AAAA-MM-DD`, `La fecha "compararHasta" no puede ser anterior a "compararDesde"` y `El rango de comparación no puede ser mayor que 366 días`.

### Política de cancelación y reprogramación

- Cada negocio tiene `empresas.anticipacion_cancelacion_horas` (**0 a 48, por defecto 3**): con cuántas horas de anticipación mínima puede un **cliente con cuenta** cancelar o reprogramar su cita desde la app. Se edita en `PATCH /admin/empresa` con `anticipacionCancelacionHoras` (entero; si no, **400** `La anticipación para cancelar o reprogramar debe ser un número entero de horas entre 0 y 48`) y llega en `GET`/`PATCH /admin/empresa`, `GET /empresas/perfil/:codigo` y `/empresas/validar/:codigo` (`empresa`). Lógica en `src/modules/citas/politica.ts`.
- Si la cita empieza en menos tiempo que ese límite, el backend la rechaza con **409** `Solo puedes cancelar con al menos 3 horas de anticipación. Esta cita empieza dentro de menos tiempo: comunícate con el negocio.` (o `… reprogramar …`; `1 hora` en singular). Si ya empezó: `No se pudo cancelar: …` / `Esta cita ya empezó y no se puede reprogramar.`
- **El negocio siempre puede cancelar** (`PATCH /citas/:id/cancelar`, sin límite). La política no cambia citas ya agendadas.
- `GET /mi-cuenta/citas` trae por cita `puedeCancelar` y `puedeReprogramar` (pendiente y dentro del plazo), `anticipacionCancelacionHoras` y `vecesReprogramada`.

**PATCH `/api/v1/mi-cuenta/citas/:id/reprogramar`** (cuenta de cliente): cambia la fecha u hora de una cita suya `CONFIRMADA`. Cuerpo `{ "fecha": "2026-10-23", "hora": "10:00 AM" }`. Mismo servicio, profesional, **duración y precio** de la cita; mismas reglas que reservar (hoy a 14 días, horario del día, bloqueos, otras citas; revisión dentro de una transacción con el profesional bloqueado) y la anticipación mínima. La hora nueva no puede ser anterior a ahora.

- **200** `{ "mensaje": "Cita reprogramada", "cita": { "id", "servicio", "barberoId", "barberoNombre", "empresaId", "fecha", "hora", "duracionMin", "estado": "CONFIRMADA", "zonaHoraria" } }`.
- Errores: **400** `Envía la nueva fecha y hora de la cita`, `La hora elegida ya pasó. Elige una hora posterior.`, `Tu cita ya está en esa fecha y hora. Elige otra.` y los de reservar (fecha fuera de rango, negocio cerrado, fuera de horario); **404** `Cita no encontrada` (no existe o no es suya); **409** `Solo puedes reprogramar una cita pendiente: …`, el mensaje de anticipación, `El profesional no atiende en ese horario…`, `Esa hora ya está ocupada…` o `El servicio o el profesional de esta cita ya no está disponible. Comunícate con el negocio.`; **403** negocio sin suscripción vigente.
- **Historial**: cada cambio queda en `citas_reprogramaciones` (fecha y hora anteriores y nuevas, cuenta que lo hizo, momento). **GET `/mi-cuenta/citas/:id/historial`** (cuenta de cliente): **200** `[{ "id", "fechaAnterior", "horaAnterior": "10:00 AM", "fechaNueva", "horaNueva", "creadaEn", "zonaHoraria" }]`, del más antiguo al más reciente; **404** `Cita no encontrada`. `GET /citas/agenda` trae `vecesReprogramada`.
- Se vuelve a habilitar el recordatorio de 24 h de la cita. Avisa al profesional y a los administradores (`cita_reprogramada`, ver "Qué se avisa y a quién").

### WhatsApp de contacto del negocio

- `empresas.whatsapp_contacto` (opcional, E.164). Se envía como `whatsappContacto` en `POST /cuentas/registro/empresa` y en `PATCH /admin/empresa` (con `indicativoWhatsapp` opcional; sin él, el del país del negocio: CO → 57, VE → 58), con las reglas de "Teléfonos (formato E.164)"; inválido → **400** `Número de teléfono no válido`. En el registro el país es el `pais` enviado; en `PATCH /admin/empresa`, el guardado del negocio. `""` o `null` lo quita.
- Se devuelve como `whatsappContacto` y `whatsappUrl` (`https://wa.me/<número sin +>`, `null` si no hay) en `GET`/`PATCH /admin/empresa`, `GET /empresas/perfil/:codigo` y `empresa` de `/empresas/validar/:codigo`.

### Tarifas (`/api/v1/superadmin/tarifas`)

Los precios ya no están escritos en el código: salen de la tabla `tarifas` (migración 039). Cada cambio es una **fila nueva**; las filas nunca se editan ni se borran (la base lo impide). La **vigente** es la de `vigente_desde` más reciente que ya llegó (`vigente_desde <= now()`); se puede **programar** una a futuro (hasta 1 año). Todo el cobro sale de una sola función, `tarifaVigente()` (`src/modules/tarifas/tarifas.ts`): `GET /planes`, las órdenes de pago, las activaciones (panel y `dev:activar-plan`), `/funciones`, `/suscripcion` (`precioPeriodo`, `cupoDisponible`), los topes del equipo y las estimaciones del superadmin. Tiene una **caché de 5 segundos por pool** (las transacciones leen siempre de la base) que se invalida al crear una tarifa y nunca dura más allá del inicio de una programada; otra instancia del servidor ve el cambio a más tardar en 5 segundos.

- **Qué tarifa usa cada cosa**: una orden de pago, la vigente al crearla (guarda `tarifa_id` y `monto_centavos`; nunca se recalcula). Una activación, la de su orden (pasarela) o la vigente (panel, comando); guarda `tarifa_id`. Un **cargo proporcional**, la de la última activación del negocio (con la que pagó el periodo); si es anterior al historial, la vigente. `/planes`, `/funciones`, `/suscripcion` y el panel, la vigente.
- **GET `/superadmin/tarifas`**: **200** `{ "vigente": {…} | null, "programadas": [{…}], "historial": [{…}], "zonaHoraria" }` (historial de la vigencia más reciente a la más antigua; programadas de la más próxima a la más lejana). Cada tarifa: `{ "id", "precioPrimerProfesional", "precioProfesionalAdicional", "descuentoAnual", "cargoMinimo", "maxProfesionales", "vigenteDesde", "creadaPor", "motivo", "creadaEn", "estado": "vigente" | "programada" | "anterior" }`.
- **POST `/superadmin/tarifas`** `{ "precioPrimerProfesional": 40000, "precioProfesionalAdicional": 30000, "descuentoAnual": 0.1, "cargoMinimo": 10000, "maxProfesionales": 10, "vigenteDesde"?: "2027-01-01T00:00:00-05:00", "motivo": "…" }`: todos obligatorios menos `vigenteDesde` (sin ella rige desde ya). **201** `{ "mensaje": "Tarifa creada: ya está vigente" | "Tarifa programada", "tarifa": {…} }`. Queda en la actividad (`crear_tarifa`, `referencia` = id, `detalle` con la tarifa nueva y la que estaba vigente). Errores **400**: `El campo "<campo>" debe ser un número entero de pesos mayor que 0 (máximo 100000000)`, `El descuento anual debe ser un número entre 0 y 0.5 (0.1 = 10 %), con máximo 4 decimales`, `El máximo de profesionales debe ser un número entero entre 1 y 50`, `El cargo mínimo no puede ser mayor que el precio del profesional adicional ("cargoMinimo" debe ser menor o igual que "precioProfesionalAdicional")` (igual sí se acepta), `El campo "motivo" es obligatorio`, `La fecha "vigenteDesde" debe ser una fecha y hora ISO 8601 con zona (…)`, `La fecha "vigenteDesde" no puede estar en el pasado: las tarifas no cambian la historia` (se tolera 1 minuto, que cuenta como "ahora") y `La fecha "vigenteDesde" no puede ser más de 1 año en el futuro`.
- **Bajar el máximo de profesionales** no quita a nadie: un negocio que ya tiene más conserva su equipo y puede pagar por los suyos, pero no puede agregar a nadie hasta quedar por debajo.

### Funciones por plan

Todo se define en una sola tabla, `src/config/funciones.ts` (`FUNCIONES`): cada función tiene un `planMinimo` y la incluyen ese plan y los más grandes. Para mover una función de plan, cambia solo esa línea. Los precios y el máximo de profesionales salen de la tarifa vigente (ver "Tarifas"); la comisión de la pasarela está en `src/config/planes.ts`.

| Nivel | Profesionales | Funciones |
| --- | --- | --- |
| **Emprendedor** (1 persona) | 1 | Todos: agenda, reservas, recordatorios, enlace y QR, notificaciones, clientes y lista de bloqueados, catálogo de productos y cartera básica (ventas, ganancias, ticket promedio, servicios más vendidos) |
| **Equipo** (2 a 5) | 5 | Lo anterior + `roles` (administrador y empleado), `comisiones` (comisiones y pago a profesionales), `ocupacion_profesional`, `comparar_periodos` y `demanda` (por día y hora) |
| **Pro** (6 a 10) | 10 | Lo anterior + `servicios_rentables`, `reportes_avanzados` (mejores clientes, retención y tendencia) y `exportar_reportes` (CSV y el reporte en Excel/PDF) |

- **El nivel es automático**: sale de los profesionales cobrados (integrantes activos que atienden clientes): 1 Emprendedor, 2-5 Equipo, 6-10 Pro. `empresas.plan_equipo` guarda ese nivel y se recalcula (`reajustarCobro`, `modules/empresas/cobro.ts`) al crear, editar o quitar a alguien del equipo, al activar o desactivar "Yo también atiendo clientes", al activar un plan y al eliminar la cuenta de una administradora que atendía. **Durante la prueba gratuita** cuenta además el `numeroEmpleados` del registro si es mayor.
- **GET `/api/v1/funciones`** (cualquier sesión del personal o la administradora; responde aunque la suscripción esté vencida): nivel, funciones y precio actual del negocio. **200** `{ "plan": { "id", "nombre", "cupo" }, "nivel": { "id": "equipo", "nombre": "Equipo", "profesionalesDesde": 2, "profesionalesHasta": 5 }, "enPrueba": true, "profesionales": { "cobrados": 3, "maximo": 10, "adminsSinAtender": 1, "maximoAdminsSinAtender": 2 }, "precio": { "moneda": "COP", "mensual": 85000, "anual": 918000, "siguienteProfesionalMensual": 25000, "siguienteProfesionalAnual": 270000 }, "funciones": [{ "id": "demanda", "nombre": "Demanda por día y hora", "incluida": false, "planRequerido": { "id": "equipo", "nombre": "Equipo" } }, …] }`. `precio` es el de hoy según los profesionales que atienden clientes (mínimo uno); los `siguienteProfesional*` son `null` con 10.
- **`proximoProfesional`** (en la misma respuesta de `/funciones`): qué pasa si se agrega un profesional que atiende clientes, para que la app no calcule nada. `{ "cargoHoy": 12500 | null, "nuevoValorPeriodo": 60000, "periodo": "mensual" | "anual", "diasRestantes": 15 | null, "diasPeriodo": 30 | null, "cargoMinimo": 10000 }`. `cargoHoy` sale de **la misma función que crea el cargo real** (`simularAgregarProfesional` y `reajustarCobro` usan `calcularCargos`, `modules/empresas/cobro.ts`): con la tarifa con la que el negocio pagó su periodo, los días que faltan y el cargo mínimo; `null` si ahora no se cobra nada (prueba, vencido, sin plan pagado o con un puesto pagado libre). `nuevoValorPeriodo` = lo que pagará por periodo al renovar con el profesional nuevo (tarifa vigente). `periodo` = el del plan pagado, o `mensual` si no hay. `diasRestantes` y `diasPeriodo` son `null` sin plan vigente. `cargoMinimo` = el de la tarifa con la que se cobra el cargo. Todo `proximoProfesional` es `null` si el negocio ya está en el máximo de profesionales de la tarifa.
- **Nivel Pro**: su tope (`profesionalesHasta` en `/planes` y en `nivel` de `/funciones`, y `plan.cupo` de `/funciones`) es el `maxProfesionales` de la tarifa vigente (`profesionalesHastaNivel`, `src/config/planes.ts`); con la tarifa inicial sigue siendo 10. `planEquipo.cupo` de `/suscripcion` y del superadmin siguen en 10.
- **Si el nivel no incluye la función → 403** `{ "error": "La función «Demanda por día y hora» no está incluida en tu nivel. Está disponible desde el nivel Equipo.", "codigo": "funcion_no_incluida", "funcion": "demanda", "planRequerido": { "id": "equipo", "nombre": "Equipo" }, "nivelRequerido": { "id": "equipo", "nombre": "Equipo" } }`. Lo lanza `funcionNoIncluida` (`modules/planes/funciones.ts`); `requerirFuncion(funciones, 'id')` es el middleware para una ruta nueva.
- **Dónde se valida hoy**: `GET /reportes/ocupacion` (`ocupacion_profesional`), `/reportes/demanda` (`demanda`), `/reportes/servicios-rentables` (`servicios_rentables`); `?formato=csv` en esos tres (`exportar_reportes`: descarga la tabla principal del reporte); `POST`/`PATCH /equipo` con rol administrador (`roles`) o con `porcentajeGanancia` en el cuerpo (`comisiones`) —`PATCH` contra el nivel actual y `POST` contra el **nivel resultante** (ver "Rol y comisión al crear" en "Equipo")—; y `GET /cartera/resumen`: pedir `comparar` sin `comparar_periodos` es 403, y sin pedirlo las secciones de los planes que no las incluyen llegan en `null` (`comparacion` sin `comparar_periodos`; `ocupacion` —días y horas— sin `demanda`; `pagoProfesionales` sin `comisiones`, y entonces `porProfesional` no trae `ganancia` y `gananciaNegocio` = `totalVentas`, porque no hay reparto con el equipo). Las funciones de todos los planes están en la tabla pero no tienen un 403 propio (siempre están incluidas).

### Guía inicial (`/api/v1/admin/empresa/guia`)

Solo personal admin; responde aunque la suscripción esté vencida. **GET** → **200** `{ "pasos": [{ "id": "servicio" | "horario" | "enlace", "titulo", "completado" }], "completados": 1, "total": 3, "completa": false, "oculta": false, "enlacePublico": "https://agendaya.app/CENTRAL10" }`.

- `servicio`: se calcula, hay al menos un servicio activo. `horario`: se marca solo la primera vez que se guarda "Mi negocio" (`PATCH /admin/empresa` con éxito). `enlace`: **POST `/guia/enlace-compartido`** (sin cuerpo; la app lo llama al tocar Compartir o Copiar). Los dos pasos marcados guardan su fecha y no se desmarcan.
- **POST `/guia/ocultar`** y **POST `/guia/mostrar`** (sin cuerpo) cambian `oculta`; ocultarla no borra el avance. Todos devuelven la guía actualizada. Código en `src/modules/empresas/guia.ts`.

### Reportes para administradores (`/api/v1/reportes`)

Solo personal admin con suscripción vigente. Mismos filtros de período que la cartera (`periodo=hoy|semana|mes|rango` con `desde` y `hasta`, y `barberoId` opcional; mismos límites y errores del rango). Código en `src/modules/reportes/`.

- **GET `/reportes/ocupacion`**: `{ desde, hasta, calculadoHasta, zonaHoraria, barberoId, total: { horasDisponibles, horasOcupadas, porcentajeOcupacion }, porProfesional: [{ barberoId, nombre, horasDisponibles, horasOcupadas, porcentajeOcupacion }] }`. Tiempo disponible = horario del negocio de cada día menos los bloqueos del profesional (sin contar dos veces los que se cruzan); ocupado = citas no canceladas. **Solo se mide hasta hoy** (`calculadoHasta`; `null` si el período aún no empieza). Entran los profesionales activos que atienden clientes. Porcentaje con un decimal, máximo 100.
- **GET `/reportes/servicios-rentables`**: citas **completadas** por servicio: `{ total: { citas, ingresos, horasTrabajadas, ingresoPorHora }, servicioMayorIngreso, servicioMayorIngresoPorHora, servicios: [{ servicioId, nombre, citas, ingresos, horasTrabajadas, ingresoPorHora, ticketPromedio }] }`, de mayor a menor ingreso. Las horas son la duración de cada cita.
- **Reportes avanzados (plan Pro, función `reportes_avanzados`; 403 `funcion_no_incluida` si no)**, con los mismos filtros de período (y `?formato=csv` si el plan incluye `exportar_reportes`):
  - **GET `/reportes/mejores-clientes`**: `{ desde, hasta, zonaHoraria, barberoId, totalClientes, masGastan: [...], masVienen: [...] }`; cada lista trae hasta 10 clientes `{ clienteId, nombre, visitas, gasto, ticketPromedio, ultimaVisita }` (solo citas **completadas** del período; `masGastan` ordena por gasto y `masVienen` por visitas).
  - **GET `/reportes/retencion-clientes`**: `{ …, totalClientes, volvieron, unaSolaVez, porcentajeVolvieron, porcentajeUnaSolaVez }`. Entre los clientes con una cita completada en el período, **volvieron** son los que suman 2 o más citas completadas hasta el fin del período y **una sola vez** los que tienen exactamente 1.
  - **GET `/reportes/tendencia`**: `{ …, meses: [{ mes: "2026-10", ventas, citas, completadas, canceladas, variacionVentas, variacionCitas }] }`. Trae todos los meses del rango (con ceros); `citas` no cuenta las canceladas; la variación (%) compara con el mes anterior de la lista (`null` en el primero o si el anterior era 0 y ahora hay).
- **GET `/reportes/exportar?periodo=...&formato=xlsx|pdf`** (plan Pro: exige `exportar_reportes` y `reportes_avanzados`): descarga `reporte-<desde>-a-<hasta>.xlsx` o `.pdf` con el resumen de la cartera (ventas, ganancia, ticket promedio, cancelaciones, clientes nuevos y recurrentes, comparación con el período anterior) y las tablas de profesionales, pago a profesionales, ventas por día, servicios más vendidos y rentables, ocupación, demanda, mejores clientes, retención y tendencia. En Excel cada tabla es una hoja y los textos que empiezan con `=`, `+`, `-` o `@` se neutralizan (como en el CSV). **400** `Elige el formato en "formato": "xlsx" o "pdf"` si falta o es otro. Código en `src/modules/reportes/exportacion.ts` (`exceljs` y `pdfkit`).
- **GET `/reportes/demanda`**: citas no canceladas por día y hora de inicio: `{ totalCitas, porDiaSemana: [{ dia 0..6, citas }], porHora: [{ hora: "10:00", citas }], mapa: [{ dia, hora, citas }], diaMasDemandado, horaMasDemandada, pico }`.

### Historial de los pagos manuales (flujo retirado)

Los pagos manuales (Nequi, llave Bre-B o código QR con comprobante por WhatsApp, verificados por el superadmin) **se retiraron del código**: no hay endpoints de formas de pago ni de QR, ni lista, aprobación o rechazo de órdenes manuales, ni avisos `pago_aprobado` / `pago_rechazado`, y `PROVEEDOR_PAGO` ya no acepta `manual` (**el servidor no arranca** con ese valor). No se hizo ninguna migración ni se borró ningún dato: lo que dejó ese flujo se conserva como historial.

- **Se conserva en la base**: la tabla `formas_pago_manual` (titular, WhatsApp, Nequi, llave y QR; sin uso), las filas de `ordenes_pago` con `proveedor = 'manual'` y sus columnas `revisada_por_id`, `revisada_por_correo`, `revisada_en` y `motivo_revision`, las filas de `activaciones_plan` con `origen = 'manual'` y sin `metodo_pago` (desde la migración 038 salen en `sinClasificar` de `/superadmin/ingresos`, no en los ingresos reales) y las acciones `aprobar_pago_manual`, `rechazar_pago_manual`, `actualizar_formas_pago`, `actualizar_qr_pago` y `borrar_qr_pago` de `actividad_superadmin` (solo inserción). El índice único `ordenes_pago_manual_pendiente_key` sigue existiendo.
- **Órdenes manuales que quedaron `pendiente`**: nadie las puede aprobar ni rechazar ya. `GET /pagos/ordenes/:referencia` las sigue mostrando y `confirmar` / `estado` las devuelve tal cual, sin preguntar a Wompi ni activar nada. Si existiera alguna con un pago real, hay que activar el plan a mano (`dev:activar-plan` o `POST /superadmin/negocios/:id/plan`).
- **En el código**: `OrigenActivacion` ya no incluye `'manual'` (solo es el origen de activaciones nuevas) y `NombreProveedor` tampoco; `Orden.proveedor` es texto, así que una orden histórica se lee sin error. Pruebas en `test/pagos.test.ts` ("flujo manual retirado").
- **`render.yaml` sigue con `PROVEEDOR_PAGO=manual` a propósito** hasta publicar Wompi: el cambio exacto (variables, pasos en el panel de Wompi y el orden para no dejar la API caída) está en `docs/publicacion-wompi.md`. Desplegar este código con `manual` en Render hace que el servidor no arranque.
- **Pendiente, aparte**: una migración nueva que elimine `formas_pago_manual` (y, si se quiere, las columnas `revisada_*`), una vez decidido que ya no hace falta el historial. Los textos legales vigentes (migración 036, versión 1.1) aún describen el pago por Nequi, llave Bre-B o QR con comprobante por WhatsApp: cambiarlos exige publicar una versión nueva (nunca se editan las filas publicadas).

### Pagos de la suscripción (pasarela)

El administrador paga su plan con **Web Checkout**. El backend nunca confía en lo que diga la app: siempre le pregunta a la pasarela. Los **cobros recurrentes automáticos quedan para después** (hoy cada pago cubre un periodo y se renueva pagando otra vez).

**Proveedores** (`src/modules/pagos/`, interfaz `ProveedorPago` en `proveedor.ts`: `crearPago`, `consultarPago` y, si la pasarela avisa por webhook, `verificarEvento`):

- **`simulado`** (`proveedorSimulado.ts`): solo desarrollo y pruebas. `crearProveedorSimulado` se niega a crearse con `NODE_ENV=production`. La "URL de pago" es una página de pruebas del propio backend (`GET /api/v1/pagos/simulado/:referencia`) con dos enlaces, **aprobar** y **rechazar**; al elegir, guarda la decisión en la orden y redirige a `URL_PAGOS/<referencia>?id=sim_<referencia>` (como haría Wompi con `?id=`). Es el valor por defecto fuera de producción. Su dirección sale de `URL_PUBLICA` (o `http://localhost:<PORT>`).
- **`wompi`** (`proveedorWompi.ts`): preparado e inactivo hasta que haya llaves (nunca se elige solo). Usa `@pulgueta/wompi` **3.4.0** (versión exacta) solo para la firma de integridad, la verificación de eventos y las consultas.

**Variables de entorno** (sin valores; el mismo bloque debe ir en `.env.example`):

| Variable | Para qué |
| --- | --- |
| `PROVEEDOR_PAGO` | `wompi` (pasarela) o `simulado` (solo desarrollo; es el valor por defecto de las pruebas y en producción impide arrancar). Sin valor fuera de las pruebas, los pagos quedan desactivados (crear una orden responde 503). `manual` ya no es válido (flujo retirado; ver "Historial de los pagos manuales") |
| `URL_PAGOS` | A dónde vuelve la persona al terminar de pagar (la app o su página web, `http(s)://`). Se le agrega `/<referencia>`; Wompi agrega `?id=<transacción>`. Sin ella, crear una orden responde 503. Obligatoria en producción con `wompi` |
| `WOMPI_LLAVE_PUBLICA` | Llave pública (`pub_test_…` / `pub_prod_…`): va en la URL del checkout |
| `WOMPI_LLAVE_PRIVADA` | Llave privada (`prv_test_…` / `prv_prod_…`): consulta transacciones. Nunca sale del servidor |
| `WOMPI_SECRETO_EVENTOS` | Secreto de eventos (`test_events_…` / `prod_events_…`): verifica la firma de los webhooks |
| `WOMPI_SECRETO_INTEGRIDAD` | Secreto de integridad (`test_integrity_…` / `prod_integrity_…`): firma la URL del checkout |

Las cuatro llaves son obligatorias con `PROVEEDOR_PAGO=wompi`. **El servidor se niega a arrancar en producción** (`cargarEntorno`, `src/config/entorno.ts`; probado en `test/pagosEntorno.test.ts`) con `PROVEEDOR_PAGO=simulado`, con cualquier llave de prueba (aunque no se elija wompi) o con una llave sin su prefijo de producción. Con la llave pública de prueba se usa la API sandbox de Wompi; con la de producción, la de producción.

**Flujo** (`pagos.servicio.ts`, `pagos.rutas.ts`; tabla `ordenes_pago`, migración 030):

1. **POST `/api/v1/pagos/ordenes`** (administradora, aunque la suscripción esté vencida): `{ "profesionales": 1-<máximo de la tarifa>, "periodo": "mensual" | "anual" }` (un negocio con más profesionales que el máximo de una tarifa nueva puede pagar por los suyos). El precio sale de la tarifa vigente (`precioPara`) y la orden guarda `tarifa_id` y `monto_centavos`: **una orden pendiente nunca cambia de precio**, aunque cambie la tarifa; al aprobarse se compara con su monto guardado y la activación queda con esa misma `tarifa_id`. No se puede elegir menos profesionales de los que atienden clientes hoy (409), ni crear órdenes de un negocio suspendido (403) o cancelado (409). Crea la orden con una referencia única (`AGD-<tiempo>-<12 hex>`, máximo 40 caracteres) y responde **201** `{ "referencia", "proveedor", "profesionales", "periodo", "monto", "moneda": "COP", "estado": "pendiente", "urlPago" }`. Con Wompi, `urlPago` es `https://checkout.wompi.co/p/?public-key=…&currency=COP&amount-in-cents=…&reference=…&signature:integrity=…&redirect-url=…`.
2. La persona paga en `urlPago` y vuelve a `URL_PAGOS/<referencia>` (con el `?id=` de la transacción).
3. **POST `/api/v1/pagos/ordenes/:referencia/confirmar`** (opcional `{ "idTransaccion" }`, el `id` del regreso): el backend consulta el estado a la pasarela y aplica el resultado. Se puede repetir sin riesgo. **GET `/api/v1/pagos/ordenes/:referencia`** solo muestra lo guardado. Una orden de otro negocio es 404.
4. **Solo si la pasarela dice `aprobada` Y la referencia, el monto (en centavos) y la moneda coinciden con la orden**, en una sola transacción con la orden bloqueada (`FOR UPDATE`): se activa el plan (`activarPlanEmpresa` con origen `pasarela`; mismas reglas de fechas que `dev:activar-plan`, con los profesionales y el precio realmente pagados), se anota `pago_aprobado` en la actividad del superadmin (`pasarela:<proveedor>`) y se suma al historial de ingresos (`activaciones_plan`). Si no coinciden, no se activa nada, queda `pago_inconsistente` en el log y responde 409. **Una orden nunca se activa dos veces**: sale de `pendiente` una sola vez (`activada_en` más un CHECK) y una transacción de la pasarela no puede pagar dos órdenes (índice único `(proveedor, id_externo)`, 409). `rechazada` y `anulada` cierran la orden sin activar nada.

**Webhook de Wompi** (`POST /api/v1/pagos/webhook`, público): responde **404 mientras no haya proveedor `wompi` activo**. Con él activo, verifica la firma como pide la documentación (SHA-256 de los valores de `signature.properties` tomados de `data`, en orden, más `timestamp` y el secreto de eventos; comparación en tiempo constante) y responde 401 si no es válida. **El evento solo dice qué orden mirar**: el estado y el monto se vuelven a pedir a la API de Wompi antes de activar, así un evento falso o repetido no puede activar nada. Una referencia que no es nuestra se reconoce con 200 y se ignora (Wompi reintenta ante cualquier otro código).

**Cómo se probará con Wompi cuando el backend esté publicado**: (1) con llaves **sandbox** (`PROVEEDOR_PAGO=wompi`, llaves `*_test_*`; con `NODE_ENV=production` no arranca, así que el servidor de pruebas debe usar `development`); (2) en el panel de Wompi, sección de desarrolladores, poner como **URL de eventos** del ambiente de pruebas `https://<tu-dominio>/api/v1/pagos/webhook`; (3) crear una orden, pagar con las tarjetas de prueba de Wompi (una aprobada y una rechazada) y comprobar que el plan se activa por el webhook y que `confirmar` al volver da el mismo resultado sin duplicar; (4) reenviar el evento desde el panel y comprobar que no activa dos veces. Al pasar a producción: llaves `*_prod_*`, la URL de eventos de producción y la `URL_PAGOS` definitiva.

**Paquete `@pulgueta/wompi` (no oficial), revisión**: 3.4.0, licencia MIT, **sin dependencias propias** (solo `zod` como peer, que el proyecto ya usa), publicado en npm con procedencia verificada (SLSA). Revisamos su código publicado: solo llama a `production.wompi.co`, `sandbox.wompi.co` y `checkout.wompi.co` (y a las de Pagos a Terceros, que no usamos); no lee variables de entorno ni usa `eval`, procesos o archivos; las llaves se reciben por parámetro y solo viajan en el encabezado `Authorization` hacia Wompi. Su firma de integridad (`SHA-256(<referencia><monto en centavos><moneda>[<expiración>]<secreto de integridad>)`), la URL de Web Checkout y su verificación de eventos coinciden con docs.wompi.co, y compara el checksum en tiempo constante. Riesgos que aceptamos: es de un solo mantenedor y joven (por eso la versión queda **fija** y solo se actualiza revisando el cambio), y la verificación usa la lista `signature.properties` del propio evento (válido: sin el secreto no se puede falsificar el checksum; además nunca activamos con lo que dice el evento). `test/pagos.test.ts` recalcula a mano ambas firmas con el algoritmo de la documentación.

### Pagos en el panel del superadmin (`/superadmin/pagos`)

Para la pantalla "Pagos" de la app. Solo superadmin, igual que el resto de `/superadmin` (sin sesión 401; una cuenta que no es de superadmin no pasa el guardia). Respuestas con `Cache-Control: no-store`.

**GET `/superadmin/pagos?estado=&negocio=&mes=&pagina=&limite=`**: órdenes de `ordenes_pago`, de la más reciente a la más antigua. `estado` = `pendiente` | `aprobada` | `rechazada` | `anulada`; `negocio` = id del negocio; `mes` = `AAAA-MM` (mes de creación, zona de la plataforma); `limite` 1 a 100 (25 por defecto). Un filtro vacío (`?estado=`) cuenta como no enviado; un valor inválido responde 400 con el mensaje del filtro. Respuesta:

```json
{ "total": 2, "pagina": 1, "limite": 25, "datos": [
  { "referencia": "AGD-…", "negocio": { "id": "emp_…", "codigoAcceso": "CENTRAL10", "nombre": "Barbería Central" },
    "proveedor": "wompi", "periodo": "mensual", "profesionales": 2, "monto": 60000, "moneda": "COP",
    "estado": "aprobada", "idExterno": "12345-…", "creadaEn": "2026-11-30T10:15:00-05:00",
    "activadaEn": "2026-11-30T10:16:10-05:00", "zonaHoraria": "America/Bogota" } ] }
```

`monto` va en pesos (la base guarda centavos). `activadaEn` es `null` mientras no se haya activado el plan (o el profesional). Cada orden trae además `tipo` (`plan` | `cargo_profesional`: cargo de un profesional pendiente de pago), `barberoId` (solo en `cargo_profesional`), `requiereRevision` (`null` o el motivo: pago aprobado que no se aplicó, ver "Profesional pendiente de pago") y `canceladaEn` (invitación cancelada). La orden no tiene llave foránea al negocio: si el negocio se eliminó, `negocio.nombre` es `null` (el código viene de la copia de la orden).

**POST `/superadmin/pagos/:referencia/resincronizar`** (sin cuerpo): para una orden que no se confirmó (por ejemplo, el webhook no llegó). Pide a la pasarela el estado actual con el proveedor activo y aplica el resultado con **la misma función idempotente** del webhook y del regreso del pago (`aplicar` en `pagos.servicio.ts`: orden bloqueada con `FOR UPDATE`, y el plan solo se activa si referencia, monto y moneda coinciden). Respuesta 200: `{ "resultado", "mensaje", "pago": { …misma forma que la lista… } }`, con `resultado`:

| `resultado` | Cuándo | Efecto |
| --- | --- | --- |
| `activada` | la pasarela dice aprobada | activa el plan (una sola vez), orden `aprobada` |
| `ya_aprobada` | la orden ya estaba aprobada | sin cambios; **no se consulta la pasarela** ni se duplica nada |
| `rechazada` / `anulada` | la pasarela dice rechazada o anulada | actualiza el estado y `idExterno`; no activa. Una aprobación posterior sí la activa |
| `pendiente` | la pasarela dice pendiente | sin cambios |
| `sin_registro` | la pasarela no conoce ese pago | sin cambios |
| `requiere_revision` | la pasarela aprobó el cargo de un profesional que ya no estaba pendiente | orden `aprobada` sin activar nada (`requiereRevision`) |

Errores: **404** orden inexistente; **409** orden `manual` (historial), de otra pasarela distinta de la activa, o el pago no coincide en monto, moneda o referencia (no activa); **502** `No se pudo consultar la pasarela de pagos. No se cambió nada: intenta de nuevo en unos minutos.` si la pasarela falla o no responde (la orden queda igual); **503** si no hay pasarela configurada.

**Actividad**: cada llamada deja una fila `resincronizar_pago` (superadmin = quien la hizo, `referencia`, negocio) con `detalle.resultado` (`activada`, `ya_aprobada`, `rechazada`, `anulada`, `pendiente`, `sin_registro`, `inconsistente`, `error_pasarela` o `error`), `estadoAnterior`, `proveedor` y, si aplica, `idExterno` o `estadoPasarela`. Cuando activa el plan, además queda el `pago_aprobado` de siempre (superadmin `pasarela:<proveedor>`). No se marcan ni excluyen pagos de sandbox.

### Recuperar contraseña (administradoras y clientes con correo)

Para cuentas de la tabla `usuarios` con correo (administradoras y clientes). El personal (barberos) no se recupera aquí: la administradora le cambia la contraseña en `PATCH /equipo/:id`.

**POST `/api/v1/cuentas/solicitar-recuperacion`**: recibe `{ "correo": "ana@central.co" }`.

- Responde **siempre** **200** `{ "mensaje": "Si el correo pertenece a una cuenta, te enviamos un código de 6 dígitos para restablecer tu contraseña. Vence en 15 minutos." }`, exista o no la cuenta.
- Si existe, genera un código de 6 dígitos al azar que **vence en 15 minutos** y sirve **una sola vez**. Se guarda solo su HMAC-SHA256 (con `RECUPERACION_SECRET`, un secreto propio), nunca el código. Pedir otro código anula el anterior.
- Errores: **400** `El correo no es válido` o `Envía el correo de tu cuenta`; **429** `Ya pediste varios códigos para este correo. Espera unos minutos antes de pedir otro.` (3 por correo cada 15 minutos) o `Demasiados intentos para recuperar la contraseña. Intenta de nuevo en unos minutos.` (10 por conexión cada 15 minutos, sumando los de restablecer).

**POST `/api/v1/cuentas/restablecer-contrasena`**: recibe `{ "correo", "codigo": "123456", "clave": "nueva-clave-123" }` (contraseña de 8 a 64 caracteres, igual que en el registro).

- Responde **200** `{ "mensaje": "Tu contraseña se cambió. Inicia sesión con tu nueva contraseña." }` y **cierra todas las sesiones abiertas** de esa cuenta (los tokens anteriores responden 401). La app debe pedir iniciar sesión de nuevo.
- Tras **5 intentos fallidos** el código queda bloqueado y hay que pedir otro.
- Errores: **400** `El código debe tener 6 dígitos`, `La contraseña debe tener entre 8 y 64 caracteres e incluir una mayúscula, una minúscula, un número y un carácter especial`, `El correo no es válido` y, para cualquier otro fallo (cuenta inexistente, código errado, vencido, ya usado o bloqueado), siempre el mismo: `El código no es válido, ya venció o se bloqueó por demasiados intentos. Solicita uno nuevo.`; **429** (mismo límite por conexión).

**Envío del correo** (`src/shared/correo.ts`): interfaz `EnviadorCorreo` con un solo método, `enviar({ para, asunto, texto })`. `crearApp` puede recibir otro enviador en sus dependencias.

- **Proveedor: Resend** (`crearEnviadorResend`, API `POST https://api.resend.com/emails` con `fetch`, sin paquete; tiempo máximo 10 s). Se usa cuando está `RESEND_API_KEY`, en cualquier entorno menos `NODE_ENV=test`. Lo usan todos los correos del sistema: el código de recuperación y los avisos de la prueba gratuita. Variables (validadas en `src/config/entorno.ts`, en blanco cuentan como no definidas; ver `.env.example` y `docs/despliegue-render.md`):
  - `RESEND_API_KEY` (secreta, empieza con `re_`; en Render con `sync: false`). Nunca va en el código ni en el repositorio.
  - `CORREO_REMITENTE`: **obligatorio con la clave** (si falta, el servidor no arranca). `Agendality <no-reply@agendality.com>` o solo el correo; el dominio debe estar verificado en Resend.
  - `CORREO_RESPONDER_A` (opcional): reply-to, `soporte@agendality.com`.
- **Si el envío falla** (Resend rechaza, no responde o pasa el tiempo), la respuesta sigue siendo la misma genérica (el envío no se espera), y queda `correo_no_enviado` en el log con `proposito` y un `mensaje` que solo trae el código HTTP y el tipo de error de Resend (`Resend respondió 403 (validation_error)`), nunca el correo, el texto, el código de 6 dígitos ni la clave (`ErrorEnvioCorreo` y `motivoFalloCorreo` en `correo.ts`). Un fallo de los correos de la prueba queda como `push_fallo` con el mismo mensaje.
- **Sin `RESEND_API_KEY`**, como antes: en desarrollo no se envía nada y el correo, con el código, se imprime en la consola del backend (la terminal de `npm run dev`); con `NODE_ENV=production` no se envía ni se muestra el código, solo queda `correo_sin_proveedor` en el log.
- **En las pruebas nunca se envía un correo real**, aunque el `.env` tenga la clave. Pruebas en `test/correoResend.test.ts`.

### PQRS (peticiones, quejas, reclamos y sugerencias)

**POST `/api/v1/pqrs`**: público, límite por IP (10 cada 15 minutos). Sirve como invitado o con el token de una cuenta (administradora o cliente); un token vencido o inválido no falla: se radica como invitado.

- Recibe `{ "tipo": "queja", "mensaje": "La app se cierra", "nombre": "Ana", "contacto": "ana@x.co" }`: `tipo` = `peticion` | `queja` | `reclamo` | `sugerencia`; `mensaje` hasta 2000 caracteres; `nombre` hasta 100 y `contacto` (correo o teléfono, texto libre) hasta 150. Con sesión, `nombre` y `contacto` son opcionales: se toman de la cuenta (nombre; correo o, si no, teléfono). Como invitado son obligatorios.
- Responde **201** `{ "mensaje": "Recibimos tu queja. Guarda tu número de radicado: PQRS-2026-000001.", "pqrs": { "radicado", "tipo", "mensaje", "estado": "recibida", "respuesta": null, "respondidaEn": null, "creadaEn", "prioridad": 3, "planEquipo": "emprendedor", "diasHabiles": 3, "fechaLimite": "2026-10-27T23:59:59.000-05:00" } }`.
- Errores: **400** `El tipo debe ser "peticion", "queja", "reclamo" o "sugerencia"`, `El campo "mensaje" es obligatorio`, `El campo "nombre" es obligatorio`, `El campo "contacto" es obligatorio`, `Envía el tipo y el mensaje de tu PQRS`; **429** `Enviaste varias PQRS seguidas. Intenta de nuevo en unos minutos.`
- **PQRS prioritarias**: cada PQRS guarda la prioridad según el **plan del negocio** de quien radica (una administradora con sesión; los invitados y los clientes sin negocio usan el plan más pequeño) y su **fecha límite de respuesta**: Emprendedor, prioridad 3 y 3 días hábiles; Equipo, prioridad 2 y 2 días hábiles; Pro, prioridad 1 y 1 día hábil. Los plazos están en `src/config/pqrs.ts`. Se cuentan en días hábiles (lunes a viernes, desde el día siguiente; los festivos no se descuentan, así el plazo nunca queda más largo de lo prometido) y la fecha límite es el final de ese día (23:59:59, zona de la plataforma). **Ley 1581 de 2012**: las peticiones nunca superan 10 días hábiles y los reclamos 15 (`TOPE_LEY_1581_DIAS_HABILES`); el plazo del plan se recorta a ese tope si algún día se amplía, y se guarda en `dias_habiles`. El plan y la prioridad quedan **fijos** al radicar (cambiar de plan después no los mueve).
- Estados: `recibida` → `en_proceso` → `resuelta` → `cerrada`. Los cambia el equipo de soporte con `npm run dev:pqrs` (ver "Comandos de desarrollador"), con una respuesta de texto.

**GET `/api/v1/pqrs/mias`**: cuenta (administradora o cliente; **401** sin sesión). **200** las que radicó con su sesión, de la más reciente a la más antigua, con la misma forma de `pqrs` de arriba. Las de invitado no aparecen: se consultan con el radicado que recibió.

### Panel del superadministrador (dueño de la plataforma)

Rol aparte de `admin` y `cliente`: vive en la tabla `superadmins`, no en `usuarios`. **No se puede crear desde la app ni con el registro**: solo con `npm run dev:crear-superadmin` (ver "Comandos de desarrollador"). Ningún otro login (`/login`, `/cuentas/login`, `/auth/login`, recuperar contraseña) llega a esa cuenta.

**POST `/api/v1/superadmin/login`**: recibe `{ "correo", "clave", "codigo" }` (`codigo` = 6 dígitos de la app autenticadora, TOTP RFC 6238: SHA-1, 30 s, se acepta un paso antes y uno después).

- Responde **200** `{ "mensaje": "Autenticación exitosa", "token": "<jwt>", "expiraEnSegundos": 3600, "inactividadMinutos": 15, "superadmin": { "id", "correo" } }`. El token es de otro tipo (`tipo: "superadmin"`): solo sirve en `/api/v1/superadmin/...` y los demás endpoints lo rechazan (y al revés). Dura **1 hora** fija (no usa `JWT_EXPIRA_EN`). Se envía como `Authorization: Bearer <token>`. Las respuestas del panel llevan `Cache-Control: no-store`.
- Seguridad: cada código sirve **una sola vez** (se guarda el último paso usado); la clave del segundo paso se guarda **cifrada** (AES-256-GCM, llave derivada de `TOTP_SECRET`, un secreto propio: si lo cambias, ejecuta `npm run db:recifrar-2fa` para volver a cifrar la clave sin que nadie configure de nuevo su app autenticadora; si una clave no se puede leer, reinicia su segundo paso con `--reiniciar`); la contraseña se compara siempre con bcrypt aunque el correo no exista; límite por IP propio de esta ruta (`limitadores.loginSuperadmin`, solo fallos) y bloqueo por **cuenta + IP**: 5 fallos seguidos desde la misma IP bloquean esa pareja 15 minutos (el doble en cada bloqueo seguido, con tope), con el mismo mensaje exista o no la cuenta (`Demasiados intentos de inicio de sesión. Intenta de nuevo en unos minutos.`); así nadie puede dejar fuera al dueño desde otra conexión. `--reiniciar` sube `version_sesion` y cierra las sesiones abiertas.
- Errores: **400** `Debes enviar tu correo, tu contraseña y el código de tu app autenticadora` o `El código de la app autenticadora debe tener 6 dígitos`; **401** `Correo, contraseña o código incorrectos` (igual si falla cualquiera de los tres) o `Ese código ya se usó. Espera el siguiente código de tu app autenticadora.`; **429** `Demasiados intentos fallidos. Espera 15 minutos para volver a intentar.` o el límite por IP.
- Los demás endpoints responden **401** `Sesión no válida. Inicia sesión de nuevo.` (sin token), `Sesión vencida o no válida. Inicia sesión de nuevo.` o `Sesión cerrada por 15 minutos sin actividad. Inicia sesión de nuevo.`
- **Cierre automático por inactividad**: cada solicitud autenticada guarda `superadmins.ultima_actividad`. Si pasan **15 minutos sin ninguna**, el token deja de servir (el 401 de arriba) aunque no haya vencido su hora; hay que iniciar sesión otra vez. Lo decide el servidor, así que la app solo debe llevar al login al recibir ese 401 (`inactividadMinutos` del login sirve para mostrar un aviso).
- **POST `/api/v1/superadmin/logout`** (sin cuerpo): cierra la sesión **en el servidor**: sube `version_sesion` y borra `ultima_actividad`, así este token y cualquier otro anterior de esa cuenta dejan de servir (401 `Sesión no válida…`), aunque no hayan vencido. Responde **200** `{ "mensaje": "Sesión cerrada" }` y queda como acción `cerrar_sesion` en el registro de actividad. La app debe borrar el token al llamarlo.

Las listas se paginan con `?pagina=1&limite=25` (máximo 100) y responden `{ "total", "pagina", "limite", "datos": [...] }`.

**Estado de un negocio** (se calcula hoy, zona horaria del negocio, igual que `buscarSuscripcion`): `suspendido` (manda sobre los demás); `cancelado` (estado guardado `cancelada`: la cuenta se eliminó con `eliminarNegocio`; propio, distinto de `vencido`, aunque su `fechaFin` sea futura, que se sigue informando); `prueba` o `activo` mientras no pase su fecha de fin; `vencido` en otro caso. Un cancelado no cuenta como vencido, por vencer ni activo, ni en ingresos recurrentes. Esto solo cambia lo que ve el panel: el acceso del negocio (402/403) no cambia. Un negocio activo sin fecha de fin (anterior a los planes) no vence.

**GET `/superadmin/resumen`**: **200** `{ "totalNegocios", "enPrueba", "activos", "vencidos", "suspendidos", "cancelados", "nuevosEsteMes", "porVencerEn7Dias", "citasHoy" }`. `enPrueba + activos + vencidos + suspendidos + cancelados = totalNegocios`. `porVencerEn7Dias` = en prueba o activos con 7 días o menos. `citasHoy` = citas de hoy de todos los negocios, sin contar las canceladas.

**GET `/superadmin/negocios?buscar=&estado=&pagina=&limite=`**: `buscar` busca en el nombre o el código (sin distinguir mayúsculas); `estado` = `prueba` | `activo` | `vencido` | `suspendido` | `cancelado` | `por_vencer` (en prueba o activos con ≤ 7 días). Del más reciente al más antiguo. Cada negocio: `{ "id", "nombre", "codigoAcceso", "planEquipo": { "id", "nombre", "cupo" }, "plan": "mensual" | "anual" | null, "estado", "diasRestantes", "cupoUsado", "administradores", "empleados", "administradoresSinAtender", "municipio", "departamento", "fechaRegistro", "fechaFin", "diasDesdeFin" }` (`diasRestantes`: `null` si no tiene fecha de fin, nunca negativo). `fechaFin` (AAAA-MM-DD) es el fin real de la prueba o del plan aunque el negocio esté vencido (`suscripcion_fin` o, si no hay, el día de `trial_ends_at` en la zona del negocio; `null` sin ninguna) y `diasDesdeFin` = `fechaFin` − hoy (negativo si ya pasó: `-5` = terminó hace 5 días). Son informativos: `diasRestantes`, `suscripcion.fechaFin` y el filtro `por_vencer` siguen igual. Los tres conteos son de personas activas por rol: `administradores` = integrantes activos con rol Administrador + cuentas de administración (la de correo); `empleados` = integrantes activos con rol Empleado (el perfil de "Yo también atiendo" de la administradora no cuenta como empleado: es su misma cuenta); `administradoresSinAtender` = de esos administradores, los que no atienden clientes (la cuenta de administración cuenta aquí mientras no tenga activo "Yo también atiendo"). Por eso puede ser mayor que el tope de 2 administradores que no atienden, que solo cuenta integrantes. **400** `El estado debe ser uno de: …`.

**GET `/superadmin/negocios/:id`**: lo de la lista más `categoria`, `direccion`, `contacto: { whatsapp, whatsappUrl }` (el WhatsApp de contacto del negocio en E.164 y su enlace `https://wa.me/…`, o `null`; no es un teléfono personal de la administradora), `administradora: { nombre, correo }`, `suscripcion: { estadoGuardado, fechaPago, fechaFin, finDePrueba, diasPruebaSumados }`, `suspension: { desde, motivo } | null`, `equipo: { activos, cobrados, cupo, administradores, empleados, administradoresSinAtender }` (mismos conteos de la lista), `cifras: { clientes, servicios, productos, citas: { total, confirmadas, completadas, canceladas, esteMes, ultima }, ventas: { total, esteMes } }` y `actividadReciente` (las últimas 10 acciones del superadmin sobre ese negocio). **Solo cifras**: nunca nombres, teléfonos ni otros datos de los clientes del negocio. **404** `Negocio no encontrado`.

**GET `/superadmin/estadisticas`**: cifras agregadas para dibujar gráficos. **Solo conteos y totales de la plataforma: nada de nombres, teléfonos ni otros datos de clientes** (los negocios que vencen sí traen su nombre y código, que son del negocio). Las listas vienen completas (con ceros) para graficar sin rellenar huecos. Responde **200**:

```jsonc
{
  "negociosNuevosPorMes": [{ "mes": "2025-11", "total": 0 }, …],        // últimos 12 meses, el actual al final (por fecha de registro)
  "negociosPorEstado": [{ "estado": "prueba" | "activo" | "vencido" | "suspendido" | "cancelado", "total": 3 }, …],  // los 5, aunque sean 0
  "negociosPorPlan": [{ "plan": "emprendedor", "nombre": "Emprendedor", "total": 5, "activos": 2 }, …],         // los 3 niveles (según los profesionales cobrados de cada negocio); "activos" = estado activo
  "citasPorDia": [{ "dia": "2026-09-21", "total": 12 }, …],             // últimos 30 días hasta hoy (zona horaria del negocio), sin las canceladas
  "topDepartamentos": [{ "departamento": "SANTANDER", "total": 4 }, …], // hasta 5, más negocios primero
  "conversionPruebaAPlan": { "pruebasTerminadas": 20, "convertidos": 8, "tasaPorcentaje": 40 },
  "vencenEn7Dias": { "total": 2, "negocios": [{ "id", "nombre", "codigoAcceso", "estado", "diasRestantes", "fechaFin" }] },  // prueba o activos, hasta 50
  "ingresoMensualEstimado": { "estimado": true, "moneda": "COP", "total": 160000, "detalle": [{ "plan": "equipo", "periodo": "anual", "negocios": 2, "ingreso": 83333 }], "nota": "…" }
}
```

- `conversionPruebaAPlan`: de los negocios que **ya pagaron o cuya prueba ya terminó** (`pruebasTerminadas`; uno que sigue en su prueba aún no pudo convertirse), cuántos pagaron o están activos (`convertidos`). `tasaPorcentaje` con un decimal; `null` si aún no hay ninguno.
- `ingresoMensualEstimado`: **es una estimación, no dinero cobrado** (por eso `estimado: true`). Suma, por cada negocio en estado `activo`, el precio mensual de sus profesionales cobrados o el anual dividido en 12 (`total` = bruto), la `comisionPasarela` estimada de una transacción mensual por negocio y el `neto`. `detalle` agrupa por `profesionales` y `periodo`. No cuenta pruebas, vencidos ni suspendidos, ni activos de antes de los planes (sin periodo, no hay precio).

**GET `/superadmin/ingresos`**: ingresos **reales** de la plataforma (`estimado: false`). Suman:

- **Pasarela** (`origen = 'pasarela'` o método `wompi`): `COALESCE(monto_cobrado, precio)` (el precio de esas filas es lo pagado). Es la única a la que se le resta la **comisión estimada** de la pasarela: 2,65 % + $700 por transacción, más 19 % de IVA (`COMISION_PASARELA` en `src/config/planes.ts`), calculada por mes.
- **Pagos manuales** registrados en el panel con `metodoPago` `transferencia` o `efectivo`: su `monto_cobrado`.
- **Cortesías**: no son ingreso; solo se cuentan (`porMetodo.cortesia.cantidad`).
- **Cargos cobrados por la pasarela** (`pagado_por = 'pasarela'`: profesional pendiente de pago): ingreso real de la pasarela, con su comisión; se cuentan en `cargosPagados`, no en `activaciones`.
- **Sin clasificar** (aparte, no suman): activaciones sin método (`panel` de antes, `comando` de `dev:activar-plan`, `historico` y las `manual` del flujo retirado), al precio de lista, y los cargos proporcionales marcados como pagados por `dev:cargos` (`pagado_por = 'comando'`) o el panel. Nada prueba que se hayan cobrado. Los cargos pagados junto con una activación ya van en su precio y no se cuentan.

Un plan anual cuenta completo en el mes en que se paga. `activaciones` = activaciones cobradas (pasarela, transferencia y efectivo). `cargosPagados` = cargos cobrados por la pasarela (los demás cargos no tienen cobro probado). Los datos de los negocios activos (`profesionales`, `ingresoPromedioPorNegocio`, `negociosPorProfesionales`, `mensualVsAnual`) siguen siendo una **proyección estimada**, igual que `ingresoMensualEstimado` de `/estadisticas` (que no cambia). Solo cifras: nada de datos de clientes. Responde **200**:

```jsonc
{
  "estimado": false, "moneda": "COP",
  // Todo el historial real (total = bruto). porMetodo: monto y cantidad por método (la cortesía solo cantidad)
  "total": 188000, "bruto": 188000, "comisionPasarela": 5387, "neto": 182613, "activaciones": 4, "cargosPagados": 0,
  "porMetodo": { "pasarela": { "monto": 118000, "cantidad": 2 }, "transferencia": { "monto": 50000, "cantidad": 1 }, "efectivo": { "monto": 20000, "cantidad": 1 }, "cortesia": { "cantidad": 1 } },
  "porMes": [{ "mes": "2025-12", "bruto": 0, "comisionPasarela": 0, "neto": 0, "total": 0, "activaciones": 0, "cargosPagados": 0, "porMetodo": { … } }, …],  // últimos 12 meses, el actual al final, con ceros
  "porAnio": [{ "anio": 2026, "bruto": 188000, …misma forma… }],  // desde el primer año con cualquier movimiento hasta el actual, sin huecos
  "mejorMes": { "mes": "2026-11", "bruto": 188000, … } | null,   // por bruto real; null si no hay ingresos reales
  "mejorAnio": { "anio": 2026, "bruto": 188000, … } | null,      // con empate gana el más reciente
  "sinClasificar": {                                              // aparte: no suma a los reales
    "total": 142000, "activaciones": 4, "cargos": 1,
    "porMes": [{ "mes": "2025-12", "total": 0, "activaciones": 0, "cargos": 0 }, …],  // últimos 12 meses, mismos meses que porMes
    "nota": "Activaciones sin método de pago (…) No se sabe si se cobraron: no suman a los ingresos reales."
  },
  "profesionales": { "cobradosEnTotal": 9, "promedioPorNegocio": 3 },   // negocios activos hoy (proyección)
  "ingresoPromedioPorNegocio": { "bruto": 98000, "neto": 94000 },       // mensual estimado (el anual cuenta 1/12); null sin activos
  "negociosPorProfesionales": [{ "profesionales": 1, "nivel": "emprendedor", "negocios": 5, "activos": 2, "ingresoMensual": { "bruto": 70000, "comisionPasarela": 5000, "neto": 65000 } }, …],  // un grupo por cada número de 1 a 10 profesionales cobrados; "ingresoMensual" estimado de los activos del grupo
  "mensualVsAnual": { "mensual": 2, "anual": 1 },                       // negocios activos por periodo
  "cargosProporcionalesDelMes": { "mes": "2026-11", "pendientes": { "cantidad": 1, "total": 12000 }, "pagados": { "cantidad": 0, "total": 0 } },
  "nota": "Ingresos reales: …"
}
```

**Acciones sobre un negocio** (todas responden **200** `{ "mensaje", "negocio": { …forma de la lista… } }`, **404** `Negocio no encontrado`, y quedan en el registro de actividad; `motivo` opcional hasta 300 caracteres salvo donde se indica):

- **POST `/negocios/:id/plan`** `{ "periodo": "mensual" | "anual", "motivo"?, "metodoPago"?, "monto"?, "referenciaPago"? }`: misma regla que `dev:activar-plan` (`activarPlanEmpresa`): queda `activa` hoy; la fecha de fin cuenta desde el fin de la prueba, el fin del plan vigente u hoy; sin `planEquipo` conserva el actual. **409** si el equipo activo no cabe en el plan (`Tu equipo tiene …`) o `Este negocio está cancelado (su cuenta fue eliminada) y no se puede activar.`; **400** `El periodo debe ser "mensual" o "anual"`.
  - **Pago manual** (con `metodoPago`; origen `manual` en `activaciones_plan`): `metodoPago` = `transferencia` | `efectivo` | `cortesia` (sin distinguir mayúsculas). `transferencia` y `efectivo` exigen `monto` (número > 0, máximo dos decimales y hasta 100.000.000; **400** `Para una transferencia o un pago en efectivo, envía el monto cobrado en "monto" (mayor que 0)`); `cortesia` guarda siempre 0 e ignora el `monto` que llegue. `referenciaPago` opcional, máximo 100 caracteres, se guarda sin caracteres de control ni espacios repetidos (vacía = sin referencia). `wompi` responde **400** `Los pagos con Wompi se registran solos cuando la pasarela los confirma…` y otro método **400** `El método de pago debe ser "transferencia", "efectivo" o "cortesia"`. Ejemplo: `{ "periodo": "mensual", "metodoPago": "transferencia", "monto": 60000, "referenciaPago": "Bancolombia 123456" }` → **200** `{ "mensaje": "Plan activado", "negocio": { … } }`.
  - **Sin `metodoPago`** (panel anterior): igual que siempre, origen `panel` y precio de lista; enviar `monto` o `referenciaPago` sin método responde **400** `Envía el método de pago en "metodoPago" junto con el monto o la referencia del pago`.
  - En los dos casos guarda `registrado_por` (correo del superadmin) y el registro de actividad (`activar_plan`) trae `detalle.pago: { metodo, monto, referencia }` (`null` sin método).
- **POST `/negocios/:id/extender-prueba`** `{ "dias": 1-365, "motivo"? }`: alarga la prueba desde su fin (o desde hoy si ya había terminado). **409** `Este negocio no está en prueba gratuita. Para darle más tiempo, actívale un plan.`; **400** `Los días deben ser un número entero entre 1 y 365`.
- **POST `/negocios/:id/suspender`** `{ "motivo" }` y **POST `/negocios/:id/reactivar`** `{ "motivo" }`: el **motivo es obligatorio** (**400** `El campo "motivo" es obligatorio`). **409** `Este negocio ya está suspendido.` / `Este negocio no está suspendido.` Suspender no toca el plan ni las fechas; ver "Cuando la suscripción está vencida".

**PQRS**: **GET `/superadmin/pqrs?estado=&tipo=&pagina=&limite=`** (las sin resolver primero, ordenadas por **prioridad** (Pro antes que Equipo y Emprendedor) y por **fecha límite**; cada una trae `prioridad`, `planEquipo`, `diasHabiles` y `fechaLimite`) y **GET `/superadmin/pqrs/:radicado`** (sin distinguir mayúsculas; **404** `No existe una PQRS con ese radicado`). Forma: `{ "radicado", "tipo", "estado", "mensaje", "nombre", "contacto", "conCuenta", "respuesta", "respondidaEn", "creadaEn", "actualizadaEn" }`. **PATCH `/superadmin/pqrs/:radicado`** `{ "estado", "respuesta"? }` (respuesta hasta 2000; sin texto conserva la anterior): **200** `{ "mensaje": "PQRS actualizada", "pqrs": {…} }`. Es lo mismo que `dev:pqrs responder`.

**Registro de actividad**: **GET `/superadmin/actividad?accion=&empresaId=&desde=&hasta=&pagina=&limite=`** (`desde` y `hasta` AAAA-MM-DD, zona horaria del negocio), de la más reciente a la más antigua: `{ "id", "superadmin": "correo", "accion", "negocio": { "id", "codigoAcceso", "nombre" } | null, "referencia", "detalle", "motivo", "fecha" }`. Acciones: `inicio_sesion` (con la IP en `detalle`), `cerrar_sesion`, `activar_plan`, `extender_prueba`, `suspender`, `reactivar` y `responder_pqrs` (`referencia` = radicado) y `consultar_uso`. Las consultas no se registran, salvo las de uso mensual (`consultar_uso`). No hay endpoint para editarlo ni borrarlo, y la base rechaza `UPDATE`, `DELETE` y `TRUNCATE` (migración 016). El nombre y el código del negocio quedan copiados tal como estaban en ese momento.

### Uso mensual por negocio (`/api/v1/superadmin/uso`)

Para decidir precios con datos: un resumen por negocio y mes (tabla `uso_mensual`, migración 040). Es solo lectura y agregados; no toca cobros, planes ni tarifas. **Ninguna respuesta trae nombres ni teléfonos de clientes**, solo cifras por negocio (el nombre de un profesional es del equipo). Código en `src/modules/uso/`.

- **Qué guarda cada fila** (negocio + mes, el mes en la zona horaria del negocio): `citas_creadas` (por `created_at`), `citas_panel` (la cita tiene la autorización registrada por el negocio, canal `registro_negocio`), `citas_cliente` (el resto: reservas de invitados y de cuentas), `citas_completadas` (por `completada_en`), `clientes_nuevos` (por `created_at` del cliente) y la foto del equipo: `admins`, `empleados` y `profesionales_cobrados` (mismas definiciones que la lista de negocios del superadmin).
- **Tarea diaria**: la tarea programada de `recordatorios.ts` (cada 15 minutos) llama a `actualizarUsoMensual` (`uso.tarea.ts`), que solo corre si no hay una foto del equipo de las últimas 20 horas (`equipo_medido_en`). Recalcula citas y clientes del mes en curso y del anterior (así lo que pasó después de la última vuelta del mes queda contado) y toma la foto del equipo del mes en curso. Es un upsert (`ON CONFLICT (empresa_id, mes) DO UPDATE`): repetirla no duplica filas. Un fallo solo queda en el log (`uso_mensual_fallo`) y no afecta a los recordatorios.
- **Meses pasados**: `npm run uso:reconstruir` (`src/db/reconstruirUso.ts`, pide confirmación y queda en la actividad como `cmd_reconstruir_uso`) recalcula las citas y los clientes de los meses pasados desde el registro de cada negocio. **Nunca se ejecuta solo** (ni el arranque ni las migraciones). Las cifras del equipo de esos meses **no se reconstruyen**: quedan en `NULL` (no se sabe cómo era el equipo); empiezan desde que corre la tarea diaria.
- **Último acceso**: `barberos.ultimo_acceso_en` y `usuarios.ultimo_acceso_en` se actualizan al iniciar sesión con éxito (`/login`, `/auth/login` y `/cuentas/login`), como máximo una vez cada 6 horas por cuenta (`registrarUltimoAcceso`, `ultimoAcceso.ts`). Solo el instante: no se guarda IP ni ningún otro dato. Si la escritura falla, la persona entra igual (queda `ultimo_acceso_fallo` en el log). Las respuestas traen el más reciente de las cuentas del negocio (`ultimoAcceso`).
- **GET `/superadmin/uso`**: filtros `mes` (`AAAA-MM`, por defecto el mes en curso de la plataforma), `nivel` (`emprendedor` | `equipo` | `pro`), `estado` (los de `/superadmin/negocios`), `orden` (`citas` por defecto, `citas_panel`, `citas_cliente`, `clientes_nuevos`, `profesionales`, `ultimo_acceso`, `nombre`), `pagina` y `limite` (máx. 100). Lista los negocios que tienen fila en ese mes. **200** `{ "mes", "total", "pagina", "limite", "datos": [{ "negocio": { "id", "nombre", "codigoAcceso", "nivel": { "id", "nombre" }, "estado" }, "mes", "admins", "empleados", "profesionalesCobrados", "citasCreadas", "citasPanel", "citasCliente", "citasCompletadas", "clientesNuevos", "porProfesional": [{ "barberoId", "nombre", "citas" }], "profesionalesCobradosSinCitas30d", "ultimoAcceso", "actualizadoEn", "zonaHoraria" }] }`. `porProfesional` = citas creadas en ese mes por profesional (calculadas al consultar). `profesionalesCobradosSinCitas30d` = profesionales activos que atienden clientes sin ninguna cita (sin contar canceladas) con fecha en los últimos 30 días, hoy incluido, en la zona del negocio (se calcula al consultar, no depende de `mes`). **400** con el mensaje del filtro si `mes`, `nivel`, `estado`, `orden` o la página son inválidos.
- **GET `/superadmin/uso/:id`**: serie mensual del negocio. `desde` y `hasta` en `AAAA-MM` (por defecto los últimos 12 meses hasta el mes en curso del negocio; máximo 60 meses; **400** si `desde` es posterior a `hasta`). **200** `{ "negocio", "desde", "hasta", "zonaHoraria", "profesionalesCobradosSinCitas30d", "ultimoAcceso", "serie": [{ …cifras del mes, "porProfesional", "equipoMedidoEn", "actualizadoEn" }] }`, del mes más antiguo al más reciente (solo los meses que tienen fila). **404** `Negocio no encontrado`.
- **Actividad**: a diferencia de las demás consultas, estas dos quedan en `actividad_superadmin` como `consultar_uso` (con los filtros y, en la serie, el negocio), por pedido expreso. Sin datos de clientes.
- Pruebas: `test/usoMensual.test.ts` (cifras exactas, cambio de mes con zona horaria, repetir sin duplicar, sin datos de clientes y solo superadmin); los dos GET también están en el barrido de `test/privacidadTelefonos.test.ts`.

### Eliminar la cuenta (Ley 1581 de 2012)

**POST `/api/v1/cuentas/eliminar`**: una administradora o un cliente con cuenta elimina su cuenta y sus datos personales. Requiere su sesión (`Authorization: Bearer <token>`) y confirmar con la contraseña. Los intentos con contraseña errónea cuentan en el límite de login.

- Recibe `{ "clave": "…", "eliminarNegocio": false }` (`eliminarNegocio` es opcional y solo importa para una administradora; ver abajo).
- Responde **200** `{ "mensaje": "Tu cuenta y tus datos personales fueron eliminados." }`. El token deja de servir de inmediato (401). Todo ocurre en una transacción.
- Errores: **400** `Envía tu contraseña para confirmar`; **401** `La contraseña no es correcta` o sesión no válida; **409** (solo administradora) `Eres la única persona que administra este negocio. Agrega primero a otro administrador en Equipo, o envía "eliminarNegocio": true para cerrar también el negocio.`; **429**.
- **Qué se borra**: la fila de la cuenta completa (correo, usuario, teléfono, nombre y contraseña) y con ella sus negocios guardados y códigos de recuperación, sus celulares registrados y sus notificaciones. La prueba de autorizaciones de la cuenta se **conserva** (es de solo inserción y evidencia legal, sin llaves foráneas).
- **Qué se conserva, sin datos personales**: las citas y la cartera (la cita deja de apuntar a la cuenta). En cada negocio, el registro del cliente con ese teléfono queda como `Cliente eliminado` con un teléfono de relleno único que no es un número, y el nombre escrito en sus citas del panel (`citas.cliente_nombre`) se borra. Las PQRS de la cuenta se conservan (son un registro de atención) con nombre y contacto `Cuenta eliminada`.
- **Qué se conserva a propósito**: la lista negra de cada negocio (nombre y teléfono; es un registro del negocio, y borrarla permitiría eludirla con una cuenta nueva) y la prueba de las autorizaciones dadas como invitado, que se guardan por teléfono (evidencia legal). El mensaje de una PQRS no se edita.
- **Administradora**: si el negocio tiene otra persona que lo administre (un integrante activo con rol Administrador u otra cuenta admin), solo se elimina su cuenta y el negocio sigue (su perfil de profesional, si lo tenía, queda anónimo —`Profesional eliminado`, sin foto, celulares ni notificaciones— y `nombre_administradora` pasa a `Cuenta eliminada`). Si es la única, responde 409 salvo que envíe `"eliminarNegocio": true`: entonces el negocio queda `cancelada` (nadie del equipo entra y no recibe reservas), todo el equipo (también quien ya había salido) queda anónimo —nombre `Profesional eliminado`, sin usuario, contraseña, especialidad ni foto—, sus fotos se borran del servidor, y se borran sus celulares y notificaciones; `nombre_administradora` pasa a `Cuenta eliminada`, los clientes del negocio se anonimizan (también el nombre escrito en sus citas, `citas.cliente_nombre`) y su lista negra se borra. Las citas y la cartera quedan guardadas, a nombre de `Profesional eliminado` y `Cliente eliminado`. No se borra el negocio ni su foto. Cuando se borra la cuenta de un cliente, el nombre que aparece en notificaciones antiguas del personal se reemplaza por `Cliente eliminado`.

### Teléfonos (formato E.164)

- Todos los teléfonos que recibe el backend (reservas `POST /citas`, citas del panel `POST /citas/panel`, WhatsApp del negocio y cuentas de cliente `POST /cuentas/registro/cliente`) se validan y normalizan con **libphonenumber-js** (`src/shared/telefonos.ts`) y se guardan en **E.164** (`+573162781393`, máx. 16 caracteres). Excepción en `POST /citas`: si la sesión es de una cuenta de cliente que ya tiene un celular E.164 válido, se usa ese y el teléfono del cuerpo no se normaliza ni se valida (uno inválido en el cuerpo no da 400); para invitados y cuentas sin un E.164 válido sí se valida (y sale el 400 de abajo). El equipo no tiene teléfono.
- Se acepta el número como lo escriba la persona: con espacios o guiones, con `+` y código de país (`+57 316 278 1393`), con el indicativo pegado (`573162781393`) o sin código de país; **sin código de país se usa `indicativo`; si no llega, el del país del negocio cuando hay uno de contexto (citas y WhatsApp del negocio: `empresas.pais`, CO → 57, VE → 58, `indicativoDePais` en `src/shared/telefonos.ts`) y Colombia (57) donde no lo hay (registro de cliente)**. En Venezuela también se acepta el 0 inicial (`0414 123 4567` → `+584141234567`). Un número con `+` nunca cambia. Con el indicativo 58 de un negocio venezolano, un número pegado como `573162781393` no se reconoce como colombiano (se toma como número venezolano y sale inválido); para un número de otro país hace falta el `+` o enviar su `indicativo` explícito. El `indicativo` que se guarda y se devuelve es el del número. En las citas la conversión se hace en el servicio (necesita el país del negocio), no en el esquema zod.
- Inválido → **400** `Número de teléfono no válido`
- Unicidad: único **por negocio** en los clientes de cada empresa y **único global** entre las cuentas de cliente (**409** con el mensaje genérico de cuenta repetida). En las demás tablas no es único global.
- Los teléfonos guardados antes de la migración 011 que no se pudieron convertir siguen en la base con solo sus dígitos (no empiezan con `+`); ver la migración 011 en "Base de datos y entorno".

### Cuenta del cliente (`/api/v1/mi-cuenta`)

Solo con el token de una cuenta de cliente (`/api/v1/login` o `/cuentas/login`). Otro token responde **403** `Esta función es solo para clientes con cuenta.` (cuenta admin) o **401** (personal, sin token o vencido).

Forma de un negocio guardado: `{ "id", "nombre", "codigoAcceso", "categoria", "direccion", "departamento", "ciudad", "logoUrl", "fotoUrl", "recibiendoReservas": true, "guardadoEn": "<fecha ISO>" }`. Se guarda el negocio, no el código: si el negocio cambia su código, sigue en la lista con el nuevo.

- **GET `/mi-cuenta/negocios`**: **200** negocios guardados, del más reciente al más antiguo.
- **POST `/mi-cuenta/negocios`**: recibe `{ "codigo": "central10" }`. **201** `{ "mensaje": "Negocio guardado", "negocio": { … } }` (si ya estaba, responde igual). Errores: **400** `Envía el código del negocio en "codigo"` o el mensaje del código inválido; **404** `Establecimiento no encontrado`; **429** (mismo límite que `/empresas/validar/:codigo`).
- **DELETE `/mi-cuenta/negocios/:id`** (`:id` = `id` del negocio): **200** `{ "mensaje": "Negocio quitado de tu lista" }`. **404** `Ese negocio no está en tu lista`.
- **GET `/mi-cuenta/citas`**: **200** citas que reservó con su sesión, de la más reciente a la más antigua: `[{ "id", "empresaId", "negocio", "codigoAcceso", "servicio", "barberoId", "barberoNombre", "fecha": "2026-10-21", "hora": "10:00 AM", "duracionMin": 30, "precio": 25000, "estado": "CONFIRMADA" }]`. Las reservas como invitado no aparecen.
- **PATCH `/mi-cuenta/citas/:id/cancelar`**: el cliente cancela una cita **suya** (reservada con su sesión) que sigue `CONFIRMADA` y empieza con al menos la anticipación mínima del negocio (zona horaria del negocio; ver "Política de cancelación y reprogramación", que añade el **409** de anticipación). **200** `{ "mensaje": "Cita cancelada", "estado": "CANCELADA", "canceladaEn": "<fecha ISO>" }`. **409** `No se pudo cancelar: la cita no existe, no es tuya, ya fue atendida o cancelada, o ya empezó.`; **400** `Identificador de cita inválido`. No se llena `cancelada_por` (la agenda no muestra quién canceló). Avisa por push al profesional y a los administradores (ver "Notificaciones push").

### Notificaciones push (Expo Push)

Los avisos salen por **Expo Push** (`src/shared/push.ts`, interfaz `EnviadorPush`; `crearApp` puede recibir otro en `push`). En `NODE_ENV=test` no se envía nada. La app obtiene el token con `expo-notifications` (`ExponentPushToken[…]`).

**PUT `/api/v1/dispositivos`** (sesión del personal, de la administradora o de un cliente con cuenta): recibe `{ "token": "ExponentPushToken[xxxx]", "plataforma": "ios" | "android" | "web" }` (`plataforma` opcional). **200** `{ "mensaje": "Dispositivo registrado" }`. Se llama después de iniciar sesión y cuando Expo cambie el token. El dueño sale de la sesión. Un token es de una sola persona: si otra inicia sesión en ese celular y lo registra, pasa a ser suyo. Errores: **400** `Envía el token del dispositivo en "token"`, `El token del dispositivo no es válido`, `La plataforma debe ser "ios", "android" o "web"`; **401** sin sesión válida.

**DELETE `/api/v1/dispositivos`**: recibe `{ "token": "…" }` y borra ese token **solo si es de quien lo pide**. Se llama al cerrar sesión, antes de descartar el token de la sesión. **200** `{ "mensaje": "Dispositivo eliminado" }` (igual si no existía). Al eliminar una cuenta se borran sus tokens; un integrante eliminado del equipo deja de recibir avisos.

### Centro de notificaciones (dentro de la app)

Cada aviso de abajo, además de la push, se **guarda** en `notificaciones` para quien lo recibe (administradoras, integrantes del equipo y clientes con cuenta). Los endpoints sirven a cualquier sesión y cada quien ve solo las suyas (el dueño sale de la sesión; **401** sin sesión válida):

- **GET `/api/v1/notificaciones?soloNoLeidas=false&pagina=1&limite=25`** (límite máximo 100): **200** `{ "total", "noLeidas", "pagina", "limite", "datos": [{ "id", "tipo", "titulo", "texto", "citaId", "leida", "leidaEn", "creadaEn" }] }`, de la más reciente a la más antigua. `total` cuenta solo las no leídas si `soloNoLeidas=true`; `noLeidas` siempre es el total sin leer. `tipo` es el mismo `data.tipo` de la push; `citaId` es `null` si la cita se borró.
- **GET `/api/v1/notificaciones/no-leidas`**: **200** `{ "noLeidas": 3 }`.
- **PATCH `/api/v1/notificaciones/:id/leida`**: **200** con la notificación (si ya estaba leída conserva su fecha). **404** `Notificación no encontrada` (no existe o es de otra persona).
- **PATCH `/api/v1/notificaciones/leidas`**: marca todas las suyas como leídas (nunca las de otra persona); responde con cuántas marcó, `0` si no tenía pendientes. **200** `{ "mensaje": "Notificaciones marcadas como leídas", "marcadas": 2 }`.

Guardar la notificación y enviar la push son pasos independientes: sin token de dispositivo solo queda la notificación interna, y si cualquiera de los dos falla (`push_fallo` en el log) la reserva o la cancelación no se afectan.

**Qué se avisa y a quién** (`data.tipo` y `data.citaId` permiten a la app abrir la cita):

| Evento | Quién lo recibe | `data.tipo` |
| --- | --- | --- |
| Cita nueva (invitado o cliente con cuenta) | El profesional de la cita y los administradores del negocio (integrantes con rol Administrador y cuentas admin) | `cita_nueva` |
| El cliente cancela su cita (`PATCH /mi-cuenta/citas/:id/cancelar`) | El profesional y los administradores | `cita_cancelada_por_cliente` |
| El cliente reprograma su cita (`PATCH /mi-cuenta/citas/:id/reprogramar`) | El profesional y los administradores | `cita_reprogramada` |
| El negocio cancela (`PATCH /citas/:id/cancelar`) | El cliente, solo si reservó con su cuenta | `cita_cancelada` |
| Recordatorio de 24 h | El cliente con cuenta | `recordatorio` |
| Recordatorio de 2 h | El cliente con cuenta | `recordatorio_2h` |
| El negocio agenda la cita desde el panel (`POST /citas/panel`) | El cliente, solo si tiene cuenta (además del `cita_nueva` al profesional y los administradores) | `cita_creada_por_negocio` |
| Día 10, día 14 y al vencer la prueba gratuita | Los administradores del negocio | `prueba_resumen` |

- **Un fallo de envío nunca afecta la reserva ni la cancelación**: el aviso se dispara después de guardar y sin esperarlo, y cualquier error solo queda en el log (`push_fallo`, `push_expo_fallo`). Quien no tenga tokens registrados no recibe la push (la notificación interna sí queda).
- **Textos sin nombres (B-5)**: la push pasa por Expo (un tercero), así que el texto no lleva el nombre del cliente («Nueva reserva de Corte para el 22/10/2026 a las 10:00 AM», «Un cliente canceló…»); la notificación guardada en la app tampoco. `data.citaId` permite abrir la cita completa.
- **Celulares que vencen (B-5)**: un token que no se registra de nuevo (`PUT /dispositivos` actualiza `actualizado_en`) en 60 días deja de recibir avisos y la tarea programada lo borra. Cerrar sesión con `POST /logout` también borra los celulares de esa persona.
- **Tokens inválidos**: si Expo responde `DeviceNotRegistered`, el token se borra de `dispositivos_push`. No se consultan los recibos de Expo (solo la respuesta inmediata).
- **Recordatorio de 2 h**: igual que el de 24 h, pero para las citas `CONFIRMADA` de clientes con cuenta que empiezan dentro de **1 a 2 horas** (zona horaria del negocio); notificación interna y push (`recordatorio_2h`, «Tu cita es en 2 horas»). Se marca en `citas.recordatorio_2h_enviado_en` en el mismo paso en que se elige, así que no se envía dos veces; una cita reservada con menos de 2 h de anticipación no lo recibe. Reprogramar una cita vuelve a habilitar los dos recordatorios. Es independiente del de 24 h.
- **Avisos de la prueba gratuita** (`enviarAvisosPrueba`, misma tarea de cada 15 minutos): a los **administradores** de un negocio en prueba (integrantes admin y cuentas admin), el **día 10**, el **día 14** desde su registro (días contados en la zona del negocio) y **al vencer la prueba** (`avisos_prueba.dia` = 15) llega una notificación interna y push (`prueba_resumen`) con un resumen de lo logrado (citas gestionadas —no canceladas— y ventas de las citas completadas), los días que le quedan y la invitación a activar un plan (al vencer: que terminó y que active un plan). No se envía si el negocio ya tiene un plan activo o está suspendido. Cada aviso se envía **una sola vez** (clave `(empresa_id, dia)` en `avisos_prueba`, reclamada con `ON CONFLICT DO NOTHING`); el del día 10 vale hasta el día 13, el del 14 hasta que termine la prueba y el de vencimiento hasta 3 días después (una prueba que venció hace más no recibe un aviso tardío), así un servidor apagado ese día no lo pierde.
- **Correos de la prueba gratuita**: junto con cada aviso se envía un **correo** a las cuentas de administración del negocio (el equipo no tiene correo) con el mismo texto y, si `URL_PAGOS` está definida, la línea `Activa tu plan aquí: <URL_PAGOS>` (la dirección tal cual, sin referencia de orden). Sale por Resend si `RESEND_API_KEY` está definida; si no, en desarrollo el correo se imprime en la consola del backend (`crearEnviadorConsola`) y en producción solo queda `correo_sin_proveedor` en el log (ver "Recuperar contraseña"). **Las notificaciones dentro de la app y las push nunca llevan enlaces ni hablan de precios del plan.** Un fallo del correo solo queda en el log (`push_fallo`) y no impide la notificación de la app. `crearServicioNotificaciones` recibe `correo` y `urlPagos` (los pasan `app.ts` y `server.ts`).
- **Recordatorios** (`modules/notificaciones/recordatorios.ts`): una tarea que arranca `server.ts` (no `crearApp`, así las pruebas no la inician) y corre al arrancar y luego **cada 15 minutos**. Recuerda (24 h) las citas `CONFIRMADA` de clientes con cuenta que empiezan dentro de **23 a 24 horas** (zona horaria del negocio). Una cita reservada con menos de 24 h de anticipación no recibe recordatorio. Cada cita se marca en `citas.recordatorio_enviado_en` en el mismo paso en que se elige (con bloqueo de filas), así que **no se envía dos veces** aunque haya varias instancias o dos vueltas se crucen; si el envío falla, ese recordatorio no se reintenta. Los invitados no reciben recordatorio (no tienen dispositivo).

### Autorización de tratamiento de datos (Ley 1581 de 2012)

- El registro de empresa, el registro de cliente y la reserva como invitado exigen `"aceptaPoliticaDatos": true` y `"aceptaTerminos": true`; si no, **400** `Debes aceptar la Política de Tratamiento de Datos y los Términos y Condiciones`. Un cliente con cuenta solo acepta de nuevo cuando se publica una versión nueva (ver "Reservas").
- La app muestra los textos vigentes con **GET `/api/v1/legal/politica-datos`**, **GET `/api/v1/legal/terminos`** y **GET `/api/v1/legal/aviso-privacidad`** (públicos; el aviso es el texto corto que va junto a la casilla): **200** `{ "tipo": "politica_datos" | "terminos" | "aviso_privacidad", "version": "1.1", "vigenteDesde": "2026-11-10" | null, "titulo", "contenido": "<markdown>", "publicadoEn": "<fecha ISO>" }`. La casilla sigue siendo una sola: política y términos (el aviso no guarda versión aceptada).
- **Los textos vigentes son la versión 1.1 (migración 036)**, tomados de `docs/legal/agendality_documentos_legales_v1.1.md`. `contenido` es markdown: secciones con `###`, listas con `*`, tablas con `|`, una cita con `>` (aviso) y texto con comillas invertidas. El título va aparte, en `titulo` (en la 1.0 iba también como `#` al inicio del contenido), y la versión y la fecha en `version` y `vigenteDesde` (AAAA-MM-DD; `null` si la versión no tiene fecha, como las anteriores a la 1.1).
- **Auditoría** (`auditoria_autorizaciones`, migración 023): una fila por cada aceptación, siempre nueva. Guarda quién (`usuario_id` de la cuenta, `barbero_id` si es del equipo, o `telefono` + `indicativo` si es un invitado; sin llaves foráneas), `empresa_id` y `cita_id` cuando aplica, `canal` (`registro_empresa`, `registro_cliente`, `reserva_invitado`, `nueva_version` o `registro_negocio`, esta última cuando el negocio registra la autorización al crear una cita desde el panel), `version_politica` y `version_terminos` aceptadas, `ip`, `user_agent` y `aceptado_en` (guardado en UTC; la API lo devuelve en ISO 8601 con la zona de Colombia, `2026-10-22T09:30:00.000-05:00`). Se acepta siempre la política y los términos juntos. Una reserva de un cliente con cuenta que acepta una versión nueva usa el canal `nueva_version`.
- **IP y User-Agent**: se leen **solo de la petición** en el servidor (`contextoDe` en `src/modules/legal/legal.ts`), nunca del cuerpo que envía la app. Por defecto (`TRUST_PROXY=0`) la IP es la de la conexión directa y se ignoran `X-Forwarded-For` y `CF-Connecting-IP`, porque cualquiera puede escribirlos. Si `TRUST_PROXY` es mayor que 0 (hay proxies de confianza delante), se usa la IP que Express saca de `X-Forwarded-For` contando esos proxies; `CF-Connecting-IP` solo se acepta si además `DETRAS_DE_CLOUDFLARE=true` y es una IP válida. La lectura está en `src/shared/http/ip.ts` (la usan también los límites). Qué valor usar según el hosting: `docs/despliegue/trust-proxy.md`. El User-Agent se recorta a 500 caracteres.
- **Solo inserción**: un trigger (`auditoria_autorizaciones_sin_cambios`, y otro para `TRUNCATE`) rechaza cualquier cambio o borrado. Revocar permisos (`REVOKE UPDATE, DELETE`) no bastaría mientras la app se conecte como `postgres`: es superusuario, dueño de la tabla y se salta los permisos; el trigger, en cambio, corre siempre (solo lo evita quien lo desactive o lo elimine con `ALTER TABLE`/`DROP TRIGGER`, algo que queda en los registros de la base). Lo ideal en producción es además conectar la app con un usuario sin ese poder. Por eso la auditoría no tiene llaves foráneas con `ON DELETE`: borrar una cuenta o un negocio no borra la prueba (se conserva a propósito, como evidencia legal).
- **GET `/api/v1/legal/estado`** (cualquier sesión; **401** sin sesión válida): **200** `{ "vigente": false, "versionPolitica": "1.1", "versionTerminos": "1.1", "ultimaAceptacion": { "canal", "versionPolitica", "versionTerminos", "aceptadoEn" } | null }`. `vigente` es `true` si su última aceptación es de las dos versiones vigentes. Un integrante del equipo sin ninguna aceptación recibe `vigente: false`.
- **POST `/api/v1/legal/aceptar`** (cualquier sesión): recibe `{ "aceptaPoliticaDatos": true, "aceptaTerminos": true }` (**400** `Debes aceptar la Política de Tratamiento de Datos y los Términos y Condiciones` si falta alguno). Guarda una fila nueva con canal `nueva_version` y responde **201** `{ "mensaje": "Aceptación registrada", …mismo cuerpo que /estado }`. Si ya tenía aceptadas las versiones vigentes no agrega otra fila: **200** `{ "mensaje": "Ya aceptaste las versiones vigentes", … }`.

## Autenticación y roles

- Personal: login con `usuario` + `clave` contra `barberos` activos (bcrypt, costo 12). El token lleva `sub` (id del barbero) y `empresaId`. `requerirSesion` **lee `es_admin` de la base en cada solicitud**, así que un cambio de rol aplica de inmediato; `requerirAdmin` exige admin. Un barbero eliminado (`activo = false`) pierde la sesión. Rol en la API: `es_admin` true = `"admin"`, false = `"empleado"`.
- `requerirSesion` también acepta el token de una cuenta `admin`: la sesión queda con `usuarioId`, `barberoId: null`, la empresa de la cuenta y `esAdmin: true` (`src/modules/auth/auth.servicio.ts`). Si la cuenta completó o canceló una cita, queda en `citas.completada_por_usuario` / `cancelada_por_usuario` (migración 005). `crearPermisos` (`src/modules/auth/permisos.ts`) arma las guardias `personal` y `admin` de los módulos de gestión; ambas exigen suscripción vigente. `adminAunVencida` es solo administrador sin exigirla (hoy: cancelar la invitación de un profesional pendiente).
- Login único (`POST /api/v1/login`, `src/modules/auth/acceso.ts`): con `@` busca la cuenta (admin o cliente) por correo; sin `@`, primero la cuenta por `usuarios.usuario` y si no existe, el personal por `barberos.usuario`. Firma el mismo token que el login de antes de cada tipo, así que las guardias no cambian. Hace siempre una comparación bcrypt, para que el tiempo no revele qué correos o usuarios existen.
- Usuario de la administradora (`usuarios.usuario`, migración 007): obligatorio para `rol = admin`, `null` en clientes, único sin distinguir mayúsculas. El trigger `verificar_usuario_login_unico` (corregido en la 008) impide que coincida con un barbero activo y al revés. A las administradoras que ya existían se les creó a partir de su correo (lo que va antes de la @; si se repetía, con un número al final).
- Cuentas: login con `correo` + `clave` contra `usuarios` (bcrypt, costo 12). El token lleva `sub` (id del usuario), `tipo: "cuenta"` y `ver` (la `version_sesion` de la cuenta al firmarlo; los tokens de antes de la migración 013 cuentan como 0). Las guardias responden 401 a un token cuya versión ya no coincide: así, cambiar la contraseña cierra todas las sesiones abiertas. `requerirCuenta` **lee `rol` y `empresa_id` de la base en cada solicitud**; `requerirAdminEmpresa` exige `rol = admin` con empresa (`src/modules/cuentas/cuentas.guardias.ts`).
- Los tokens son JWT HS256 y duran `JWT_EXPIRA_EN`.
- Superadmin (`src/modules/superadmin/`): tabla `superadmins`, token propio (`tipo: "superadmin"`, 1 hora, con `ver` = `version_sesion`) que las demás guardias rechazan. La guardia lee la cuenta de la base en cada solicitud. Detalle en "Panel del superadministrador".
- Cuentas de cliente: `rol = cliente`, sin empresa, con `nombre`, `telefono`, `indicativo` y correo o usuario (los dos opcionales, al menos uno). `cuentas.clienteDeToken` reconoce su token en `POST /citas`; `requerirCuenta` + `requerirCliente` protegen `/mi-cuenta`.
- Suscripción (`src/modules/empresas/suscripcion.ts`, `buscarSuscripcion` en `empresas.repositorio.ts`): el estado se **calcula** en cada consulta con la fecha en la zona del negocio, sin tareas programadas. Fin = día de `trial_ends_at` (prueba) o `suscripcion_fin` (plan); habilitada si el estado guardado es `trial` o `activa` y el fin es posterior a hoy (o `activa` sin fin, empresas de antes de los planes, que quedaron `activa`). `requerirSuscripcionVigente` va después de la guardia de sesión en los endpoints de gestión, agenda y citas, y responde 402 (mensaje de negocio inactivo a los empleados). Mi negocio y `/suscripcion` no la llevan.

### Límites, bloqueos y sesiones (auditoría, tanda 3)

- **Un límite por ruta (M-1)**: cada ruta de inicio de sesión tiene su propio contador por IP, que solo cuenta los fallos: `POST /login` (`loginUnico`), `/auth/login` (`loginPersonal`), `/cuentas/login` (`loginCuentas`), `/cuentas/eliminar` (`eliminarCuenta`, la contraseña errónea cuenta) y `/superadmin/login` (`loginSuperadmin`). Los topes están en `LIMITES_POR_DEFECTO` (`src/shared/http/limitadores.ts`); los de IP son altos porque una red móvil comparte IP. **429** `Demasiados intentos de inicio de sesión. Intenta de nuevo en unos minutos.`
- **Contador por cuenta en la base de datos (M-1)**: tabla `intentos_login` (`src/modules/auth/intentos.ts`). Cada 401 de un login suma un fallo a esa cuenta (clave = hash del correo o usuario en minúsculas, igual por todas las rutas, y también para identificadores que no existen: la respuesta no revela qué cuentas hay). Con 10 fallos seguidos en 15 minutos la cuenta se bloquea 15 minutos; cada bloqueo seguido dura el doble (tope 4 horas). Mientras está bloqueada se rechaza **también la contraseña correcta**; un inicio de sesión correcto reinicia el contador (si ese borrado falla, la persona entra igual y el fallo queda en el registro como `intentos_login_fallo`; antes de dejarla entrar se revisa otra vez el bloqueo, por si intentos simultáneos lo activaron; si esa revisión falla, no entra y responde 429 en lugar de 500). Cada fallo se suma con una sola sentencia SQL atómica (`INSERT … ON CONFLICT DO UPDATE`), así que varios fallos a la vez se cuentan todos y producen un solo bloqueo; las filas sin actividad por un día se borran aparte (`purgar`, saltando las filas en uso). Quien olvidó su contraseña la recupera por correo, y al restablecerla con el código se reinician los contadores de esa cuenta (por correo, por usuario y el de eliminar la cuenta). Sobrevive a un reinicio y vale para varias instancias. Cada fallo queda en el registro del servidor (`login_fallido`: ruta, IP y un hash corto de la cuenta; nunca la contraseña ni el usuario).
- **Sesiones y cierre en el servidor (M-4)**: los tokens del personal llevan `ver` (= `barberos.version_sesion`), igual que los de las cuentas. **POST `/api/v1/logout`** (cualquier sesión; **401** sin sesión válida) sube esa versión: este token y todos los anteriores de esa persona, también los de otros celulares, dejan de servir aunque no hayan vencido, y se borran sus celulares de notificaciones. **200** `{ "mensaje": "Sesión cerrada" }`. Cambiar la contraseña de un integrante también cierra sus sesiones y borra los tokens de notificaciones de sus celulares (ver `PATCH /equipo/:id`). Los tokens de acceso siguen durando `JWT_EXPIRA_EN`; los refresh tokens se dejan para cuando se publique la app.
- **Registro (B-2)**: `limitadores.registro` no cuenta las solicitudes rechazadas por validación (400); sí cuenta los registros creados y los rechazados por datos repetidos (409).
- **CORS (M-8)**: permite `GET`, `POST`, `PUT`, `PATCH` y `DELETE` desde los orígenes de `CORS_ORIGINS`.
- **Registro de errores (B-7)**: lo que va entre comillas en un mensaje de error (ej. el valor que causó un fallo de PostgreSQL) se reemplaza por `"…"` antes de escribirlo, y de un error de la base solo se guardan `codigoPg`, `tabla`, `columna` y `restriccion` (nunca `detail`). Ver `src/shared/registro.ts`.

## Reglas de seguridad (auditoría previa)

- Negocio, usuario y rol salen **de la sesión**, nunca del cuerpo ni de la URL.
- Toda entrada se valida con zod en la capa de rutas (`parsear`); el cuerpo JSON tiene un límite de 10 kb.
- SQL siempre parametrizado (`$1`, `$2`…). Nunca concatenes valores del usuario.
- Las consultas usan listas explícitas de columnas: nada de `SELECT *`, para no filtrar `password_hash`, datos de clientes ni columnas nuevas.
- Errores siempre como `{ "error": "mensaje" }`, sin pila ni SQL; el detalle queda solo en el log del servidor (`shared/http/manejadorErrores.ts`).
- Integridad en la base: llaves foráneas compuestas `(empresa_id, …)` aíslan negocios; `citas_sin_solapamiento` impide dobles reservas (la API responde 409); CHECK en estados, horarios y precios.
- Límites por IP (cada ruta de login con el suyo, código de negocio, reservas, registro, recuperar contraseña, general), por cuenta en la base de datos (inicios de sesión) y por correo (pedir códigos de recuperación), `helmet` y CORS con lista de orígenes. Ver "Límites, bloqueos y sesiones".
- Prueba cada regla nueva con un test de integración en `test/`.

## Hallazgos de revisión pospuestos

De la revisión de CodeRabbit del PR #23; se retoman después de publicar. El texto exacto de cada uno está en esa revisión.

- `src/modules/equipo/equipo.repositorio.ts`: hallazgos de la revisión sobre las consultas de pendientes de pago, sin atender todavía.
- `src/modules/equipo/equipo.servicio.ts`: hallazgos de la revisión sobre reintentar, cancelar y cambiar la atención pendiente, sin atender todavía.
- `src/modules/empresas/cobro.ts` (`activarProfesionalPagado`): al renovar con un pendiente sin pagar, su cargo se cobra con los días y la tarifa del periodo viejo (ver "Punto abierto: renovar con un pendiente sin pagar").
- Menores restantes de la misma revisión (los no arreglados en la tanda de diciembre de 2026): revisar la lista en el PR #23.
