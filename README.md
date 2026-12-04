# Validación por jueces expertos – Guía de Parentalidad Positiva

App en Cloudflare (plan gratuito): Worker + base de datos D1.

- Jurados: `https://validacion-guia.cristian-nunez-duarte.workers.dev/j/<código>` (enlace personal creado desde el panel)
- Panel de autoras: `https://validacion-guia.cristian-nunez-duarte.workers.dev/admin`

## Estructura
- `public/shared.js`: unidades, criterios, escala 1–10, umbrales del concepto final, validación y estadística (V de Aiken). **Único lugar para cambiar textos o reglas.**
- `public/juror.js`: app del jurado (perfil → A → espera → B → C + firma).
- `public/admin.js`: panel (jurados, resultados, retroalimentación, reportes PDF/Word/CSV/JSON).
- `src/index.js`: API del Worker. `schema.sql`: tablas de D1.

## Integridad de datos
- Las respuestas enviadas se guardan en la tabla `answers` y un *trigger* de la base de datos impide modificarlas.
- La retroalimentación y las nuevas calificaciones van en una tabla aparte (`revisions`); la calificación inicial nunca se toca.

## Desplegar en una cuenta de Cloudflare nueva
1. Token con plantilla "Edit Cloudflare Workers" + Cuenta → D1 → Editar.
2. En `wrangler.jsonc` poner el `account_id` de la cuenta nueva.
3. `npx wrangler d1 create validacion-guia-db` y copiar el `database_id` nuevo en `wrangler.jsonc`.
4. `npx wrangler d1 execute validacion-guia-db --remote --file=schema.sql`
5. `npx wrangler deploy`
6. `npx wrangler secret put ADMIN_PASSWORD` (contraseña del panel).

Nota: los archivos de `public/` se empaquetan dentro del Worker (`build-assets.mjs`), no como Static Assets,
porque la subida de Static Assets usa un token propio que el proxy del entorno de Claude reemplaza.

## Desplegar cambios
```
npm install
npx wrangler deploy
```
Cambiar la contraseña del panel: `npx wrangler secret put ADMIN_PASSWORD`
