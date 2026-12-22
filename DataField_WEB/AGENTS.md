# AGENTS.md

Guia para trabajar en este repositorio.

## Objetivo actual

Plataforma de formularios dinamicos y recoleccion de datos para ULEAM, inspirada en KoboToolbox / Google Forms. Incluye una app web (Angular) y una app movil PWA (Angular + Dexie/IndexedDB) para recoleccion offline.

## Estructura

- `backend/`: Laravel 12 API (PHP 8.4).
- `frontend/`: Angular 21 SPA web (Frontend activo). Paquete: Bun 1.2.18.
- `DataField_MOVIL/kobo-mobile/`: Angular 21 app movil PWA offline-first. Paquete: npm.
- `scripts/`: wrappers de desarrollo para PowerShell, Bash y CMD (en la raiz de `DataField_WEB/`).
- `docker-compose.yml`: PostgreSQL 16 (solo base de datos).

**No confundir `src/` (legado, observatorio anterior) con `frontend/` (activo).**

## Flujo de desarrollo

```powershell
.\scripts\install.ps1
.\scripts\start.ps1 all
```

Comandos principales:

```powershell
.\scripts\backend.ps1 install
.\scripts\backend.ps1 migrate
.\scripts\backend.ps1 routes
.\scripts\backend.ps1 start

.\scripts\frontend.ps1 install
.\scripts\frontend.ps1 build
.\scripts\frontend.ps1 start
```

## Docker

- PostgreSQL corre con `docker-compose.yml`. Container: `observatorio_db`, puerto `5433:5432`.
- Backend corre en Docker pero NO esta definido en `docker-compose.yml`. Se ejecuta manualmente con `docker run` o `docker-compose` externo.
- Imagen del backend: `observatorio-backend`. Container: `observatorio-backend`.
- **`docker restart` NO aplica nuevas imagenes.** Hay que `docker rm` + `docker run` o `docker-compose up --build`.
- El frontend corre en el host con Bun.

## Frontend (Web) — `frontend/`

- Angular 21 standalone components con signals.
- Package manager: Bun 1.2.18. Lockfile: `bun.lock`.
- No usar npm para instalar dependencias.
- No existe script de lint.
- Aliases via `paths` en `tsconfig.app.json` (relativos a raiz).
- API base URL: `src/environments/environment.ts` (default `http://localhost:8000/api`).
- Traduccion: `@ngx-translate/core`.
- Graficos: `ngx-echarts` + `echarts`.
- Estilos: Tailwind CSS 4 + Angular Material.
- Build estático para Netlify; las rutas se renderizan en el navegador.
- Build: `npx ng build` desde `frontend/`.

### Servicios HTTP

Conectados al backend Laravel via tokens de inyeccion en `app.config.ts`:

- `FormService` — CRUD formularios + shares + responses + stats.
- `AuthService` — login/logout/sesion.
- `UserService` — CRUD usuarios.
- `ProfileService` — perfil (GET/PUT/avatar).
- `ProjectService` — CRUD proyectos.

Sesion en `AuthSessionService` persiste a `localStorage`. Token Sanctum via `authInterceptor`.

### Rutas activas

| Ruta | Componente | Descripcion |
|------|-----------|-------------|
| `/auth/login` | `LoginComponent` | Inicio de sesion |
| `/admin/dashboard` | `DashboardComponent` | Panel principal |
| `/admin/configuracion` | `ProfileComponent` | Configuracion de cuenta |
| `/admin/forms/builder` | `BuilderComponent` | Constructor de formularios (requiere ADMIN/PROJECT) |
| `/admin/forms/:id/edit` | `BuilderComponent` | Editor de formularios |
| `/admin/forms/:id/responses` | `ResponsesComponent` | Respuestas de un formulario |
| `/admin/proyectos` | `ProjectListComponent` | Gestion de proyectos |
| `/admin/usuarios` | `UsuarioListComponent` | Lista de usuarios (requiere SUPER_ADMIN) |
| `/admin/usuarios/nuevo` | `UsuarioFormComponent` | Crear usuario (requiere SUPER_ADMIN) |
| `/admin/usuarios/:id` | `UsuarioFormComponent` | Editar usuario (requiere SUPER_ADMIN) |
| `/perfil` | `ProfileComponent` | Perfil de usuario |
| `/collect/:uuid` | `FormCollectComponent` | Coleccion publica (sin auth) |
| `/prueba/:formId` | `FormCollectComponent` (modo prueba) | Probar un formulario (incluso borrador) sin guardar respuestas. Sin `?token=` requiere sesion y acceso al formulario; con el token del enlace compartido se abre sin sesion |

### Asignacion de formularios

El builder (`/admin/forms/builder`) y el panel de formularios (`/admin/dashboard`) incluyen el modal "Compartir" (estilos comunes en `features/forms/share/`):

- Busqueda de usuario por correo con preview (nombre, email, rol).
- Asignacion con rol (`PROJECT` / `RECOLECTOR`) y respuestas objetivo opcionales (`target_responses`; vacio = sin limite).
- Si el correo no tiene cuenta, el modal pide nombres y cedula: se crea como `RECOLECTOR`, recibe el correo de confirmacion y entra al equipo del proyecto (`POST /shares` con `name` y `cedula`). Toda asignacion agrega a la persona al equipo del proyecto; si esta inactiva en el equipo se rechaza.
- «Varias personas (Excel)»: `GET /api/forms/{id}/shares/template` (plantilla `.xls`: correo, nombres y apellidos, cedula, rol, respuestas objetivo opcional) y `POST /api/forms/{id}/shares/import` (`.xlsx`/`.xls`, hasta 500 filas; `preview=1` devuelve estado y errores por fila; sin errores asigna todo o nada). Componente `features/forms/share/share-bulk-import.component.ts`; servicio comun `App\Application\Projects\Services\CollectorImport` (tambien lo usa la importacion de encuestadores del proyecto, que ahora acepta `.xls`).
- Tabla de usuarios asignados con barra de progreso (respuestas enviadas / objetivo).
- Edicion inline de target, botones Reactivar/Retirar.
- Endpoints: `GET/POST/PATCH/DELETE /api/forms/{id}/shares`.

### Ficha metodologica del proyecto

Una por proyecto (pestaña «Ficha metodologica» en `/admin/proyectos`; API `/api/projects/{id}/technical-sheet`, tabla `project_technical_sheets`). Es del proyecto, no de un levantamiento:

- Campos: objetivo general, objetivos especificos, poblacion de estudio, cobertura geografica (pais, provincia, canton, parroquia o zona) y tecnica e instrumento (texto libre), mas las fechas de inicio y fin del proyecto y la muestra objetivo.
- Para validar (solo el lider) se exigen los cinco campos y las fechas. Su validacion habilita preguntas, zonas y publicacion de los formularios del proyecto; cada formulario fija sus fechas dentro del periodo del proyecto.
- La antigua `description` se copio a `general_objective` (migracion `2026_11_20_000002`) y queda como historial. En pruebas, `TestCase::methodologySheet()` da un contenido valido.

### Delimitacion zonal (opcional)

- Las zonas de un formulario (`project_zones`) son opcionales: se publica sin ellas y las respuestas no exigen `_project_geofence`. Si el formulario tiene zonas, el encuestador debe indicar una zona asignada (o una excepcion justificada).
- La API movil devuelve `uses_zones` (en `/api/mobile/forms` y en los metadatos de avance); la PWA solo muestra «Sin zona asignada» cuando el formulario usa zonas y al encuestador no le toco ninguna.
- Meta de la zona: el envio la compara con `project_zones.responses_received` (respuestas vigentes de la zona), no con un `COUNT`, porque se revisa con la fila del formulario bloqueada. Lo mantienen los eventos de `FormResponse` (crear suma, anular resta, restaurar suma); no sale en la API. Si se agrega otra forma de crear, anular o mover respuestas entre zonas sin pasar por Eloquent, hay que ajustar el contador. Las pantallas siguen contando desde `form_responses`.
- Supervisor de la zona (`project_zones.supervisor_id`, opcional): lo elige el lider entre los supervisores del proyecto. Ese supervisor reparte encuestadores del equipo solo en sus zonas (`POST .../zones/bulk-assign`); no crea, edita ni borra zonas. Al quitarlo del proyecto sus zonas quedan sin supervisor.
- Mapa del equipo (`GET /api/projects/{id}/supervision/map`): zonas, supervisores y encuestadores con la ultima ubicacion registrada en una encuesta enviada, su hora y si cae en sus zonas asignadas. No es ubicacion en vivo y los supervisores no tienen ubicacion. El lider ve todo; el supervisor, solo sus zonas.

### Ficha tecnica del formulario

Ademas de la ficha metodologica del proyecto, cada formulario tiene su ficha tecnica metodologica, visible en el editor (`/admin/forms/:id/edit`, componente `features/forms/technical-sheet/`):

- Parametros: universo objetivo, cobertura geografica, tamaño muestral, margen de error y confianza, tecnica de campo y control de calidad (`form_technical_sheets`; las columnas antiguas `description`/fechas/`target_sample_size` quedan como historial).
- «Usar plantilla» rellena los vacios con un texto guia con marcadores `[ ... ]`; el editor no deja validar mientras queden marcadores.
- La editan quienes pueden editar el formulario y el delegado; la validan solo el lider o el delegado del proyecto. Guardar un cambio la devuelve a borrador.
- Endpoints: `GET/PUT /api/forms/{id}/form-sheet`, `POST /api/forms/{id}/form-sheet/validate` (exige los seis parametros). Es opcional (asi se indica en la pantalla): no bloquea la publicacion.

El dashboard (`/admin/dashboard`) tambien muestra usuarios asignados por formulario con progreso.

Las respuestas (`/admin/forms/:id/responses`) muestran contadores de progreso por usuario asignado.

## Frontend (Movil PWA) — `DataField_MOVIL/kobo-mobile/`

- Angular 21 standalone components con signals.
- Offline-first con Dexie.js (IndexedDB).
- Toast notifications via `ToastService` (signals, auto-dismiss).
- Borradores persisten en IndexedDB hasta enviar; al abrir desde la lista se inicia formulario nuevo.
- Sincronizacion con backend via `SyncService` + `ApiService`.
- Al enviar respuesta, `responses_count` local se incrementa para mantener progreso preciso.
- Formularios retirados: al sincronizar con conexion (inicio, lista y despues de enviar), los formularios del telefono que `/api/mobile/forms/metadata` ya no devuelve (archivados, eliminados o sin asignar) pierden su registro local de enviadas (`SyncService.limpiarEnviados`, solo estado `enviado`) y se quitan del telefono; si tienen borradores o pendientes de envio se conservan y se avisa. «Quitar formularios» tiene una casilla opcional (desmarcada) para borrar tambien el registro de enviadas. Nunca se borran borradores ni pendientes.
- Perfil de usuario editable (`/perfil`).
- Mapa (`/mapa`): el encuestador ve sus zonas desde los formularios descargados (sin señal); lider y supervisor consultan el mapa del equipo en linea.
- Pide almacenamiento persistente (`navigator.storage.persist()`) al abrir y al terminar encuestas, para que el navegador no borre borradores ni pendientes; el estado se ve en Ajustes.
- Antes de terminar una encuesta revisa el limite del servidor por respuesta (35 MB y 10 archivos en total, `utils/media-limits.ts`); los envios rechazados que no se arreglan reintentando guardan su motivo (`errorEnvio`) y se muestra en «Listo para enviar».
- Las fotos se reducen al elegirlas o tomarlas (`utils/reducir-foto.ts`): lado mayor de 1600 px, JPEG al 80 % y sin EXIF (~0,5 MB en vez de 5-30 MB). Si el navegador no puede decodificarla (p. ej. HEIC) o no pesa menos, se guarda la original.
- Servidor ocupado (429 por limite de envios o 503): `SyncService.enviarPendientes` se detiene en ese punto (no sigue con las demas), no lo cuenta como fallo ni guarda `errorEnvio`, avisa «Servidor ocupado: se reintentara en N s» y reintenta solo tras el `Retry-After` (15 s a 10 min, 60 s si no viene) mas hasta un 30 % al azar. Durante la pausa, pulsar «Enviar» no vuelve a llamar al servidor. CORS expone `Retry-After`.
- Build: `npx ng build` desde `DataField_MOVIL/kobo-mobile/`.

### Rutas moviles

| Ruta | Componente | Descripcion |
|------|-----------|-------------|
| `/login` | `LoginComponent` | Inicio de sesion |
| `/` | `InicioComponent` | Inicio (descargar forms, acceso rapido) |
| `/lista` | `ListaEncuestasComponent` | Lista de encuestas con progreso |
| `/llenar/:id` | `LlenarEncuestaComponent` | Llenar encuesta |
| `/listo-para-enviar` | `ListoParaEnviarComponent` | Cola de envio (con boton eliminar) |
| `/borradores` | `BorradoresComponent` | Borradores guardados |
| `/enviados` | `EnviadosComponent` | Historial de enviados |
| `/ajustes` | `AjustesComponent` | Configuracion |
| `/perfil` | `PerfilComponent` | Editar perfil |

## Backend

Rutas activas orientadas a formularios:

- Auth: `POST /api/login`, `POST /api/logout`, `GET /api/user`.
- Profile: `GET/PUT /api/profile/`, `POST/DELETE /api/profile/avatar`.
- Forms: CRUD, preguntas, deploy, archive, responses, stats, export.
- Forms (shares): `GET/POST /api/forms/{id}/shares`, `PATCH/DELETE /api/forms/{id}/shares/{share_id}`.
- Forms (submit): `POST /api/forms/submit/{link_uuid}` (requiere auth).
- Forms (fetch): `GET /api/forms/fetch/{link_uuid}` (publico).
- Projects: CRUD de proyectos y asignacion de lideres.
- Users: CRUD, PATCH role, PATCH status.
- Mobile: `GET /api/mobile/forms` (formularios desplegados para el usuario).
- No hay un endpoint HTTP para crear el superadministrador inicial. La preparación usa el seeder `AdminUserSeeder` mediante Artisan y las credenciales configuradas en el entorno; los usuarios siguientes se crean desde el panel.

El registro publico esta deshabilitado. Los usuarios se crean desde el panel administrativo.

### Archivos de las respuestas (fotos, audio, video, firmas)

- `RESPONSE_MEDIA_DRIVER=sharepoint` guarda en la biblioteca de SharePoint de ULEAM (`SharePoint__SiteId`, `SharePoint__LibraryId`; nombres acordados con DIIT, que pone los IDs de produccion en su pipeline). Ruta: `responses/{form_id}/{uuid}.{ext}`.
- Usa la app de Microsoft 365 con token de aplicacion (Graph). Hasta 4 MB se sube en una peticion; mas grande (videos) por sesion de carga en partes de 10 MiB. La vista de respuestas recibe un enlace de descarga temporal de Graph; el archivo no queda publico.
- Cada respuesta guarda `storage_driver`: los archivos anteriores en Supabase se siguen leyendo de Supabase despues de cambiar a SharePoint.
- Los archivos se suben ANTES de bloquear la fila del formulario (`StoreFormResponse`): primero se revisan permisos, periodo, consentimiento y metas sin bloqueo, luego se sube, y con el bloqueo se repiten las revisiones y se guarda. Si el envio se rechaza en ese ultimo paso, o el mismo `client_submission_id` llego por otro lado, se borran los archivos subidos. Asi la latencia de SharePoint no hace esperar a los demas encuestadores del formulario.
- Limite de envios (`AppServiceProvider`, `mobile-form-submit` y `public-form-submit`): por persona (token Sanctum), no por IP; las brigadas comparten la IP de la red. Solo sin sesion se usa la IP. Movil: 60/min por persona y 30/min por persona y formulario.
- Limites de tamaño: `RESPONSE_MEDIA_MAX_FILE_BYTES` (30 MB por archivo) y `RESPONSE_MEDIA_MAX_TOTAL_BYTES` (35 MB por respuesta); cada pregunta fija `max_file_size_mb` (tope 30).
- Duracion de video: propiedad `max_video_seconds` de la pregunta MULTIMEDIA (5 a 120 s, 60 por defecto; validada en backend). La PWA graba dentro de la app (720p, ~1 Mbps: 120 s ≈ 16 MB) y se detiene sola al llegar al limite; los videos de la galeria (PWA y `/collect`) se rechazan si duran mas. El servidor no puede medir la duracion: el control es del cliente mas el limite de tamaño.

### Centro de datos (correcciones sin entrar a la base de datos)

- Pagina `/admin/datos` (solo `SUPER_ADMIN`), API `/api/data-center/*` (`DataCenterController`, servicios en `app/Application/DataCenter`). Toda accion pide motivo y queda en Auditoria.
- Papelera: proyectos, formularios y zonas usan borrado suave (`deleted_at`, `deleted_by`). `GET /trash/{projects|forms|zones|responses}`, `POST /trash/{type}/{id}/restore`, `DELETE /trash/{type}/{id}` (definitivo; no para respuestas). Un formulario no se restaura si su proyecto sigue en la papelera; una zona vuelve sin encuestadores asignados.
- Respuestas: se anulan (`POST /responses/{id}/void`, borrado suave + `void_reason`/`voided_by`), dejan de contar en lista, exportes, estadisticas y metas, y se restauran desde la papelera. Correccion de un valor: `PATCH /responses/{id}/answer` (`question_id`, `value`, `reason`; tipos simples, valida como un envio, vacia las opciones en cascada que dejan de corresponder y recalcula los calculos). Cambio de encuestador: `PATCH /responses/{id}/collector` (solo personas asignadas al formulario o al proyecto). El historial queda en `form_responses.corrections` y se ve en el detalle de la respuesta.
- Al reintentar un envio ya anulado (mismo `client_submission_id`) se devuelve el existente, sin duplicar.
- Borrado definitivo de un formulario: exige escribir su nombre exacto (`confirm`, validado en el servidor), ofrece exportar sus respuestas antes (el SUPER_ADMIN puede exportar formularios en la papelera) y borra sus archivos del almacenamiento (SharePoint o Supabase) despues de confirmar la base.

### Opciones en cascada y modo de prueba

- Opciones en cascada (provincia → canton → parroquia): `properties.choice_filter = { question_id, parents }` en preguntas `SINGLE_CHOICE`/`MULTIPLE_CHOICE`; `parents[i]` son las respuestas de la pregunta origen (anterior, de opciones) que muestran la opcion i; vacio = siempre. Se valida al guardar (`ChoiceFilter`/`FormSchemaValidator`) y al enviar (`FormResponseValidator`). Web `/collect` y PWA filtran y borran la respuesta que deja de corresponder (`choice-filter.ts`, copia en la PWA).
- Subpregunta condicionada («Otro → especifique»): `properties.show_if = { options: [...] }` en una subpregunta cuyo padre es `SINGLE_CHOICE`/`MULTIPLE_CHOICE`; se muestra solo si entre lo elegido en el padre esta alguna de esas opciones (sin `show_if`, basta con que el padre tenga respuesta). Lo evaluan `FormFlowEngine`/`ShowIf` (backend), `/collect` y la PWA (ocultan, saltan en el paso a paso y no envian lo oculto). Se configura en el editor («Cuando se muestra»). Excel: XLSForm `relevant` del tipo `selected(${p}, 'otro')` o `${p} = 'otro'` (varias con `or`); plantilla simple, columna «Solo si elige» junto a «Subpregunta de (N.º)».
- Excel: XLSForm usa la columna estandar `choice_filter` (`provincia=${provincia}` con una columna `provincia` en `choices`); la plantilla simple usa la columna «Opciones según (N.º)» y grupos en «Opciones»: `Manabí: Portoviejo; Manta | Guayas: Guayaquil`. Ambas exportaciones conservan la cascada.
- Modo de prueba: `GET /api/forms/{id}/test` y `POST /api/forms/{id}/test-submit` (quien puede ver el formulario). Valida con las mismas reglas que un envio real y no guarda nada. El editor abre `/prueba/:formId` en la misma pestaña (la sesion sin «Recordarme» vive en `sessionStorage`).
- Enlace de prueba compartido: el boton de copiar pide `GET /api/forms/{id}/test-link` (quien puede ver el formulario) y copia `/prueba/:formId?token=...`. El token esta firmado con `APP_KEY` y caduca a los 7 dias; quien lo abre no necesita sesion (`GET /api/forms/public-test/{id}?token=` y `POST /api/forms/public-test/{id}/submit?token=`, no guardan nada). Al terminar la prueba se borra su avance de la pestaña y `/prueba` nunca se recuerda como pagina de retorno del login, para que al entrar despues al sistema no se vuelva a la prueba.

### Pregunta de ubicacion (GPS y mapa)

- `properties.location_mode` de la pregunta `GPS`: `both` (predeterminado, tambien para preguntas anteriores sin la propiedad), `gps` o `map`. Se elige en el editor («Como se registra la ubicacion»); el backend valida los tres valores.
- Al responder (`/collect`, `/prueba` y la PWA) se ofrece «Capturar ubicacion» (GPS del dispositivo) y/o «Elegir en el mapa» (Leaflet + OpenStreetMap: tocar, arrastrar el marcador o escribir las coordenadas). El mapa abre en el punto ya elegido, si no en la ubicacion GPS o el centro de la zona asignada, si no en Ecuador.
- La respuesta guarda `latitude`/`longitude` como siempre mas `source`: `gps`, `map` o `manual` (sin `source` en respuestas antiguas). Un punto de `map` o `manual` no tiene precision (`accuracy: null`). El exporte agrega la columna `_{pregunta}_source`.
- Sin conexion las calles del mapa no cargan (los tiles no se guardan): se avisa y quedan el GPS y las coordenadas escritas.
- XLSForm: `geopoint` con appearance `placement-map` = GPS y mapa; `placement-map map-only` = solo mapa; `gps-only` = solo GPS.

### Avisos de respuestas por correo

- Dos lugares que se suman (`App\Domain\Notifications\ResponseNotificationSettings`, columnas JSON `forms.response_notifications` y `projects.response_notifications`):
  - Formulario: solo el `SUPER_ADMIN` (panel «Avisos de respuestas por correo» en el editor; `GET/PUT /api/forms/{id}/response-notifications`). Para alertas a correos concretos, incluso externos.
  - Proyecto: el lider del proyecto o el `SUPER_ADMIN` (pestaña «Avisos por correo» en `/admin/proyectos`, la ultima para no mover los indices de zonas y supervision; `GET/PUT /api/projects/{id}/response-notifications`). Vale para todos los formularios del proyecto.
- Forma: `{ enabled, emails (hasta 10), mode: instant|daily, include_answers }`. Si un correo esta en los dos, gana la configuracion del formulario. Cada cambio queda en Auditoria (`FORM_RESPONSE_NOTIFICATIONS`, `PROJECT_RESPONSE_NOTIFICATIONS`).
- El encuestado nunca ve estos correos: los modelos los ocultan (`$hidden`) y solo salen por esos endpoints.
- `instant`: `NotifyResponseRecipients` corre despues de confirmar el envio (`StoreFormResponse`, `DB::afterCommit`) y cada correo va por la cola (`ResponseReceivedNotification`, `ShouldQueue`; si la respuesta se anula antes, se descarta). Tope de 100 correos por formulario y dia (hora de Ecuador, contador en cache); pasado el tope, el resto del dia va en el resumen de la mañana siguiente.
- `daily`: `responses:notify-daily` a las 07:00 `America/Guayaquil` (programado en `routes/console.php`; en produccion lo corre `schedule:work` de supervisord). Un solo correo por destinatario con el conteo del dia anterior de cada formulario; sin respuestas no hay correo. `--date=AAAA-MM-DD` para repetir un dia.
- Contenido: por defecto, solo el aviso (formulario, proyecto, encuestador, fecha, zona) y el enlace a `/admin/forms/{id}/responses`, que pide iniciar sesion. Con `include_answers` (solo `instant`) agrega el texto de cada respuesta, recortado a 500 caracteres y con el Markdown escapado (el encuestado no puede crear enlaces en el correo). Fotos, audio, video y firmas nunca van en el correo.
- Sale por el correo de la app (`MAIL_MAILER=microsoft-graph`, `MICROSOFT_MAIL_SENDER`); el buzon tiene limite diario de envio en Microsoft 365, por eso el tope y el resumen.

### Copia de respuestas al encuestado

- Interruptor del proyecto (`projects.respondent_copy`, apagado por defecto): lo cambia el lider o el `SUPER_ADMIN` en la pestaña «Avisos por correo» de `/admin/proyectos` (`RespondentCopyComponent`; `GET/PUT /api/projects/{id}/respondent-copy`). Queda en Auditoria (`PROJECT_RESPONDENT_COPY`).
- Si esta activo, la encuesta publica (`/collect/:uuid`, junto a «Enviar» o en el ultimo paso) y la PWA (al final) muestran una casilla opcional y un campo de correo. El formulario lo sabe por `respondent_copy` en `/api/forms/fetch/{uuid}`, `/api/mobile/forms` y `/api/mobile/forms/metadata`.
- El envio manda `respondent_copy_email` fuera de `data` (`POST /api/forms/submit/{uuid}` y `/api/mobile/submit`). No se guarda en la respuesta ni en otra tabla: `SendRespondentCopy` lo usa despues de confirmar y la copia va por la cola (`RespondentCopyNotification`). En la PWA se guarda en IndexedDB (`copiaCorreo`) solo hasta enviar la encuesta; en la web no se guarda en `sessionStorage`.
- Un reintento del mismo envio no manda otra copia. Topes: 5 copias por correo y dia, 500 por formulario y dia (cache); pasado el tope la respuesta se guarda igual.
- Contenido: texto de las respuestas con el Markdown escapado; sin archivos, firmas ni ubicaciones (GPS) y sin enlace a DataField.

### Registro de respuesta en PDF para firma

- Botón «PDF para firma» en el detalle de cada respuesta (`/admin/forms/{id}/responses`). Lo arma el navegador con jsPDF (`ResponseRecordPdfService`); no hay endpoint nuevo.
- PDF de texto (no captura de pantalla): encabezado ULEAM, datos del registro (proyecto, N.º de registro, fecha, encuestador, zona), tabla pregunta/respuesta (sin notas; los archivos multimedia solo se mencionan), declaración de conformidad y bloque de firma con nombre, C.I. y fecha. La declaración y la firma van siempre juntas en la misma página, y el N.º de registro sale en el pie de cada hoja.
- Si la encuesta tiene una pregunta de firma respondida, su imagen se descarga (URL firmada si está en SharePoint/Supabase) y se pone sobre la línea de firma; si falla, el PDF sale igual con una nota. Sin firma capturada, el espacio queda libre para firmar a mano o estampar la firma electrónica (FirmaEC u otro firmador).

### Fotos de perfil

- Al subirlas (`POST /api/profile/avatar`, hasta 8 MB) se guardan optimizadas: recorte cuadrado al centro, 256x256, WebP calidad 80 y sin metadatos EXIF (`AvatarStorage`, requiere GD con WebP; los Dockerfile ya lo instalan). Se sirven en `/api/avatars/{archivo}`.
- Fotos subidas antes de esto: `php artisan avatars:optimize` (primero `--dry-run`) las convierte y borra el original. Se puede repetir sin efecto sobre las ya convertidas. Ejecutarlo una vez en cada servidor tras desplegar.

### Autenticacion: internos (Microsoft 365) y externos (invitacion)

- Internos: correos de `AUTH_INTERNAL_EMAIL_DOMAINS` (por defecto `uleam.edu.ec`, `live.uleam.edu.ec`, `dn.uleam.edu.ec`). Con `MICROSOFT_CLIENT_ID/SECRET/TENANT_ID` configurados entran solo con Microsoft 365 (OpenID Connect): sin contraseña local, sin correo de confirmacion ni cambio de contraseña. El `SUPER_ADMIN` conserva la contraseña como acceso de emergencia. La cuenta debe existir en el panel (no se crean cuentas al entrar).
- Flujo: `GET /api/auth/microsoft/redirect?return=<frontend>/auth/microsoft` → Microsoft → `GET /api/auth/microsoft/callback` → el frontend recibe un codigo de un solo uso y lo canjea en `POST /api/auth/microsoft/exchange`. `return` solo se acepta si su origen esta en `CORS_ALLOWED_ORIGINS`. `GET /api/auth/providers` indica si Microsoft esta activo.
- Externos: al crearlos (panel o importacion de recolectores) reciben un correo de confirmacion con enlace a `FRONTEND_URL/auth/activar` (72 h) para crear su contraseña (`POST /api/auth/activate`). Reenvio: `POST /api/users/{id}/invitation`. Si un administrador les fija una contraseña, deben cambiarla al entrar.
- Importaciones masivas (encuestadores del proyecto y «Compartir formulario»): cada persona nueva recibe correo. Institucional con Microsoft configurado: el enlace lleva `tipo=microsoft`, solo confirma su usuario (`POST /api/auth/activate` sin contraseña) y luego entra con Microsoft 365. Externa: confirma y crea su contraseña. El correo va en el idioma por defecto (`APP_LOCALE`), no en el de quien importa.
- Correo saliente: `MAIL_MAILER=microsoft-graph` envia desde `MICROSOFT_MAIL_SENDER` (buzon propio de la app; permiso `Mail.Send` limitado a ese buzon con una Application Access Policy).
- Mientras Microsoft no este configurado, los internos se crean con contraseña como antes.
- Desarrollo local: sin `ADMIN_EMAIL`/`ADMIN_PASSWORD` en el `.env`, `AdminUserSeeder` crea `superadmin@datafield.test` (dominio de pruebas no institucional, entra con contraseña; la clave esta en el seeder). No usar un `@uleam.edu.ec` inexistente en Microsoft como superadmin de pruebas. Un `SUPER_ADMIN` con correo institucional puede entrar con contraseña desde el enlace de emergencia del login.
- Solicitudes de acceso: si alguien de ULEAM entra con Microsoft sin estar registrado se crea una cuenta inactiva con `access_request_status=PENDING`. Un `SUPER_ADMIN` o `ADMIN` la aprueba asignando rol o la rechaza en `/admin/usuarios` (`GET /api/users/access-requests`, `POST /api/users/access-requests/{id}/approve|reject`; en lote, todo o nada: `POST /api/users/access-requests/approve` con `items: [{id, rol}]` y `POST /api/users/access-requests/reject` con `ids`). La bandeja es una tabla con busqueda, seleccion y rol por fila (Recolector por defecto). No aparecen en la lista de usuarios ni se activan con el interruptor de estado.
- La cuenta se ata al `microsoft_oid` en el primer inicio con Microsoft: un correo reasignado a otra persona no hereda la cuenta (`error=account_mismatch`). Si la vinculacion quedo mal, un administrador usa «Restablecer vinculacion con Microsoft» en `/admin/usuarios` (`POST /api/users/{id}/microsoft/unlink`): borra el `microsoft_oid`, cierra sus sesiones y el siguiente inicio con Microsoft vuelve a vincular la cuenta.
- Roles: el `SUPER_ADMIN` asigna cualquiera; el `ADMIN` gestiona usuarios y solo asigna `PROJECT`, `SUPERVISOR` y `RECOLECTOR`; solo el `SUPER_ADMIN` borra usuarios (borrado suave). Las cuentas eliminadas se ven en la pestaña «Eliminados» de `/admin/usuarios` (`GET /api/users?deleted=1`) y se restauran activas, con su rol y asignaciones (`POST /api/users/{id}/restore`; SUPER_ADMIN, o ADMIN para los roles que gestiona). Los externos solo pueden ser `RECOLECTOR` o `SUPERVISOR` (validado en backend; reglas espejo en `frontend/src/app/core/utils/role-rules.ts`).

Roles globales:

- `SUPER_ADMIN`: control total de usuarios, proyectos, formularios, configuracion y datos.
- `ADMIN`: gestiona proyectos, asigna lideres de proyecto y crea/gestiona formularios dentro de proyectos. Gestiona usuarios con roles `PROJECT`, `SUPERVISOR` y `RECOLECTOR` y aprueba solicitudes de acceso.
- `PROJECT`: gestiona formularios dentro de proyectos asignados.
- Lideres de un proyecto: usuarios `PROJECT`, `ADMIN` o `SUPER_ADMIN` (`User::LEADER_ROLES`); un administrador asignado como lider valida la ficha tecnica y crea formularios como cualquier lider (`leadsProject`). Candidatos (`GET /api/projects/leaders`): un `ADMIN` ve lideres de proyecto y administradores; un `SUPER_ADMIN` ve tambien superadministradores. Un `ADMIN` no puede asignar superadministradores, pero conserva al que ya era lider al editar.
- `SUPERVISOR`: supervision de campo de los proyectos asignados y reparto de encuestadores en las zonas que le da el lider.
- `RECOLECTOR` (en pantalla, «Encuestador»): usuario movil de recoleccion; solo ve formularios asignados.

Los permisos `PROJECT` y `RECOLECTOR` pertenecen a la comparticion de formularios, no sustituyen el rol global del usuario.
La columna `target_responses` en `form_user_shares` define respuestas objetivo por usuario asignado.
Todo formulario debe pertenecer a un proyecto. Los usuarios `RECOLECTOR` no acceden al proyecto completo: solo a los formularios que tengan asignados.

### Estados de formulario

Los estados en backend son `DRAFT`, `DEPLOYED`, `ARCHIVED`. El frontend usa los mismos nombres.
**No usar `IMPLEMENTED`** — el equivalente es `DEPLOYED`.
Un formulario `ARCHIVED` vuelve a `DRAFT` (`POST /api/forms/{id}/draft`) solo si nunca tuvo respuestas (cuentan las anuladas); si las tiene, se clona.

### Saltos entre preguntas

En paso a paso, el destino de un `GO_TO` se omite al avanzar en orden solo si todas las opciones de la pregunta de origen saltan o terminan (caminos exclusivos). Si alguna continua, el destino es un punto comun. La regla esta repetida en `FormFlowEngine`, `form-collect.component.ts` y `llenar-encuesta.component.ts`: se cambian juntas.

## Convenciones

- Mantener el foco en formularios dinamicos.
- No reintroducir rutas, modelos o carpetas del observatorio anterior salvo instruccion explicita.
- Preferir ViewModels para estado de pantallas Angular.
- Usar signals de Angular cuando aplique.
- Mantener scripts y documentacion sincronizados con cambios operativos.
- No conservar artefactos generados como `frontend/dist`, `frontend/.angular` o caches locales.
- **No usar `IMPLEMENTED`** — usar `DEPLOYED`.

## Validacion recomendada

```powershell
.\scripts\backend.ps1 routes
.\scripts\backend.ps1 migrate
cd frontend && npx ng build
cd ../DataField_MOVIL/kobo-mobile && npx ng build
```
