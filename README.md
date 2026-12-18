# Mundo Verde · Sitio web de la organización ambiental

Sitio web de **Mundo Verde**, una organización sin fines de lucro de Hurlingham (Buenos Aires) que trabaja en concientización ambiental, reforestación, limpieza de ríos y educación para las nuevas generaciones.

El proyecto incluye el sitio público, un formulario de colaboración y un panel privado de gestión con inicio de sesión, todo servido por un servidor propio en Node.js **sin dependencias externas**.

> «Lo que dejaremos en este mundo» no es solo un mensaje: es nuestro propósito.

![Página de inicio](docs/capturas/inicio.webp)

---

## Contenido del sitio

| Sección | Descripción |
| --- | --- |
| **Inicio** | Portada, quiénes somos, misión, proyectos en curso, plan a futuro, galería, ubicación, videos y testimonios. |
| **Quiero colaborar** | Formulario para donar, hacer voluntariado o difundir campañas, con secciones que se adaptan a la opción elegida. |
| **Acceso para miembros** (`acceso.html`) | Página propia de inicio de sesión para el equipo, accesible desde el enlace «Acceso» de la barra de navegación. |
| **Panel de gestión** (`/admin`) | Resumen, alta/modificación/baja de campañas, gestión de solicitudes de colaboración (con exportación a CSV) y cambio de contraseña. |

Además, la página de inicio muestra los proyectos publicados desde el panel: lo que el equipo carga en `/admin` aparece automáticamente en «Proyectos en curso».

![Formulario de colaboración](docs/capturas/quiero-colaborar.webp)

---

## Tecnologías

- **Frontend:** HTML5, CSS3 y JavaScript nativo (sin frameworks).
- **Backend:** Node.js 24 o superior usando únicamente módulos nativos (`node:http`, `node:crypto`, `node:fs`).
- **Base de datos:** archivo JSON local (`data/db.json`) con escritura atómica.

No requiere `npm install`: no hay dependencias que descargar.

> **Antes de publicar en GitHub:** el archivo `.gitignore` ya excluye `.env`, `data/`, copias de seguridad, registros, secretos y archivos locales del editor. Verificá con `git status` que no aparezcan esos archivos antes de hacer el primer envío; `.env.example` sí se incluye como plantilla sin contraseñas reales.

---

## Cómo ejecutar el sitio

### Requisitos

- [Node.js](https://nodejs.org/) 24 o superior. Para publicar el sitio, usá una versión LTS con las últimas actualizaciones.

### Pasos

```bash
# 1. Clonar el repositorio
git clone <url-del-repositorio>
cd mundo-verde-PageWeb

# 2. (Opcional) Configurar las variables de entorno
cp .env.example .env
# Editar .env si querés definir ADMIN_PASSWORD o cambiar el puerto.
# Si dejás ADMIN_PASSWORD vacío, se genera una contraseña aleatoria al iniciar.

# 3. Iniciar el servidor
npm start
```

Abrí <http://localhost:3000> en el navegador.

Al iniciar por primera vez, el servidor crea la base de datos y la cuenta de administración:

- Si definiste `ADMIN_PASSWORD` en `.env`, esa es la contraseña.
- Si no la definiste, se genera una contraseña aleatoria y se muestra **una única vez** en la consola.

El panel de gestión está en <http://localhost:3000/admin.html>. También se puede ingresar desde el enlace «Acceso» de la barra superior (<http://localhost:3000/acceso.html>); si todavía no hay una sesión iniciada, el servidor redirige allí.

![Panel de gestión](docs/capturas/panel-de-gestion.webp)

---

## Configuración

Toda la configuración se hace con variables de entorno (archivo `.env`):

| Variable | Predeterminado | Descripción |
| --- | --- | --- |
| `PORT` | `3000` | Puerto del servidor. |
| `HOST` | `127.0.0.1` | Dirección en la que escucha. Usá `0.0.0.0` para aceptar conexiones externas. |
| `NODE_ENV` | `development` | En `production` se activan cookies seguras y HSTS. |
| `COOKIE_SECURE` | según `NODE_ENV` | Marca la cookie de sesión como `Secure` (requiere HTTPS). |
| `TRUST_PROXY` | `0` | Activar solo detrás de un proxy inverso confiable. |
| `DATA_FILE` | `data/db.json` | Ruta del archivo de datos. Si la cambiás, mantenela fuera de `public/` y usá una ubicación excluida de Git. |
| `ADMIN_USER` | `admin` | Usuario de administración (solo se usa al crearse la cuenta). |
| `ADMIN_PASSWORD` | — | Contraseña de administración (solo al crearse la cuenta; mínimo 10 caracteres con letras y números). Si queda vacía, se genera una aleatoria. |
| `ADMIN_DISPLAY_NAME` | `Marianela González` | Nombre que se muestra en el panel. |
| `SESSION_TTL_MINUTES` | `240` | Duración de la sesión (5 a 1440 minutos). |

> **Importante:** la cuenta de administración se crea una sola vez. Si después cambiás `ADMIN_PASSWORD` en `.env`, la contraseña no cambia: usá el panel o el script de restablecimiento.

---

## Datos y copias de seguridad

- Todos los datos (usuarios, campañas y solicitudes de colaboración) viven en `data/db.json`.
- Ese archivo está excluido de Git y se crea con permisos restringidos (`0600`).
- Para hacer una copia de seguridad basta con copiar el archivo `data/db.json`.
- El servidor y el script de restablecimiento usan un archivo de bloqueo junto a la base mientras escriben. Si hay una escritura en curso, reintentá la operación. Si un cierre forzado deja el archivo `db.json.lock`, borrá solo ese archivo después de comprobar que el servidor y el script estén detenidos.

### Restablecer la contraseña del panel

```bash
npm run reset-password -- admin
# o indicando la nueva contraseña:
npm run reset-password -- admin "MiNuevaClave123"
```

Si no se indica la contraseña, se genera una aleatoria y se muestra en la consola. El servidor detecta el cambio automáticamente aunque esté encendido: las sesiones abiertas de esa cuenta quedan invalidadas y la contraseña anterior deja de funcionar.

---

## Pruebas

```bash
npm test
```

La suite usa el runner nativo de Node y cubre la validación de datos, el cifrado de contraseñas, las sesiones, los límites de intentos, la protección CSRF, el inicio de sesión, las rutas protegidas, el CRUD de campañas y solicitudes, el recorrido de directorios y las cabeceras de seguridad, entre otros casos.

---

## Seguridad

El sitio fue revisado y reforzado en los siguientes puntos:

- **Contraseñas cifradas** con scrypt (sal aleatoria por usuario); nunca se guardan en texto plano.
- **Inicio de sesión real en el servidor**: el panel `/admin` está protegido por el servidor, no solo por JavaScript.
- **Sesiones** con cookies `HttpOnly`, `SameSite=Strict` (y `Secure` en producción), token hasheado en memoria y expiración automática.
- **Protección CSRF** con token por sesión en todas las acciones que modifican datos.
- **Verificación de mismo origen** con `Origin`/`Referer`, `Sec-Fetch-Site` y control de rol de administración en la API privada.
- **Límite de intentos** de inicio de sesión y de envíos del formulario, con bloqueo temporal.
- **Validación y normalización** de todos los datos en el servidor.
- **Cabeceras de seguridad**: Content Security Policy, `X-Frame-Options`, `X-Content-Type-Options`, `Referrer-Policy`, `Permissions-Policy`, entre otras.
- **Sin XSS**: el contenido de la base de datos se inserta siempre como texto, nunca como HTML.
- **Archivos estáticos** servidos solo desde `public/`, con protección contra recorrido de directorios.
- **Formulario anti-bots** con un campo trampa invisible.
- Solicitudes con límite de tamaño y tipo de contenido, y errores internos sin detalles técnicos expuestos.

En producción se recomienda:

1. Publicar detrás de **HTTPS** (por ejemplo con Caddy, Nginx o Traefik), usar `NODE_ENV=production` y conservar el encabezado `Host` en el proxy (lo necesita la verificación de mismo origen).
2. Activar `TRUST_PROXY=1` solo si el proxy agrega `X-Forwarded-For`; si no, los límites de intentos y envíos se comparten para todos los visitantes como si vinieran de la misma IP.
3. Cambiar la contraseña inicial por una propia y robusta.
4. Hacer copias periódicas de `data/db.json`.

---

## Estructura del proyecto

```
mundo-verde-PageWeb/
├── public/                  # Sitio y recursos que ve el navegador
│   ├── index.html           # Página de inicio
│   ├── quierocolaborar.html # Formulario de colaboración
│   ├── acceso.html          # Acceso para miembros (inicio de sesión)
│   ├── admin.html           # Panel de gestión (protegido por el servidor)
│   ├── 404.html             # Página de error
│   ├── css/styles.css       # Sistema de diseño completo
│   ├── js/                  # Scripts del cliente (common, home, acceso, colaborar, admin)
│   ├── fonts/               # Manrope y Bricolage Grotesque (licencia OFL)
│   ├── icons/               # Sprite de iconos Lucide (licencia ISC)
│   └── multimedia/          # Imágenes optimizadas en WebP, logo y video
├── src/                     # Lógica del servidor
│   ├── app.js               # Rutas y API
│   ├── auth.js              # Contraseñas, sesiones y límites
│   ├── security.js          # Cabeceras, cookies y lectura segura de solicitudes
│   ├── static.js            # Servidor de archivos estáticos
│   ├── store.js             # Base de datos JSON
│   ├── validate.js          # Validación de datos
│   ├── csv.js               # Exportación de solicitudes
│   ├── bootstrap.js         # Creación de la cuenta inicial
│   ├── config.js            # Configuración
│   └── env.js               # Lectura del archivo .env
├── scripts/reset-password.js
├── test/                    # Pruebas automáticas (node:test)
├── docs/capturas/           # Capturas para este README
├── server.js                # Punto de entrada
├── package.json
├── .env.example
├── .gitignore               # Excluye .env, data/, secretos, logs y archivos locales
├── .gitattributes
└── README.md
```

---

## Rendimiento y accesibilidad

- Imágenes optimizadas en WebP (la portada pesa ~20 veces menos que el original) y con variantes responsivas (`srcset`): la galería y el póster del video cargan versiones livianas y el visor ampliado usa la imagen completa.
- Logo en WebP y fuentes e iconos locales, sin pedidos a terceros.
- Compresión Brotli y gzip con negociación por `Accept-Encoding`, más caché con ETag/304 para los archivos estáticos.
- Diseño responsive (celular, tablet, monitor y TV), con navegación accesible por teclado, foco visible, textos alternativos y etiquetas asociadas a cada campo.
- Respeta la preferencia `prefers-reduced-motion` del sistema.

![Vista móvil](docs/capturas/inicio-movil.webp)

---

## Créditos

- Fotografías e imágenes: Mundo Verde.
- Tipografías: [Manrope](https://fonts.google.com/specimen/Manrope) para el texto y [Bricolage Grotesque](https://fonts.google.com/specimen/Bricolage+Grotesque) para los títulos, ambas con licencia SIL Open Font License.
- Iconos: [Lucide](https://lucide.dev), con licencia ISC.
- Desarrollo: Eric Gabriel Castillo · Comisión 6.

---

## Licencia y uso

El código y el contenido original de este proyecto están bajo la licencia **Creative Commons Atribución-NoComercial 4.0 Internacional (CC BY-NC 4.0)**. El texto legal completo está en [`LICENSE`](LICENSE) y el resumen oficial en <https://creativecommons.org/licenses/by-nc/4.0/>.

En términos simples:

- **Podés** usar, copiar, compartir, adaptar y modificar el proyecto para fines privados, personales, educativos o de otro tipo, siempre que no sean comerciales. Las modificaciones privadas no obligan a publicarlas.
- **No podés** usar el proyecto con fines comerciales ni venderlo o revenderlo (por ejemplo, un producto o servicio pago que lo incluya).
- **Atribución**: si compartís el proyecto o una versión modificada, tenés que reconocer la autoría de Mundo Verde, indicar los cambios y mencionar la licencia CC BY-NC 4.0.

Las tipografías (SIL Open Font License) y los iconos (ISC) mantienen sus propias licencias. Esta explicación es un resumen orientativo: para los términos exactos, consultá el archivo `LICENSE` o a un profesional.

---

© Mundo Verde. Código y contenido original bajo licencia [CC BY-NC 4.0](LICENSE).
